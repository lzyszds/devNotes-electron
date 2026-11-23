import { platform } from '../../platform'
/*
 * 第二批应用工具：局域网互传、WebSocket 探测、JSON 工具箱、电脑套件
 * （内存释放 / 进程内存 / 网速 / 网络探测 / 端口占用）。
 *
 * 破坏性动作（释放内存、杀端口）要求 args.confirm === true，避免模型误触。
 */

import type { AiAppToolDefinition } from './types'
import { asBool, asNumber, asString, failResult, formatBytes, okResult } from './helpers'
import {
  useCalendarStore,
  type TimedTaskAction,
  type TimedTaskItem,
  type TimedTaskNotifyMode,
} from '../../store/calendarStore'
import { useMarketBoardStore, type MarketAlert } from '../../store/marketBoardStore'
import { collectMarketDigest } from '../marketDigest'
import { runTimedTaskNow } from '../../hooks/useAppReminderRunner'

/* ---------------- 局域网互传 ---------------- */

const lanTransfer: AiAppToolDefinition = {
  name: 'lan_transfer',
  label: '局域网互传',
  description:
    '管理局域网中转台：查看状态、启动/停止、把文字放入发件箱供手机取、查看收件箱摘要。仅桌面版。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['status', 'start', 'stop', 'share_text', 'inbox'],
        description: 'status=状态；start=启动；stop=停止；share_text=发文字；inbox=收件摘要',
      },
      text: { type: 'string', description: 'action=share_text 时要发给手机的文字' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  async execute(args) {
    const api = platform.native
    if (!api?.lanStatus) return failResult('局域网互传仅桌面版可用')
    const action = asString(args.action) || 'status'
    try {
      if (action === 'status') {
        const status = await api.lanStatus()
        const inbox = (await api.lanInboxList?.()) ?? []
        const outbox = (await api.lanOutboxList?.()) ?? []
        return okResult(
          {
            ok: true,
            running: status.running,
            url: status.url,
            inboxCount: inbox.length,
            outboxCount: outbox.length,
          },
          status.running
            ? `运行中${status.url ? ` · ${status.url}` : ''}`
            : '未启动',
        )
      }
      if (action === 'start') {
        if (!api.lanStart) return failResult('当前环境不支持启动互传')
        const status = await api.lanStart()
        if (!status.running) return failResult('启动失败')
        return okResult(
          { ok: true, running: true, url: status.url },
          status.url ? `已启动 · ${status.url}` : '已启动（暂无局域网地址）',
        )
      }
      if (action === 'stop') {
        if (!api.lanStop) return failResult('当前环境不支持停止互传')
        const status = await api.lanStop()
        return okResult({ ok: true, running: status.running }, '已停止')
      }
      if (action === 'share_text') {
        const text = asString(args.text)
        if (!text) return failResult('缺少要分享的文字')
        if (!api.lanOutboxAddText) return failResult('当前环境不支持发件')
        /* 未启动时先拉起，否则手机扫不到 */
        const cur = await api.lanStatus()
        if (!cur.running && api.lanStart) await api.lanStart()
        const outbox = await api.lanOutboxAddText(text)
        const status = await api.lanStatus()
        const short = text.length > 40 ? `${text.slice(0, 40)}…` : text
        return okResult(
          {
            ok: true,
            running: status.running,
            url: status.url,
            outboxCount: outbox.length,
            sharedPreview: short,
          },
          `已放入发件箱「${short}」${status.url ? ` · ${status.url}` : ''}`,
        )
      }
      if (action === 'inbox') {
        const list = (await api.lanInboxList?.()) ?? []
        const items = list.slice(0, 20).map((e) =>
          e.kind === 'text'
            ? {
                kind: 'text' as const,
                id: e.id,
                preview: e.text.length > 80 ? `${e.text.slice(0, 80)}…` : e.text,
                receivedAt: e.receivedAt,
              }
            : {
                kind: 'file' as const,
                id: e.id,
                name: e.name,
                size: e.size,
                mime: e.mime,
                receivedAt: e.receivedAt,
              },
        )
        return okResult(
          { ok: true, count: list.length, items },
          list.length ? `收件箱 ${list.length} 条` : '收件箱为空',
        )
      }
      return failResult(`未知 action：${action}`)
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '局域网互传操作失败')
    }
  },
}

/* ---------------- WebSocket 一次性探测 ---------------- */

