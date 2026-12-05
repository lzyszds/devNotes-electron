/**
 * Platform 端口（port）：渲染层与原生能力之间的唯一契约。
 *
 * 业务代码只 import 这个接口的实现（见 ./index 的 `platform`），
 * 永远不直接碰 `window.electronAPI`，也不再各处 `?.` 试探能力是否存在。
 * 能力缺失由具体适配器统一抛 NotSupportedError，而不是返回 undefined 让调用点猜。
 *
 * 三种实现：
 *  - electron.ts：桌面端，唯一允许读 window.electronAPI 的文件
 *  - mobile.ts  ：Capacitor(Android) 端，直接用原生插件
 *  - web.ts     ：纯 Web 预览，存储退到进程内 Map（不写 localStorage）
 */

export interface StoreApi {
  get<T = unknown>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  /** pagehide / 退出紧急同步写。返回是否写成功；移动端/Web 无同步通道返回 false */
  flushSync(key: string, value: unknown): boolean
}

/** 完整 electronAPI 桥，把所有可选方法收敛成必有，业务调用点不再写 `?.` */
type ElectronBridge = NonNullable<Window['electronAPI']>
export type NativeBridge = { [K in keyof ElectronBridge]-?: ElectronBridge[K] }

export interface WindowApi {
  minimize(): void
  maximize(): void
  close(): void
}

export interface ClipboardApi {
  read(): Promise<string>
  write(text: string): Promise<void>
}

export interface ProxyConfig {
  mode: 'system' | 'manual' | 'direct'
  url?: string
}

export interface SystemProxyConfig {
  enabled: boolean
  host: string
  port: number
  protocol: 'http' | 'https' | 'socks5'
  bypass: string
}

export interface TranslateRequest {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string
  timeout?: number
}

export interface TranslateResponse {
  ok: boolean
  status: number
  text: string
  error?: string
}

export interface NoteFile {
  path: string
  name: string
  content: string
  mtimeMs?: number
}

export interface SavedFile {
  path: string
  name: string
}

/** 外部打开 .md 的推送负载 */
export interface OpenFilePayload {
  path: string
  name: string
  content?: string
  mtimeMs?: number
  error?: string
}

export type ProxyRouteMode = 'rule' | 'global' | 'direct'

export interface ProxyClientState {
  running: boolean
  coreReady: boolean
  activeNodeId?: string
  localPort: number
  systemProxy: boolean
  /** 旧主进程没有这个字段时，界面按规则模式理解 */
  routeMode?: ProxyRouteMode
  error?: string
  log?: string
  nodes: Array<{ id: string; name: string; uri: string; type: string }>
}

export interface Platform {
  readonly kind: 'electron' | 'mobile' | 'web'

  store: StoreApi
  window: WindowApi
  clipboard: ClipboardApi

  app: {
    getVersion(): Promise<string>
  }

  notifications: {
    show(title: string, body: string, options?: { focusMainWindow?: boolean }): Promise<{
      ok: boolean
      reason?: string
    }>
  }

  translate: {
    fetch(req: TranslateRequest): Promise<TranslateResponse>
  }

  proxy: {
    get(): Promise<ProxyConfig>
    set(cfg: ProxyConfig): Promise<ProxyConfig>
    test(): Promise<{ ok: boolean; proxy: string; status: number; error?: string }>
  }

  systemProxy: {
    get(): Promise<SystemProxyConfig>
    set(cfg: SystemProxyConfig): Promise<SystemProxyConfig>
  }

  proxyClient: {
    getState(): Promise<ProxyClientState>
    addNodes(links: string): Promise<ProxyClientState>
    importSubscription(url: string): Promise<ProxyClientState>
    removeNode(id: string): Promise<ProxyClientState>
    selectNode(id: string): Promise<ProxyClientState>
    start(): Promise<ProxyClientState>
    stop(): Promise<ProxyClientState>
    testLatency(id: string): Promise<{ ok: boolean; ms: number; error?: string }>
    /** 修改本地混合代理端口（1024~65535）；核心运行中会自动重启生效 */
    setLocalPort(port: number): Promise<ProxyClientState>
    /** 切换分流模式；规则 / 全局在核心运行中会重启生效，直连会停掉核心 */
    setRouteMode(mode: ProxyRouteMode): Promise<ProxyClientState>
  }

  notes: {
    open(): Promise<NoteFile | null>
    save(opts: { content: string; defaultPath?: string }): Promise<SavedFile | null>
    /** 主进程请求把未保存内容立刻落盘（退出前 / 窗口隐藏时）；返回取消订阅 */
    onFlushRequest(cb: () => void): () => void
    /** 主进程请求卸载后台闲置的非当前工具实例（长时隐藏后回收内存）；返回取消订阅 */
    onKeepAliveReleaseRequest(cb: () => void): () => void
  }

  shell: {
    openExternal(url: string): Promise<void>
  }

  /** 主进程要求切换到某个工具页 */
  openTool(toolId: string): Promise<void>

  /** 外部双击 .md 打开请求；返回取消订阅 */
  onOpenFileRequest(cb: (payload: OpenFilePayload) => void): () => void

  /** 通知主进程渲染层已就绪 */
  notifyRendererReady(): Promise<void>

  /**
   * 桌面专属能力（market / system / speedtest / capture / ocr / 更新 / 云同步 secrets …）。
   * 仅 Electron 可用；移动端 / Web 访问即抛 NotSupportedError。
   * 业务里凡是 `window.electronAPI?.xxx` 的桌面能力调用都改走这里。
   */
  native: NativeBridge
}

/** 某平台确实不具备某项能力时统一抛这个，调用点据此显式处理，而不是静默 no-op */
export class NotSupportedError extends Error {
  constructor(what: string) {
    super(`${what} is not supported on ${describe()}`)
    this.name = 'NotSupportedError'
  }
}

function describe(): string {
  try {
    if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) return 'Android'
  } catch {
    /* ignore */
  }
  return 'this platform'
}

/**
 * 移动端 / Web 的 native 占位：任何桌面专属方法被访问都返回一个抛错函数。
 * `preloadedStore` 这类非方法属性返回空对象，让业务的首屏缓存按「无缓存」走异步回退。
 */
export function createUnsupportedNative(): NativeBridge {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'preloadedStore') return {}
        /*
         * `onXxx` 是订阅入口，约定返回取消订阅函数。Web 目标下若也抛错，
         * App / 布局的 effect 会把异常抛穿渲染，整棵树被卸载成白屏；
         * 返回一个空取消函数，让浏览器里能正常预览（能力调用本身照常抛）。
         */
        // 订阅入口返回取消函数；无返回值的通知入口（notifyXxx）返回 undefined 即可
        if (typeof prop === 'string' && prop.startsWith('on')) return () => () => {}
        if (typeof prop === 'string' && prop.startsWith('notify')) return () => undefined
        // 纯查询方法（getXxx）约定返回 Promise：给 null 比抛错更接近「此平台没有该状态」
        if (typeof prop === 'string' && /^get[A-Z]/.test(prop)) return () => Promise.resolve(null)
        return () => {
          throw new NotSupportedError(`electronAPI.${String(prop)}`)
        }
      },
    },
  ) as unknown as NativeBridge
}
