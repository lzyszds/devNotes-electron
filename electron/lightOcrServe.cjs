#!/usr/bin/env node
/*
 * light-ocr 常驻服务端（由 electron/lightOcr.ts 通过 ELECTRON_RUN_AS_NODE=1 拉起）。
 *
 * 协议（stdin/stdout 各一行一个 JSON）：
 *   启动完成后先吐一行  {"type":"ready"}
 *   请求  {"id":1,"png":"<base64>","stream":false}
 *   进度  {"type":"progress","id":1,"stage":"detect","value":1}
 *         {"type":"progress","id":1,"stage":"recognize","value":0.42,"current":52,"total":124}
 *   分块  {"type":"chunk","id":1,"lines":[...],"imageWidth":...,"imageHeight":...,"progress":0.5}
 *   应答  {"id":1,"text":"...","lines":[...],"imageWidth":...,"imageHeight":...} 或 {"id":1,"error":"..."}
 *
 * 为什么放在仓库 electron/ 目录并随 extraResources 打包，而不是放在 node_modules 里：
 *   node_modules 不进 git，CI 远程构建（bun install --frozen-lockfile）或本地重装依赖后
 *   node_modules 里手写的文件会丢失。入口包路径由主进程通过 LIGHT_OCR_ENTRY 传入，
 *   require(entry) 会从 app.asar.unpacked/node_modules/@arcships/light-ocr/src 出发解析
 *   runtime / model / 平台 native 依赖，开发态与打包态一致。
 */
'use strict'

const readline = require('node:readline')

let engine = null
let engineError = null
/** 引擎起来之前收到的请求先攒着（引擎启动比第一行输入慢，不能直接丢） */
const waiting = []
/** 串行队列。null 表示引擎还没 ready —— 此时进来的请求进 waiting */
let queue = null

/** 统一的失败出口：错误也按一行 JSON 回给主进程，别让它挂在 stderr 里等超时 */
function respond(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function linesOf(result) {
  // 原生层返回的是扁平结构 { lines: [...] }；老一点的版本可能包一层 pages
  if (result && Array.isArray(result.lines)) return result.lines
  const pages = result && Array.isArray(result.pages) ? result.pages : []
  return pages.flatMap((page) => (page && Array.isArray(page.lines) ? page.lines : []))
}

function boxOf(line) {
  const box = line && line.box
  if (Array.isArray(box) && box.length) {
    const xs = box.map((p) => p.x)
    const ys = box.map((p) => p.y)
    return {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs) + 1,
      height: Math.max(...ys) - Math.min(...ys) + 1,
    }
  }
  // 兜底：个别版本给的是矩形
  return line.rect || line.region || null
}

function linesToText(result) {
  const flat = Array.isArray(result && result.lines) ? result.lines : null
  if (flat) return flat.map((line) => (line && typeof line.text === 'string' ? line.text : '')).join('\n')
  const pages = result && Array.isArray(result.pages) ? result.pages : []
  return pages
    .flatMap((page) => (page && Array.isArray(page.lines) ? page.lines : []))
    .map((line) => (line && typeof line.text === 'string' ? line.text : ''))
    .join('\n')
}

function progress(id, payload) {
  respond({ type: 'progress', id, ...payload })
}

async function boot() {
  const entry = process.env.LIGHT_OCR_ENTRY
  const lightOcr = entry ? require(entry) : require('@arcships/light-ocr')
  const provider = process.env.LIGHT_OCR_PROVIDER || 'cpu'
  // provider 走 engine 层（execution.provider）；auto 在 macOS 上会挑 CoreML，
  // 实测比 CPU 慢一倍，所以默认由主进程钉成 cpu
  engine = await lightOcr.createEngine({ execution: { provider } })
  respond({ type: 'ready' })
}