const websocketTest: AiAppToolDefinition = {
  name: 'websocket_test',
  label: 'WebSocket 测试',
  description:
    '对 ws/wss 地址做一次短连接探测：连接、可选发送一条消息、收集若干回包后断开。适合连通性检查，不是长驻会话。',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'WebSocket 地址，如 wss://echo.websocket.events' },
      message: { type: 'string', description: '连接成功后发送的文本；省略则只测连通' },
      waitMs: {
        type: 'number',
        description: '连接后等待回包的毫秒数，默认 2500，上限 10000',
      },
    },
    required: ['url'],
    additionalProperties: false,
  },
  async execute(args) {
    const url = asString(args.url)
    if (!url) return failResult('缺少 WebSocket 地址')
    if (!/^wss?:\/\//i.test(url)) return failResult('地址必须以 ws:// 或 wss:// 开头')
    const message = asString(args.message)
    const waitMs = Math.min(10000, Math.max(500, Math.round(asNumber(args.waitMs) ?? 2500)))

    return new Promise((resolve) => {
      const started = performance.now()
      let opened = false
      let sent = false
      const received: string[] = []
      let settled = false
      let socket: WebSocket

      const finish = (result: ReturnType<typeof okResult> | ReturnType<typeof failResult>) => {
        if (settled) return
        settled = true
        try {
          socket.close()
        } catch {
          /* ignore */
        }
        resolve(result)
      }

      try {
        socket = new WebSocket(url)
      } catch (err) {
        resolve(failResult(err instanceof Error ? err.message : '无法创建 WebSocket'))
        return
      }

      const timer = window.setTimeout(() => {
        if (!opened) {
          finish(failResult(`连接超时（${waitMs}ms）`))
          return
        }
        finish(
          okResult(
            {
              ok: true,
              url,
              opened: true,
              sent,
              elapsedMs: Math.round(performance.now() - started),
              received: received.slice(0, 10),
              receivedCount: received.length,
            },
            opened
              ? `已连通 · 收到 ${received.length} 条`
              : '未连通',
          ),
        )
      }, waitMs)

      socket.onopen = () => {
        opened = true
        if (message) {
          try {
            socket.send(message)
            sent = true
          } catch (err) {
            window.clearTimeout(timer)
            finish(failResult(err instanceof Error ? err.message : '发送失败'))
          }
        }
      }
      socket.onmessage = (ev) => {
        const text =
          typeof ev.data === 'string'
            ? ev.data
            : ev.data instanceof ArrayBuffer
              ? `[binary ${ev.data.byteLength}B]`
              : '[binary]'
        received.push(text.length > 500 ? `${text.slice(0, 500)}…` : text)
        /* 发了消息且已有回包：可以提前结束，不必干等到 waitMs */
        if (sent && received.length >= 1) {
          window.clearTimeout(timer)
          finish(
            okResult(
              {
                ok: true,
                url,
                opened: true,
                sent,
                elapsedMs: Math.round(performance.now() - started),
                received: received.slice(0, 10),
                receivedCount: received.length,
              },
              `已连通并收到回包 · ${Math.round(performance.now() - started)}ms`,
            ),
          )
        }
      }
      socket.onerror = () => {
        window.clearTimeout(timer)
        finish(failResult(opened ? '连接过程中出错' : `无法连接到 ${url}`))
      }
      socket.onclose = (ev) => {
        if (settled) return
        window.clearTimeout(timer)
        if (!opened) {
          finish(failResult(`连接关闭：code=${ev.code}`))
          return
        }
        finish(
          okResult(
            {
              ok: true,
              url,
              opened: true,
              sent,
              closed: true,
              closeCode: ev.code,
              elapsedMs: Math.round(performance.now() - started),
              received: received.slice(0, 10),
              receivedCount: received.length,
            },
            `连接已关闭 · 收到 ${received.length} 条`,
          ),
        )
      }
    })
  },
}

/* ---------------- JSON 工具箱 ---------------- */

function sortObjectKeys(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(sortObjectKeys)
  if (obj && typeof obj === 'object') {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(obj as object).sort()) {
      result[key] = sortObjectKeys((obj as Record<string, unknown>)[key])
    }
    return result
  }
  return obj
}

type DiffEntry = { kind: 'added' | 'removed' | 'changed'; path: string; left?: unknown; right?: unknown }

function diffJson(left: unknown, right: unknown, path = '$', out: DiffEntry[] = [], limit = 80): DiffEntry[] {
  if (out.length >= limit) return out
  const sameType = typeof left === typeof right
  if (left === null || right === null || !sameType || typeof left !== 'object') {
    const l = JSON.stringify(left)
    const r = JSON.stringify(right)
    if (l !== r) out.push({ kind: 'changed', path, left, right })
    return out
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    const max = Math.max(left.length, right.length)
    for (let i = 0; i < max && out.length < limit; i++) {
      if (i >= left.length) out.push({ kind: 'added', path: `${path}[${i}]`, right: right[i] })
      else if (i >= right.length) out.push({ kind: 'removed', path: `${path}[${i}]`, left: left[i] })
      else diffJson(left[i], right[i], `${path}[${i}]`, out, limit)
    }
    return out
  }
  if (Array.isArray(left) !== Array.isArray(right)) {
    out.push({ kind: 'changed', path, left, right })
    return out
  }
  const lk = Object.keys(left as object)
  const rk = Object.keys(right as object)
  const all = new Set([...lk, ...rk])
  for (const key of all) {
    if (out.length >= limit) break
    const child = `${path}.${key}`
    const hasL = Object.prototype.hasOwnProperty.call(left, key)
    const hasR = Object.prototype.hasOwnProperty.call(right, key)
    if (!hasL) out.push({ kind: 'added', path: child, right: (right as Record<string, unknown>)[key] })
    else if (!hasR) out.push({ kind: 'removed', path: child, left: (left as Record<string, unknown>)[key] })
    else diffJson((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key], child, out, limit)
  }
  return out
}

