/*
 * 高画质纯 TypeScript 零依赖 GIF89a 编码器：
 * 1. 6-bit/通道（262,144 色桶）精细直方图 + 混合策略 Median Cut 256 色局部调色板：
 *    - 前 160 色按「像素权重 × 色域跨度」切分，保证主画面与浅灰毛玻璃渐变细腻；
 *    - 后 96 色按「纯色域跨度」切分，保住代码高亮、小字、红绿状态点等小面积高饱和色彩；
 * 2. 感知加权最近色匹配（2R + 4G + 3B）+ 轻度 Floyd-Steinberg 误差扩散抖动：
 *    - 纯色背景误差归零，无任何杂点；渐变、阴影与视频画面平滑过渡，无色带；
 * 3. 标准 GIF89a LZW 变长码压缩 + Netscape 2.0 无限循环。
 */

interface ColorBox {
  buckets: number[]
  count: number
  rMin: number
  rMax: number
  gMin: number
  gMax: number
  bMin: number
  bMax: number
}

class ByteBuffer {
  private buf: Uint8Array
  private pos = 0

  constructor(initialCapacity = 131072) {
    this.buf = new Uint8Array(initialCapacity)
  }

  private ensure(extra: number): void {
    const needed = this.pos + extra
    if (needed <= this.buf.length) return
    let nextCap = this.buf.length * 2
    while (nextCap < needed) nextCap *= 2
    const grown = new Uint8Array(nextCap)
    grown.set(this.buf.subarray(0, this.pos))
    this.buf = grown
  }

  writeByte(b: number): void {
    this.ensure(1)
    this.buf[this.pos++] = b & 0xff
  }

  writeU16(v: number): void {
    this.ensure(2)
    this.buf[this.pos++] = v & 0xff
    this.buf[this.pos++] = (v >> 8) & 0xff
  }

  writeBytes(bytes: ArrayLike<number>): void {
    const len = bytes.length
    this.ensure(len)
    for (let i = 0; i < len; i += 1) {
      this.buf[this.pos++] = bytes[i] & 0xff
    }
  }

  writeAscii(text: string): void {
    this.ensure(text.length)
    for (let i = 0; i < text.length; i += 1) {
      this.buf[this.pos++] = text.charCodeAt(i) & 0xff
    }
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.pos)
  }
}

const HIST_SIZE = 262144 // 64 * 64 * 64 (6-bit per channel)
const LUT_SIZE = 32768 // 32 * 32 * 32 (5-bit nearest-color lazy cache for dithering)
const LZW_HASH_SIZE = 8192

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

function buildBox(buckets: number[], histCount: Uint32Array): ColorBox {
  let count = 0
  let rMin = 63
  let rMax = 0
  let gMin = 63
  let gMax = 0
  let bMin = 63
  let bMax = 0

  for (let i = 0; i < buckets.length; i += 1) {
    const idx = buckets[i]
    count += histCount[idx]
    const r = (idx >> 12) & 63
    const g = (idx >> 6) & 63
    const b = idx & 63
    if (r < rMin) rMin = r
    if (r > rMax) rMax = r
    if (g < gMin) gMin = g
    if (g > gMax) gMax = g
    if (b < bMin) bMin = b
    if (b > bMax) bMax = b
  }

  return { buckets, count, rMin, rMax, gMin, gMax, bMin, bMax }
}

