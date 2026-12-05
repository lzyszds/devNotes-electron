/**
 * Capacitor(Android / iOS) 适配器 —— 用原生插件实现与 Electron 同形的 Platform。
 *
 * 这里的逻辑原本散在 utils/capacitorBridge.ts（那份是往 window.electronAPI 上
 * 补齐同名方法供旧代码调用）。现在它收敛进 platform 层：业务直接用 platform.xxx，
 * 不再经过 window 全局对象。
 */
import { CapacitorHttp } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { Clipboard } from '@capacitor/clipboard'
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem'
import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import type { Platform, TranslateRequest } from './types'
import { createUnsupportedNative } from './types'

// 笔记文件落在应用沙箱的 Documents 目录下
const NOTES_DIR = 'devNotes'

/** electron-store 存任意 JSON，Preferences 只收字符串，这里做编解码 */
async function storeGet<T = unknown>(key: string): Promise<T | null> {
  const { value } = await Preferences.get({ key })
  if (value == null) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return value as unknown as T
  }
}

async function storeSet(key: string, value: unknown) {
  await Preferences.set({ key, value: JSON.stringify(value ?? null) })
}

async function storeDelete(key: string) {
  await Preferences.remove({ key })
}

/**
 * 走 CapacitorHttp 原生网络栈，绕开 WebView 的 CORS 限制。
 * 桌面端这一步是主进程代理做的，移动端没有主进程。
 */
async function translateFetch(options: TranslateRequest) {
  try {
    let data: unknown
    if (options.body) {
      // CapacitorHttp 收到对象才会按 JSON 序列化，直接给字符串会被二次编码
      try {
        data = JSON.parse(options.body)
      } catch {
        data = options.body
      }
    }

    const response = await CapacitorHttp.request({
      url: options.url,
      method: options.method ?? 'GET',
      headers: options.headers,
      data,
      connectTimeout: options.timeout,
      readTimeout: options.timeout,
    })

    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      text: typeof response.data === 'string' ? response.data : JSON.stringify(response.data),
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      text: '',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/**
 * Android WebView 支持 <input type="file">，会拉起系统文件选择器。
 * 用户取消时 onchange 不会触发，靠窗口重新获得焦点兜底 resolve(null)。
 */
function notesOpenFile() {
  return new Promise<{ path: string; name: string; content: string } | null>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.md,.markdown,text/markdown,text/plain'

    const settle = (result: { path: string; name: string; content: string } | null) => {
      window.removeEventListener('focus', onWindowFocus)
      resolve(result)
    }

    const onWindowFocus = () => {
      // 选择器关闭后窗口才拿回焦点，延后一点让 onchange 先跑
      setTimeout(() => {
        if (!input.files?.length) settle(null)
      }, 500)
    }

    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return settle(null)
      const reader = new FileReader()
      reader.onload = () =>
        settle({ path: file.name, name: file.name, content: String(reader.result ?? '') })
      reader.onerror = () => settle(null)
      reader.readAsText(file)
    }

    window.addEventListener('focus', onWindowFocus, { once: true })
    input.click()
  })
}

async function notesSaveFile(options: { content: string; defaultPath?: string }) {
  const name = options.defaultPath?.split('/').pop() || `未命名-${Date.now()}.md`

  await Filesystem.mkdir({
    path: NOTES_DIR,
    directory: Directory.Documents,
    recursive: true,
  }).catch(() => {
    // 目录已存在时 mkdir 会抛错，忽略
  })

  const result = await Filesystem.writeFile({
    path: `${NOTES_DIR}/${name}`,
    data: options.content,
    directory: Directory.Documents,
    encoding: Encoding.UTF8,
  })

  return { path: result.uri, name }
}

export const mobilePlatform: Platform = {
  kind: 'mobile',

  store: {
    get: storeGet,
    set: storeSet,
    delete: storeDelete,
    // 移动端无同步持久化通道；pagehide 落盘交给系统生命周期
    flushSync: () => false,
  },

  // 移动端无窗口控制概念
  window: {
    minimize: () => {},
    maximize: () => {},
    close: () => {},
  },

  clipboard: {
    read: async () => (await Clipboard.read()).value ?? '',
    write: async (text) => {
      await Clipboard.write({ string: text })
    },
  },

  app: {
    getVersion: async () => (await App.getInfo()).version,
  },

  notifications: {
    // 移动端通知由系统/后续插件负责，先保证调用不报错
    show: async () => ({ ok: false, reason: 'unsupported' }),
  },

  translate: {
    fetch: translateFetch,
  },

  // 代理是 Electron 主进程能力，移动端直连，给出等价默认实现
  proxy: {
    get: async () => ({ mode: 'direct' }),
    set: async (cfg) => cfg,
    test: async () => ({ ok: true, proxy: '', status: 200 }),
  },

  systemProxy: {
    get: async () => ({ enabled: false, host: '127.0.0.1', port: 7890, protocol: 'http', bypass: '<local>' }),
    set: async () => { throw new Error('系统代理仅在桌面应用中可用') },
  },

  proxyClient: {
    getState: async () => ({ running: false, coreReady: false, localPort: 2080, systemProxy: false, nodes: [] }),
    addNodes: async () => { throw new Error('代理核心仅在桌面应用中可用') },
    importSubscription: async () => { throw new Error('代理核心仅在桌面应用中可用') },
    removeNode: async () => { throw new Error('代理核心仅在桌面应用中可用') },
    selectNode: async () => { throw new Error('代理核心仅在桌面应用中可用') },
    start: async () => { throw new Error('代理核心仅在桌面应用中可用') },
    stop: async () => ({ running: false, coreReady: false, localPort: 2080, systemProxy: false, nodes: [] }),
    testLatency: async () => ({ ok: false, ms: -1, error: '代理核心仅在桌面应用中可用' }),
    setLocalPort: async () => { throw new Error('代理核心仅在桌面应用中可用') },
    setRouteMode: async () => { throw new Error('代理核心仅在桌面应用中可用') },
  },

  notes: {
    open: notesOpenFile,
    save: notesSaveFile,
    // 退出前落盘是桌面端生命周期特性；移动端交给系统
    onFlushRequest: () => () => {},
    onKeepAliveReleaseRequest: () => () => {},
  },

  shell: {
    openExternal: async (url) => {
      await Browser.open({ url })
    },
  },

  openTool: async () => {},

  // 文件关联（双击 .md）是桌面端特性，移动端不会触发
  onOpenFileRequest: () => () => {},

  notifyRendererReady: async () => {},

  native: createUnsupportedNative(),
}