async function handle(message) {
  const id = message && message.id
  if (engineError) return respond({ id, error: engineError })
  if (!engine) return respond({ id, error: '引擎未就绪' })
  if (typeof message.png !== 'string' || !message.png) {
    return respond({ id, error: '缺少图片数据' })
  }
  /*
   * 字段名沿用 png，但内容只要是 PNG 或 JPEG 字节即可（原生层只认这两种）。
   * 渲染层已经统一转成灰度 PNG，这里不做格式校验 —— 让原生层报出准确原因。
   */
  const png = Buffer.from(message.png, 'base64')
  try {
    // 第一步：检测。顺带把框缓存起来，后面按框分区识别时不必再检测一遍
    progress(id, { stage: 'detect', value: 0 })
    const detectStarted = Date.now()
    const detected = await engine.detect(png, {})
    const detectMs = Date.now() - detectStarted
    const boxes = linesOf(detected)
    progress(id, { stage: 'detect', value: 1 })

    if (!boxes.length) return respond({ id, text: '' })

    const imgW = Number(detected.imageWidth) || 0
    const imgH = Number(detected.imageHeight) || 0
    const total = boxes.length

    /*
     * 截图原位流式识别（message.stream === true）：
     * 按检测框纵坐标合并重叠行，切分成互不重叠的横向条带，从上到下逐块识别并即时推送 chunk，
     * 做到真正的「识别出一行/一块，原图就立刻点亮并可复制」。
     */
    if (message.stream && imgW > 0 && imgH > 0) {
      const sorted = boxes
        .map((line) => boxOf(line))
        .filter((b) => b && b.width > 0 && b.height > 0)
        .sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x))

      const rowGroups = []
      for (const b of sorted) {
        const bTop = b.y
        const bBottom = b.y + b.height
        const bLeft = b.x
        const bRight = b.x + b.width
        const last = rowGroups[rowGroups.length - 1]
        if (last && bTop <= last.bottom + 2) {
          last.bottom = Math.max(last.bottom, bBottom)
          last.left = Math.min(last.left, bLeft)
          last.right = Math.max(last.right, bRight)
        } else {
          rowGroups.push({ top: bTop, bottom: bBottom, left: bLeft, right: bRight })
        }
      }

      const batchSize = Math.max(1, Math.min(2, Math.ceil(rowGroups.length / 8)))
      const batches = []
      for (let i = 0; i < rowGroups.length; i += batchSize) {
        batches.push(rowGroups.slice(i, i + batchSize))
      }

      const allLines = []
      for (let i = 0; i < batches.length; i += 1) {
        const batch = batches[i]
        const prevBatch = i > 0 ? batches[i - 1] : null
        const nextBatch = i + 1 < batches.length ? batches[i + 1] : null

        const rawTop = batch[0].top
        const rawBottom = batch[batch.length - 1].bottom
        const minAllowedTop = prevBatch ? Math.ceil((prevBatch[prevBatch.length - 1].bottom + rawTop) / 2) : 0
        const maxAllowedBottom = nextBatch ? Math.floor((rawBottom + nextBatch[0].top) / 2) : imgH

        const y = Math.max(0, Math.min(Math.floor(rawTop), Math.max(minAllowedTop, Math.floor(rawTop) - 4)))
        const bottom = Math.min(imgH, Math.max(Math.ceil(rawBottom), Math.min(maxAllowedBottom, Math.ceil(rawBottom) + 4)))
        const x = Math.max(0, Math.floor(Math.min(...batch.map((g) => g.left))) - 6)
        const right = Math.min(imgW, Math.ceil(Math.max(...batch.map((g) => g.right))) + 6)
        const width = Math.max(1, right - x)
        const height = Math.max(1, bottom - y)

        const region = { x, y, width, height }
        let chunkRes
        try {
          chunkRes = await engine.recognizeEncoded(png, { region })
        } catch {
          continue
        }

        // light-ocr 的 recognizeEncoded({ region }) 返回的 imageWidth/imageHeight 是区域尺寸，
        // 但 lines[].box 已经是整图 pageSpace 坐标，绝不能再叠加 region.x / region.y。
        const chunkLines = linesOf(chunkRes)
          .map((line) => {
            const box = boxOf(line)
            const text = line && typeof line.text === 'string' ? line.text : ''
            if (!text || !box) return null
            return {
              text,
              box: {
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
              },
            }
          })
          .filter(Boolean)

        if (chunkLines.length > 0) {
          allLines.push(...chunkLines)
          respond({
            type: 'chunk',
            id,
            lines: chunkLines,
            imageWidth: imgW,
            imageHeight: imgH,
            progress: (i + 1) / batches.length,
          })
        }
      }

      progress(id, { stage: 'recognize', value: 1, current: total, total })
      return respond({
        id,
        text: allLines.map((item) => item.text).join('\n'),
        lines: allLines,
        imageWidth: imgW,
        imageHeight: imgH,
      })
    }

    const area = Math.max(1, Number(detected.imageWidth) * Number(detected.imageHeight))
    const estimatedMs = Math.min(
      Math.max((area / (2800 * 1800)) * 5600, detectMs * 10, 430),
      30_000,
    )
    const cap = 0.93
    const startedAt = Date.now()
    let shown = 0
    const tick = setInterval(() => {
      const elapsed = Date.now() - startedAt
      const eased = 1 - Math.exp(-elapsed / (estimatedMs * 0.55))
      shown = Math.max(shown, Math.min(cap, eased))
      progress(id, { stage: 'recognize', value: shown, current: Math.round(shown * total), total })
    }, 160)
    try {
      const result = await engine.recognizeEncoded(png, {})
      clearInterval(tick)
      progress(id, { stage: 'recognize', value: 1, current: total, total })
      const lines = linesOf(result)
        .map((line) => ({
          text: line && typeof line.text === 'string' ? line.text : '',
          box: boxOf(line),
        }))
        .filter((item) => item.text && item.box)
      respond({
        id,
        text: linesToText(result),
        lines,
        imageWidth: Number(detected.imageWidth) || 0,
        imageHeight: Number(detected.imageHeight) || 0,
      })
    } catch (error) {
      clearInterval(tick)
      throw error
    }
  } catch (error) {
    respond({ id, error: String((error && error.message) || error) })
  }
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin })
  rl.on('line', (line) => {
    const text = line.trim()
    if (!text) return
    let message
    try {
      message = JSON.parse(text)
    } catch {
      return
    }
    if (!queue) {
      waiting.push(message)
      return
    }
    queue = queue.then(() => handle(message))
  })

  process.on('SIGTERM', () => process.exit(0))
  process.on('SIGINT', () => process.exit(0))

  try {
    await boot()
    // ready 之后才放行：启动期间排进来的请求按序跑，之后的请求接着排队
    queue = Promise.resolve()
    for (const message of waiting.splice(0)) queue = queue.then(() => handle(message))
  } catch (error) {
    engineError = String((error && error.message) || error)
    // 让主进程立刻知道起不来（它会转成 failed 并回退 tesseract）
    process.stderr.write(`${engineError}\n`)
    process.exit(1)
  }
}

void main()