const jsonToolbox: AiAppToolDefinition = {
  name: 'json_toolbox',
  label: 'JSON 工具箱',
  description:
    '本地处理 JSON：validate 校验、format 美化、compress 压缩、sort 键排序、diff 双份比对。不访问网络。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['validate', 'format', 'compress', 'sort', 'diff'],
        description: '要执行的操作',
      },
      json: { type: 'string', description: '主 JSON 文本（validate/format/compress/sort）' },
      left: { type: 'string', description: 'diff 左侧 JSON' },
      right: { type: 'string', description: 'diff 右侧 JSON' },
    },
    required: ['action'],
    additionalProperties: false,
  },
  async execute(args) {
    const action = asString(args.action)
    try {
      if (action === 'diff') {
        const leftRaw = asString(args.left)
        const rightRaw = asString(args.right)
        if (!leftRaw || !rightRaw) return failResult('diff 需要 left 与 right')
        const left = JSON.parse(leftRaw)
        const right = JSON.parse(rightRaw)
        const entries = diffJson(left, right)
        const summary =
          entries.length === 0
            ? '两侧完全一致'
            : `差异 ${entries.length} 处（${entries.filter((e) => e.kind === 'added').length}+ / ${entries.filter((e) => e.kind === 'removed').length}- / ${entries.filter((e) => e.kind === 'changed').length}~）`
        return okResult(
          {
            ok: true,
            same: entries.length === 0,
            diffCount: entries.length,
            entries: entries.slice(0, 60).map((e) => ({
              kind: e.kind,
              path: e.path,
              left: e.left === undefined ? undefined : previewJsonValue(e.left),
              right: e.right === undefined ? undefined : previewJsonValue(e.right),
            })),
          },
          summary,
        )
      }

      const raw = asString(args.json)
      if (!raw) return failResult('缺少 json 文本')
      const parsed = JSON.parse(raw)

      if (action === 'validate') {
        return okResult(
          {
            ok: true,
            valid: true,
            type: Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed,
            bytes: raw.length,
          },
          `合法 JSON · ${raw.length} 字符`,
        )
      }
      if (action === 'format') {
        const out = JSON.stringify(parsed, null, 2)
        return okResult(
          { ok: true, action, result: truncateForModel(out), chars: out.length },
          `已美化 · ${out.length} 字符`,
        )
      }
      if (action === 'compress') {
        const out = JSON.stringify(parsed)
        return okResult(
          { ok: true, action, result: truncateForModel(out), chars: out.length },
          `已压缩 · ${out.length} 字符`,
        )
      }
      if (action === 'sort') {
        const out = JSON.stringify(sortObjectKeys(parsed), null, 2)
        return okResult(
          { ok: true, action, result: truncateForModel(out), chars: out.length },
          `已按键排序 · ${out.length} 字符`,
        )
      }
      return failResult(`未知 action：${action}`)
    } catch (err) {
      return failResult(err instanceof Error ? err.message : 'JSON 处理失败')
    }
  },
}

function previewJsonValue(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v
  const s = JSON.stringify(v)
  return s.length > 120 ? `${s.slice(0, 120)}…` : JSON.parse(s)
}