function buildAdaptivePalette(
  rgba: Uint8ClampedArray,
  pixelCount: number,
  histCount: Uint32Array,
  histR: Uint32Array,
  histG: Uint32Array,
  histB: Uint32Array,
): { palette: Uint8Array; colorCount: number } {
  const nonEmpty: number[] = []
  for (let p = 0, o = 0; p < pixelCount; p += 1, o += 4) {
    const r = rgba[o]
    const g = rgba[o + 1]
    const b = rgba[o + 2]
    const bucket = ((r & 0xfc) << 10) | ((g & 0xfc) << 4) | (b >> 2)
    if (histCount[bucket] === 0) nonEmpty.push(bucket)
    histCount[bucket] += 1
    histR[bucket] += r
    histG[bucket] += g
    histB[bucket] += b
  }

  const boxes: ColorBox[] = [buildBox(nonEmpty, histCount)]

  while (boxes.length < 256) {
    // 前 160 色侧重主画面像素权重，后 96 色侧重色域跨度以保护小面积文字/图标/高亮色
    const preferSpanOnly = boxes.length >= 160
    let bestIdx = -1
    let bestScore = 0

    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]
      if (box.buckets.length <= 1) continue
      const rSpan = box.rMax - box.rMin
      const gSpan = box.gMax - box.gMin
      const bSpan = box.bMax - box.bMin
      // 绿色通道人眼最敏感，略微提高权重
      const span = Math.max(rSpan * 10, gSpan * 13, bSpan * 8)
      if (span === 0) continue
      const score = preferSpanOnly ? span * Math.sqrt(box.count) : box.count * span
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    if (bestIdx === -1) break

    const box = boxes[bestIdx]
    const rSpan = (box.rMax - box.rMin) * 10
    const gSpan = (box.gMax - box.gMin) * 13
    const bSpan = (box.bMax - box.bMin) * 8

    if (gSpan >= rSpan && gSpan >= bSpan) {
      box.buckets.sort((a, b) => ((a >> 6) & 63) - ((b >> 6) & 63))
    } else if (rSpan >= bSpan) {
      box.buckets.sort((a, b) => ((a >> 12) & 63) - ((b >> 12) & 63))
    } else {
      box.buckets.sort((a, b) => (a & 63) - (b & 63))
    }

    const half = box.count / 2
    let acc = 0
    let split = 1
    for (let i = 0; i < box.buckets.length - 1; i += 1) {
      acc += histCount[box.buckets[i]]
      split = i + 1
      if (acc >= half) break
    }

    const left = box.buckets.slice(0, split)
    const right = box.buckets.slice(split)
    boxes[bestIdx] = buildBox(left, histCount)
    boxes.push(buildBox(right, histCount))
  }

  const palette = new Uint8Array(256 * 3)
  const colorCount = boxes.length
  for (let i = 0; i < colorCount; i += 1) {
    const box = boxes[i]
    let sumR = 0
    let sumG = 0
    let sumB = 0
    let total = 0
    for (let j = 0; j < box.buckets.length; j += 1) {
      const bucket = box.buckets[j]
      sumR += histR[bucket]
      sumG += histG[bucket]
      sumB += histB[bucket]
      total += histCount[bucket]
    }
    if (total > 0) {
      palette[i * 3] = Math.round(sumR / total)
      palette[i * 3 + 1] = Math.round(sumG / total)
      palette[i * 3 + 2] = Math.round(sumB / total)
    }
  }

  // 只清零本帧用过的桶，避免每次 memset 整个 262,144 数组
  for (let i = 0; i < nonEmpty.length; i += 1) {
    const bucket = nonEmpty[i]
    histCount[bucket] = 0
    histR[bucket] = 0
    histG[bucket] = 0
    histB[bucket] = 0
  }

  return { palette, colorCount }
}

/*
 * 将整帧 RGBA 映射到 256 色调色板索引，结合轻度 Floyd-Steinberg 误差扩散抖动：
 * - 误差低于阈值时不扩散，保持纯色背景与锐利文字边缘干净无噪点；
 * - 渐变/毛玻璃/照片区域按 0.75 强度扩散，消除色带并保持流畅视觉层次。
 */
