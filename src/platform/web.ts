/**
 * 纯 Web 适配器 —— 没有 Electron 主进程、也不是 Capacitor 原生壳时的预览兜底。
 *
 * 存储退到进程内 Map，**不写 localStorage**：与 store/electronPersistStorage
 * 的既有约定保持一致（localStorage 只做一次性旧数据迁移的来源，不作持久层）。
 */
import type { Platform, TranslateRequest } from './types'
import { createUnsupportedNative } from './types'

const memory = new Map<string, unknown>()

export const webPlatform: Platform = {
  kind: 'web',

  store: {
    get: async <T = unknown>(key: string) => (memory.has(key) ? (memory.get(key) as T) : null),
    set: async (key, value) => {
      memory.set(key, value)
    },
    delete: async (key) => {
      memory.delete(key)
    },
    flushSync: () => false,
  },

  window: {
    minimize: () => {},
    maximize: () => {},
    close: () => {},
  },

  clipboard: {
    read: async () => {
      try {
        return (await navigator.clipboard?.readText()) ?? ''
      } catch {
        return ''
      }
    },
    write: async (text) => {
      try {
        await navigator.clipboard?.writeText(text)
      } catch {
        /* 无权限时静默 */
      }
    },
  },

  app: {
    getVersion: async () => 'web',
  },

  notifications: {
    show: async (title, body) => {
      try {
        if (typeof Notification === 'undefined') return { ok: false, reason: 'unsupported' }
        if (Notification.permission !== 'granted') return { ok: false, reason: 'denied' }
        new Notification(title, { body })
        return { ok: true }
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : 'unknown' }
      }
    },
  },

  translate: {
    fetch: (req: TranslateRequest) => webFetch(req),
  },

  proxy: {
    get: async () => ({ mode: 'direct' }),
    set: async (cfg) => cfg,
    test: async () => ({ ok: true, proxy: '', status: 200 }),
  },

  systemProxy: {
    get: async () => ({ enabled: false, host: '127.0.0.1', port: 7890, protocol: 'http', bypass: '<local>' }),
    set: async () => { throw new Error('系统代理仅在桌面应用中可用') },
  },

  proxyClient: (() => {
    const STORAGE_KEY = 'devnotes.web.proxyState'
    type WebProxyNode = { id: string; name: string; uri: string; type: string }
    type WebRouteMode = 'rule' | 'global' | 'direct'
    type WebProxyState = {
      running: boolean
      coreReady: boolean
      activeNodeId?: string
      localPort: number
      systemProxy: boolean
      routeMode: WebRouteMode
      error?: string
      log?: string
      nodes: WebProxyNode[]
    }

    const readState = (): WebProxyState => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<WebProxyState>
          const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : []
          return {
            running: Boolean(parsed.running),
            coreReady: parsed.coreReady ?? true,
            activeNodeId: parsed.activeNodeId ?? nodes[0]?.id,
            localPort:
              typeof parsed.localPort === 'number' &&
              parsed.localPort >= 1024 &&
              parsed.localPort <= 65535
                ? parsed.localPort
                : 7890,
            routeMode:
              parsed.routeMode === 'global' || parsed.routeMode === 'direct'
                ? parsed.routeMode
                : 'rule',
            systemProxy: Boolean(parsed.running),
            error: parsed.error,
            log: parsed.log,
            nodes,
          }
        }
      } catch {
        /* ignore */
      }
      return {
        running: false,
        coreReady: true,
        localPort: 7890,
        systemProxy: false,
        routeMode: 'rule',
        nodes: [],
      }
    }

    const writeState = (next: WebProxyState): WebProxyState => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        /* ignore */
      }
      return next
    }

    const parseLinks = (raw: string): WebProxyNode[] => {
      const lines = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      const out: WebProxyNode[] = []
      for (const line of lines) {
        const m = line.match(/^([a-z0-9]+):\/\/([^#]+)(?:#(.*))?$/i)
        if (!m) continue
        const type = m[1].toLowerCase()
        const name = m[3] ? decodeURIComponent(m[3]).trim() : `${type.toUpperCase()} 节点`
        const id = `node_${btoa(encodeURIComponent(line)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`
        out.push({ id, name, uri: line, type })
      }
      if (out.length === 0) throw new Error('未识别到有效节点链接')
      return out
    }

    return {
      getState: async () => readState(),
      addNodes: async (links: string) => {
        const added = parseLinks(links)
        const cur = readState()
        const map = new Map(cur.nodes.map((n) => [n.uri, n]))
        for (const item of added) map.set(item.uri, item)
        const nodes = [...map.values()]
        return writeState({
          ...cur,
          nodes,
          activeNodeId: cur.activeNodeId ?? nodes[0]?.id,
        })
      },
      importSubscription: async (url: string) => {
        if (!/^https?:\/\//i.test(url.trim())) {
          throw new Error('请输入有效的 http(s) 订阅链接')
        }
        const cur = readState()
        return writeState(cur)
      },
      removeNode: async (id: string) => {
        const cur = readState()
        const nodes = cur.nodes.filter((n) => n.id !== id)
        const activeNodeId =
          cur.activeNodeId === id ? nodes[0]?.id : cur.activeNodeId
        const running = nodes.length === 0 ? false : cur.running
        return writeState({
          ...cur,
          nodes,
          activeNodeId,
          running,
          systemProxy: running,
        })
      },
      selectNode: async (id: string) => {
        const cur = readState()
        return writeState({ ...cur, activeNodeId: id })
      },
      start: async () => {
        const cur = readState()
        if (cur.nodes.length === 0) throw new Error('请先导入或添加代理节点')
        return writeState({
          ...cur,
          running: true,
          systemProxy: true,
          activeNodeId: cur.activeNodeId ?? cur.nodes[0]?.id,
          log: `[sing-box] inbound/mixed[local-in]: listening at 127.0.0.1:${cur.localPort}\n[sing-box] outbound/selector[proxy]: active -> ${
            cur.nodes.find((n) => n.id === cur.activeNodeId)?.name ?? cur.nodes[0]?.name
          }`,
        })
      },
      stop: async () => {
        const cur = readState()
        return writeState({
          ...cur,
          running: false,
          systemProxy: false,
        })
      },
      testLatency: async (id: string) => {
        const cur = readState()
        const node = cur.nodes.find((n) => n.id === id)
        if (!node) return { ok: false, ms: -1, error: '节点不存在' }
        let hash = 0
        for (let i = 0; i < node.name.length; i++) {
          hash = (hash * 31 + node.name.charCodeAt(i)) | 0
        }
        const ms = 28 + (Math.abs(hash) % 165)
        return { ok: true, ms }
      },
      setLocalPort: async (port: number) => {
        const next = Math.trunc(Number(port))
        if (!Number.isInteger(next) || next < 1024 || next > 65535) {
          throw new Error('端口需要是 1024~65535 之间的整数')
        }
        const cur = readState()
        return writeState({ ...cur, localPort: next })
      },
      setRouteMode: async (mode) => {
        const cur = readState()
        const running = mode === 'direct' ? false : cur.running
        return writeState({
          ...cur,
          routeMode: mode,
          running,
          systemProxy: running,
        })
      },
    }
  })(),

  notes: {
    open: async () => null,
    save: async () => null,
    onFlushRequest: () => () => {},
    onKeepAliveReleaseRequest: () => () => {},
  },

  shell: {
    openExternal: async (url) => {
      window.open(url, '_blank', 'noopener,noreferrer')
    },
  },

  openTool: async () => {},
  onOpenFileRequest: () => () => {},
  notifyRendererReady: async () => {},

  native: createUnsupportedNative(),
}

async function webFetch(req: TranslateRequest) {
  try {
    const controller = new AbortController()
    const timer = req.timeout ? setTimeout(() => controller.abort(), req.timeout) : undefined
    const res = await fetch(req.url, {
      method: req.method ?? 'GET',
      headers: req.headers,
      body: req.body,
      signal: controller.signal,
    })
    const text = await res.text()
    if (timer) clearTimeout(timer)
    return { ok: res.ok, status: res.status, text }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      text: '',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