function truncateForModel(text: string, max = 12000): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n…(已截断，共 ${text.length} 字符)`
}

/* ---------------- 一键释放内存 ---------------- */

const memoryRelease: AiAppToolDefinition = {
  name: 'memory_release',
  label: '一键释放内存',
  description:
    '调用系统可回收内存清理（macOS purge）。需要 confirm=true。可能弹出管理员密码框；用户取消不算失败也可说明。仅桌面版。',
  parameters: {
    type: 'object',
    properties: {
      confirm: {
        type: 'boolean',
        description: '必须为 true 才会执行，防止误触',
      },
    },
    required: ['confirm'],
    additionalProperties: false,
  },
  async execute(args) {
    if (!asBool(args.confirm)) {
      return failResult('释放内存需要 confirm=true；请向用户确认后再调用')
    }
    const api = platform.native
    if (!api?.memoryRelease) return failResult('一键释放内存仅桌面版 / macOS 可用')
    try {
      const result = await api.memoryRelease()
      if (result.cancelled) {
        return okResult(
          { ok: true, cancelled: true, message: result.message },
          '用户取消了管理员授权',
        )
      }
      if (!result.ok) return failResult(result.message || '释放失败')
      return okResult({ ok: true, message: result.message }, result.message || '已释放可回收内存')
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '释放内存异常')
    }
  },
}

/* ---------------- 应用内存占用分析 ---------------- */

const analyzeMemory: AiAppToolDefinition = {
  name: 'analyze_memory',
  label: '应用内存分析',
  description:
    '读取本机内存概况与进程占用排行（RSS）。可按名称过滤。仅桌面版。',
  parameters: {
    type: 'object',
    properties: {
      limit: { type: 'number', description: '返回前 N 个进程，默认 15，最大 40' },
      query: { type: 'string', description: '按进程显示名过滤（子串，不区分大小写）' },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const api = platform.native
    if (!api?.systemInfo) return failResult('系统内存分析仅桌面版可用')
    const limit = Math.min(40, Math.max(1, Math.round(asNumber(args.limit) ?? 15)))
    const query = asString(args.query).toLowerCase()
    try {
      const [info, liveProcs, legacy] = await Promise.all([
        api.systemInfo(),
        api.systemLiveProcesses?.() ?? Promise.resolve(null),
        api.systemProcessList?.() ?? Promise.resolve([]),
      ])
      const procs = (liveProcs && liveProcs.length ? liveProcs : legacy || [])
        .map((p) => ({
          name: 'displayName' in p ? p.displayName : (p as { name?: string }).name || '',
          rssBytes: p.rssBytes,
          memPercent: p.memPercent,
          cpu: 'cpu' in p ? p.cpu : undefined,
          category: 'category' in p ? p.category : undefined,
          pids: p.pids,
          isCurrentApp: p.isCurrentApp,
        }))
        .filter((p) => (query ? p.name.toLowerCase().includes(query) : true))
        .sort((a, b) => b.rssBytes - a.rssBytes)
        .slice(0, limit)

      const top = procs[0]
      return okResult(
        {
          ok: true,
          platform: info.platformName,
          memory: {
            total: formatBytes(info.totalMemBytes),
            used: formatBytes(info.usedMemBytes),
            available: formatBytes(info.availableMemBytes),
            usagePercent: info.memUsagePercent,
            pressure: info.memoryPressureLevel,
            releaseSupported: Boolean(info.memoryReleaseSupported),
          },
          processes: procs.map((p) => ({
            name: p.name,
            rss: formatBytes(p.rssBytes),
            rssBytes: p.rssBytes,
            memPercent: Math.round(p.memPercent * 10) / 10,
            cpu: p.cpu != null ? Math.round(p.cpu * 10) / 10 : undefined,
            category: p.category,
            pidCount: p.pids.length,
            isCurrentApp: p.isCurrentApp,
          })),
        },
        `内存 ${info.memUsagePercent.toFixed(0)}% · 可用 ${formatBytes(info.availableMemBytes)}` +
          (top ? ` · 最大户 ${top.name} ${formatBytes(top.rssBytes)}` : ''),
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '内存分析失败')
    }
  },
}

/* ---------------- 网速测试 ---------------- */

const speedTest: AiAppToolDefinition = {
  name: 'speed_test',
  label: '网速测试',
  description:
    '运行 Ookla Speedtest®（桌面版），返回延迟、抖动、下载/上传 Mbps。通常需要 20–60 秒，请耐心等待结果。',
  parameters: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
  async execute() {
    const api = platform.native
    const start = api?.speedtestStart
    const onEvent = api?.onSpeedtestEvent
    if (!start || !onEvent) {
      return failResult('网速测试仅桌面版可用')
    }
    return new Promise((resolve) => {
      let runId: number | null = null
      let unsub: (() => void) | undefined
      let settled = false
      const watchdog = window.setTimeout(() => {
        finish(failResult('测速超时（120s），请稍后在「网络测速」页重试'))
      }, 120000)

      const finish = (result: ReturnType<typeof okResult> | ReturnType<typeof failResult>) => {
        if (settled) return
        settled = true
        window.clearTimeout(watchdog)
        unsub?.()
        if (runId != null) void api?.speedtestStop?.(runId)
        resolve(result)
      }

      unsub = onEvent((event) => {
        if (runId != null && event.id !== runId) return
        if (event.kind === 'result') {
          finish(
            okResult(
              {
                ok: true,
                downloadMbps: event.downloadMbps,
                uploadMbps: event.uploadMbps,
                pingMs: event.pingMs,
                jitterMs: event.jitterMs,
                packetLoss: event.packetLoss,
                isp: event.isp,
                server: event.serverName,
                location: event.serverLocation,
                resultUrl: event.resultUrl,
              },
              `↓ ${event.downloadMbps.toFixed(1)} Mbps · ↑ ${event.uploadMbps.toFixed(1)} Mbps · ${event.pingMs.toFixed(0)} ms`,
            ),
          )
        } else if (event.kind === 'error') {
          finish(failResult(event.message || '测速失败'))
        }
      })

      void start()
        .then(({ id }) => {
          runId = id
        })
        .catch((err) => {
          finish(failResult(err instanceof Error ? err.message : '无法启动测速'))
        })
    })
  },
}

/* ---------------- 网络探测 ---------------- */

const netProbe: AiAppToolDefinition = {
  name: 'net_probe',
  label: '网络探测',
  description:
    '网络连通性探测：mode=ping（ICMP）、tcp（端口）、http（HTTPS 首字节）。仅桌面版。',
  parameters: {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        enum: ['ping', 'tcp', 'http'],
        description: '探测模式',
      },
      host: { type: 'string', description: 'ping/tcp 的主机名或 IP' },
      port: { type: 'number', description: 'tcp 端口，默认 443' },
      url: { type: 'string', description: 'http 模式的完整 URL' },
      count: { type: 'number', description: 'ping 次数，默认 4，最大 10' },
    },
    required: ['mode'],
    additionalProperties: false,
  },
  async execute(args) {
    const api = platform.native
    const mode = asString(args.mode)
    try {
      if (mode === 'tcp') {
        if (!api?.netTcpProbe) return failResult('TCP 探测仅桌面版可用')
        const host = asString(args.host)
        if (!host) return failResult('缺少 host')
        const port = Math.min(65535, Math.max(1, Math.round(asNumber(args.port) ?? 443)))
        const res = await api.netTcpProbe({ host, port, timeoutMs: 5000 })
        if (!res.ok) return failResult(res.error || `${host}:${port} 不通`)
        return okResult(
          { ok: true, mode: 'tcp', host, port, ms: res.ms },
          `TCP ${host}:${port} 通 · ${res.ms ?? '—'}ms`,
        )
      }
      if (mode === 'http') {
        if (!api?.netHttpProbe) return failResult('HTTP 探测仅桌面版可用')
        let url = asString(args.url) || asString(args.host)
        if (!url) return failResult('缺少 url')
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`
        const res = await api.netHttpProbe({ url, timeoutMs: 8000 })
        if (!res.ok) return failResult(res.error || `HTTP 探测失败：${url}`)
        return okResult(
          {
            ok: true,
            mode: 'http',
            url,
            status: res.status,
            dnsMs: res.dnsMs,
            ttfbMs: res.ttfbMs,
            server: res.server,
          },
          `HTTP ${res.status} · TTFB ${res.ttfbMs ?? '—'}ms`,
        )
      }
      if (mode === 'ping') {
        const pingStart = api?.netPingStart
        const onPing = api?.onNetPingEvent
        if (!pingStart || !onPing) return failResult('Ping 仅桌面版可用')
        const host = asString(args.host)
        if (!host) return failResult('缺少 host')
        const count = Math.min(10, Math.max(1, Math.round(asNumber(args.count) ?? 4)))
        return await new Promise((resolve) => {
          let id: number | null = null
          const replies: { seq: number; ms: number; ttl: number | null }[] = []
          let timeouts = 0
          let unsub: (() => void) | undefined
          let settled = false
          const watchdog = window.setTimeout(() => {
            finish(failResult('Ping 超时'))
          }, count * 3000 + 5000)

          const finish = (result: ReturnType<typeof okResult> | ReturnType<typeof failResult>) => {
            if (settled) return
            settled = true
            window.clearTimeout(watchdog)
            unsub?.()
            if (id != null) void api?.netPingStop?.(id)
            resolve(result)
          }

          unsub = onPing((event) => {
            if (id != null && event.id !== id) return
            if (event.kind === 'reply') replies.push({ seq: event.seq, ms: event.ms, ttl: event.ttl })
            if (event.kind === 'timeout') timeouts += 1
            if (event.kind === 'error') finish(failResult(event.message))
            if (event.kind === 'done') {
              const msList = replies.map((r) => r.ms)
              const avg = msList.length
                ? Math.round((msList.reduce((a, b) => a + b, 0) / msList.length) * 10) / 10
                : null
              const loss = count ? Math.round((timeouts / count) * 100) : 0
              if (!replies.length) {
                finish(failResult(`${host} 无回应（可能禁 ping）· 可改用 tcp/http`))
                return
              }
              finish(
                okResult(
                  {
                    ok: true,
                    mode: 'ping',
                    host,
                    count,
                    replies: replies.length,
                    timeouts,
                    lossPercent: loss,
                    avgMs: avg,
                    minMs: msList.length ? Math.min(...msList) : null,
                    maxMs: msList.length ? Math.max(...msList) : null,
                  },
                  `${host} avg ${avg}ms · 丢包 ${loss}%`,
                ),
              )
            }
          })

          void pingStart({
            host,
            count,
            intervalSec: 0.6,
            timeoutSec: 2,
            size: 56,
          })
            .then((started) => {
              id = started.id
            })
            .catch((err) => {
              finish(failResult(err instanceof Error ? err.message : '无法启动 ping'))
            })
        })
      }
      return failResult(`未知 mode：${mode}`)
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '网络探测失败')
    }
  },
}