function mapPixelsWithDithering(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  palette: Uint8Array,
  colorCount: number,
  lutCache: Int16Array,
  errCurR: Float32Array,
  errCurG: Float32Array,
  errCurB: Float32Array,
  errNxtR: Float32Array,
  errNxtG: Float32Array,
  errNxtB: Float32Array,
  indices: Uint8Array,
): void {
  lutCache.fill(-1)
  errCurR.fill(0)
  errCurG.fill(0)
  errCurB.fill(0)

  const findNearest = (r: number, g: number, b: number): number => {
    const key = ((r & 0xf8) << 7) | ((g & 0xf8) << 2) | (b >> 3)
    const cached = lutCache[key]
    if (cached !== -1) return cached

    let bestIdx = 0
    let bestDist = 0x7fffffff
    for (let i = 0, o = 0; i < colorCount; i += 1, o += 3) {
      const dr = r - palette[o]
      const dg = g - palette[o + 1]
      const db = b - palette[o + 2]
      const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3
      if (dist < bestDist) {
        bestDist = dist
        bestIdx = i
        if (dist === 0) break
      }
    }
    lutCache[key] = bestIdx
    return bestIdx
  }

  // 误差扩散系数（0.75 抑制桌面 UI 纯色区抖动噪点，同时充分平滑渐变）
  const k7 = (7 / 16) * 0.75
  const k3 = (3 / 16) * 0.75
  const k5 = (5 / 16) * 0.75
  const k1 = (1 / 16) * 0.75

  let curR = errCurR
  let curG = errCurG
  let curB = errCurB
  let nxtR = errNxtR
  let nxtG = errNxtG
  let nxtB = errNxtB

  for (let y = 0; y < height; y += 1) {
    nxtR.fill(0)
    nxtG.fill(0)
    nxtB.fill(0)

    const rowOffset = y * width
    for (let x = 0; x < width; x += 1) {
      const p = rowOffset + x
      const o = p * 4
      const r = clampByte(Math.round(rgba[o] + curR[x]))
      const g = clampByte(Math.round(rgba[o + 1] + curG[x]))
      const b = clampByte(Math.round(rgba[o + 2] + curB[x]))

      const idx = findNearest(r, g, b)
      indices[p] = idx

      const po = idx * 3
      const er = r - palette[po]
      const eg = g - palette[po + 1]
      const eb = b - palette[po + 2]

      // 极小误差直接截断，保证大面积纯白/纯黑/浅灰界面零噪点
      if (Math.abs(er) + Math.abs(eg) + Math.abs(eb) <= 4) continue

      if (x + 1 < width) {
        curR[x + 1] += er * k7
        curG[x + 1] += eg * k7
        curB[x + 1] += eb * k7
      }
      if (y + 1 < height) {
        if (x > 0) {
          nxtR[x - 1] += er * k3
          nxtG[x - 1] += eg * k3
          nxtB[x - 1] += eb * k3
        }
        nxtR[x] += er * k5
        nxtG[x] += eg * k5
        nxtB[x] += eb * k5
        if (x + 1 < width) {
          nxtR[x + 1] += er * k1
          nxtG[x + 1] += eg * k1
          nxtB[x + 1] += eb * k1
        }
      }
    }

    const tmpR = curR
    curR = nxtR
    nxtR = tmpR
    const tmpG = curG
    curG = nxtG
    nxtG = tmpG
    const tmpB = curB
    curB = nxtB
    nxtB = tmpB
  }
}

/*
 * 标准 GIF LZW 变长码压缩（minCodeSize = 8）：
 * 严格遵循「先输出当前码，再按解码器同步时机递增 codeSize；码表满 4096 发 ClearCode 重置」规范。
 */
function encodeLzw(
  out: ByteBuffer,
  indices: Uint8Array,
  hashKeys: Int32Array,
  hashVals: Int16Array,
): void {
  const minCodeSize = 8
  const clearCode = 1 << minCodeSize // 256
  const eoiCode = clearCode + 1 // 257

  out.writeByte(minCodeSize)

  const block = new Uint8Array(255)
  let blockLen = 0
  let bitBuf = 0
  let bitCount = 0

  const flushSubBlock = () => {
    if (blockLen === 0) return
    out.writeByte(blockLen)
    out.writeBytes(block.subarray(0, blockLen))
    blockLen = 0
  }

  const emitCode = (code: number, size: number) => {
    bitBuf |= code << bitCount
    bitCount += size
    while (bitCount >= 8) {
      block[blockLen++] = bitBuf & 0xff
      bitBuf >>= 8
      bitCount -= 8
      if (blockLen === 255) flushSubBlock()
    }
  }

  let codeSize = minCodeSize + 1 // 9
  let nextCode = eoiCode + 1 // 258
  hashKeys.fill(-1)

  emitCode(clearCode, codeSize)

  if (indices.length === 0) {
    emitCode(eoiCode, codeSize)
  } else {
    let prefix = indices[0]
    const mask = LZW_HASH_SIZE - 1

    for (let i = 1; i < indices.length; i += 1) {
      const k = indices[i]
      const key = (prefix << 8) | k
      let slot = ((prefix << 5) ^ k) & mask
      let found = -1

      while (true) {
        const stored = hashKeys[slot]
        if (stored === -1) break
        if (stored === key) {
          found = hashVals[slot]
          break
        }
        slot = (slot + 1) & mask
      }

      if (found !== -1) {
        prefix = found
      } else {
        emitCode(prefix, codeSize)
        if (nextCode < 4096) {
          if (nextCode === (1 << codeSize) && codeSize < 12) {
            codeSize += 1
          }
          hashKeys[slot] = key
          hashVals[slot] = nextCode
          nextCode += 1
        } else {
          emitCode(clearCode, codeSize)
          hashKeys.fill(-1)
          codeSize = minCodeSize + 1
          nextCode = eoiCode + 1
        }
        prefix = k
      }
    }

    emitCode(prefix, codeSize)
    emitCode(eoiCode, codeSize)
  }

  if (bitCount > 0) {
    block[blockLen++] = bitBuf & 0xff
  }
  flushSubBlock()
  out.writeByte(0) // Block Terminator
}

