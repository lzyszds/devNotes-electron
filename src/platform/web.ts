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
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(title, { body })
        }
      } catch {
        /* ignore */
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

  notes: {
    open: async () => null,
    save: async () => null,
    onFlushRequest: () => () => {},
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