/* ---------------- 端口占用 ---------------- */

const portsInspect: AiAppToolDefinition = {
  name: 'ports_inspect',
  label: '端口占用',
  description:
    '查询端口谁在占用；可选 kill（需 confirm=true + pid）。不传 ports 时扫描常见开发端口。仅桌面版。',
  parameters: {
    type: 'object',
    properties: {
      ports: {
        type: 'array',
        items: { type: 'number' },
        description: '要检查的端口列表，如 [3000, 5173]',
      },
      killPid: {
        type: 'number',
        description: '要结束的进程 PID；必须同时传 confirm=true',
      },
      confirm: {
        type: 'boolean',
        description: '结束进程时必须为 true',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const api = platform.native
    if (!api?.portsInspect) return failResult('端口排查仅桌面版可用')

    const killPid = asNumber(args.killPid)
    if (killPid != null) {
      if (!asBool(args.confirm)) {
        return failResult('结束进程需要 confirm=true；请向用户确认后再调用')
      }
      if (!api.portsKill) return failResult('当前环境不支持结束进程')
      try {
        const res = await api.portsKill(Math.round(killPid))
        if (!res.ok) return failResult(res.error || `无法结束 PID ${killPid}`)
        return okResult({ ok: true, killedPid: res.pid }, `已结束 PID ${res.pid}`)
      } catch (err) {
        return failResult(err instanceof Error ? err.message : '结束进程失败')
      }
    }

    try {
      let ports: number[] = []
      if (Array.isArray(args.ports) && args.ports.length) {
        ports = args.ports
          .map((p) => asNumber(p))
          .filter((n): n is number => n != null)
          .map((n) => Math.round(n))
          .filter((n) => n > 0 && n <= 65535)
      } else {
        ports = (await api.portsCommon?.()) ?? [3000, 3001, 5173, 5174, 8000, 8080]
      }
      if (!ports.length) return failResult('没有要扫描的端口')
      const list = await api.portsInspect(ports)
      const occupied = list.filter((r) => r.listeners?.length)
      const rows = list.map((r) => ({
        port: r.port,
        error: r.error,
        listeners: (r.listeners || []).map((l) => ({
          pid: l.pid,
          processName: l.processName,
          address: l.address,
          self: l.self,
        })),
      }))
      const head = occupied
        .slice(0, 3)
        .map((r) => `${r.port}→${r.listeners[0]?.processName || '?'}`)
        .join(' · ')
      return okResult(
        { ok: true, scanned: ports.length, occupied: occupied.length, ports: rows },
        occupied.length ? `占用 ${occupied.length} 个：${head}` : `已扫 ${ports.length} 端口，均空闲`,
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '端口扫描失败')
    }
  },
}

/* ---------------- 定时任务（含行情巡检） ---------------- */

function asNotifyMode(v: unknown): TimedTaskNotifyMode {
  const s = asString(v)
  return s === 'system' || s === 'in-app' ? s : 'both'
}

function summarizeTask(t: TimedTaskItem): Record<string, unknown> {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    mode: t.mode,
    action: t.action || 'remind',
    intervalMinutes: t.mode === 'interval' ? t.intervalMinutes : undefined,
    dailyTime: t.mode === 'daily-time' ? t.dailyTime : undefined,
    workdaysOnly: t.workdaysOnly,
    notifyMode: t.notifyMode || 'both',
    enabled: t.enabled,
    digestChangeThreshold: t.digestChangeThreshold,
    digestIncludeNews: t.digestIncludeNews,
    lastFiredAt: t.lastFiredAt,
    nextFireAt: t.nextFireAt,
  }
}

const manageTimedTasks: AiAppToolDefinition = {
  name: 'manage_timed_tasks',
  label: '定时任务',
  description:
    '管理日历定时任务：list / create / update / delete / toggle / run_now。' +
    'action=market_digest 时会定时采集自选行情与资讯，发现显著波动再桌面通知（不会自动下单）。' +
    'notifyMode 控制通知出口：both=应用内+系统通知（默认）/ system=仅系统通知 / in-app=仅应用内。' +
    '帮用户配置「每日/每隔 N 分钟行情巡检」时用这个。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'create', 'update', 'delete', 'toggle', 'run_now'],
        description: '要执行的操作',
      },
      id: { type: 'string', description: 'update / delete / toggle / run_now 需要的任务 id' },
      title: { type: 'string', description: '任务标题' },
      description: { type: 'string', description: '说明文案' },
      mode: {
        type: 'string',
        enum: ['interval', 'daily-time'],
        description: 'interval=按分钟循环；daily-time=每天固定时刻',
      },
      taskAction: {
        type: 'string',
        enum: ['remind', 'market_digest'],
        description: 'remind=普通提醒；market_digest=行情资讯巡检',
      },
      intervalMinutes: { type: 'number', description: '循环间隔分钟，默认 60' },
      dailyTime: { type: 'string', description: '每日时刻 HH:mm，如 09:30' },
      workdaysOnly: { type: 'boolean', description: '是否仅上班日，默认 false' },
      notifyMode: {
        type: 'string',
        enum: ['both', 'system', 'in-app'],
        description: '通知方式：both=应用内+系统通知（默认）；system=仅系统通知；in-app=仅应用内',
      },
      enabled: { type: 'boolean', description: '是否启用，默认 true' },
      digestChangeThreshold: {
        type: 'number',
        description: 'market_digest：|涨跌幅%| 达到此值才通知，默认 3',
      },
      digestIncludeNews: {
        type: 'boolean',
        description: 'market_digest：是否附带资讯，默认 true',
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
  async execute(args) {
    const action = asString(args.action)
    const store = useCalendarStore.getState()

    try {
      if (action === 'list') {
        const tasks = store.timedTasks.map(summarizeTask)
        return okResult(
          { ok: true, count: tasks.length, tasks },
          tasks.length ? `${tasks.length} 个定时任务` : '暂无定时任务',
        )
      }

      if (action === 'create') {
        const title = asString(args.title)
        if (!title) return failResult('创建任务需要 title')
        const mode = (asString(args.mode) || 'daily-time') as 'interval' | 'daily-time'
        const taskAction = (asString(args.taskAction) || 'remind') as TimedTaskAction
        const dailyTime = asString(args.dailyTime) || '09:30'
        if (mode === 'daily-time' && !/^\d{2}:\d{2}$/.test(dailyTime)) {
          return failResult('dailyTime 格式应为 HH:mm，如 09:30')
        }
        const created = store.addTimedTask({
          title,
          description:
            asString(args.description) ||
            (taskAction === 'market_digest'
              ? '定时采集自选行情与资讯，发现显著波动时桌面通知'
              : `${title}时间到了`),
          mode,
          action: taskAction,
          intervalMinutes: Math.max(1, Math.round(asNumber(args.intervalMinutes) ?? 60)),
          dailyTime,
          workdaysOnly: asBool(args.workdaysOnly, false),
          notifyMode: asNotifyMode(args.notifyMode),
          enabled: args.enabled === undefined ? true : asBool(args.enabled, true),
          digestChangeThreshold:
            taskAction === 'market_digest'
              ? Math.max(0.5, asNumber(args.digestChangeThreshold) ?? 3)
              : undefined,
          digestIncludeNews:
            taskAction === 'market_digest'
              ? args.digestIncludeNews === undefined
                ? true
                : asBool(args.digestIncludeNews, true)
              : undefined,
        })
        return okResult(
          { ok: true, task: summarizeTask(created) },
          `已创建「${created.title}」· ${created.action === 'market_digest' ? '行情巡检' : '提醒'}`,
        )
      }

      if (action === 'update' || action === 'delete' || action === 'toggle' || action === 'run_now') {
        const id = asString(args.id)
        if (!id) return failResult(`${action} 需要 id`)
        const existing = store.timedTasks.find((t) => t.id === id)
        if (!existing) return failResult(`找不到任务 ${id}`)

        if (action === 'delete') {
          store.deleteTimedTask(id)
          return okResult({ ok: true, deletedId: id }, `已删除「${existing.title}」`)
        }
        if (action === 'toggle') {
          store.toggleTimedTask(id)
          const next = useCalendarStore.getState().timedTasks.find((t) => t.id === id)
          return okResult(
            { ok: true, task: next ? summarizeTask(next) : null },
            next?.enabled ? `已启用「${existing.title}」` : `已暂停「${existing.title}」`,
          )
        }
        if (action === 'run_now') {
          await runTimedTaskNow(existing)
          return okResult(
            { ok: true, ranId: id, action: existing.action || 'remind' },
            `已立即执行「${existing.title}」`,
          )
        }

        /* update */
        const patch: Partial<TimedTaskItem> = {}
        if (args.title !== undefined) patch.title = asString(args.title) || existing.title
        if (args.description !== undefined) patch.description = asString(args.description)
        if (args.mode === 'interval' || args.mode === 'daily-time') patch.mode = args.mode
        if (args.taskAction === 'remind' || args.taskAction === 'market_digest') {
          patch.action = args.taskAction
        }
        if (args.intervalMinutes !== undefined) {
          patch.intervalMinutes = Math.max(1, Math.round(asNumber(args.intervalMinutes) ?? existing.intervalMinutes))
        }
        if (args.dailyTime !== undefined) {
          const t = asString(args.dailyTime)
          if (!/^\d{2}:\d{2}$/.test(t)) return failResult('dailyTime 格式应为 HH:mm')
          patch.dailyTime = t
        }
        if (args.workdaysOnly !== undefined) patch.workdaysOnly = asBool(args.workdaysOnly)
        if (args.notifyMode !== undefined) patch.notifyMode = asNotifyMode(args.notifyMode)
        if (args.enabled !== undefined) patch.enabled = asBool(args.enabled)
        if (args.digestChangeThreshold !== undefined) {
          patch.digestChangeThreshold = Math.max(0.5, asNumber(args.digestChangeThreshold) ?? 3)
        }
        if (args.digestIncludeNews !== undefined) {
          patch.digestIncludeNews = asBool(args.digestIncludeNews, true)
        }
        store.updateTimedTask(id, patch)
        const next = useCalendarStore.getState().timedTasks.find((t) => t.id === id)
        return okResult(
          { ok: true, task: next ? summarizeTask(next) : null },
          `已更新「${existing.title}」`,
        )
      }

      return failResult(`未知 action：${action}`)
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '定时任务操作失败')
    }
  },
}

