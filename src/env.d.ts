// Vite 会把图片资源解析成 URL 字符串,这里补上模块声明供 TS 识别
declare module '*.png' {
  const src: string
  export default src
}

declare module '*.css' {
  const content: string
  export default content
}

declare module '*.woff2' {
  const src: string
  export default src
}

// Vite 注入的环境变量。只声明本项目用得到的字段:
// dev 下 BASE_URL 是 "/",生产构建是 "./"(项目用相对 base,便于 file:// 加载)
interface ImportMetaEnv {
  readonly BASE_URL: string
  readonly DEV: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** 一条端口占用记录 */
interface PortListenerInfo {
  pid: number
  processName: string
  command: string
  port: number
  address: string
  protocol: 'TCP'
  /** 是 devNotes 自己占用时为 true，界面上禁止强杀 */
  self: boolean
}

/** 单个端口的排查结果 */
interface PortInspectResult {
  port: number
  listeners: PortListenerInfo[]
  /** 查询本身失败（如系统缺 lsof）时的原因 */
  error?: string
}

type TrayTitleMode = 'dual' | 'mem_cpu' | 'net' | 'equity' | 'pnl' | 'none'
type TrayMetricKey = 'market' | 'mem_cpu' | 'net'

/** 托盘状态显示配置（主进程持久化到 electron-store 的 tray-status 键） */
interface TrayStatusConfig {
  enabled: boolean
  /** 自动刷新间隔，秒 */
  intervalSec: 5 | 10 | 30
  /** 状态栏标题挂字模式 */
  titleMode?: TrayTitleMode
  /** 多选状态栏指标 */
  metrics?: TrayMetricKey[]
  /** 是否在托盘右键菜单中显示行情与持仓收益 */
  showMarketInMenu?: boolean
}

/** 日历模块：DNS 泄漏自动定位结果、城市坐标、详细天气结构 */
interface CalendarGeoLocationResult {
  ok: boolean
  city: string
  province?: string
  district?: string
  country?: string
  lat: number
  lon: number
  ip?: string
  dnsServer?: string
  isp?: string
  via: string
}

interface CalendarCityCoord {
  name: string
  province: string
  lat: number
  lon: number
  pinyin?: string
}

interface CalendarHourlyWeatherItem {
  time: string
  hourLabel: string
  temp: number
  weatherCode: number
  weatherText: string
  isNight?: boolean
}

interface CalendarDailyWeatherItem {
  date: string
  weatherCode: number
  weatherText: string
  tempMax: number
  tempMin: number
  precipProb: number
  sunrise?: string
  sunset?: string
  uvIndexMax?: number
}

interface CalendarDetailedWeatherResult {
  ok: boolean
  city: string
  updatedAt: string
  current: {
    temp: number
    feelsLike: number
    weatherCode: number
    weatherText: string
    precipProb: number
    windDirection: string
    windSpeed: number
    humidity: number
    aqi: number
    aqiLevel: string
    pm25?: number
    uvIndex: number
    pressure: number
    visibilityKm: number
  }
  hourly: CalendarHourlyWeatherItem[]
  daily: Record<string, CalendarDailyWeatherItem>
  error?: string
}

interface Window {
  electronAPI?: {
    minimizeWindow: () => Promise<void>
    maximizeWindow: () => Promise<void>
    closeWindow: () => Promise<void>
    openTool: (toolName: string) => Promise<void>
    showNotification: (
      title: string,
      body: string,
      options?: { focusMainWindow?: boolean }
    ) => Promise<{ ok: boolean; reason?: string }>
    codesignElectronApp: () => Promise<{ ok: boolean; reason?: string }>
    getAppVersion: () => Promise<string>
    /** 开机自启（macOS / Windows 登录项，仅桌面端支持） */
    autoLaunchGet?: () => Promise<{
      supported: boolean
      openAtLogin: boolean
      openAsHidden: boolean
      isPackaged: boolean
      ok?: boolean
      error?: string
    }>
    autoLaunchSet?: (payload: {
      openAtLogin: boolean
      openAsHidden?: boolean
    }) => Promise<{
      supported: boolean
      openAtLogin: boolean
      openAsHidden: boolean
      isPackaged: boolean
      ok?: boolean
      error?: string
    }>
    gitPickRepository?: () => Promise<string | null>
    gitPickCloneDestination?: () => Promise<string | null>
    gitInspectRepository?: (repoPath: string) => Promise<import('./types/git').GitRepositoryInfo>
    gitInspectCommit?: (repoPath: string, hash: string) => Promise<import('./types/git').GitCommitDetail>
    gitStagedDiff?: (repoPath: string) => Promise<string>
    gitRun?: (request: import('./types/git').GitOperationRequest) => Promise<import('./types/git').GitCommandResult>
    gitClone?: (request: import('./types/git').GitCloneRequest) => Promise<import('./types/git').GitCommandResult>
    gitCancel?: (requestId: string) => Promise<boolean>
    onGitProgress?: (callback: (event: import('./types/git').GitProgressEvent) => void) => () => void
    /** 自动更新(可选,浏览器环境下不存在) */
    checkForUpdates?: () => Promise<unknown>
    installUpdate?: () => Promise<void>
    getUpdateStatus?: () => Promise<{
      state: 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'dev-mode'
      version?: string
      percent?: number
      bytesPerSecond?: number
      transferred?: number
      total?: number
      message?: string
      /** 最近一次检查完成时刻（ms），用于判断缓存结论是否过期 */
      checkedAt?: number
    } | null>
    onUpdateStatus?: (
      callback: (
        status:
          | { state: 'checking'; checkedAt: number }
          | { state: 'available'; version: string; checkedAt: number }
          | { state: 'not-available'; checkedAt: number }
          | {
              state: 'downloading'
              version: string
              percent: number
              checkedAt: number
              bytesPerSecond?: number
              transferred?: number
              total?: number
            }
          | { state: 'downloaded'; version: string; checkedAt: number }
          | { state: 'error'; message: string; checkedAt: number }
          | { state: 'dev-mode'; message: string }
      ) => void
    ) => () => void
    storeGet: (key: string) => Promise<any>
    storeSet: (key: string, value: any) => Promise<void>
    /** 同步写 electron-store（pagehide / 退出紧急路径） */
    storeSetSync?: (key: string, value: any) => boolean
    storeDelete: (key: string) => Promise<void>
    /**
     * preload 阶段同步读好的首屏键值（智聊会话列表 / 上次会话 ID）。
     * 有了它，渲染层首屏能直接同步命中上次打开的会话，不会先闪一下新对话。
     */
    preloadedStore?: Record<string, unknown>
    /** 主进程剪贴板读写(可选,浏览器环境下不存在) */
    clipboardRead?: () => Promise<string>
    clipboardWrite?: (text: string) => Promise<void>
    translateFetch?: (options: {
      url: string
      method?: string
      headers?: Record<string, string>
      body?: string
      timeout?: number
    }) => Promise<{ ok: boolean; status: number; text: string; error?: string }>
    proxyClientState?: () => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientAddNodes?: (links: string) => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientImportSubscription?: (url: string) => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientRemoveNode?: (id: string) => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientSelectNode?: (id: string) => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientStart?: () => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientStop?: () => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientTestLatency?: (id: string) => Promise<{ ok: boolean; ms: number; error?: string }>
    proxyClientSetPort?: (port: number) => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    proxyClientSetMode?: (mode: 'rule' | 'global' | 'direct') => Promise<{ running: boolean; coreReady: boolean; activeNodeId?: string; localPort: number; systemProxy: boolean; routeMode?: 'rule' | 'global' | 'direct'; error?: string; log?: string; nodes: Array<{ id: string; name: string; uri: string; type: string }> }>
    /** 代理工作台：具体签名集中在 src/platform/proxyWorkbench.ts 的 ProxyWorkbenchApi */
    proxyGetState?: (...args: any[]) => Promise<any>
    proxyGetConfig?: (...args: any[]) => Promise<any>
    proxyStart?: (...args: any[]) => Promise<any>
    proxyStop?: (...args: any[]) => Promise<any>
    proxyRestart?: (...args: any[]) => Promise<any>
    proxySetRouteMode?: (...args: any[]) => Promise<any>
    proxySetAutoStart?: (...args: any[]) => Promise<any>
    proxyAddNodes?: (...args: any[]) => Promise<any>
    proxyRemoveNode?: (...args: any[]) => Promise<any>
    proxyAddSubscription?: (...args: any[]) => Promise<any>
    proxyUpdateSubscription?: (...args: any[]) => Promise<any>
    proxySyncSubscription?: (...args: any[]) => Promise<any>
    proxyRemoveSubscription?: (...args: any[]) => Promise<any>
    proxySetActiveProfile?: (...args: any[]) => Promise<any>
    proxyCreateProfile?: (...args: any[]) => Promise<any>
    proxyUpdateProfile?: (...args: any[]) => Promise<any>
    proxyDeleteProfile?: (...args: any[]) => Promise<any>
    proxySelectNode?: (...args: any[]) => Promise<any>
    proxyTestLatency?: (...args: any[]) => Promise<any>
    proxyTestLatencyAll?: (...args: any[]) => Promise<any>
    proxyTestRule?: (...args: any[]) => Promise<any>
    proxySetLocalPort?: (...args: any[]) => Promise<any>
    proxySetTunEnabled?: (...args: any[]) => Promise<any>
    proxySetMitmEnabled?: (...args: any[]) => Promise<any>
    proxyGetMitmStatus?: (...args: any[]) => Promise<any>
    proxyGenerateMitmCa?: (...args: any[]) => Promise<any>
    proxyTrustMitmCa?: (...args: any[]) => Promise<any>
    proxyRemoveMitmCa?: (...args: any[]) => Promise<any>
    proxyExportMitmCa?: (...args: any[]) => Promise<any>
    proxyGetMitmSessions?: (...args: any[]) => Promise<any>
    proxyGetMitmSession?: (...args: any[]) => Promise<any>
    proxyClearMitmSessions?: (...args: any[]) => Promise<any>
    proxySetVisible?: (visible: boolean) => Promise<any>
    onProxyEvent?: (callback: (event: any) => void) => () => void
    /** 流量统计：按维度取聚合序列（载荷类型见 src/types/index.ts 的 TrafficStatsSnapshot） */
    trafficStats?: {
      get: (range: import('./types').TrafficRange) => Promise<import('./types').TrafficStatsSnapshot>
    }
    /** 局域网键鼠与剪贴板共享（对等模型 + Deskflow 传输层） */
    deskflow?: {
      getConfig: () => Promise<DeskflowConfig>
      saveConfig: (patch: Partial<DeskflowConfig>) => Promise<DeskflowConfig>
      getState: () => Promise<DeskflowRuntimeState>
      installCore: (force?: boolean) => Promise<{ ok: boolean; canceled?: boolean; error?: string }>
      selectCoreBinary: () => Promise<{ canceled: true } | { canceled: false; path: string }>
      claimHost: () => Promise<{ ok: boolean; error?: string }>
      releaseHost: () => Promise<{ ok: boolean }>
      toggleHost: () => Promise<{ ok: boolean; mode: DeskflowSessionMode; error?: string }>
      pairPeer: (peerId: string) => Promise<{ ok: boolean; error?: string }>
      pairByIp: (ip: string) => Promise<{ ok: boolean; error?: string }>
      respondPair: (requestId: string, accept: boolean) => Promise<{ ok: boolean; error?: string }>
      updatePairedDevice: (
        deviceId: string,
        patch: Partial<Pick<DeskflowPairedDevice, 'direction' | 'modifierPreset' | 'modifierMap'>>,
      ) => Promise<DeskflowConfig>
      unpairDevice: (deviceId: string) => Promise<DeskflowConfig>
      dismissLegacyPending: (name: string) => Promise<DeskflowConfig>
      scanPeers: () => Promise<DeskflowRuntimeState>
      setupFirewall: () => Promise<{ ok: boolean; error?: string }>
      uninstallLegacyService: () => Promise<{ ok: boolean; error?: string }>
      getLogs: () => Promise<DeskflowLogEntry[]>
      clearLogs: () => Promise<{ ok: boolean }>
      previewConf: () => Promise<string>
      openPermission: (kind: 'accessibility' | 'input-monitoring') => Promise<{ ok: boolean }>
      onEvent: (callback: (event: DeskflowPushEvent) => void) => () => void
    }
    getSystemProxy?: () => Promise<{
      enabled: boolean
      host: string
      port: number
      protocol: 'http' | 'https' | 'socks5'
      bypass: string
    }>
    setSystemProxy?: (config: {
      enabled: boolean
      host: string
      port: number
      protocol: 'http' | 'https' | 'socks5'
      bypass: string
    }) => Promise<{
      enabled: boolean
      host: string
      port: number
      protocol: 'http' | 'https' | 'socks5'
      bypass: string
    }>
    getProxyConfig?: () => Promise<{
      mode: 'system' | 'manual' | 'direct'
      url?: string
    }>
    setProxyConfig?: (config: {
      mode: 'system' | 'manual' | 'direct'
      url?: string
    }) => Promise<{ mode: 'system' | 'manual' | 'direct'; url?: string }>
    testProxy?: () => Promise<{
      ok: boolean
      proxy: string
      status: number
      error?: string
    }>
    notesOpenFile?: () => Promise<{
      path: string
      name: string
      content: string
      mtimeMs?: number
    } | null>
    notesSaveFile?: (options: {
      content: string
      defaultPath?: string
    }) => Promise<{
      path: string
      name: string
    } | null>
    openExternal?: (url: string) => Promise<void>
    onOpenFileRequest?: (
      callback: (payload: {
        path: string
        name: string
        content?: string
        mtimeMs?: number
        error?: string
      }) => void
    ) => () => void
    notifyRendererReady?: () => Promise<void>
    /** 主进程要求把未保存的笔记立刻落盘（退出前 / 窗口隐藏时） */
    onNotesFlushRequest?: (callback: () => void) => () => void
    /** 主进程要求卸载后台闲置的非当前工具实例（长时隐藏后回收内存） */
    onKeepAliveReleaseRequest?: (callback: () => void) => () => void
    /** 主进程每秒推来的提醒节拍（主窗口开着后台节流，隐藏时渲染层定时器会被冻结） */
    onReminderTick?: (callback: () => void) => () => void

    /** 全局快捷键配置：读 / 写。写会立刻在主进程重注册，返回注册失败的 id */
    getShortcuts?: () => Promise<Record<string, string>>
    setShortcuts?: (map: Record<string, string>) => Promise<{ failed: string[] }>
    /** 录制期间暂停全局快捷键 */
    setShortcutRecording?: (recording: boolean) => Promise<void>

    /** 主进程要求切到某个工具页（全局快捷键唤起时） */
    onToolOpenRequest?: (
      callback: (toolId: string, options?: { suiteSubTool?: string; shareApp?: string }) => void,
    ) => () => void

    /** macOS 系统顶部菜单栏触发的应用内动作 */
    onMenuAction?: (callback: (action: string) => void) => () => void

    /* 截图框选 */
    startCapture?: () => Promise<void>
    startScreenshot?: () => Promise<void>
    screenshotSettingsGet?: () => Promise<{ cornerRadius: number; shadow: boolean; shadowSize?: number }>
    screenshotSettingsSet?: (patch: { cornerRadius?: number; shadow?: boolean; shadowSize?: number }) => Promise<{ cornerRadius: number; shadow: boolean; shadowSize?: number }>
    requestCaptureSession?: () => void
    onCaptureSession?: (callback: (payload: {
      sessionId: string
      displayId: string
      bounds: { x: number; y: number; width: number; height: number }
      imageWidth: number
      imageHeight: number
      shotUrl: string
      windows?: Array<{ x: number; y: number; width: number; height: number; title: string }>
      appTheme?: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
      hideMainWindow?: boolean
    } | null) => void) => () => void
    notifyCaptureReady?: (sessionId: string) => void
    setCaptureHideMainWindow?: (enabled: boolean) => Promise<boolean>
    commitCapture?: (sessionId: string, png: ArrayBuffer, destination?: 'translate' | 'screenshot') => Promise<void>
    saveCapturePng?: (png: ArrayBuffer) => Promise<{ path: string; name: string } | null>
    getCaptureDesktopSource?: (displayId: string) => Promise<string | null>
    saveCaptureRecording?: (payload: {
      data: ArrayBuffer
      format: 'mp4' | 'webm' | 'gif'
      defaultName?: string
    }) => Promise<{ path: string; name: string } | null>
    revealCaptureFile?: (filePath: string) => Promise<void>
    openCaptureRecordingPreview?: (payload: {
      sessionId: string
      data: ArrayBuffer
      format: 'mp4' | 'webm' | 'gif'
      width: number
      height: number
      durationMs: number
      displayBounds?: { x: number; y: number; width: number; height: number }
    }) => Promise<void>
    openCaptureRecordingPreviewGifJob?: (payload: {
      sessionId: string
      width: number
      height: number
      durationMs: number
      frames: Array<{ rgba: ArrayBuffer; delayMs: number }>
      displayBounds?: { x: number; y: number; width: number; height: number }
    }) => Promise<void>
    requestRecordingPreviewData?: () => void
    onRecordingPreviewData?: (callback: (payload: {
      id: string
      mediaUrl: string | null
      format: 'mp4' | 'webm' | 'gif'
      width: number
      height: number
      durationMs: number
      sizeBytes: number
      pendingGifEncoding?: boolean
      frameCount?: number
      appTheme?: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
    }) => void) => () => void
    takeRecordingPreviewGifJob?: (id: string) => Promise<{
      width: number
      height: number
      frames: Array<{ rgba: Uint8Array; delayMs: number }>
    } | null>
    commitRecordingPreviewMedia?: (payload: {
      id: string
      data: ArrayBuffer
      format: 'mp4' | 'webm' | 'gif'
    }) => Promise<{
      id: string
      mediaUrl: string | null
      format: 'mp4' | 'webm' | 'gif'
      width: number
      height: number
      durationMs: number
      sizeBytes: number
      pendingGifEncoding?: boolean
      frameCount?: number
      appTheme?: 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'
    } | null>
    saveRecordingPreview?: () => Promise<{ path: string; name: string } | null>
    copyRecordingPreview?: () => Promise<{ path: string; name: string } | null>
    revealRecordingPreviewFile?: (filePath: string) => Promise<void>
    rerecordFromPreview?: () => void
    closeRecordingPreview?: () => void
    pinCapture?: (payload: { sessionId: string; png: ArrayBuffer; x: number; y: number; width: number; height: number }) => Promise<void>
    setCaptureMouseThrough?: (enabled: boolean) => void
    setCaptureExcludeFromShot?: (enabled: boolean) => void
    grabCaptureRect?: (rect: { x: number; y: number; width: number; height: number }) => Promise<{ width: number; height: number; dataUrl: string } | null>
    sendCaptureScrollWheel?: (payload: { x: number; y: number; deltaY: number }) => Promise<boolean>
    cancelCaptureSession?: (sessionId: string) => void
    finishCapture?: (dataUrl: string) => Promise<void>
    cancelCapture?: () => Promise<void>
    onCaptureReady?: (callback: (payload: unknown) => void) => () => void
    requestCaptureShot?: () => Promise<unknown>
    notifyCaptureShown?: () => void

    /* 流式翻译 */
    startTranslateStream?: (options: {
      requestId: string
      url: string
      method?: string
      headers?: Record<string, string>
      body?: string
      timeout?: number
    }) => Promise<void>
    abortTranslateStream?: (requestId: string) => Promise<void>
    onTranslateStreamChunk?: (
      callback: (payload: { requestId: string; chunk: string }) => void
    ) => () => void
    onTranslateStreamEnd?: (
      callback: (payload: { requestId: string; error?: string }) => void
    ) => () => void
    onCaptureOcrRequest?: (callback: (dataUrl: string) => void) => () => void
    onCaptureCancelled?: (callback: () => void) => () => void
    /** 调试日志落盘（即发即忘） */
    debugLog?: (line: string) => void
    /**
     * 告诉主进程截图订阅已经挂好：主进程开始直推、不再留缓存，
     * 并把冷启动 / 页面刷新期间暂存的那张补推过来。
     */
    notifyCaptureOcrReady?: () => void

    /* light-ocr（PP-OCRv6 子进程）识别：依赖缺失时 unsupported，渲染层回退 tesseract */
    lightOcr?: (
      dataUrl: string,
      provider?: 'auto' | 'cpu' | 'apple',
      requestId?: number,
      stream?: boolean,
    ) => Promise<
      {
        status: 'ok'
        text: string
        lines?: Array<{ text: string; box: { x: number; y: number; width: number; height: number } }>
        imageWidth?: number
        imageHeight?: number
      }
      | { status: 'unsupported' }
      | { status: 'failed'; reason: string }
    >
    onOcrChunk?: (
      callback: (chunk: {
        requestId: number
        lines: Array<{ text: string; box: { x: number; y: number; width: number; height: number } }>
        imageWidth: number
        imageHeight: number
        progress: number
      }) => void,
    ) => () => void
    /** 识别进度。stage 只做文案归类；value 是本阶段进度（0~1），weight 是它在整条进度里的占比 */
    onOcrProgress?: (
      callback: (progress: {
        requestId: number
        stage: 'engine' | 'detect' | 'recognize'
        value: number
        weight?: number
        current?: number
        total?: number
      }) => void
    ) => () => void

    /* 草稿纸置顶小窗 */
    scratchOpen?: () => Promise<void>
    scratchClose?: () => Promise<void>
    scratchPin?: (pinned: boolean) => Promise<void>

    /* 剪贴板历史面板 */
    clipboardOpen?: () => Promise<void>
    clipboardClose?: () => Promise<void>
    clipboardList?: () => Promise<ClipboardEntry[]>
    clipboardUpdate?: (id: string, text: string) => Promise<ClipboardEntry[]>
    clipboardRemove?: (id: string) => Promise<ClipboardEntry[]>
    clipboardClear?: () => Promise<ClipboardEntry[]>
    clipboardCopyImage?: (imageDataUrl: string) => Promise<boolean>
    clipboardCopyFile?: (filePath: string) => Promise<{ ok: boolean; error?: string }>
    /** 按条目 id 复制图片（原图在磁盘，主进程按需读） */
    clipboardCopyImageById?: (entryId: string) => Promise<boolean>
    /** 上云用的剪贴板投影：图片已脱敏成【图片】，只回轻条目 */
    clipboardProjectForSync?: () => Promise<
      { id: string; type: 'text'; text: string; at: number }[]
    >
    onClipboardChanged?: (callback: (entries: ClipboardEntry[]) => void) => () => void

    /* 选中即粘贴到外部应用（需辅助功能授权） */
    clipboardOpenAccessibility?: () => Promise<void>
    permissionsGet?: () => Promise<{ accessibilitySupported: boolean; accessibility: boolean; pasteAvailable: boolean; platform: string }>
    permissionsRequestAccessibility?: () => Promise<boolean>
    marketQuotes?: (payload: { spot: string[]; contracts: string[] }) => Promise<{
      symbol: string; name: string; kind: 'contract' | 'spot'; asset: 'crypto' | 'equity'; price: number; changePercent: number;
      change: number; currency: string; fundingRate?: number; openInterest?: number; high24h?: number; low24h?: number;
      markPrice?: number; nextFundingTime?: number; fundingIntervalHours?: number; turnover24h?: number; longRatio?: number;
      open?: number; prevClose?: number; volume?: number; turnoverRate?: number; pe?: number; pb?: number;
      amplitude?: number; floatMarketCap?: number; marketCap?: number; updatedAt: number;
    }[]>
    marketHot?: (payload?: {
      limit?: number
      offset?: number
      assetFilter?: 'all' | 'crypto' | 'equity'
      force?: boolean
    }) => Promise<{
      items: Array<{
        symbol: string; name: string; kind: 'contract' | 'spot'; asset: 'crypto' | 'equity'; price: number; changePercent: number;
        change: number; currency: string; fundingRate?: number; openInterest?: number; high24h?: number; low24h?: number;
        markPrice?: number; nextFundingTime?: number; fundingIntervalHours?: number; turnover24h?: number; longRatio?: number;
        open?: number; prevClose?: number; volume?: number; turnoverRate?: number; pe?: number; pb?: number;
        amplitude?: number; floatMarketCap?: number; marketCap?: number; updatedAt: number;
      }>
      offset: number
      limit: number
      total: number
      hasMore: boolean
    }>
    marketNews?: (payload?: {
      page?: number
      pageSize?: number
      force?: boolean
    }) => Promise<{
      items: Array<{
        title: string
        url: string
        source: string
        publishedAt: string
        category: 'equity' | 'crypto' | 'exchange'
        sentiment: 'bull' | 'bear' | 'neutral'
      }>
      page: number
      pageSize: number
      totalCount: number
      hasMore: boolean
    }>
    marketCandles?: (payload: {
      symbol: string
      kind: 'contract' | 'spot'
      interval?: '1h' | '4h' | '1d'
    }) => Promise<number[]>
    marketSymbolNews?: (payload: {
      currency: string
      name?: string
      asset?: 'crypto' | 'equity'
      limit?: number
      force?: boolean
    }) => Promise<
      Array<{
        id: string
        title: string
        content: string
        source: string
        publishedAt: string
        category: 'equity' | 'crypto' | 'exchange'
        sentiment: 'bull' | 'bear' | 'neutral'
        url?: string
      }>
    >
    marketTrades?: (payload: {
      symbol: string
      kind: 'contract' | 'spot'
      asset?: 'crypto' | 'equity'
      limit?: number
    }) => Promise<{
      items: Array<{
        id: string
        side: 'buy' | 'sell'
        price: number
        amount: number
        notional: number
        at: number
      }>
      buyNotional: number
      sellNotional: number
      sampleCount: number
      updatedAt: number
    }>
    marketAccount?: () => Promise<{
      /** 失败的字段为 null（不是 0），渲染层据此显示 --，别把失败当成零资产/空仓 */
      total: number | null
      available: number | null
      unrealisedPnl: number | null
      /** 合约 total + 现货 USDT；总资产估值 = totalAsset + unrealisedPnl */
      totalAsset: number | null
      totalAssetSpot: number | null
      openPositions: Array<{
        contract: string
        symbol: string
        mode: string
        side: 'long' | 'short'
        size: number
        value: number
        entryPrice: number
        markPrice: number
        unrealisedPnl: number
        pnlPercent: number
        leverage: number
        liqPrice: number
        margin: number
      }> | null
      spotBalances: Array<{
        currency: string
        available: number
        locked: number
      }> | null
      balanceError?: string
      positionError?: string
      spotError?: string
      /** 有任意一个账户接口失败时为 true，成功的部分照常展示 */
      partial?: boolean
      updatedAt: number
    }>
    /** AI 研判报告：主进程从 fork 的 daily_stock_analysis 仓库拉 markdown */
    stockReportsConfig?: () => Promise<{ repo: string; reportsPath: string; branch: string }>
    stockReportsSaveConfig?: (patch: { repo?: string; reportsPath?: string; branch?: string }) => Promise<{
      repo: string
      reportsPath: string
      branch: string
    }>
    stockReportsList?: (payload?: { force?: boolean }) => Promise<{
      ok: boolean
      config: { repo: string; reportsPath: string; branch: string }
      reports: Array<{
        name: string
        path: string
        date: string
        content: string
        updatedAt: number
        symbols: string[]
      }>
      latestDate: string
      /** 最新一份报告的结构化 JSON（report_YYYYMMDD.json）；老报告没有时为 undefined */
      data?: {
        version: number
        date: string
        generatedAt: string
        stocks: Array<Record<string, unknown>>
        crypto: Array<Record<string, unknown>>
      }
      run?: { status: string; conclusion: string | null; createdAt: string; htmlUrl: string }
      error?: string
      cachedAt?: number
    }>
    stockReportsWatchlist?: () => Promise<{
      items: Array<{ code: string; label: string; kind: 'us' | 'cn' | 'hk' | 'crypto' }>
      stockList: string
    }>
    stockReportsSaveWatchlist?: (
      items: Array<{ code: string; label: string; kind: 'us' | 'cn' | 'hk' | 'crypto' }>,
    ) => Promise<{
      items: Array<{ code: string; label: string; kind: 'us' | 'cn' | 'hk' | 'crypto' }>
      stockList: string
    }>
    stockReportsRun?: (payload?: { stocks?: string }) => Promise<{ ok: boolean; message: string; htmlUrl?: string }>
    stockReportsProgress?: () => Promise<{
      active: boolean
      runId?: number
      workflowName?: string
      status?: string
      conclusion?: string | null
      createdAt?: string
      startedAt?: string
      updatedAt?: string
      htmlUrl?: string
      currentStepName?: string
      completedSteps?: number
      totalSteps?: number
      steps?: Array<{
        name: string
        status: string
        conclusion: string | null
        number: number
        startedAt: string | null
        completedAt: string | null
      }>
    }>
    stockReportsTokenStatus?: () => Promise<boolean>
    stockReportsSaveToken?: (token: string) => Promise<boolean>
    /** 只返回配置状态；Key 与 Secret 永远不会回传到渲染进程。 */
    gateCredentialsStatus?: () => Promise<{ configured: boolean; encryptionAvailable: boolean }>
    gateCredentialsSave?: (payload: { key: string; secret: string }) => Promise<{ configured: boolean; encryptionAvailable: boolean }>
    gateCredentialsClear?: () => Promise<{ configured: boolean; encryptionAvailable: boolean }>
    /** 云同步口令：真身在主进程（系统钥匙串 / 进程内存），这里只取一份显示副本 */
    syncSecretsLoad?: () => Promise<{
      workerToken: string
      encryptionPassword: string
      remembered: boolean
      available: boolean
    }>
    syncSecretsSave?: (payload: {
      workerToken?: string
      encryptionPassword?: string
      remember?: boolean
    }) => Promise<{ remembered: boolean; available: boolean }>
    syncSecretsClear?: () => Promise<void>
    /*
     * 可下载资源（内核 / 插件）。形状与 electron/resources.ts 的 ResourceStatus /
     * ResourceProgress 保持一致，这里照抄而不是 import —— 渲染层的类型图不该牵进
     * 主进程模块（那份文件 import 了 electron 与 fs）。
     */
    resourcesList?: () => Promise<
      Array<{
        id: string
        name: string
        description: string
        version: string
        state: 'ready' | 'missing' | 'downloading' | 'error'
        path: string
        sizeBytes?: number
        error?: string
        redownloadBlocked?: string
      }>
    >
    resourcesDownload?: (id: string, force?: boolean) => Promise<{ ok: boolean; error?: string }>
    onResourcesProgress?: (
      callback: (progress: { id: string; percent?: number; message?: string }) => void
    ) => () => void
    clipboardPaste?: (
      payload: {
        type: 'text' | 'image' | 'file'
        text?: string
        imageDataUrl?: string
        filePath?: string
      }
    ) => Promise<{ ok: boolean; reason?: 'no-module' | 'no-permission' | 'failed' }>
    /** 按条目 id 粘贴图片：主进程读原图文件 → base64 → 写剪贴板 → 模拟 ⌘V */
    clipboardPasteImage?: (
      entryId: string
    ) => Promise<{ ok: boolean; reason?: 'no-module' | 'no-permission' | 'failed' }>
    /** 剪贴板条目一键互传到局域网中转台 */
    clipboardSendToLan?: (
      entryId: string
    ) => Promise<{ ok: boolean; status?: LanStatus; outbox?: LanOutboxEntry[]; error?: string }>

    /* 文件局域网分享 */

    /* 文件哈希 */
    hashPick?: () => Promise<string[]>
    hashCompute?: (payload: { paths: string[]; algorithms: string[]; requestId: number }) => Promise<HashFileResult[]>
    onHashProgress?: (callback: (progress: HashFileProgress & { requestId: number }) => void) => () => void

    /* Speedtest® CLI（Ookla 官方，主进程跑二进制，进度以事件推送） */
    speedtestStart?: (options?: { useProxy?: boolean }) => Promise<{ id: number }>
    speedtestStop?: (id: number) => Promise<void>
    onSpeedtestEvent?: (callback: (event: SpeedtestIpcEvent) => void) => () => void

    /* 网络探测 */
    netInfoInterfaces?: () => Promise<LocalInterface[]>
    netInfoPublicIp?: (mode: 'direct' | 'proxy') => Promise<PublicIpResult>
    ipGeoLookup?: (ip?: string) => Promise<IpGeoLookupResult>
    ipGeoLookupBackup?: (ip?: string) => Promise<IpGeoLookupResult>
    ipGeoProbe?: (ip?: string) => Promise<IpGeoProbeBundle>
    calendarLocateAuto?: () => Promise<CalendarGeoLocationResult>
    calendarSearchCities?: (query: string) => Promise<CalendarCityCoord[]>
    calendarFetchWeather?: (payload: {
      city: string
      lat: number
      lon: number
    }) => Promise<CalendarDetailedWeatherResult>
    netPingStart?: (options: { host: string; count: number; intervalSec: number; timeoutSec: number; size: number }) => Promise<{ id: number; host: string }>
    netPingStop?: (id: number) => Promise<void>
    netTcpProbe?: (options: { host: string; port: number; timeoutMs: number }) => Promise<NetTcpResult>
    netHttpProbe?: (options: { url: string; timeoutMs: number }) => Promise<NetHttpResult>
    onNetPingEvent?: (callback: (event: NetPingEvent) => void) => () => void

    /* 文件路径（拖拽的 File 换成本地路径） */
    filePathsFromFiles?: (files: File[]) => string[]

    /* 局域网中转台 */
    lanStart?: () => Promise<LanStatus>
    lanStop?: () => Promise<LanStatus>
    lanStatus?: () => Promise<LanStatus>
    lanInboxList?: () => Promise<LanInboxEntry[]>
    lanInboxThumb?: (id: string) => Promise<string | null>
    lanInboxImage?: (id: string) => Promise<LanImagePayload | null>
    lanPeers?: () => Promise<LanPeer[]>
    lanPeerRename?: (id: string, alias: string) => Promise<LanPeer[]>
    lanPeerRemove?: (id: string) => Promise<LanPeer[]>
    lanInboxCopy?: (id: string) => Promise<boolean>
    lanInboxReveal?: (id: string) => Promise<void>
    lanInboxUpdateText?: (id: string, text: string) => Promise<LanInboxEntry | null>
    lanInboxDelete?: (id: string) => Promise<boolean>
    lanInboxClear?: () => Promise<void>
    lanOutboxList?: () => Promise<LanOutboxEntry[]>
    lanOutboxPick?: () => Promise<LanOutboxEntry[]>
    lanOutboxAddFiles?: (paths: string[]) => Promise<LanOutboxEntry[]>
    lanOutboxAddText?: (text: string) => Promise<LanOutboxEntry[]>
    lanOutboxUpdateText?: (id: string, text: string) => Promise<LanOutboxEntry[]>
    lanOutboxRemove?: (id: string) => Promise<LanOutboxEntry[]>
    lanOutboxClear?: () => Promise<LanOutboxEntry[]>
    lanSetAutoCopy?: (on: boolean) => Promise<void>
    onLanInboxReceived?: (callback: (entry: LanInboxEntry) => void) => () => void
    onLanOutboxChanged?: (callback: (entries: LanOutboxEntry[]) => void) => () => void

    /* 端口占用排查 */
    portsCommon?: () => Promise<number[]>
    portsInspect?: (ports: number[]) => Promise<PortInspectResult[]>
    portsKill?: (pid: number) => Promise<{ ok: boolean; pid: number; error?: string }>

    /* 托盘状态显示（内存占用等），配置在设置面板里改 */
    trayStatusGet?: () => Promise<TrayStatusConfig>
    trayStatusSet?: (cfg: Partial<TrayStatusConfig>) => Promise<TrayStatusConfig>

    /* 电脑配置与内存检测 */
    systemInfo?: () => Promise<import('./types/system').SystemHardwareInfo>
    systemProcessList?: () => Promise<import('./types/system').AppProcessMemory[]>
    systemLive?: () => Promise<import('./types/system').SystemLive>
    systemLiveProcesses?: () => Promise<import('./types/system').LiveProcess[]>
    systemVolumes?: () => Promise<import('./types/system').DiskVolume[]>
    systemProcessIcons?: (paths: string[]) => Promise<Record<string, string | null>>
    systemProcessSignal?: (pids: number[], action: 'suspend' | 'resume') => Promise<{ ok: boolean; failed: number }>
    systemSpawn?: (command: string) => Promise<{ ok: boolean; pid?: number; error?: string }>
    systemStartupList?: () => Promise<import('./types/system').StartupItem[]>
    systemStartupToggle?: (id: string, enabled: boolean) => Promise<{ ok: boolean; error?: string }>
    systemKillProcess?: (pid: number) => Promise<{ ok: boolean; pid: number; error?: string }>
    systemDevTools?: () => Promise<{ id: string; name: string; installed: boolean; version?: string; path?: string }[]>
    clipboardPasteAvailable?: () => Promise<boolean>
    clipboardPastePermission?: () => Promise<boolean>
    clipboardRequestPermission?: () => Promise<boolean>
    clipboardOpenAccessibility?: () => Promise<void>
    /** 释放可回收内存（macOS：/usr/sbin/purge，清文件缓存；用户在管理员密码框取消时 cancelled=true） */
    memoryRelease?: () => Promise<{ ok: boolean; message: string; cancelled?: boolean }>
  }
}

/** 文件哈希的单个文件结果 */
interface HashFileResult {
  path: string
  name: string
  size: number
  digests: Partial<Record<'md5' | 'sha1' | 'sha256' | 'sha512', string>>
  error?: string
}

interface HashFileProgress {
  path: string
  readBytes: number
  totalBytes: number
}

/** 本机 IPv4 网卡 */
interface LocalInterface {
  name: string
  kind: 'wifi' | 'ethernet' | 'virtual'
  address: string
  netmask: string
  cidr: string
  mac: string
}

/** 公网出口 IP 查询结果 */
interface PublicIpResult {
  ok: boolean
  ip: string | null
  via: string | null
  error?: string
}

/** IP 地址检测：归属地查询结果 */
interface IpGeoLookupResult {
  ok: boolean
  ip: string
  country: string
  region: string
  city: string
  timezone: string
  latitude: number | null
  longitude: number | null
  asn: string
  organization: string
  usedBackup: boolean
  source: 'geojs' | 'ipwhois'
  sourceLabel: string
  rawJson: string
  error?: string
  isSelfLookup: boolean
}

interface IpGeoIfaceAddr {
  name: string
  family: 'IPv4' | 'IPv6'
  address: string
  internal: boolean
  cidr: string | null
}

interface IpGeoDnsInfo {
  nameservers: string[]
  source: string
  error?: string
}

interface IpGeoProbeBundle {
  dns: IpGeoDnsInfo
  interfaces: IpGeoIfaceAddr[]
  ptr: string | null
  ptrError?: string
}

/** Speedtest® CLI 推送给渲染层的事件（带运行 id） */
type SpeedtestIpcEvent =
  | { id: number; kind: 'status'; status: 'checking' | 'downloading' | 'ready' | 'starting' }
  | {
      id: number
      kind: 'progress'
      phase: 'ping' | 'download' | 'upload'
      progress: number
      mbps: number | null
      pingMs: number | null
      jitterMs: number | null
      serverName?: string
      serverLocation?: string
      isp?: string
    }
  | {
      id: number
      kind: 'result'
      downloadMbps: number
      uploadMbps: number
      pingMs: number
      jitterMs: number
      packetLoss: number | null
      isp: string
      serverName: string
      serverLocation: string
      serverId: number | null
      resultUrl: string | null
      externalIp: string | null
    }
  | { id: number; kind: 'error'; message: string }
  | { id: number; kind: 'done'; code: number | null }

/** 网络探测：ping 的单条事件 */
type NetPingEvent =
  | { id: number; kind: 'reply'; seq: number; ms: number; ttl: number | null }
  | { id: number; kind: 'timeout'; seq: number }
  | { id: number; kind: 'error'; message: string }
  | { id: number; kind: 'done'; code: number | null }

interface NetTcpResult {
  ok: boolean
  ms: number | null
  error?: string
}

interface NetHttpResult {
  ok: boolean
  status: number | null
  dnsMs: number | null
  ttfbMs: number | null
  server: string | null
  error?: string
}

/** 局域网中转台：服务状态 */
interface LanStatus {
  running: boolean
  /** 对方扫码打开的地址；没有可用局域网地址时为 null */
  url: string | null
}

/** 局域网中转台：对端设备类型（按 UA + 落地页报上来的 Client Hints 判断） */
type LanDeviceKind = 'phone' | 'tablet' | 'desktop' | 'bot' | 'unknown'

/** 局域网中转台：一台连过的对端设备 */
interface LanPeer {
  id: string
  /** 对方在落地页填的名字；没填就是按 UA 推断出来的型号 */
  name: string
  /** 本机给这台设备起的备注名；优先于 name 显示，没有备注时不存在 */
  alias?: string
  /** true = 名字是对方自己填的 */
  named: boolean
  kind: LanDeviceKind
  os: string
  browser: string
  model: string
  ip: string
  ua: string
  screen: string
  language: string
  firstSeen: number
  lastSeen: number
  requests: number
  uploads: number
  downloads: number
  online: boolean
}

/** 局域网中转台：大图预览（原字节直出，或主进程解码后按需降采样） */
interface LanImagePayload {
  dataUrl: string
  downscaled: boolean
  width: number
  height: number
  bytes: number
}

/** 局域网中转台：对端发来的一条内容 */
type LanInboxEntry =
  | { kind: 'file'; id: string; name: string; size: number; mime: string; receivedAt: number; peerId?: string; peerName?: string }
  | { kind: 'text'; id: string; text: string; receivedAt: number; peerId?: string; peerName?: string; edited?: boolean }

/** 局域网中转台：电脑发给对端的一条内容 */
type LanOutboxEntry =
  | { kind: 'file'; id: string; name: string; size: number; path: string; addedAt: number }
  | { kind: 'text'; id: string; text: string; addedAt: number; edited?: boolean }

/** 一条剪贴板历史记录 */
interface ClipboardEntry {
  id: string
  /** 'text' 文本，'image' 图片，'file' 文件 */
  type: 'text' | 'image' | 'file'
  /** type='text' 时的正文 */
  text?: string
  /**
   * type='image' 时的 PNG dataURL —— 只在「采集瞬间 → 主进程落盘」这一内存
   * 通道里存在；持久化历史里不再内嵌 base64（图片已改为文件态存储）。
   */
  imageDataUrl?: string
  /**
   * type='image' 时磁盘上的原图文件指针（clipboard-images/<imageId>.png）。
   * 面板缩略图用 appdata://clipboard-images/<imageId>.png 直读，粘贴走 clipboardPasteImage。
   */
  imageId?: string
  /** type='image' 时原图字节数（不经解码即可显示大小） */
  imageBytes?: number
  /** type='file' 时的绝对路径 */
  filePath?: string
  /** 采集时刻（毫秒时间戳） */
  at: number
  /** 原文超长被截断 */
  truncated?: boolean
}

type DeskflowRole = 'server' | 'client'
type DeskflowSessionMode = 'idle' | 'hosting' | 'controlled'
type DeskflowDirection = 'left' | 'right' | 'up' | 'down'
type DeskflowModifierTarget = 'ctrl' | 'super' | 'alt' | 'meta' | 'shift' | 'none'
interface DeskflowModifierMap {
  ctrl?: DeskflowModifierTarget
  super?: DeskflowModifierTarget
  alt?: DeskflowModifierTarget
}
type DeskflowModifierPreset = 'default' | 'mac-to-win' | 'win-to-mac' | 'custom'
type DeskflowCoreSource = 'custom' | 'cached' | 'system' | 'missing'

interface DeskflowPairedDevice {
  id: string
  name: string
  screenName: string
  platform: string
  direction: DeskflowDirection
  modifierPreset: DeskflowModifierPreset
  modifierMap?: DeskflowModifierMap
  fingerprint: string
  lastIp: string
  ctrlPort: number
  dataPort: number
  pairedAt: number
  lastSeen: number
}

interface DeskflowLegacyPendingDevice {
  name: string
  direction: DeskflowDirection
  modifierPreset: DeskflowModifierPreset
  modifierMap?: DeskflowModifierMap
}

interface DeskflowConfig {
  deviceId: string
  computerName: string
  pairedDevices: DeskflowPairedDevice[]
  legacyPendingDevices: DeskflowLegacyPendingDevice[]
  enableClipboard: boolean
  clipboardSizeKb: number
  preventSleep: boolean
  relativeMouseMoves: boolean
  enableSwitchDelay: boolean
  switchDelayMs: number
  invertYScroll: boolean
  invertXScroll: boolean
  autoStartOnBoot: boolean
  toggleHostShortcut: string
  customBinaryPath: string
}

interface DeskflowDiscoveredPeer {
  id: string
  name: string
  screenName: string
  ips: string[]
  ip: string
  ctrlPort: number
  dataPort: number
  platform: string
  source: 'udp' | 'mdns' | 'both'
  lastSeen: number
}

interface DeskflowPeerLiveStatus {
  id: string
  online: boolean
  ip: string
  mode: DeskflowSessionMode
  lastHeartbeatAt: number | null
  dataConnected: boolean
}

interface DeskflowIncomingPairRequest {
  requestId: string
  fromId: string
  fromName: string
  fromScreenName: string
  fromIp: string
  platform: string
  fingerprint: string
  receivedAt: number
}

interface DeskflowOutgoingPairState {
  targetId: string
  targetName: string
  fingerprint: string
  startedAt: number
}

interface DeskflowNetInterfaceInfo {
  name: string
  address: string
  netmask: string
  broadcast: string
  isVirtual: boolean
}

interface DeskflowDiagnostics {
  localIps: string[]
  interfaces: DeskflowNetInterfaceInfo[]
  udpBound: boolean
  mdnsBound: boolean
  ctrlPortListening: boolean
  ctrlPort: number
  dataPort: number
  firewallStatus: 'ok' | 'missing' | 'unknown' | 'not-applicable'
  firewallMessage: string
  lastPacketReceivedAt: number | null
  lastPacketFrom: string
}

interface DeskflowLegacyServiceInfo {
  installed: boolean
  running: boolean
  busy: boolean
  error: string
}

interface DeskflowRuntimeState {
  deviceId: string
  screenName: string
  coreInstalled: boolean
  coreSource: DeskflowCoreSource
  coreVersion: string
  coreBinaryPath: string
  coreDownloadUrl: string | null
  downloading: boolean
  downloadPct: number
  downloadStage: string
  mode: DeskflowSessionMode
  switching: boolean
  activeHostId: string | null
  activeHostName: string
  coreRunning: boolean
  pid: number | null
  startedAt: number | null
  activeScreen: string
  lastError: string
  platform: string
  accessibilityTrusted: boolean
  discoveredPeers: DeskflowDiscoveredPeer[]
  peerStatuses: Record<string, DeskflowPeerLiveStatus>
  incomingPairRequests: DeskflowIncomingPairRequest[]
  outgoingPair: DeskflowOutgoingPairState | null
  diagnostics: DeskflowDiagnostics
  legacyService: DeskflowLegacyServiceInfo
}

interface DeskflowLogEntry {
  id: number
  ts: number
  level: 'info' | 'warn' | 'error' | 'debug'
  text: string
}

type DeskflowPushEvent =
  | { type: 'state'; state: DeskflowRuntimeState }
  | { type: 'log'; entry: DeskflowLogEntry }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; message: string }