export class GifEncoder {
  private readonly width: number
  private readonly height: number
  private readonly out: ByteBuffer
  private readonly histCount = new Uint32Array(HIST_SIZE)
  private readonly histR = new Uint32Array(HIST_SIZE)
  private readonly histG = new Uint32Array(HIST_SIZE)
  private readonly histB = new Uint32Array(HIST_SIZE)
  private readonly lutCache = new Int16Array(LUT_SIZE)
  private readonly errCurR: Float32Array
  private readonly errCurG: Float32Array
  private readonly errCurB: Float32Array
  private readonly errNxtR: Float32Array
  private readonly errNxtG: Float32Array
  private readonly errNxtB: Float32Array
  private readonly indices: Uint8Array
  private readonly hashKeys = new Int32Array(LZW_HASH_SIZE)
  private readonly hashVals = new Int16Array(LZW_HASH_SIZE)
  private finished = false

  constructor(width: number, height: number) {
    this.width = Math.max(1, Math.round(width))
    this.height = Math.max(1, Math.round(height))
    this.indices = new Uint8Array(this.width * this.height)
    this.errCurR = new Float32Array(this.width)
    this.errCurG = new Float32Array(this.width)
    this.errCurB = new Float32Array(this.width)
    this.errNxtR = new Float32Array(this.width)
    this.errNxtG = new Float32Array(this.width)
    this.errNxtB = new Float32Array(this.width)
    this.out = new ByteBuffer(Math.max(131072, this.width * this.height))
    this.writeHeader()
  }

  private writeHeader(): void {
    this.out.writeAscii('GIF89a')
    this.out.writeU16(this.width)
    this.out.writeU16(this.height)
    this.out.writeByte(0x70) // 无全局调色板，8-bit 色彩分辨率
    this.out.writeByte(0)
    this.out.writeByte(0)

    // Netscape 2.0 应用程序扩展块：无限循环播放
    this.out.writeByte(0x21)
    this.out.writeByte(0xff)
    this.out.writeByte(11)
    this.out.writeAscii('NETSCAPE2.0')
    this.out.writeByte(3)
    this.out.writeByte(1)
    this.out.writeU16(0)
    this.out.writeByte(0)
  }

  addFrame(rgba: Uint8ClampedArray, delayMs: number): void {
    if (this.finished) return
    const pixelCount = this.width * this.height
    const { palette, colorCount } = buildAdaptivePalette(
      rgba,
      pixelCount,
      this.histCount,
      this.histR,
      this.histG,
      this.histB,
    )

    mapPixelsWithDithering(
      rgba,
      this.width,
      this.height,
      palette,
      colorCount,
      this.lutCache,
      this.errCurR,
      this.errCurG,
      this.errCurB,
      this.errNxtR,
      this.errNxtG,
      this.errNxtB,
      this.indices,
    )

    const delayCentiseconds = Math.max(2, Math.min(65535, Math.round(delayMs / 10)))
    this.out.writeByte(0x21)
    this.out.writeByte(0xf9)
    this.out.writeByte(4)
    this.out.writeByte(0x04) // Disposal = 1 (Do not dispose)
    this.out.writeU16(delayCentiseconds)
    this.out.writeByte(0)
    this.out.writeByte(0)

    // Image Descriptor（启用 256 色局部调色板：packed = 0x87）
    this.out.writeByte(0x2c)
    this.out.writeU16(0)
    this.out.writeU16(0)
    this.out.writeU16(this.width)
    this.out.writeU16(this.height)
    this.out.writeByte(0x87)

    this.out.writeBytes(palette)
    encodeLzw(this.out, this.indices, this.hashKeys, this.hashVals)
  }

  finish(): Uint8Array {
    if (!this.finished) {
      this.finished = true
      this.out.writeByte(0x3b)
    }
    return this.out.toUint8Array()
  }
}