/* ---------------- 价格预警（到价通知，配合买卖） ---------------- */

const manageMarketAlerts: AiAppToolDefinition = {
  name: 'manage_market_alerts',
  label: '价格预警',
  description:
    '管理合约与股票看板的价格预警：list / create / delete / clear_triggered。' +
    '到价后桌面通知，方便用户决定是否买入/减仓。symbol 形如 contract:BTCUSDT 或 spot:AAPL。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'create', 'delete', 'clear_triggered'],
        description: '操作类型',
      },
      id: { type: 'string', description: 'delete 时的预警 id' },
      symbol: {
        type: 'string',
        description: '如 BTCUSDT / AAPL；会按自选推断 kind，也可写 contract:BTCUSDT',
      },
      target: { type: 'number', description: '目标价格' },
      direction: {
        type: 'string',
        enum: ['above', 'below'],
        description: 'above=涨到/超过；below=跌到/低于',
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
  async execute(args) {
    const action = asString(args.action)
    const store = useMarketBoardStore.getState()
    try {
      if (action === 'list') {
        const alerts = store.alerts
        return okResult(
          { ok: true, count: alerts.length, alerts },
          alerts.length ? `${alerts.length} 条价格预警` : '暂无价格预警',
        )
      }
      if (action === 'clear_triggered') {
        const next = store.alerts.filter((a) => !a.triggered)
        const removed = store.alerts.length - next.length
        store.setAlerts(next)
        return okResult({ ok: true, removed }, `已清除 ${removed} 条已触发预警`)
      }
      if (action === 'delete') {
        const id = asString(args.id)
        if (!id) return failResult('delete 需要 id')
        const before = store.alerts
        if (!before.some((a) => a.id === id)) return failResult(`找不到预警 ${id}`)
        store.setAlerts(before.filter((a) => a.id !== id))
        return okResult({ ok: true, deletedId: id }, `已删除预警 ${id}`)
      }
      if (action === 'create') {
        let symbolRaw = asString(args.symbol)
        if (!symbolRaw) return failResult('create 需要 symbol')
        const target = asNumber(args.target)
        if (target == null || target <= 0) return failResult('需要有效的 target 价格')
        const direction = (asString(args.direction) || 'above') as 'above' | 'below'
        if (direction !== 'above' && direction !== 'below') {
          return failResult('direction 只能是 above 或 below')
        }

        let kind: 'contract' | 'spot' = 'contract'
        let symbol = symbolRaw
        if (symbolRaw.includes(':')) {
          const [k, s] = symbolRaw.split(':')
          if (k === 'spot' || k === 'contract') kind = k
          symbol = (s || '').trim()
        } else {
          const hit = store.watchlist.find(
            (w) => w.symbol.toUpperCase() === symbolRaw.toUpperCase(),
          )
          if (hit) {
            kind = hit.kind
            symbol = hit.symbol
          }
        }
        if (!symbol) return failResult('symbol 无效')

        const alert: MarketAlert = {
          id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: `${kind}:${symbol}`,
          target,
          direction,
          triggered: false,
        }
        store.setAlerts([...store.alerts, alert])
        return okResult(
          { ok: true, alert },
          `已设置 ${alert.symbol} ${direction === 'above' ? '≥' : '≤'} ${target}`,
        )
      }
      return failResult(`未知 action：${action}`)
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '价格预警操作失败')
    }
  },
}

/* ---------------- 立刻跑一轮行情巡检（不等定时） ---------------- */

const runMarketDigestNow: AiAppToolDefinition = {
  name: 'run_market_digest',
  label: '立刻行情巡检',
  description:
    '立刻采集一次自选行情与资讯摘要（不等待定时任务）。可指定波动阈值。只读，不下单。',
  parameters: {
    type: 'object',
    properties: {
      changeThreshold: { type: 'number', description: '|涨跌幅%| 阈值，默认 3' },
      includeNews: { type: 'boolean', description: '是否含资讯，默认 true' },
      notify: {
        type: 'boolean',
        description: '发现显著行情时是否弹桌面通知，默认 true',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    try {
      const digest = await collectMarketDigest({
        changeThreshold: asNumber(args.changeThreshold) ?? undefined,
        includeNews: args.includeNews === undefined ? true : asBool(args.includeNews, true),
      })
      const shouldNotify = args.notify === undefined ? true : asBool(args.notify, true)
      if (shouldNotify && digest.notable) {
        void platform.notifications.show?.(digest.title, digest.body, {
          focusMainWindow: false,
        })
      }
      return okResult(
        {
          ok: true,
          notable: digest.notable,
          title: digest.title,
          body: digest.body,
          movers: digest.movers,
          news: digest.news.slice(0, 5),
        },
        digest.notable
          ? `发现 ${digest.movers.length} 个显著波动`
          : '暂无显著行情',
      )
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '行情巡检失败')
    }
  },
}

export const DEV_TOOL_HANDLERS: AiAppToolDefinition[] = [
  lanTransfer,
  websocketTest,
  jsonToolbox,
  memoryRelease,
  analyzeMemory,
  speedTest,
  netProbe,
  portsInspect,
  manageTimedTasks,
  manageMarketAlerts,
  runMarketDigestNow,
]
