import './devUserData'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, safeStorage, screen, session, Tray, globalShortcut, Notification, nativeImage, shell } from 'electron'
import path from 'path'
import fs from 'fs'
import { execFileSync } from 'child_process'
import Store from 'electron-store'
import {
  applyProxyConfig,
  fetchViaNet,
  fetchViaNetStream,
  getProxyConfig,
  setProxyConfig,
  testGoogleTranslate,
  type ProxyConfig,
} from './netFetch'
import { getSystemProxy, restoreSystemDnsSync, setSystemProxy, type SystemProxyConfig } from './systemProxy'
/*
 * 代理工作台（Proxies）。旧的 proxyClient.ts 被整体替换为 electron/proxy/ 子系统：
 * 内核、订阅、规则、TUN、MITM 都归它管，这里只引入入口：IPC 安装、退出清理、托盘动作。
 */
import {
  installProxyIpc,
  initializeProxySystem,
  autoStartProxyIfEnabled,
  shutdownProxySystem,
  getTraySnapshot,
  getTraySpeed,
  setTraySpeedWanted,
  setProxyWindowVisible,
  forceKillCore,
  proxyActions,
  copyTerminalCommand,
} from './proxy'
import {
  autoStartDeskflowIfEnabled,
  DEFAULT_TOGGLE_SHORTCUT,
  installDeskflowIpc,
  shutdownDeskflow,
  toggleDeskflowHost,
} from './deskflow'
import { buildProxyTrayItems } from './proxy/tray'
import { registerTrafficStatsIpc } from './proxy/trafficStats'
import { migrateUserDataIfNeeded } from './migrateUserData'
import {
  isBulkKey,
  bulkGet,
  bulkSet,
  bulkDelete,
  migrateBulkKeysFromConfigSync,
  flushBulkStoreSync,
  promoteKeyToBulk,
  serializedSizeOf,
  BULK_THRESHOLD_BYTES,
} from './bulkStore'
import {
  deleteImageFiles,
  getImageFilePath,
  installClipProtocolHandler,
  loadImageDataUrl,
  removeOrphanImageFiles,
  registerClipProtocolScheme,
  saveImageEntryToDisk,
} from './clipboardImages'
import {
  addOutboxFiles,
  addOutboxText,
  clearInbox,
  clearOutbox,
  copyInboxItem,
  deleteInboxItem,
  listInbox,
  listOutbox,
  listPeers,
  readInboxImage,
  readInboxThumb,
  removeOutbox,
  removePeer,
  renamePeer,
  rotateLanToken,
  revealInboxItem,
  setAutoCopy,
  setInboxListener,
  startLanTransfer,
  status as lanStatus,
  stopLanTransfer,
  updateInboxText,
  updateOutboxText,
} from './lanTransfer'
import { COMMON_PORTS, inspectPort, killProcess } from './ports'
import { httpProbe, startPing, tcpProbe, validateHost, validatePort, type PingOptions } from './netProbe'
import { startSpeedtest } from './speedtest'
import { listLocalInterfaces, queryPublicIp } from './netInfo'
import { collectProbeBundle, lookupBackupOnly, lookupIpGeo } from './ipGeo'
import {
  fetchDetailedWeather,
  locateCityByDnsLeak,
  searchCities,
} from './calendarService'
import { HASH_ALGORITHMS, hashFiles, type HashAlgorithm } from './hashFile'
import { chooseCloneDestination, chooseRepository, inspectCommit, inspectRepository, readStagedDiff, runGitClone, runGitOperation, cancelGitOperation } from './gitService'
import {
  getMemoryQuickStat,
  getSystemHardwareInfo,
  getProcessMemoryList,
  releaseMemory,
  checkDeveloperTools,
  type MemoryQuickStat,
} from './systemInfo'
import {
  renderTrayDual,
  renderTrayIcon,
  renderTrayStack,
  formatTrayMoney,
  disposeTrayPainter,
  type TrayCell,
  type TrayColumn,
  type TrayProxyBadge,
} from './trayDisplay'
import {
  sampleSystemLive,
  listLiveProcesses,
  listVolumes,
  getProcessIcons,
  signalProcesses,
  spawnTask,
  listStartupItems,
  setStartupItemEnabled,
} from './systemMonitor'
import { setupAutoUpdater } from './updater'
import {
  fetchMarketCandles,
  fetchMarketNews,
  fetchMarketQuotes,
  fetchMarketSymbolNews,
  fetchMarketTrades,
  fetchHotFutures,
  fetchGateAccount,
  getGateCredentialGeneration,
  hasGateCredentials,
  invalidateGateCredentialGeneration,
  setGateCredentials,
  SYMBOL_NAMES,
  type GateAccountData,
  type MarketQuote,
} from './marketData'
import { registerStockReportsIpc } from './stockReports'
import { CaptureSessionController } from './capture/session'
import { installCaptureProtocolHandler } from './capture/protocol'
import { closeAllPinnedCaptureWindows, openPinnedCaptureWindow } from './capture/pin'
import {
  closeRecordingPreviewWindow,
  commitRecordingPreviewMedia,
  copyRecordingPreviewToClipboard,
  isRecordingPreviewSender,
  openRecordingPreviewGifJobWindow,
  openRecordingPreviewWindow,
  revealRecordingPreviewFile,
  saveRecordingPreviewFile,
  sendRecordingPreviewMeta,
  takeRecordingPreviewGifJob,
} from './capture/recordingPreview'
import { getDesktopSourceIdForDisplay, grabScreenRect } from './capture/grab'
import { markCaptureRendererLoading, markCaptureRendererReady } from './capture/destination'
import { lightOcrRecognize, shutdownLightOcr } from './lightOcr'
import { initDebugLog, mainLog, registerRendererLogIpc } from './debugLog'
import {
  loadSyncSecrets,
  saveSyncSecrets,
  clearSyncSecrets,
} from './syncSecrets'
import { downloadResource, listResources } from './resources'
import {
  MAX_ENTRIES,
  buildEntry,
  shouldCapture,
  startClipboardWatch,
  type ClipboardEntry,
} from './clipboardHistory'
import {
  lastPasteFailure,
  openAccessibilitySettings,
  isPasteAvailable,
  isPasteTrusted,
  requestPastePermission,
  pasteModuleLoadError,
  pasteToFocusedApp,
  pasteImageToFocusedApp,
  pasteFileToFocusedApp,
  copyImageToClipboard,
  writeFileToClipboard,
  writeClipboardPayload,
} from './pasteToApp'
import type { IpcMainInvokeEvent } from 'electron'

/**
 * 本地原生 addon（native/ 目录编译出的 .node）：给剪贴板窗口设置
 * nonactivatingPanel mask，让它交互时不激活 app。这是 Electron 原生
 * focusable 选项给不了的（focusable 只控制 key window，挡不住 app 激活）。
 *
 * 编译不出 .node 或平台不对就返回 null，调用方退回 focusable: false +
 * showInactive 的过渡方案，保证非 mac 平台不崩。
 */
interface NativeMacWindowAddon {
  makeNonActivating?: (handle: Buffer) => void
  disableWindowAnimation?: (handle: Buffer) => void
  prepareNonActivatingPanel?: (handle: Buffer) => void
  showNonActivatingPanel?: (handle: Buffer) => void
  listVisibleWindows?: () => Array<{ x: number; y: number; width: number; height: number; title: string }>
  sendScrollWheel?: (x: number, y: number, deltaY: number) => void
}

let nativeMacWindowAddon: NativeMacWindowAddon | null | undefined

function loadNativeMacWindowAddon(): NativeMacWindowAddon | null {
  if (process.platform !== 'darwin') return null
  if (nativeMacWindowAddon !== undefined) return nativeMacWindowAddon
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const modulePath = app.isPackaged
      ? path.join(process.resourcesPath, 'native/nonactivating.node')
      : path.join(__dirname, '../native')
    nativeMacWindowAddon = require(modulePath) as NativeMacWindowAddon
  } catch (error) {
    nativeMacWindowAddon = null
    console.warn('[clipboard] 不抢焦点组件加载失败，退回鼠标操作模式：', error)
  }
  return nativeMacWindowAddon
}

function loadNonactivating(): ((handle: Buffer) => void) | null {
  const fn = loadNativeMacWindowAddon()?.makeNonActivating
  return typeof fn === 'function' ? fn : null
}

function loadDisableWindowAnimation(): ((handle: Buffer) => void) | null {
  const fn = loadNativeMacWindowAddon()?.disableWindowAnimation
  return typeof fn === 'function' ? fn : null
}

function loadPrepareNonActivatingPanel(): ((handle: Buffer) => void) | null {
  const fn = loadNativeMacWindowAddon()?.prepareNonActivatingPanel
  return typeof fn === 'function' ? fn : null
}

function loadShowNonActivatingPanel(): ((handle: Buffer) => void) | null {
  const fn = loadNativeMacWindowAddon()?.showNonActivatingPanel
  return typeof fn === 'function' ? fn : null
}

function loadListVisibleWindows(): (() => Array<{ x: number; y: number; width: number; height: number; title: string }>) | null {
  const fn = loadNativeMacWindowAddon()?.listVisibleWindows
  return typeof fn === 'function' ? fn : null
}

function loadSendScrollWheel(): ((x: number, y: number, deltaY: number) => void) | null {
  const fn = loadNativeMacWindowAddon()?.sendScrollWheel
  return typeof fn === 'function' ? fn : null
}

/**
 * 剪贴板面板是否允许获取键盘焦点：
 * - 原生 nonactivating addon 可用时：可收键盘且不激活 app；
 * - 开发模式（isDevInstance）：本地未编译 nonactivating.node 时也放开聚焦，
 *   避免搜索框与局域网互传输入框无法打字。
 */
function canClipboardWindowFocus(): boolean {
  return Boolean(loadNonactivating()) || isDevInstance
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null

/**
 * 活跃系统通知池。
 *
 * Electron 的 `Notification` 在 macOS 上必须持续持有引用，否则实例可能在
 * `show()` 返回后被垃圾回收，导致通知根本不弹出（不会报错，静默失败）。
 * 把每条弹出的通知都塞进池里，关闭/错误时再移除，确保显示周期内对象被引用。
 */
const activeNotifications = new Set<Notification>()

function releaseNotification(n: Notification) {
  activeNotifications.delete(n)
}
/**
 * 最近持有过焦点的 devNotes 自家窗口（主窗口 / 草稿纸 / 工具小窗）。
 *
 * 剪贴板面板在应用内唤起时的粘贴目标就是它 —— 那个场景里模拟 ⌘V 的落点
 * 取决于「同一 app 内 key window 还给谁」，测不准；自己记录焦点是唯一可靠的。
 * 由 trackOwnWindowFocus 在各窗口创建处挂上 'focus' 监听；剪贴板面板与
 * 截图遮罩自己不登记（前者是粘贴源，后者是瞬时遮罩，都不该成为粘贴目标）。
 */
let lastFocusedOwnWindow: BrowserWindow | null = null

/** 建出属于自己的可交互窗口后挂一次：把它的 focus 记成候选粘贴目标 */
function trackOwnWindowFocus(win: BrowserWindow): void {
  win.on('focus', () => {
    if (!win.isDestroyed()) lastFocusedOwnWindow = win
  })
}

/**
 * 应用内唤起剪贴板面板时的粘贴目标判定，clipboard-paste / clipboard-paste-image 共用。
 *
 * 面板是 non-activating 的：devNotes 自己在前台时，目标就是最近持有焦点的
 * 自家窗口 —— 这种场景下模拟 ⌘V 的落点测不准（面板自己就是同 app 的 key
 * window），要走 webContents.paste() 的内部通道。devNotes 不在前台返回 null，
 * 调用方落回「模拟 ⌘V 给前台外部应用」的原路径。
 */
function selfPasteTarget(): BrowserWindow | null {
  const win = lastFocusedOwnWindow
  if (!win || win.isDestroyed() || !win.isVisible()) return null
  const appActive =
    process.platform === 'darwin'
      ? typeof app.isActive === 'function' && app.isActive()
      : // 非 macOS 的面板用 focusable:false + showInactive，不截走焦点 ——
        // 目标窗口自己还握着系统焦点
        win.isFocused()
  return appActive ? win : null
}
/** 已在退出流程中：截图回退不能在这时再开新窗口 */
let quitting = false
/** 草稿纸小窗。单例 —— 反复唤起只把它调出来，不开第二个 */
let scratchWindow: BrowserWindow | null = null
/** 剪贴板取词面板。同样是单例 */
let clipboardWindow: BrowserWindow | null = null
/** 剪贴板面板打开系统文件选择框时临时抑制 blur 自动隐藏 */
let suppressClipboardBlurHide = false
/**
 * 面板最近一次拿到的列表。
 *
 * 面板隐藏期间主进程不再推全量（上万条数据的克隆不便宜），所以它内存里的
 * 列表可能过期。唤起时主进程先把这个缓存放进来、再 show，面板读缓存即刻
 * 显示最新内容 —— 缓存由主进程每次改动列表时同步维护，永远是当前真值。
 */
let lastClipboardList: ClipboardEntry[] = []

/**
 * 列表变动的唯一出口：更新内存列表 / 缓存 / 落盘，面板可见才推。
 *
 * clipboard-history 属于 bulkStore 大 key，读写必须统一走 bulkGet / bulkSet
 * （落盘到 bulk-store/clipboard-history.json）；若直接写回 config.json，
 * 下次启动会被 migrateBulkKeysFromConfigSync 当作残余大 key 剔除。
 * 全仓库不再允许直接给 clipboardEntries 赋值 —— 漏一次缓存或漏一次落盘，
 * 面板就会显示旧数据、重启就丢历史。加/删/清/迁移/渲染层回写统一走这里。
 */
function commitClipboardEntries(next: ClipboardEntry[], persist = true): void {
  clipboardEntries = next
  lastClipboardList = next
  if (persist) {
    bulkSet(CLIPBOARD_HISTORY_KEY, next)
    // 清理 config.json 中可能残留的旧副本，避免下次启动迁移时重复搬运或混淆真值
    if (store.has(CLIPBOARD_HISTORY_KEY)) store.delete(CLIPBOARD_HISTORY_KEY)
  }
  if (clipboardWindow && !clipboardWindow.isDestroyed() && clipboardWindow.isVisible()) {
    clipboardWindow.webContents.send('clipboard:changed', next)
  }
}
/** 剪贴板轮询计时器 */
let clipboardTimer: NodeJS.Timeout | null = null
/** 进行中的流式翻译请求，按 requestId 索引，供中途中断 */
const streamHandles = new Map<string, { abort: () => void }>()

// 必须在 new Store() 之前执行：migrateUserDataIfNeeded 决定本次启动读哪个 userData 目录
// privileged scheme 必须在 ready 前登记，错过时机注册会直接抛错
// migrateBulkKeysFromConfigSync 将 config.json 里几十 MB 的大 key 拆解到独立 bulk 文件，防止 store.set 锁死主进程
migrateUserDataIfNeeded()
registerClipProtocolScheme()
migrateBulkKeysFromConfigSync()
// 代理子系统：清掉与当前内核版本不符的旧二进制缓存（真正的安装 / 启动在 startProxy 时做）
initializeProxySystem()

const store = new Store()

const captureSession = new CaptureSessionController({
  getMainWindow: () => mainWindow,
  ensureMainWindow: () => {
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow()
    return mainWindow
  },
  applyNonActivating: (handle) => loadNonactivating()?.(handle),
  disableWindowAnimation: (handle) => loadDisableWindowAnimation()?.(handle),
  prepareNonActivatingPanel: (handle) => loadPrepareNonActivatingPanel()?.(handle),
  showNonActivatingPanel: (handle) => loadShowNonActivatingPanel()?.(handle),
  listVisibleWindows: () => loadListVisibleWindows()?.() ?? [],
  getAppTheme: () => {
    const prefs = store.get('ui-prefs-persist-v1') as { state?: { appTheme?: unknown } } | undefined
    const raw = prefs?.state?.appTheme
    if (raw === 'macaron' || raw === 'frosted-macaron') return 'macaron'
    if (raw === 'tiangong-night' || raw === 'night') return 'tiangong-night'
    if (raw === 'tiangong-jade' || raw === 'jade') return 'tiangong-jade'
    return 'glass'
  },
  getHideMainWindow: () => Boolean(store.get('capture-hide-main-window', false)),
  setHideMainWindow: (enabled: boolean) => {
    store.set('capture-hide-main-window', Boolean(enabled))
  },
})

/*
 * 异常退出时把系统 DNS 还原回去。
 *
 * 正常退出走 before-quit → shutdownProxySystem → restoreSystemDns；但进程被 CI / 终端
 * Ctrl+C / 系统发 SIGTERM 时不会走 Electron 的退出事件，DNS 停在 TUN 网关，内核一没，
 * 整个系统就解析不了域名（等于断网）。这里同步还原，宁可多阻塞几毫秒也不能留下坏状态。
 * 只处理非 WIN32：Windows 的系统 DNS 由 libuv 的 resolver 读注册表，改 / 还原走另一套。
 */
function installDnsExitGuard(): void {
  if (process.platform !== 'darwin') return
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    try {
      restoreSystemDnsSync(store)
    } catch {
      /* 退出路径上不再抛错 */
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      restore()
      app.quit()
    })
  }
  /* 兜底：主进程即将退出时再收一次（无论走哪条路径） */
  process.on('exit', restore)
}
installDnsExitGuard()
/* 退出兜底：防止 500ms 防抖窗口内收到信号或快速重启时丢失最近复制的剪贴板/笔记 */
process.on('exit', () => {
  flushBulkStoreSync()
})

const GATE_CREDENTIALS_KEY = 'gate.credentials.encrypted.v1'
interface GateCredentialStatus { configured: boolean; encryptionAvailable: boolean }

function gateCredentialStatus(): GateCredentialStatus {
  return { configured: hasGateCredentials(), encryptionAvailable: safeStorage.isEncryptionAvailable() }
}

/* safeStorage 在 macOS 使用 Keychain、Windows 使用 DPAPI；store 里只落密文，不明文保存 Secret。 */
function loadGateCredentials() {
  setGateCredentials('', '')
  const saved = store.get(GATE_CREDENTIALS_KEY) as { key?: unknown; secret?: unknown } | undefined
  if (!saved || typeof saved.key !== 'string' || typeof saved.secret !== 'string' || !safeStorage.isEncryptionAvailable()) return
  try {
    setGateCredentials(
      safeStorage.decryptString(Buffer.from(saved.key, 'base64')),
      safeStorage.decryptString(Buffer.from(saved.secret, 'base64')),
    )
  } catch {
    /* 钥匙串不可用或密文损坏时按未配置处理，不把解密错误暴露给渲染层。 */
    setGateCredentials('', '')
  }
}

function saveGateCredentials(payload: { key: string; secret: string }): GateCredentialStatus {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法使用安全存储，请检查系统钥匙串')
  const key = typeof payload?.key === 'string' ? payload.key.trim() : ''
  const secret = typeof payload?.secret === 'string' ? payload.secret.trim() : ''
  if (!/^[A-Za-z0-9]{16,128}$/.test(key) || !/^[A-Za-z0-9]{16,128}$/.test(secret)) {
    throw new Error('请输入有效的 Gate.io API Key 与 Secret')
  }
  store.set(GATE_CREDENTIALS_KEY, {
    key: safeStorage.encryptString(key).toString('base64'),
    secret: safeStorage.encryptString(secret).toString('base64'),
  })
  setGateCredentials(key, secret)
  return gateCredentialStatus()
}

// 外部打开 .md 文件(md 文件关联)相关状态
const pendingOpenFiles = new Set<string>()
let rendererReady = false
const OPEN_FILE_EXTS = new Set(['.md', '.markdown'])

/**
 * 全局快捷键：配置存 electron-store，键位由设置界面写入。
 *
 * 注册动作全在主进程 —— 渲染进程的 window 键盘事件只在应用聚焦时才有，
 * 要做到「在其他应用里也能唤起」必须走 globalShortcut。
 */

/** 存储键名。与 src/utils/shortcutSettings.ts 的 SHORTCUT_STORAGE_KEY 一致 */
const SHORTCUT_STORAGE_KEY = 'shortcut-bindings'

/** 主进程认得的全局快捷键：id -> 按下时的行为 */
const GLOBAL_SHORTCUT_ACTIONS: Record<string, () => void> = {
  'toggle-window': () => {
    if (!mainWindow) return
    mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show()
  },
  'open-translate': () => {
    void focusWindowAndOpenTool('text-translate')
  },
  'screenshot-translate': () => {
    void openCapture('translate')
  },
  'open-screenshot': () => {
    void openCapture('screenshot')
  },
  // 草稿纸是独立小窗，跟主窗口的显隐无关 —— 主窗口收进托盘时它照样能唤出来
  'open-scratchpad': () => {
    openScratchWindow()
  },
  'open-clipboard': () => {
    openClipboardWindow()
  },
  'deskflow-toggle-host': () => {
    void toggleDeskflowHost()
  },
}

/** 主进程侧的默认键位。渲染端的默认值在 shortcutSettings.ts，两边要保持一致 */
const GLOBAL_SHORTCUT_DEFAULTS: Record<string, string> = {
  'toggle-window': 'Alt+Shift+F',
  'open-translate': 'Alt+Shift+T',
  'screenshot-translate': 'Alt+Shift+S',
  'open-screenshot': 'Alt+Shift+X',
  'open-scratchpad': 'Alt+Shift+N',
  'open-clipboard': 'Alt+Shift+V',
  'deskflow-toggle-host': DEFAULT_TOGGLE_SHORTCUT,
}

/** 读用户配置的快捷键表；读不到就用默认值 */
function readShortcutMap(): Record<string, string> {
  const saved = store.get(SHORTCUT_STORAGE_KEY)
  const map = { ...GLOBAL_SHORTCUT_DEFAULTS }
  if (saved && typeof saved === 'object') {
    /*
     * 全量透传，而不只是回全局五条。
     *
     * get-shortcuts 是渲染端 refreshShortcutMap 的「真值来源」：早先只回全局键，
     * 渲染端 mergeShortcutMap 拿不到 app 键（save-note / new-note 这些）就只能
     * 回退默认 —— 表现为自定义的应用内键位每次重启 / 云同步刷新后都「变回默认」；
     * 更糟的是设置界面以这份缓存为准，只要用户再保存一次别的改动，全量默认表
     * 就被写回存储，自定义值被永久抹平。渲染端 mergeShortcutMap 本来就只认
     * SHORTCUT_BINDINGS 里的 id，多传过去的旧键残留不会造成任何副作用。
     */
    for (const [id, value] of Object.entries(saved as Record<string, unknown>)) {
      // 空串是用户主动清空，要尊重 —— 只有非字符串才回退默认值
      if (typeof value === 'string') map[id] = value
    }
  }
  return map
}

/*
 * 开发实例（npm run dev）与已安装的打包版常同时开着，两边都想抢「系统级」的东西：
 * - 系统代理：代理子系统按「系统代理此刻指向谁的端口」判断归属（proxy/core.ts 的 ensureSystemProxy），
 *   不归自己就既不改写也不还原；
 * - 全局快捷键：同一条 accelerator 只有一个进程能注册，开发实例直接不注册，免得把平时
 *   在用的那套吞掉、让正式版那边静默失败。
 * 判定与 vite-plugin-electron 注入 VITE_DEV_SERVER_URL 的条件一致：由 vite 拉起、且带
 * 开发服务器地址的才是开发实例；直接跑打包产物（无该变量）按正式实例处理。
 */
export const isDevInstance = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL)

/**
 * 按当前配置注册全部全局快捷键。
 *
 * 先全注销再全注册：globalShortcut 是全局单例表，逐个管理容易漏掉旧键位，
 * 整体重来最省心（键位数量是个位数，开销可以忽略）。
 *
 * 返回注册失败的 id 列表。register 返回 false 表示该组合被系统或其他应用
 * 占用，必须把结果回给设置界面，让用户知道这个键没生效 —— 不能假装成功。
 *
 * 开发实例不做任何注册（见 isDevInstance）。
 */
function applyGlobalShortcuts(): { failed: string[] } {
  if (isDevInstance) return { failed: [] }
  globalShortcut.unregisterAll()
  const map = readShortcutMap()
  const failed: string[] = []

  for (const [id, action] of Object.entries(GLOBAL_SHORTCUT_ACTIONS)) {
    const accelerator = map[id]
    if (!accelerator) continue
    try {
      if (!globalShortcut.register(accelerator, action)) failed.push(id)
    } catch {
      // 非法 accelerator 写法会抛异常，同样按失败处理
      failed.push(id)
    }
  }

  return { failed }
}

/** 快捷键与按钮共用入口；截图会话自身负责单例、权限、窗口和清理。 */
function openCapture(destination: 'translate' | 'screenshot' = 'translate'): Promise<void> {
  return captureSession.open(destination)
}

/* ==================== 草稿纸：置顶小窗 ==================== */

/** 小窗尺寸与位置在 electron-store 里的键。关窗时记，下次开还原 */
const SCRATCH_BOUNDS_KEY = 'scratch-window-bounds'
const SCRATCH_DEFAULT_SIZE = { width: 420, height: 480 }
/** 缩到多小就不让再缩了，再小写不下几行字 */
const SCRATCH_MIN_SIZE = { width: 280, height: 220 }

/** 校验从 store 读回来的窗口位置：显示器可能已经拔了，越界的坐标会把窗口丢到看不见的地方 */
function readScratchBounds(): Electron.Rectangle | null {
  const saved = store.get(SCRATCH_BOUNDS_KEY) as Partial<Electron.Rectangle> | undefined
  if (!saved || typeof saved !== 'object') return null
  const { x, y, width, height } = saved
  if (![x, y, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return null
  }

  const rect = {
    x: x as number,
    y: y as number,
    width: Math.max(SCRATCH_MIN_SIZE.width, width as number),
    height: Math.max(SCRATCH_MIN_SIZE.height, height as number),
  }

  // 至少要有 80px 落在某块屏幕里，否则还原出来是个「在屏幕外」的窗口
  const visible = screen.getAllDisplays().some((display) => {
    const area = display.workArea
    return (
      rect.x + rect.width > area.x + 80 &&
      rect.x < area.x + area.width - 80 &&
      rect.y + rect.height > area.y + 40 &&
      rect.y < area.y + area.height - 40
    )
  })
  return visible ? rect : null
}

/**
 * 打开（或唤起）草稿纸小窗。
 *
 * 单例：已经开着就只调出来，不开第二个 —— 同一份草稿被两个窗口同时编辑，
 * 后写的会把先写的覆盖掉。
 */
function openScratchWindow(): void {
  if (scratchWindow && !scratchWindow.isDestroyed()) {
    if (scratchWindow.isMinimized()) scratchWindow.restore()
    scratchWindow.show()
    scratchWindow.focus()
    return
  }

  const saved = readScratchBounds()
  const bounds = saved ?? {
    ...SCRATCH_DEFAULT_SIZE,
    // 首次打开摆在主窗口右侧，像从主窗口「撕」下来的一张纸
    x: mainWindow ? mainWindow.getBounds().x + mainWindow.getBounds().width + 16 : undefined,
    y: mainWindow ? mainWindow.getBounds().y : undefined,
  }

  const window = new BrowserWindow({
    ...bounds,
    minWidth: SCRATCH_MIN_SIZE.width,
    minHeight: SCRATCH_MIN_SIZE.height,
    frame: false,
    // 置顶：做前后端开发时它要能浮在编辑器、终端、浏览器上面
    alwaysOnTop: true,
    fullscreenable: false,
    // 小窗自己画不出阴影，让系统给一层，脱离主窗口时才有「浮着」的层次
    hasShadow: true,
    title: '草稿纸',
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 拼写检查会常驻加载词典并给每个输入框挂检查器；这是开发者工具，代码/JSON 全是「错词」，关掉
      spellcheck: false,
    },
  })
  scratchWindow = window

  // 置顶层级用 floating：既压得住普通窗口，又不会盖住系统弹窗与输入法候选框
  window.setAlwaysOnTop(true, 'floating')
  registerWindowShortcuts(window)
  trackOwnWindowFocus(window)

  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  if (devServerUrl) {
    void window.loadURL(`${devServerUrl}?scratch=1`)
  } else {
    void window.loadFile(path.join(__dirname, '../dist/index.html'), { search: 'scratch=1' })
  }

  window.once('ready-to-show', () => window.show())

  // 拖动 / 缩放结束后落盘。用 'resized' + 'moved' 而不是监听 'resize' 过程中的每一帧，
  // 避免拖拽时几十次写盘
  const persistBounds = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isMaximized()) return
    store.set(SCRATCH_BOUNDS_KEY, window.getBounds())
  }
  window.on('resized', persistBounds)
  window.on('moved', persistBounds)

  window.on('closed', () => {
    scratchWindow = null
  })
}

/** 关掉草稿纸小窗（渲染层的 ✕ 走这里） */
function closeScratchWindow(): void {
  if (scratchWindow && !scratchWindow.isDestroyed()) scratchWindow.close()
  scratchWindow = null
}

/* ---------------- 剪贴板历史 ---------------- */

const CLIPBOARD_HISTORY_KEY = 'clipboard-history'
const CLIPBOARD_BOUNDS_KEY = 'clipboard-window-bounds'
const CLIPBOARD_MIN_SIZE = { width: 360, height: 320 }
/* 默认高度取最小高度再加 100，避免一打开就占半屏 */
const CLIPBOARD_DEFAULT_SIZE = { width: 460, height: CLIPBOARD_MIN_SIZE.height + 100 }
/** 内存里留一份，轮询每 700ms 一次，不能每次都读盘比对 */
let clipboardEntries: ClipboardEntry[] = []

/**
 * 校验从 store 读回的窗口位置。
 *
 * 与草稿纸同理：显示器可能已经拔了，越界坐标会把窗口丢到看不见的地方，
 * 下次唤起时用户以为快捷键坏了。
 */
function readClipboardBounds(): Partial<Electron.Rectangle> | undefined {
  const saved = store.get(CLIPBOARD_BOUNDS_KEY) as Partial<Electron.Rectangle> | undefined
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') return undefined
  const displays = screen.getAllDisplays()
  const onScreen = displays.some((display) => {
    const { x, y, width, height } = display.workArea
    return (
      typeof saved.x === 'number' &&
      typeof saved.y === 'number' &&
      saved.x < x + width &&
      saved.y < y + height &&
      saved.x + saved.width! > x &&
      saved.y + saved.height! > y
    )
  })
  return onScreen ? saved : undefined
}

function loadClipboardHistory(): void {
  const saved = bulkGet(CLIPBOARD_HISTORY_KEY)
  const list = Array.isArray(saved) ? (saved as ClipboardEntry[]) : []

  /*
   * 清掉 Promise 化时期留下的脏数据。
   *
   * readText() 改成异步后，有一版代码把未 await 的 Promise 字符串化存了进来
   * （内容就是 "[object Promise]"）。这些条目本身没意义，留着只会占位置，
   * 加载时顺手剔除 —— 代码改了但历史不清，用户会以为 bug 还在。
   */
  const cleaned = list.filter((entry) => entry && entry.text !== '[object Promise]')
  // 加载阶段面板还没建，isVisible 分支不会推；脏数据清除要落盘，不落的话每次开机都白清一遍
  commitClipboardEntries(cleaned, cleaned.length !== list.length)
}

/*
 * 旧版迁移：历史 JSON 里曾直接内嵌图片 base64（如今只允许存 imageId 指针）。
 * 逐条把 inline 图片搬到磁盘文件（原图 + 缩略图），完成后清掉 JSON 里的 inline
 * 数据并整体重写历史 JSON。一次性任务，跑在 startClipboardCapture 里后台执行，
 * 不阻塞启动；迁移完成顺手再做孤儿文件兜底清理。
 */
async function migrateLegacyInlineClipboardImages(): Promise<void> {
  if (!clipboardEntries.some((entry) => entry.type === 'image' && entry.imageDataUrl)) {
    // 没有旧格式数据，也照做一次孤儿清理：删条目只删 JSON 的历史包袱在这里还债
    removeOrphanImageFiles(clipboardEntries)
    return
  }

  const migrated: ClipboardEntry[] = []
  for (const entry of clipboardEntries) {
    if (entry.type === 'image' && entry.imageDataUrl) {
      try {
        migrated.push(await saveImageEntryToDisk(entry))
      } catch {
        // 单条失败保持 inline 数据，不动它
        migrated.push(entry)
      }
    } else {
      migrated.push(entry)
    }
  }
  // 迁移完成后统一提交：落盘 + 补缩略图（面板可见才会推）
  commitClipboardEntries(migrated)
  removeOrphanImageFiles(migrated)
}

/** 入库时把「附件文件跟随条目生死」封装起来：删条目必须连图片文件一起删 */
function deleteImageFilesForIds(ids: string[]): void {
  for (const id of ids) deleteImageFiles(id)
}

/**
 * 单条入库：inline 图片先转成文件态，再头部插入 + 超量裁剪 + 落盘。
 *
 * 用链式 promise 串行化：图片落盘是异步的，两次采集 tick 之间如果并发跑
 * 会导致插入顺序错乱。
 */
let appendEntryChain: Promise<void> = Promise.resolve()

function appendClipboardEntry(entry: ClipboardEntry): void {
  appendEntryChain = appendEntryChain.then(async () => {
    let settled = entry
    if (entry.type === 'image' && entry.imageDataUrl) {
      try {
        settled = await saveImageEntryToDisk(entry)
      } catch {
        // 转换失败保留 inline base64 兜底，图不能丢
      }
    }

    // 淘汰超量的旧条目，被挤掉的图片条目连文件一起清
    const merged = [settled, ...clipboardEntries]
    const dropped = merged.slice(MAX_ENTRIES)
    deleteImageFilesForIds(
      dropped.filter((droppedEntry) => droppedEntry.type === 'image').map((e) => e.id)
    )
    // 面板可见才推全量列表：面板隐藏时它靠唤起时的缓存同步（见 lastClipboardList），
    // 关着推送纯属白克隆上万条数据
    commitClipboardEntries(merged.slice(0, MAX_ENTRIES))
  }).catch((error) => {
    /*
     * 链尾必须有 catch：没有它，任何一次入库异常都会让 appendEntryChain 变成
     * rejected 且永不再前进 —— 剪贴板从此静默停止记录，比偶发丢一条严重得多。
     * 捕获后重新赋值成已 resolve 的链，下一 tick 继续正常工作。
     */
    console.warn('[clipboard] 入库失败：', error)
  })
}

/**
 * 开始采集。
 *
 * 剪贴板历史已接入云同步，但遵循严格约束：
 * 上云时图片数据一律丢弃，并在云端标记为【图片】，
 * 保证服务器硬盘 0 压力，同时让文本与代码片段能在多端跨设备流转。
 */
function startClipboardCapture(): void {
  loadClipboardHistory()
  clipboardStop?.()

  /*
   * 旧版 inline 图片迁磁盘与「采集入库」共用同一条串行链 —— 迁移要处理
   * 数秒，期间用户复制东西若并发进行，迁移尾部拿快照覆写会把新条目挤丢。
   * catch 同样必要：迁移失败不能毒化后续所有入库
   */
  appendEntryChain = appendEntryChain
    .then(() => migrateLegacyInlineClipboardImages())
    .catch((error) => console.warn('[clipboard] 旧图片迁移失败：', error))

  clipboardStop = startClipboardWatch((entry) => {
    /*
     * 只对文本走 shouldCapture（敏感词过滤 + 与最新一条去重）。
     * 图片在采集层已经按 PNG 指纹去重过了，且没有「敏感」问题，
     * 这里直接放行 —— 之前拿 entry.text（图片条目是 undefined）喂
     * shouldCapture，非字符串一律返回 false，图片全被丢掉了。
     */
    if (entry.type === 'text' && !shouldCapture(entry.text, clipboardEntries[0])) return
    appendClipboardEntry(entry)
  })
}

let clipboardStop: (() => void) | null = null

/**
 * 面板隐藏时的闲置销毁。
 *
 * 面板数据全部来自主进程（clipboardList 推拉共用 clipboardEntries），
 * 渲染层没有独占状态，销毁重建零损失；隐藏不复用的话，下一次唤起要
 * 重开一整个渲染进程 + 加载应用前端（几百毫秒）。折衷：先隐藏保留
 * 快速唤起，闲置 10 分钟仍不可见就销毁 —— 偷懒常驻的渲染进程至少
 * 有一份完整应用前端的内存（几十上百 MB），用户看不见不该一直背着。
 */
const CLIPBOARD_IDLE_DESTROY_MS = 10 * 60_000
let clipboardIdleTimer: NodeJS.Timeout | null = null

function cancelClipboardIdleDestroy(): void {
  if (clipboardIdleTimer !== null) {
    clearTimeout(clipboardIdleTimer)
    clipboardIdleTimer = null
  }
}

function scheduleClipboardIdleDestroy(): void {
  cancelClipboardIdleDestroy()
  clipboardIdleTimer = setTimeout(() => {
    clipboardIdleTimer = null
    // 期间没有被再次唤起（唤起会清掉这个定时器）才动手
    if (clipboardWindow && !clipboardWindow.isDestroyed() && !clipboardWindow.isVisible()) {
      clipboardWindow.close()
    }
  }, CLIPBOARD_IDLE_DESTROY_MS)
}

function openClipboardWindow(): void {
  // 原生 addon 可用走「nonactivating mask + show/focus」；开发模式下即使未编译
  // addon 也放开 focusable，保证搜索框与局域网互传输入框可正常打字。
  const nonactivating = loadNonactivating()
  const focusable = canClipboardWindowFocus()
  // 唤起即取消闲置销毁
  cancelClipboardIdleDestroy()

  // devNotes 是否在前台。面板是 non-activating 的，不抢焦点，所以这个
  // 只用来决定「要不要把主窗口藏起来」，粘贴不再需要它记目标应用。
  const wasForeground = Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()
  )

  /*
   * 外部场景（用户在别的应用里唤面板）：先把主窗口藏起来，
   * 免得面板出现时主窗口跟着浮上来。
   */
  if (!wasForeground && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.hide()
  }

  if (clipboardWindow && !clipboardWindow.isDestroyed()) {
    if (clipboardWindow.isMinimized()) clipboardWindow.restore()
    /*
     * 先把最新列表推到面板的「同步缓存」，再 show —— 渲染层的 show 监听
     * 会立刻读缓存，所以面板挂起期间新复制的条目是「唤起即就位」，
     * 不会先闪一帧旧列表。send 本身是异步投递，缓存保证顺序不错。
     */
    clipboardWindow.webContents.send('clipboard:changed', clipboardEntries)
    if (focusable) {
      clipboardWindow.show()
      clipboardWindow.focus()
    } else {
      clipboardWindow.showInactive()
    }
    return
  }

  const saved = readClipboardBounds()
  const window = new BrowserWindow({
    ...(saved ?? CLIPBOARD_DEFAULT_SIZE),
    minWidth: CLIPBOARD_MIN_SIZE.width,
    minHeight: CLIPBOARD_MIN_SIZE.height,
    frame: false,
    /*
     * type: 'panel' 让窗口成为 NSPanel（nonactivating mask 只对它有效）。
     *
     * focusable：addon 可用或开发模式为 true（允许成为 key window 收键盘）；
     * 正式版无 addon 平台则 false 退回「不抢焦点但没键盘」的过渡方案。
     */
    focusable,
    type: 'panel',
    alwaysOnTop: true,
    fullscreenable: false,
    hasShadow: true,
    resizable: true,
    skipTaskbar: true,
    title: '剪贴板历史',
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 拼写检查会常驻加载词典并给每个输入框挂检查器；这是开发者工具，代码/JSON 全是「错词」，关掉
      spellcheck: false,
    },
  })
  clipboardWindow = window
  registerWindowShortcuts(window)

  // 设置 nonactivating mask（追加 + 私有 SPI 同步），要在 show 之前生效
  nonactivating?.(window.getNativeWindowHandle())

  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  if (devServerUrl) {
    void window.loadURL(`${devServerUrl}?clipboard=1`)
  } else {
    void window.loadFile(path.join(__dirname, '../dist/index.html'), { search: 'clipboard=1' })
  }

  window.once('ready-to-show', () => {
    if (focusable) {
      // 允许成为 key window 收键盘（有 nonactivating mask 时不会激活 app）。
      window.show()
      window.focus()
    } else {
      // 退回方案：只渲染置顶、不激活。
      window.showInactive()
    }
  })

  /*
   * 失焦即收起（隐藏，不销毁）。
   *
   * 面板 focusable: true，点击面板外（切到微信 / 别的应用）会触发 blur ——
   * 那一刻就该收起来。用 hide 而不是 close：窗口常驻复用，下次唤出直接
   * show 即出，省掉重建窗口 + 重新加载页面那几百毫秒。
   *
   * 点面板内部的按钮（删除、复制）不会 blur，所以不会误收。
   */
  window.on('blur', () => {
    if (suppressClipboardBlurHide) return
    /*
     * 必须走 hideClipboardWindow 而不是裸 hide()：它顺带调 scheduleClipboardIdleDestroy，
     * 10 分钟闲置后销毁整个渲染进程。失焦收起是最常见的收起路径，裸 hide 绕过了它，
     * 剪贴板面板（60~120MB）就永久常驻了。
     */
    hideClipboardWindow()
  })

  /*
   * 每次重新露出都让面板重拉一份列表。
   *
   * clipboard:changed 只在面板可见时推全量（隐藏时推上万条等于白克隆），
   * 所以面板挂起期间入库的新条目它并不知道 —— 这里补一次唤醒同步。
   * 首次加载由挂载时的 clipboard-list 覆盖。
   */
  window.on('show', () => {
    if (!window.isDestroyed()) window.webContents.send('clipboard:changed', lastClipboardList)
  })

  const persistBounds = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isMaximized()) return
    store.set(CLIPBOARD_BOUNDS_KEY, window.getBounds())
  }
  window.on('resized', persistBounds)
  window.on('moved', persistBounds)
  window.on('closed', () => {
    cancelClipboardIdleDestroy()
    clipboardWindow = null
  })
}

/**
 * 收起面板：先隐藏保快速唤起；闲置 10 分钟仍不可见则销毁整个渲染进程
 * （数据全在主进程，重建零损失，见 scheduleClipboardIdleDestroy 的说明）。
 */
function hideClipboardWindow(): void {
  if (clipboardWindow && !clipboardWindow.isDestroyed()) clipboardWindow.hide()
  // 闲置一段时间仍不可见就销毁整个渲染进程，见 scheduleClipboardIdleDestroy
  scheduleClipboardIdleDestroy()
}

/** 真正销毁面板，仅应用退出时调用 */
function closeClipboardWindow(): void {
  cancelClipboardIdleDestroy()
  if (clipboardWindow && !clipboardWindow.isDestroyed()) clipboardWindow.close()
  clipboardWindow = null
}

/**
 * 唤起窗口并切到指定工具页。
 *
 * 三步都要做：最小化的窗口只 show() 还会缩在坞里，必须 restore()；
 * 再 focus() 拿到焦点，否则窗口只在后面闪一下。窗口还没建出来时
 * 要等 did-finish-load 再发跳转指令，否则消息发出去没人接。
 */
async function focusWindowAndOpenTool(
  toolId: string,
  options?: { suiteSubTool?: string; shareApp?: string },
): Promise<void> {
  // 带参数时发对象，渲染层 preload 两种都认（见 preload 的 onToolOpenRequest）
  const payload =
    options?.suiteSubTool || options?.shareApp
      ? { toolId, suiteSubTool: options.suiteSubTool, shareApp: options.shareApp }
      : toolId
  if (!mainWindow) {
    // createMainWindow 是通过副作用给 mainWindow 赋值的，TS 的控制流分析
    // 不认这一点，会把这里的 mainWindow 一直当成 null（进而提示 never），
    // 所以走断言把类型放开
    createMainWindow()
    const created = mainWindow as BrowserWindow | null
    created?.webContents.once('did-finish-load', () => {
      created.webContents.send('tool:open-request', payload)
    })
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  mainWindow.webContents.send('tool:open-request', payload)
}

// 从命令行参数中提取可打开的 Markdown 文件路径
// (绝对路径 + md/markdown 扩展名 + 真实存在的文件,可自然排除 dev 下的 --no-sandbox 等参数)
function extractFilePaths(argv: string[]): string[] {
  return argv.filter((arg) => {
    if (!path.isAbsolute(arg)) return false
    if (!OPEN_FILE_EXTS.has(path.extname(arg).toLowerCase())) return false
    try {
      return fs.statSync(arg).isFile()
    } catch {
      return false
    }
  })
}

// 把待打开文件推送给渲染层;渲染层未就绪时先入队
function flushOpenFiles() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    // 窗口不存在(如 macOS 运行中窗口全关)时重建,ready 后会再次 flush
    if (!mainWindow) {
      createMainWindow()
    }
    return
  }
  if (!rendererReady) return

  for (const filePath of Array.from(pendingOpenFiles)) {
    const name = path.basename(filePath)
    let payload: {
      path: string
      name: string
      content?: string
      mtimeMs?: number
      error?: string
    }
    try {
      payload = {
        path: filePath,
        name,
        content: fs.readFileSync(filePath, 'utf-8'),
        mtimeMs: fs.statSync(filePath).mtimeMs,
      }
    } catch (error) {
      console.warn('Failed to read opened file:', filePath, error)
      payload = { path: filePath, name, error: String(error) }
    }
    mainWindow.webContents.send('notes:open-file-request', payload)
    pendingOpenFiles.delete(filePath)
  }
}

function queueOpenFile(filePath: string) {
  pendingOpenFiles.add(filePath)
  flushOpenFiles()
}

/*
 * 通知渲染层「把未保存的笔记立刻落盘」。
 *
 * 笔记默认不自动保存，未保存的改动只存在于渲染进程内存里。进程被退出
 * （托盘「退出」、系统关机）时如果没人通知它，最后几段编辑就丢了。
 * 渲染层收到后会 storeSetSync 紧急落盘，并异步补写 electron-store
 * （见 NotesContext.flushSync）。
 *
 * 故意不等待回执：落盘本身很快，而等待会让退出变慢，渲染层卡死时更会把
 * 用户困在一个关不掉的应用里。由调用方（before-quit）的延时兜底。
 */
function requestNotesFlush() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('notes:flush-request')
}

/*
 * 主窗口收进托盘 / 被隐藏足够久后，回收后台闲置的工具实例。
 *
 * ToolPage 的 Keep-Alive 让每个打开过的工具都常驻，长时挂机时这块渲染堆
 * 只增不减。窗口藏起来之后用户看不见后台页，正是腾内存的时机：30 分钟
 * （期间没被重新唤起）发一次请求，由渲染层把「非当前 + 无未保存内容 +
 * 没有在跑任务」的工具卸载。核心页（笔记/智聊）与脏/忙的工具不动，
 * 唤醒主窗口依旧零白屏（当前页一直在）。只发请求不等待：渲染层自己判断。
 */
const HIDDEN_KEEPALIVE_RELEASE_MS = 30 * 60_000
let hiddenKeepAliveTimer: ReturnType<typeof setTimeout> | null = null

function cancelHiddenKeepAliveRelease() {
  if (hiddenKeepAliveTimer !== null) {
    clearTimeout(hiddenKeepAliveTimer)
    hiddenKeepAliveTimer = null
  }
}

function scheduleHiddenKeepAliveRelease() {
  cancelHiddenKeepAliveRelease()
  hiddenKeepAliveTimer = setTimeout(() => {
    hiddenKeepAliveTimer = null
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return
    mainWindow.webContents.send('keepalive:release-request')
  }, HIDDEN_KEEPALIVE_RELEASE_MS)
}

/*
 * 进程级首屏启动动画标记：整次应用生命周期内，只有第一次创建主窗口时播放启动页。
 *
 * 正常关闭窗口会收进托盘（hide），但若主窗口经由系统关闭、崩溃恢复等路径被销毁重建，
 * 新建的 BrowserWindow 拥有全新的空白 sessionStorage，渲染层无法靠 sessionStorage 区分
 * 「同进程重建窗口」与「真正重启应用」。因此由主进程持有权威标记，二次创建时附带
 * ?noSplash=1，让 index.html 在首帧前直接跳过动画。
 */
let initialMainWindowLaunched = false

function loadRendererWindow(window: BrowserWindow, toolName?: string, skipSplash = false) {
  const params = new URLSearchParams()
  if (toolName) params.set('tool', toolName)
  if (skipSplash) params.set('noSplash', '1')
  const search = params.toString()
  const query = search ? `?${search}` : ''

  if (process.env.VITE_DEV_SERVER_URL) {
    window.loadURL(`${process.env.VITE_DEV_SERVER_URL}${query}`)
    return
  }

  window.loadFile(path.join(__dirname, '../dist/index.html'), {
    search: query,
  })
}

/**
 * 无边框窗口没有菜单栏可挂，Menu.setApplicationMenu(null) 之后默认菜单里的快捷键
 * （重载、开发者工具）也一并没了 —— 而顶部只剩应用自绘的那条 bar，再没有别的入口。
 * 这里把真正会用到的几个显式补回来，不依赖菜单内部实现。
 */
function registerWindowShortcuts(window: BrowserWindow) {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = input.key.toLowerCase()
    const mod = input.control || input.meta

    // F12 / Ctrl+Shift+I：开发者工具
    if (key === 'f12' || (mod && input.shift && key === 'i')) {
      event.preventDefault()
      window.webContents.toggleDevTools()
      return
    }

    // Ctrl+R / Ctrl+Shift+R：重载（笔记是落盘的，重载不会丢内容）
    if (mod && (key === 'r' || key === 'f5')) {
      event.preventDefault()
      if (input.shift) {
        window.webContents.reloadIgnoringCache()
      } else {
        window.webContents.reload()
      }
    }
  })
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 380,
    minHeight: 520,
    title: 'devNotes',
    // 与 index.html 内联启动页底色（#FAF9F7）对齐：窗口骨架刚建出到首帧绘制之间不再闪纯白或黑块
    backgroundColor: '#FAF9F7',
    // 无边框：系统的标题栏和菜单栏都不要，顶部只保留应用自绘的那条 bar。
    // 代价是拖拽、双击最大化、最小化/最大化/关闭全部落到渲染层的 drag-region 与三个圆点上。
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 拼写检查会常驻加载词典并给每个输入框挂检查器；这是开发者工具，代码/JSON 全是「错词」，关掉
      spellcheck: false,
      /*
       * backgroundThrottling 保持默认开启：窗口收进托盘后 Chromium 会冻结渲染层的定时器和
       * rAF（实测隐藏满 5 分钟后渲染层自己的 1 秒定时器降到每分钟一次，渲染进程工作集从
       * 400MB 掉到 70MB），隐藏窗口才真正休眠。
       * 代价是渲染层自己的轮询会漏拍，所以日历 / 定时任务的到点检查改由主进程每秒推节拍
       * 驱动（见 setupIpc 里的 reminder:subscribe），不再依赖渲染层定时器不被节流。
       */
    },
    show: false
  })

  registerWindowShortcuts(mainWindow)
  // 主窗口是应用内剪贴板粘贴的最常见目标（设置弹窗、笔记编辑器都在这）
  trackOwnWindowFocus(mainWindow)
  const skipSplash = initialMainWindowLaunched
  initialMainWindowLaunched = true
  loadRendererWindow(mainWindow, undefined, skipSplash)

  /*
   * 页面一 reload，旧的截图监听就没了，新的一版挂好之前都得算「没就绪」。
   * did-start-loading 每次加载都会触发（首次 load、reload、缓存刷新都算），
   * 比 once('did-finish-load') 更能覆盖「刷新页面」这条路径。
   */
  const mainContents = mainWindow.webContents
  markCaptureRendererLoading()
  mainContents.on('did-start-loading', () => {
    markCaptureRendererLoading()
  })

  // 拦截应用内的外部超链接跳转，统一调用系统默认浏览器打开，防止应用窗口被外部网页篡改
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:') || url.startsWith('mailto:')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  /*
   * 退出时一律放行渲染层的 beforeunload。
   *
   * 渲染层挂在 beforeunload 上的只有同步落盘（笔记 / 用量），没有理由拦下关闭；而 Electron 在
   * beforeunload 取消关闭时会把进行中的退出一起作废，表现就是「点了退出没反应，再点还是没反应」。
   */
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    event.preventDefault()
  })

  // 开发模式下不默认弹出 DevTools，需要调试时用 F12 / ⌘⇧I 或顶部「视图 → 切换开发者工具」手动打开

  mainWindow.once('ready-to-show', () => {
    // 开启了「开机自启 + 静默启动到后台托盘」时，仅首次登录拉起跳过弹出主窗口，
    // 仍保持托盘常驻与全局快捷键可用，避免每次开机打断桌面工作。
    // macOS 13+ 已废弃 openAsHidden，改用 wasOpenedAtLogin 结合本地持久化偏好判定。
    const openedHidden =
      process.argv.includes('--hidden') ||
      (process.platform === 'darwin' &&
        Boolean(app.getLoginItemSettings().wasOpenedAtLogin) &&
        Boolean(store.get('autoLaunchOpenAsHidden', false)))
    if (openedHidden) return
    mainWindow?.show()
  })

  /*
   * 窗口被藏起来时落一次盘（托盘点击、全局快捷键唤起前的收起）。
   *
   * 用户常常敲完就直接 ⌘H 或切去别的应用，不会再按 ⌘S —— 这是「不自动保存」
   * 下最常走的一条兜底路径。挂在窗口上而不是 app 上：只有这个窗口里有编辑器。
   */
  mainWindow.on('hide', () => {
    setProxyWindowVisible(false)
    requestNotesFlush()
    scheduleHiddenKeepAliveRelease()
  })

  mainWindow.on('minimize', () => {
    setProxyWindowVisible(false)
  })

  // 重新露出就取消回收：用户回来了，后台窗口马上要显示，别把保活清掉再重建
  mainWindow.on('show', () => {
    setProxyWindowVisible(true)
    cancelHiddenKeepAliveRelease()
  })
  mainWindow.on('restore', () => {
    setProxyWindowVisible(true)
    cancelHiddenKeepAliveRelease()
  })
  mainWindow.on('focus', cancelHiddenKeepAliveRelease)

  /*
   * 拦截系统级关闭（Cmd+W / Alt+F4 / 调度中心关闭）：与自绘关闭按钮的 window-close
   * 行为保持一致，非退出态一律收进后台（hide）而非销毁窗口，避免下次唤起时重建渲染层；
   * 只有托盘「退出」/ Cmd+Q 触发 before-quit 将 quitting 置为 true 时才放行真正销毁。
   */
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    mainWindow?.hide()
  })

  mainWindow.on('closed', () => {
    cancelHiddenKeepAliveRelease()
    mainWindow = null
    rendererReady = false
    markCaptureRendererLoading()
  })
}

function createToolWindow(toolName: string) {
  const toolWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 380,
    minHeight: 520,
    title: `devNotes - ${toolName}`,
    // 与主窗口一致的暖纸底色，独立工具窗启动期也不闪纯白
    backgroundColor: '#FAF9F7',
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 拼写检查会常驻加载词典并给每个输入框挂检查器；这是开发者工具，代码/JSON 全是「错词」，关掉
      spellcheck: false,
    },
    show: false
  })

  registerWindowShortcuts(toolWindow)
  trackOwnWindowFocus(toolWindow)
  loadRendererWindow(toolWindow, toolName)

  toolWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:') || url.startsWith('mailto:')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  toolWindow.once('ready-to-show', () => {
    toolWindow.show()
  })
}

/* ==================== 托盘状态条（内存占用等，可在设置里开关） ==================== */

/**
 * 托盘可配置地显示实时内存状态：
 *  - macOS：图标旁直接挂文字（Tray.setTitle），如「62%」，菜单里另有明细行；
 *  - Windows/Linux：菜单栏系统不给挂文字，只有图标 —— 状态活在 tooltip
 *    和右键菜单的明细行里。
 *
 * 配置持久化到 electron-store；设置面板改完会走 tray-status-set 立即生效。
 * 底层读数是 vm_stat / MemAvailable / os.freemem（与工具页同口径），历史踩坑
 * 记录见 systemInfo.ts 的 readDarwinMemStat 注释 —— 别改回 os.freemem 裸算。
 */
const TRAY_STATUS_KEY = 'tray-status'

/**
 * 托盘状态栏显示模式。只保留五种：账户/内存信息都由「两行仪表」覆盖，
 * 单独的「仅内存」「行情」和旧 pnl_mem 都已下线，读旧配置时归到最近的模式。
 */
export type TrayTitleMode = 'dual' | 'mem_cpu' | 'net' | 'equity' | 'pnl' | 'none'
export type TrayMetricKey = 'market' | 'mem_cpu' | 'net'

export interface TrayStatusConfig {
  /** 是否在托盘显示状态 */
  enabled: boolean
  /** 自动刷新间隔，秒 */
  intervalSec: 5 | 10 | 30
  /** 兼容旧版单选模式 */
  titleMode: TrayTitleMode
  /** 新版多选指标列表：可同时勾选内存/CPU + 实时网速 + 账户净值 */
  metrics: TrayMetricKey[]
  /** 是否在右键菜单中显示行情与收益 */
  showMarketInMenu: boolean
}

const DEFAULT_TRAY_STATUS: TrayStatusConfig = {
  enabled: true,
  intervalSec: 5,
  titleMode: 'dual',
  metrics: ['mem_cpu', 'net'],
  showMarketInMenu: true,
}

const VALID_METRICS: TrayMetricKey[] = ['market', 'mem_cpu', 'net']

function metricsFromTitleMode(mode: TrayTitleMode): TrayMetricKey[] {
  if (mode === 'dual') return ['market', 'mem_cpu']
  if (mode === 'mem_cpu') return ['mem_cpu']
  if (mode === 'net') return ['net']
  if (mode === 'equity' || mode === 'pnl') return ['market']
  return []
}

function normalizeTrayMetrics(raw: unknown, fallbackMode: TrayTitleMode): TrayMetricKey[] {
  if (!Array.isArray(raw)) return metricsFromTitleMode(fallbackMode)
  const set = new Set<TrayMetricKey>()
  for (const item of raw) {
    if (VALID_METRICS.includes(item as TrayMetricKey)) set.add(item as TrayMetricKey)
  }
  return VALID_METRICS.filter((k) => set.has(k))
}

let trayStatusTimer: ReturnType<typeof setInterval> | null = null
let trayStatusGeneration = 0
let lastTrayTitle = ''
let lastTrayTip = ''
let lastTrayMenuSignature = ''

let cachedTrayAccount: GateAccountData | null = null
let cachedTrayQuotes: MarketQuote[] = []
let lastMarketFetchTime = 0
let lastMemStat: MemoryQuickStat | null = null

/** 旧配置迁移：pnl_mem / 行情 → 两行仪表，仅内存 → 内存+CPU（多一行 CPU，信息只增不减） */
const normalizeTrayTitleMode = (mode: unknown): TrayTitleMode => {
  if (mode === 'pnl_mem' || mode === 'ticker') return 'dual'
  if (mode === 'memory') return 'mem_cpu'
  return (['dual', 'pnl', 'equity', 'mem_cpu', 'net', 'none'] as const).includes(mode as any)
    ? (mode as TrayTitleMode)
    : 'dual'
}

/** 从 electron-store 读托盘配置，脏数据一律归位默认值，不往上抛 */
function readTrayStatusConfig(): TrayStatusConfig {
  const raw = store.get(TRAY_STATUS_KEY) as Partial<TrayStatusConfig> | undefined
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TRAY_STATUS, metrics: [...DEFAULT_TRAY_STATUS.metrics] }
  const titleMode = normalizeTrayTitleMode(raw.titleMode)
  return {
    enabled: raw.enabled !== false,
    intervalSec: raw.intervalSec === 10 || raw.intervalSec === 30 ? raw.intervalSec : 5,
    titleMode,
    metrics: normalizeTrayMetrics(raw.metrics, titleMode),
    showMarketInMenu: raw.showMarketInMenu !== false,
  }
}

function saveAndApplyTrayConfig(patch: Partial<TrayStatusConfig>) {
  const current = readTrayStatusConfig()
  const next: TrayStatusConfig = { ...current, ...patch }
  store.set(TRAY_STATUS_KEY, next)
  invalidateTrayMarket()
  applyTrayStatusPolling()
}

/**
 * 托盘「常用工具直达」：唤起主窗口并切到指定工具页。
 * suiteSubTool 用于电脑配置这类大模块里的子工具（渲染层收到后先落 uiPrefs 再切页）。
 * 走 focusWindowAndOpenTool 的窗口生命周期，首次启动时等 did-finish-load 再发指令。
 */
function openToolFromTray(toolId: string, suiteSubTool?: string, shareApp?: string): void {
  void focusWindowAndOpenTool(
    toolId,
    suiteSubTool || shareApp ? { suiteSubTool, shareApp } : undefined,
  )
}

function navigateToMarketBoard(symbol?: string) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
  } else {
    mainWindow.show()
    mainWindow.focus()
  }
  if (symbol) {
    store.set('market-board-selected-symbol-v1', symbol)
    store.set('market-board-market-tab-v1', 'position')
  }
  mainWindow?.webContents.send('tool:open-request', 'market-board')
}

function toggleTrayMetric(key: TrayMetricKey) {
  const current = readTrayStatusConfig()
  const has = current.metrics.includes(key)
  const nextMetrics = has
    ? current.metrics.filter((k) => k !== key)
    : VALID_METRICS.filter((k) => k === key || current.metrics.includes(k))
  saveAndApplyTrayConfig({ metrics: nextMetrics })
}

function showOrCreateMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** 托盘右键菜单模板：窗口入口置顶，代理与工具分区分层，避免未运行时铺满灰色禁用项 */
function buildTrayMenuTemplate(cfg: TrayStatusConfig, memStat?: MemoryQuickStat | null): Electron.MenuItemConstructorOptions[] {
  const items: Electron.MenuItemConstructorOptions[] = [
    { label: '显示主窗口', click: () => showOrCreateMainWindow() },
    { label: '打开草稿纸', click: () => openScratchWindow() },
    { type: 'separator' },
  ]

  /* 1. 代理快捷控制：运行中才展开策略组与接管工具，未运行时保持精简 */
  try {
    const snapshot = getTraySnapshot(store)
    items.push(
      ...buildProxyTrayItems({
        deps: {
          getRuntimeState: () => snapshot.state,
          getConfigSummary: () => snapshot.summary,
          start: () => proxyActions.start(store).then(() => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)),
          stop: () => proxyActions.stop(store).then(() => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)),
          setRouteMode: (mode) => proxyActions.setRouteMode(store, mode).then(() => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)),
          setTunEnabled: (enabled) => proxyActions.setTunEnabled(store, enabled).then(() => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)),
          setMitmEnabled: (enabled) => proxyActions.setMitmEnabled(store, enabled).then(() => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)),
          selectNode: (groupTag, nodeTag) => proxyActions.selectNode(store, groupTag, nodeTag).then(() => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)),
          copyTerminalCommand: (port) => {
            copyTerminalCommand(port)
          },
          openWorkbench: () => openToolFromTray('network-proxy'),
        },
      }),
      { type: 'separator' },
    )
  } catch (error) {
    console.error('[tray] proxy menu build failed', error)
    items.push(
      { label: '网络代理 · 状态不可用', click: () => openToolFromTray('network-proxy') },
      { type: 'separator' },
    )
  }

  /* 2. 常用工具直达：高频 3 项平铺，其余收进「更多工具」子菜单 */
  items.push(
    { label: '笔记', click: () => openToolFromTray('markdown-notes') },
    { label: '智聊', click: () => openToolFromTray('ai-chat') },
    { label: '代码片段', click: () => openToolFromTray('snippets') },
    {
      label: '更多工具',
      submenu: [
        { label: '日历', click: () => openToolFromTray('calendar') },
        { label: '局域网互传', click: () => openToolFromTray('share', undefined, 'lan-transfer') },
        { label: '键鼠共享', click: () => openToolFromTray('share', undefined, 'deskflow') },
        { label: '电脑配置检测', click: () => openToolFromTray('sys-suite', 'sys-inspector') },
        { label: '行情看板', click: () => navigateToMarketBoard() },
      ],
    },
    { type: 'separator' },
  )

  /* 3. 系统概览与行情摘要 */
  if (memStat) {
    const usedGB = (memStat.usedBytes / 1024 ** 3).toFixed(1)
    const totalGB = (memStat.totalBytes / 1024 ** 3).toFixed(1)
    const swap =
      memStat.swapUsedBytes != null && memStat.swapUsedBytes > 0
        ? ` · Swap ${(memStat.swapUsedBytes / 1024 ** 3).toFixed(1)}G`
        : ''
    items.push(
      {
        label: `CPU ${Math.round(memStat.cpuPercent)}%`,
        enabled: false,
      },
      {
        label: `内存 ${Math.round(memStat.percent)}%（${usedGB}/${totalGB}G${swap}）`,
        enabled: false,
      },
    )
  }

  if (cfg.showMarketInMenu && trayAccountState !== 'unconfigured') {
    const acc = cachedTrayAccount
    const status = trayAccountStatusText()
    if (status) {
      items.push({ label: `账户: ${status}`, enabled: false })
    }
    if (acc) {
      const pnlSign = (acc.unrealisedPnl ?? 0) >= 0 ? '+' : '-'
      const pnlStr = acc.unrealisedPnl == null ? '--' : `${pnlSign}$${Math.abs(acc.unrealisedPnl).toFixed(2)}`
      const equityStr = acc.total == null ? '--' : `$${acc.total.toFixed(2)} USDT`
      items.push(
        { label: `合约净值: ${equityStr} · 浮盈: ${pnlStr} (${trayCloseRate()})`, enabled: false },
      )
    }
    if (acc?.openPositions && acc.openPositions.length > 0) {
      items.push({
        label: `当前持仓 (${acc.openPositions.length})`,
        submenu: acc.openPositions.slice(0, 6).map((pos) => {
          const sideZh = pos.side === 'short' ? '空' : '多'
          const posSign = pos.unrealisedPnl >= 0 ? '+' : '-'
          const posPnlStr = `${posSign}$${Math.abs(pos.unrealisedPnl).toFixed(2)}`
          const stockName = SYMBOL_NAMES[pos.symbol] || pos.symbol
          return {
            label: `${stockName} (${sideZh}${pos.leverage}x): ${posPnlStr}`,
            click: () => navigateToMarketBoard(pos.contract),
          }
        }),
      })
    }
  }

  if (cfg.showMarketInMenu && cachedTrayQuotes.length > 0) {
    const quoteSubmenu: Electron.MenuItemConstructorOptions[] = cachedTrayQuotes.slice(0, 6).map((q) => {
      const up = q.changePercent >= 0
      const priceStr = q.price >= 100 ? q.price.toFixed(2) : q.price.toFixed(4)
      return {
        label: `${q.symbol}: $${priceStr} (${up ? '+' : ''}${q.changePercent.toFixed(2)}%)`,
        click: () => navigateToMarketBoard(q.symbol),
      }
    })
    quoteSubmenu.push({ type: 'separator' }, {
      label: '打开行情看板查看全部…',
      click: () => navigateToMarketBoard(),
    })
    items.push({ label: '实时行情速览', submenu: quoteSubmenu })
  }

  /* 4. 托盘状态栏显示配置（支持多选组合：内存/CPU + 实时网速 + 账户净值） */
  items.push(
    { type: 'separator' },
    {
      label: '状态栏显示',
      submenu: [
        {
          label: '内存与 CPU',
          type: 'checkbox',
          checked: cfg.enabled && cfg.metrics.includes('mem_cpu'),
          click: () => toggleTrayMetric('mem_cpu'),
        },
        {
          label: '实时网速',
          type: 'checkbox',
          checked: cfg.enabled && cfg.metrics.includes('net'),
          click: () => toggleTrayMetric('net'),
        },
        {
          label: '账户净值',
          type: 'checkbox',
          checked: cfg.enabled && cfg.metrics.includes('market'),
          click: () => toggleTrayMetric('market'),
        },
        { type: 'separator' },
        {
          label: '仅显示图标',
          type: 'checkbox',
          checked: !cfg.enabled || cfg.metrics.length === 0,
          click: () => saveAndApplyTrayConfig({ enabled: true, metrics: [] }),
        },
        {
          label: '菜单内显示行情',
          type: 'checkbox',
          checked: cfg.showMarketInMenu,
          click: (menuItem) => saveAndApplyTrayConfig({ showMarketInMenu: menuItem.checked }),
        },
        {
          label: '刷新频率',
          submenu: [
            { label: '5 秒', type: 'radio', checked: cfg.intervalSec === 5, click: () => saveAndApplyTrayConfig({ intervalSec: 5 }) },
            { label: '10 秒', type: 'radio', checked: cfg.intervalSec === 10, click: () => saveAndApplyTrayConfig({ intervalSec: 10 }) },
            { label: '30 秒', type: 'radio', checked: cfg.intervalSec === 30, click: () => saveAndApplyTrayConfig({ intervalSec: 30 }) },
          ],
        },
      ],
    },
    { type: 'separator' },
    { label: '退出 devNotes', click: () => app.quit() },
  )

  return items
}

let trayBaseIcon: Electron.NativeImage | null = null
/** 未缩到 22px 的原图，两行仪表合成时要用，避免 22→32 二次放大发糊 */
let traySourceIcon: Electron.NativeImage | null = null
let trayShowsDualImage = false
/**
 * 上一次实际画到托盘上的模式。懒重置（只在文本变化时才还原图标）在切到
 * 「仅图标 / 仅净值」时会漏掉：那些模式不挂标题，key 没变就一直留着上一层
 * 的仪表位图，菜单栏上两种显示叠在一起。
 */
let lastTrayRenderedMode: TrayTitleMode | null = null
/*
 * 位图模式连续绘制失败次数。位图模式（双行仪表 / 内存+CPU）一旦开启，
 * renderTrayTitleAndMenu 每轮都会先 ensurePainter 把离屏窗口拉起来。但如果
 * 读数为空（取不到内存/CPU 数据）或离屏合成一直失败，这块画布就白白常驻一个
 * Chromium 渲染进程（40~80MB），数字又永远画不出来。所以连续失败到阈值就
 * 销毁 painter 并进入冷却：冷却期内不再为位图拉起它（该轮退回普通图标），
 * 冷却结束后重新给一次机会；画成功就清零。
 */
let trayBitmapFailStreak = 0
let trayPainterCooldownUntil = 0
/** 托盘上当前这张位图是否真的画成功过；失败时下次刷新要重试 */
let trayImagePainted = false
/**
 * 上一次成功画到托盘上的位图 key。
 *
 * 之前用 lastTrayTitle 兼任位图 key，但位图模式下末尾那段又会把 lastTrayTitle
 * 清空（见下方「位图模式下标题必须为空」），于是下一次刷新 key 永远「变了」，
 * 每 5s 白画一张离屏位图；异步结果回来时 lastTrayTitle 也已不是 pendingKey，
 * 画好的图直接被丢弃。两件事拆开：lastTrayTitle 只记 setTitle 的文本。
 */
let lastTrayBitmapKey = ''

/**
 * 两行仪表的列数据：
 *   净值 658 │ RAM 80%
 *   浮盈 +12 │ CPU 35%
 * 账户没配置时只剩 RAM / CPU 一列；加载中/失败保留账户列并挂 --，位置不跳。
 */
function formatTraySpeed(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB/s'
  const kb = bytes / 1024
  // 满 1000 KB/s 直接进位为 1.0 MB/s，且 10 MB/s 以上取整：
  // 所有常见网速（0 KB/s ~ 999 GB/s）严格不超过 8 字符，配合 minValueWidth: 8 锁死列宽不横跳。
  if (kb < 999.5) return `${Math.round(kb)} KB/s`
  const mb = kb / 1024
  if (mb < 999.5) {
    if (mb >= 9.95) return `${Math.round(mb)} MB/s`
    return `${mb.toFixed(1)} MB/s`
  }
  const gb = mb / 1024
  if (gb >= 9.95) return `${Math.round(gb)} GB/s`
  return `${gb.toFixed(1)} GB/s`
}

function getTrayProxyBadge(): TrayProxyBadge {
  try {
    const st = getTraySnapshot(store).state
    if (!st.running) return 'off'
    if (st.routeMode === 'global') return 'G'
    if (st.routeMode === 'direct') return 'D'
    return 'R'
  } catch {
    return 'off'
  }
}

/** 按用户勾选的 metrics 列表组装多列仪表：可同时包含 净值/浮盈 + RAM/CPU + ↑/↓ 网速 */
function buildTrayColumns(cfg: TrayStatusConfig, stat?: MemoryQuickStat | null): TrayColumn[] {
  if (!cfg.enabled) return []
  const columns: TrayColumn[] = []

  if (cfg.metrics.includes('market')) {
    if (trayAccountState === 'ready' && cachedTrayAccount) {
      const acc = cachedTrayAccount
      const valuation =
        acc.totalAsset != null && acc.unrealisedPnl != null
          ? acc.totalAsset + acc.unrealisedPnl
          : null
      columns.push([
        { label: '净值', value: valuation == null ? '--' : formatTrayMoney(valuation, false), minValueWidth: 6 },
        { label: '浮盈', value: acc.unrealisedPnl == null ? '--' : formatTrayMoney(acc.unrealisedPnl, true), minValueWidth: 6 },
      ])
    } else if (trayAccountState === 'loading' || trayAccountState === 'error') {
      columns.push([
        { label: '净值', value: '--', minValueWidth: 6 },
        { label: '浮盈', value: '--', minValueWidth: 6 },
      ])
    }
  }

  if (cfg.metrics.includes('mem_cpu') && stat) {
    columns.push([
      { label: 'RAM', value: `${Math.round(stat.percent)}%`, minValueWidth: 4 },
      { label: 'CPU', value: `${Math.round(stat.cpuPercent)}%`, minValueWidth: 4 },
    ])
  }

  if (cfg.metrics.includes('net')) {
    const running = getTraySnapshot(store).state.running
    const speed = running ? getTraySpeed() : { up: 0, down: 0 }
    columns.push([
      { label: '', value: formatTraySpeed(speed.up), minValueWidth: 8 },
      { label: '', value: formatTraySpeed(speed.down), minValueWidth: 8 },
    ])
  }

  return columns
}

/** 位图模式一次绘制失败：连续失败到阈值就销毁离屏画布并冷却，冷却后重新尝试 */
function noteTrayBitmapFailure() {
  trayBitmapFailStreak += 1
  if (trayBitmapFailStreak < 6) return
  trayBitmapFailStreak = 0
  trayPainterCooldownUntil = Date.now() + 5 * 60_000
  disposeTrayPainter()
}

function renderTrayTitleAndMenu(cfg: TrayStatusConfig, stat?: MemoryQuickStat | null) {
  if (!tray) return

  // 1. macOS 托盘单色模板图标 + 多列指标渲染（即使仅图标模式也走模板图标 + 代理角标 G/R/D）
  if (process.platform === 'darwin') {
    const proxyBadge = getTrayProxyBadge()
    const wantsNet = cfg.enabled && cfg.metrics.includes('net')
    setTraySpeedWanted(wantsNet)

    const columns = buildTrayColumns(cfg, stat)
    const renderedKey = `${cfg.enabled ? cfg.metrics.join(',') : 'off'}`
    if (renderedKey !== lastTrayRenderedMode) {
      lastTrayRenderedMode = renderedKey as TrayTitleMode
      lastTrayTitle = ''
      lastTrayBitmapKey = ''
      trayImagePainted = false
      trayBitmapFailStreak = 0
      trayPainterCooldownUntil = 0
      tray.setTitle('')
    }

    const bitmapKey = columns.length > 0
      ? `cols:${proxyBadge}:${JSON.stringify(columns)}`
      : `icon:${proxyBadge}`

    if (trayPainterCooldownUntil > Date.now()) {
      lastTrayBitmapKey = ''
    } else if (bitmapKey !== lastTrayBitmapKey || !trayImagePainted) {
      const pendingKey = bitmapKey
      const pendingMode = lastTrayRenderedMode
      lastTrayBitmapKey = pendingKey
      const baseIcon = traySourceIcon ?? trayBaseIcon
      const render = columns.length > 0
        ? renderTrayDual(columns, proxyBadge, baseIcon)
        : renderTrayIcon(proxyBadge, baseIcon)
      void render.then((img) => {
        if (pendingMode !== lastTrayRenderedMode) return
        if (!tray) return
        if (!img) {
          if (lastTrayBitmapKey === pendingKey) lastTrayBitmapKey = ''
          noteTrayBitmapFailure()
          return
        }
        trayBitmapFailStreak = 0
        tray.setImage(img)
        tray.setTitle('')
        trayShowsDualImage = true
        trayImagePainted = true
      })
    }

    if (lastTrayTitle !== '') {
      lastTrayTitle = ''
      tray.setTitle('')
    }
  }

  // 2. 悬停气泡提示 (Tooltip)
  const usedGB = stat ? (stat.usedBytes / 1024 ** 3).toFixed(1) : ''
  const totalGB = stat ? (stat.totalBytes / 1024 ** 3).toFixed(1) : ''
  let tip = 'devNotes'
  if (stat) {
    tip += `\n系统内存 ${stat.percent.toFixed(1)}% (${usedGB} / ${totalGB} GB)`
  }
  if (trayAccountState !== 'unconfigured') {
    const acc = trayAccountState === 'ready' ? cachedTrayAccount : null
    const equity = acc?.total == null ? '--' : `$${acc.total.toFixed(2)}`
    const pnl = acc?.unrealisedPnl == null ? '--' : `${acc.unrealisedPnl >= 0 ? '+' : ''}$${acc.unrealisedPnl.toFixed(2)}`
    const status = trayAccountStatusText()
    tip += status ? `\n账户 ${status}` : ''
    if (acc) tip += `\n合约净值 ${equity} | 浮盈 ${pnl}`
  }
  if (tip !== lastTrayTip) {
    lastTrayTip = tip
    tray.setToolTip(tip)
  }

  // 3. 构建并更新右键菜单。签名要把状态和错误文本算进去，否则 -- / 0 会被当成同一个菜单而不重绘
  // 代理状态也进签名：开关代理 / 切模式 / 切节点后菜单必须重绘
  const proxySnap = getTraySnapshot(store)
  const proxySig = `${proxySnap.state.running}_${proxySnap.state.routeMode}_${proxySnap.state.tunActive}_${proxySnap.state.mitmActive}_${proxySnap.state.activeNodeId ?? ''}_${proxySnap.summary.nodes.length}_${proxySnap.summary.profiles.length}`
  const menuSig = `${Math.round(stat?.percent ?? 0)}_${Math.round(stat?.cpuPercent ?? 0)}_${trayAccountState}_${trayAccountError}_${cachedTrayAccount?.updatedAt ?? 0}_${cachedTrayAccount?.unrealisedPnl ?? '-'}_${cachedTrayAccount?.total ?? '-'}_${cachedTrayAccount?.openPositions?.length ?? '-'}_${cachedTrayQuotes.length}_${cfg.enabled}_${cfg.metrics.join(',')}_${cfg.showMarketInMenu}_${proxySig}`
  if (menuSig !== lastTrayMenuSignature) {
    lastTrayMenuSignature = menuSig
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate(cfg, stat)))
  }
}

/** 关闭状态显示时把托盘彻底还原成基础形态 */
function resetTrayStatus() {
  lastTrayTitle = ''
  lastTrayBitmapKey = ''
  lastTrayTip = ''
  lastTrayMenuSignature = ''
  lastTrayRenderedMode = null
  trayImagePainted = false
  // 状态显示整体关闭时不再需要离屏画布，释放那 40~80MB 渲染进程
  disposeTrayPainter()
  if (!tray) return
  if (trayShowsDualImage && trayBaseIcon) {
    tray.setImage(trayBaseIcon)
    trayShowsDualImage = false
  }
  if (process.platform === 'darwin') tray.setTitle('')
  tray.setToolTip('devNotes')
  tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate(readTrayStatusConfig(), null)))
}

/** 按当前配置起/停托盘状态轮询 */
function applyTrayStatusPolling() {
  if (trayStatusTimer) {
    clearInterval(trayStatusTimer)
    trayStatusTimer = null
  }
  trayStatusGeneration++
  const cfg = readTrayStatusConfig()
  if (!cfg.enabled) {
    resetTrayStatus()
    return
  }
  void updateTrayStatus(cfg)
  /*
   * 网速模式的重绘节奏不能跟着 5/10/30 秒的刷新间隔走：那样菜单栏上的数字会卡住不动。
   * 主进程的 /traffic 推送约每 1 秒一次，这里固定 1 秒重绘一次即可跟上；
   * 其它模式仍按用户选择的 intervalSec 轮询（内存/账户不需要那么勤）。
   */
  const periodMs = cfg.metrics.includes('net') ? 1000 : cfg.intervalSec * 1000
  trayStatusTimer = setInterval(() => {
    void updateTrayStatus(cfg)
  }, periodMs)
}

/**
 * 账户快照状态：unconfigured 未配置凭据、loading 首次加载中、ready 有（可部分失败的）真实数据、
 * error 一次都没拿到数据。托盘只把 ready 的快照当成真实数字，其余一律显示 --，
 * 否则「账户请求挂了」会被渲染成 0 资产、无持仓。
 */
type TrayAccountState = 'unconfigured' | 'loading' | 'ready' | 'error'
let trayAccountState: TrayAccountState = 'unconfigured'
let trayAccountError = ''
let trayAccountRequestSeq = 0
let trayAccountInFlight = 0
let lastTrayAccountFetchTime = 0

const TRAY_ACCOUNT_MIN_INTERVAL_MS = 10_000

function trayAccountStatusText() {
  if (trayAccountState === 'ready') return cachedTrayAccount?.partial ? '部分数据不可用' : ''
  if (trayAccountState === 'error') return trayAccountError ? `加载失败: ${trayAccountError}` : '账户加载失败'
  if (trayAccountState === 'loading') return '账户加载中…'
  return '未配置 Gate.io 只读凭据'
}

function trayCloseRate() {
  const acc = cachedTrayAccount
  if (!acc || acc.total == null || acc.unrealisedPnl == null) return '--'
  if (!(acc.total > 0)) return '--'
  return `${acc.unrealisedPnl >= 0 ? '+' : ''}${((acc.unrealisedPnl / (acc.total - acc.unrealisedPnl || 1)) * 100).toFixed(2)}%`
}

/**
 * 凭据或托盘配置变化时统一作废：清掉账户与行情快照、重置节流时间戳并递增代际，
 * 让还在飞的旧请求回来时对不上号而被丢弃。force 用于凭据保存/清除这种必须立刻回源的动作。
 */
function invalidateTrayMarket() {
  trayStatusGeneration++
  trayAccountRequestSeq++
  trayAccountInFlight = 0
  cachedTrayAccount = null
  cachedTrayQuotes = []
  lastMarketFetchTime = 0
  lastTrayAccountFetchTime = 0
  trayAccountState = hasGateCredentials() ? 'loading' : 'unconfigured'
  trayAccountError = ''
  lastTrayTitle = ''
  lastTrayBitmapKey = ''
  lastTrayTip = ''
  lastTrayMenuSignature = ''
  /* 模式可能在托盘创建前就存好；这里清空，首次渲染按配置走一遍还原+重画 */
  lastTrayRenderedMode = null
  if (tray) renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)
}

/** 触发一次账户刷新；已有请求在飞或未到节流间隔时直接复用/跳过。 */
function refreshTrayAccount(force = false) {
  if (!hasGateCredentials()) {
    trayAccountState = 'unconfigured'
    trayAccountError = ''
    return
  }
  if (trayAccountInFlight > 0) return
  if (!force && Date.now() - lastTrayAccountFetchTime < TRAY_ACCOUNT_MIN_INTERVAL_MS) return

  const generation = trayStatusGeneration
  const credentialGeneration = getGateCredentialGeneration()
  const seq = ++trayAccountRequestSeq
  lastTrayAccountFetchTime = Date.now()
  trayAccountInFlight++
  if (!cachedTrayAccount) trayAccountState = 'loading'
  const isCurrent = () => seq === trayAccountRequestSeq
    && generation === trayStatusGeneration
    && credentialGeneration === getGateCredentialGeneration()

  void fetchGateAccount().then((data) => {
    if (!isCurrent()) return
    cachedTrayAccount = data
    trayAccountState = 'ready'
    trayAccountError = ''
  }).catch((cause) => {
    if (!isCurrent()) return
    cachedTrayAccount = null
    trayAccountState = 'error'
    trayAccountError = cause instanceof Error ? cause.message : '账户加载失败'
  }).finally(() => {
    trayAccountInFlight = Math.max(0, trayAccountInFlight - 1)
    if (!isCurrent()) return
    lastTrayMenuSignature = ''
    renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat)
  })
}

let lastMemSampleAt = 0

async function updateTrayStatus(cfg: TrayStatusConfig) {
  if (!tray) return
  const now = Date.now()
  const needsMemRefresh = !lastMemStat || now - lastMemSampleAt >= cfg.intervalSec * 1000
  /*
   * 开启实时网速时每秒重绘一次，但内存/CPU 与行情仍按 intervalSec 节流采样，
   * 避免「内存+CPU + 实时网速」同开时每秒读取一次系统进程表。
   */
  if (!needsMemRefresh) {
    renderTrayTitleAndMenu(cfg, lastMemStat)
    return
  }
  const generation = trayStatusGeneration
  try {
    const stat = await getMemoryQuickStat()
    if (generation !== trayStatusGeneration) return
    lastMemStat = stat
    lastMemSampleAt = Date.now()

    // 后台定期获取账户收益与行情（每 10 秒至多拉取一次，防止请求过密）
    if (cfg.showMarketInMenu || cfg.metrics.includes('market')) {
      refreshTrayAccount()
      const now = Date.now()
      if (now - lastMarketFetchTime > 10_000) {
        lastMarketFetchTime = now
        void fetchMarketQuotes({
          spot: ['BTCUSDT', 'ETHUSDT'],
          contracts: ['BTCUSDT', 'ETHUSDT', 'MU_USDT', 'MSFT_USDT', 'SPCX_USDT'],
        }).then((quotes) => {
          if (generation !== trayStatusGeneration) return
          cachedTrayQuotes = quotes
          renderTrayTitleAndMenu(cfg, lastMemStat)
        }).catch(() => {})
      }
    }

    renderTrayTitleAndMenu(cfg, stat)
  } catch {
    // 忽略瞬态异常
  }
}

function createTray() {
  const iconDir = path.join(__dirname, '../assets')
  // 只认带透明通道的格式:jpg 无 alpha,会把透明背景渲成不透明
  // macOS 优先加载单色透明底模板图，启动瞬间即呈现正确反色，不闪彩色 icon
  const iconFiles = process.platform === 'darwin'
    ? ['tray-iconTemplate.png', 'icon.png', 'icon.ico']
    : ['icon.png', 'icon.ico']
  let icon: Electron.NativeImage | null = null
  
  for (const file of [...iconFiles]) {
    const iconPath = path.join(iconDir, file)
    if (fs.existsSync(iconPath)) {
      icon = nativeImage.createFromPath(iconPath)
      if (!icon.isEmpty()) break
    }
  }
  
  if (!icon || icon.isEmpty()) {
    console.warn('No tray icon found, skipping tray creation')
    return
  }
  
  try {
    traySourceIcon = icon
    const trayIcon = process.platform === 'darwin'
      ? icon.resize({ width: 22, height: 22, quality: 'best' })
      : icon.resize({ width: 16, height: 16, quality: 'best' })
    if (process.platform === 'darwin') {
      trayIcon.setTemplateImage(true)
    }
    tray = new Tray(trayIcon)
    trayBaseIcon = trayIcon
  } catch (e) {
    console.warn('Failed to create tray:', e)
    return
  }
  
  tray.setToolTip('devNotes')
  tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate(readTrayStatusConfig(), null)))
  
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow()
      return
    }
    if (mainWindow.isVisible()) {
      mainWindow.hide()
    } else {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  // 托盘活着之后才轮得起状态条；配置关着或托盘没建成，这里都是空操作
  applyTrayStatusPolling()
}

// 无边框之后窗口控制完全由渲染层的自绘按钮负责，必须作用在「发出请求的那个窗口」上。
// 原来三个 handler 都写死 mainWindow，工具窗口点自己的圆点会去动主窗口。
function windowOf(event: IpcMainInvokeEvent): BrowserWindow | null {
  const window = BrowserWindow.fromWebContents(event.sender)
  return window && !window.isDestroyed() ? window : null
}

function setupIpc() {
  let reminderTickTimer: ReturnType<typeof setInterval> | null = null

  ipcMain.handle('window-minimize', (event) => {
    windowOf(event)?.minimize()
  })

  ipcMain.handle('window-maximize', (event) => {
    const window = windowOf(event)
    if (!window) return
    if (window.isMaximized()) {
      window.unmaximize()
    } else {
      window.maximize()
    }
  })

  ipcMain.handle('window-close', (event) => {
    const window = windowOf(event)
    if (!window) return
    // 主窗口的关闭是「收进托盘」，托盘菜单还能再唤出来；
    // 其余窗口关掉就是关掉，否则会留下一个看不见也唤不回的僵尸窗口
    if (window === mainWindow) {
      window.hide()
    } else {
      window.close()
    }
  })

  /**
   * 系统通知。
   *
   * 带关闭回调：截图取字的结果是异步回来的，用户很可能已经把窗口切走了，
   * 那时候得主动把窗口拉回前台，否则识别完了也没人看见。
   */
  ipcMain.handle(
    'show-notification',
    (_, title: string, body: string, options?: { focusMainWindow?: boolean }) => {
      if (!Notification.isSupported()) return { ok: false, reason: 'unsupported' as const }
      const notification = new Notification({ title, body })
      /* 必须持有引用直到显示结束，否则 macOS 上可能被 GC 而不弹出 */
      activeNotifications.add(notification)
      notification.on('close', () => releaseNotification(notification))
      if (options?.focusMainWindow) {
        notification.on('click', () => {
          if (!mainWindow) {
            createMainWindow()
            return
          }
          if (mainWindow.isMinimized()) mainWindow.restore()
          mainWindow.show()
          mainWindow.focus()
        })
      }
      /*
       * `failed`（无权限等）是异步事件，若同步返回 ok:true 会误报成功。
       * 这里等 `show` / `failed` 事件确定结果；个别平台不触发事件时用超时兜底。
       */
      return new Promise<{ ok: boolean; reason?: string }>((resolve) => {
        let settled = false
        let fallback: ReturnType<typeof setTimeout> | undefined
        const settle = (value: { ok: boolean; reason?: string }) => {
          if (settled) return
          settled = true
          if (fallback) clearTimeout(fallback)
          resolve(value)
        }
        notification.on('show', () => settle({ ok: true }))
        notification.on('failed', (_event, error) => {
          releaseNotification(notification)
          console.warn('[notification] 系统通知弹出失败：', error)
          settle({ ok: false, reason: error })
        })
        /* 个别平台不触发 show 事件，500ms 内未失败即视为已发出 */
        fallback = setTimeout(() => settle({ ok: true }), 500)
        try {
          notification.show()
        } catch (err) {
          releaseNotification(notification)
          settle({ ok: false, reason: err instanceof Error ? err.message : 'show-failed' })
        }
      })
    }
  )

  /**
   * 对本地 Electron.app 做 ad-hoc 代码签名。
   *
   * macOS 的系统通知（UNNotification）要求应用必须 code-signed，未签名的开发版
   * 会直接失败且不会弹授权框。本地开发时运行一次本 IPC，把 Electron.app 做临时
   * 签名，随后重启应用，系统通知权限请求就会正常弹出（就像截图权限一样）。
   * 仅在开发环境用，正式打包版由 electron-builder 走正规签名。
   */
  ipcMain.handle(
    'codesign-electron-app',
    async () => {
      if (process.platform !== 'darwin') {
        return { ok: false, reason: 'not-macos' as const }
      }
      const appPath = path.resolve(path.dirname(process.execPath), '../..')
      try {
        execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
          stdio: 'pipe',
        })
        return { ok: true }
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : 'codesign-failed' }
      }
    }
  )

  ipcMain.handle('open-tool', (_, toolName: string) => {
    createToolWindow(toolName)
  })

  /* ---------------- 草稿纸置顶小窗 ---------------- */

  ipcMain.handle('scratch-open', () => {
    openScratchWindow()
  })

  ipcMain.handle('scratch-close', () => {
    closeScratchWindow()
  })

  /**
   * 重新钉在最上层。
   *
   * 置顶标志有时会被系统或其他置顶窗口顶掉（切全屏、显示器热插拔），
   * 界面上留一个「图钉」按钮，让用户能手动把它按回最前。
   */
  ipcMain.handle('scratch-pin', (event, pinned: boolean) => {
    const window = windowOf(event)
    if (!window) return
    if (pinned) window.setAlwaysOnTop(true, 'floating')
    else window.setAlwaysOnTop(false)
  })

  /* ---------------- 剪贴板历史 ---------------- */

  ipcMain.handle('clipboard-open', () => {
    openClipboardWindow()
  })

  ipcMain.handle('clipboard-close', () => {
    hideClipboardWindow()
  })

  /** 面板读全量列表。渲染端挂载时拉一次，之后的增量走 clipboard:changed 推送 */
  ipcMain.handle('clipboard-list', () => lastClipboardList)

  /**
   * 上云用的剪贴板投影。
   *
   * 用户硬性要求：剪切板图片不上云，云端只留【图片】占位 —— 服务器硬盘 0 压力，
   * 同时文本仍能多端流转。投影在主进程侧完成，渲染层拿到的是已经脱敏的轻列表。
   */
  ipcMain.handle('clipboard-project-for-sync', () =>
    clipboardEntries.map((entry) => {
      if (entry.type === 'image' || entry.imageDataUrl) {
        return { id: entry.id, type: 'text' as const, text: '【图片】', at: entry.at || Date.now() }
      }
      return {
        id: entry.id,
        type: 'text' as const,
        text: entry.type === 'file' ? entry.filePath ?? '' : entry.text ?? '',
        at: entry.at,
      }
    })
  )

  /** 更新单条文字记录内容（剪贴板面板编辑弹窗保存） */
  ipcMain.handle('clipboard-update', (_event, id: string, text: string) => {
    if (typeof id !== 'string' || typeof text !== 'string') return clipboardEntries
    const next = clipboardEntries.map((entry) =>
      entry.id === id && entry.type === 'text' ? { ...entry, text, truncated: false } : entry
    )
    commitClipboardEntries(next)
    return next
  })

  /** 删单条。被删的图片条目连磁盘文件一起清，不留垃圾 */
  ipcMain.handle('clipboard-remove', (_event, id: string) => {
    const target = clipboardEntries.find((entry) => entry.id === id)
    if (target && (target.imageId || target.imageDataUrl)) {
      deleteImageFilesForIds([target.id])
    }
    const next = clipboardEntries.filter((entry) => entry.id !== id)
    commitClipboardEntries(next)
    return next
  })

  ipcMain.handle('clipboard-clear', () => {
    deleteImageFilesForIds(clipboardEntries.map((entry) => entry.id))
    commitClipboardEntries([])
    return lastClipboardList
  })

  /** 图片只写回剪贴板，不模拟粘贴 —— 面板图片条目的「复制」按钮 */
  ipcMain.handle('clipboard-copy-image', (_event, imageDataUrl: string) => {
    return copyImageToClipboard(imageDataUrl)
  })

  /** 文件只写回系统剪贴板（真实文件对象，而非仅复制路径字符串） */
  ipcMain.handle('clipboard-copy-file', async (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath) return { ok: false, error: '文件路径无效' }
    if (!fs.existsSync(filePath)) return { ok: false, error: '原文件不存在或已移动' }
    const ok = await writeFileToClipboard(filePath)
    return ok ? { ok: true } : { ok: false, error: lastPasteFailure() || '写入文件剪贴板失败' }
  })

  /**
   * 按条目 id 复制/粘贴图片。
   *
   * 原图已从 JSON 摘到磁盘（见 clipboardImages），渲染层不再持有 base64 ——
   * 这里读文件换回 dataURL 再走原来的链路，「贴出 base64 图」的能力不变，
   * 只是数据从「JSON 常驻」变成了「按需读盘」。
   */
  const resolveImageDataUrl = async (entryId: string): Promise<string | null> => {
    const entry = clipboardEntries.find((item) => item.id === entryId)
    if (entry?.imageDataUrl) return entry.imageDataUrl
    if (entry?.imageId) return loadImageDataUrl(entry.imageId)
    /*
     * 旧数据兜底：saveImageEntryToDisk 曾经把 imageId 挂在「缩略图写成功」上，
     * 缩略图写失败时 imageId 被摘掉，但原图文件是按 **entry id** 存的 ——
     * 按 entryId 直接再找一遍就能救回这些历史条目
     */
    if (entry?.type === 'image') return loadImageDataUrl(entry.id)
    return null
  }

  ipcMain.handle('clipboard-copy-image-by-id', async (_event, entryId: string) => {
    const dataUrl = await resolveImageDataUrl(entryId)
    if (!dataUrl) return false
    return copyImageToClipboard(dataUrl)
  })

  ipcMain.handle('clipboard-paste-image', async (_event, entryId: string) => {
    const dataUrl = await resolveImageDataUrl(entryId)
    if (!dataUrl) {
      console.warn(`[paste] 图片粘贴失败：原图数据拿不到（entryId=${entryId}，文件可能已被清理）`)
      return { ok: false, reason: 'failed' as const }
    }

    /*
     * 应用内优先通道，理由与 clipboard-paste 同款：面板在本 app 就是 key window，
     * 模拟 ⌘V 的落点测不准。图片只有 contenteditable（笔记编辑器）吃得下，
     * 普通文本框粘图是空操作 —— 遇到那种落点照样返回 failed，面板给
     * 「内容已复制」的兜底说明，让用户自己去笔记里 ⌘V。
     */
    const selfTarget = selfPasteTarget()
    if (selfTarget) {
      const written = await writeClipboardPayload({ type: 'image', imageDataUrl: dataUrl })
      if (!written) return { ok: false, reason: 'failed' as const }
      const hadContentEditable = await selfTarget.webContents
        .executeJavaScript(
          '(() => { const el = document.activeElement; return Boolean(el && el.isContentEditable) })()',
          true,
        )
        .catch(() => true)
      if (!hadContentEditable) return { ok: false, reason: 'failed' as const }
      selfTarget.webContents.paste()
      // 面板收起、焦点还给目标窗口
      hideClipboardWindow()
      if (!selfTarget.isDestroyed()) selfTarget.focus()
      return { ok: true }
    }

    /*
     * 与 clipboard-paste 同一套时序：non-activating 面板抢了焦点，先收起，
     * 等焦点还给唤出面板前的应用再模拟 ⌘V。
     */
    const panel = clipboardWindow
    const wasVisible = panel && !panel.isDestroyed() && panel.isVisible()
    hideClipboardWindow()
    await new Promise((resolve) => setTimeout(resolve, 80))

    let result: { ok: boolean; reason?: 'no-module' | 'no-permission' | 'failed' }
    try {
      result = await pasteImageToFocusedApp(dataUrl)
    } catch (error) {
      console.warn('[paste] 图片粘贴写入剪贴板或模拟按键异常：', error)
      result = { ok: false, reason: 'failed' }
    }

    if (
      !result.ok &&
      wasVisible &&
      panel === clipboardWindow &&
      !panel.isDestroyed()
    ) {
      if (canClipboardWindowFocus()) {
        panel.show()
        panel.focus()
      } else {
        panel.showInactive()
      }
    }
    return result
  })

  /** 直接打开系统设置的辅助功能面板（用户拒绝过授权后，系统不再弹窗，只能这样引导） */
  ipcMain.handle('clipboard-open-accessibility', () => openAccessibilitySettings())
  ipcMain.handle('permissions-get', () => ({ accessibilitySupported: process.platform === 'darwin', accessibility: isPasteTrusted(), pasteAvailable: isPasteAvailable(), platform: process.platform }))
  ipcMain.handle('permissions-request-accessibility', () => requestPastePermission())

  /**
   * 选中即粘贴：写剪贴板 + 模拟 ⌘V，落进当前聚焦的那个输入框。
   *
   * 按条目类型写入剪贴板，再由 paste() 模拟系统粘贴快捷键。
   * 返回结果给界面，让它区分「贴好了」与「已复制，请手动按 ⌘V」。
   */
  ipcMain.handle(
    'clipboard-paste',
    async (
      _event,
      payload: {
        type: 'text' | 'image' | 'file'
        text?: string
        imageDataUrl?: string
        filePath?: string
      }
    ) => {
      /*
       * 应用内唤起（devNotes 自己就是前台应用）走优先通道。
       *
       * 全局模拟 ⌘V 在这个场景测不准：面板此刻是 devNotes 的 key window，
       * 收起之后同 app 内 key window 归还给谁取决于窗口系统时序，落点错一次
       * 用户就看到「选中了、输入框却没反应」。自己窗口不走模拟 —— 渲染层
       * 文档里的 activeElement 一直保留着（窗口失 key 也只是丢样式不丢焦点），
       * webContents.paste() 直接贴给它：不需要辅助功能授权，也没有 80ms 等待。
       */
      const selfTarget = selfPasteTarget()
      if (selfTarget) {
        // 先写系统剪贴板：与外部路径同款保底，用户手动 ⌘V 也拿得到
        const written = await writeClipboardPayload(payload)
        if (!written) {
          console.warn('[paste] 应用内粘贴：写剪贴板失败')
          return { ok: false, reason: 'failed' }
        }
        // 落点必须是聚焦中的可编辑元素；没有就返回失败，让面板保持打开并
        // 给出「内容已复制」的兜底说明，而不是假报「已填入」
        const hadEditable = await selfTarget.webContents
          .executeJavaScript(
            '(() => { const el = document.activeElement; return Boolean(el && (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA")) })()',
            true,
          )
          .catch(() => true)
        if (!hadEditable) return { ok: false, reason: 'failed' }
        selfTarget.webContents.paste()
        // 面板收起、焦点还给目标窗口，用户当场看到内容落进去
        hideClipboardWindow()
        if (!selfTarget.isDestroyed()) selfTarget.focus()
        return { ok: true }
      }

      /*
       * non-activating 面板抢了 key window（键盘焦点），收起它之后 key window
       * 会自动还给唤出面板前的应用。等一小拍让这个转移稳定，再模拟 ⌘V。
       */
      const panel = clipboardWindow
      const wasVisible = panel && !panel.isDestroyed() && panel.isVisible()
      hideClipboardWindow()
      await new Promise((resolve) => setTimeout(resolve, 80))

      let result: { ok: boolean; reason?: 'no-module' | 'no-permission' | 'failed' }
      try {
        result =
          payload.type === 'image'
            ? await pasteImageToFocusedApp(payload.imageDataUrl ?? '')
            : payload.type === 'file'
              ? await pasteFileToFocusedApp(payload.filePath ?? '')
              : await pasteToFocusedApp(payload.text ?? '')
      } catch (error) {
        console.warn('[paste] 写入剪贴板或模拟粘贴异常：', error)
        result = { ok: false, reason: 'failed' }
      }

      /*
       * 失败要能在日志里看到原因，而不是只看到「没粘贴成功」这个现象：
       * no-module 说明打包配置/架构有问题，no-permission 是授权，
       * failed 是模拟按键本身出错（常见原因是另一个工具在长按修饰键）。
       */
      if (!result.ok) {
        console.warn(
          `[paste] 自动粘贴失败 reason=${result.reason}`,
          result.reason === 'no-module'
            ? `原生模块加载失败：${pasteModuleLoadError() ?? '未知'}`
            : (lastPasteFailure() ?? '')
        )
        // 粘贴前已经隐藏过面板，失败时要恢复它，否则渲染层的原因提示永远看不到。
        if (wasVisible && panel === clipboardWindow && !panel.isDestroyed()) {
          if (canClipboardWindowFocus()) {
            panel.show()
            panel.focus()
          } else {
            panel.showInactive()
          }
        }
      }
      return result
    }
  )

  /* ---------------- 端口占用排查 ---------------- */

  ipcMain.handle('ports-common', () => COMMON_PORTS)

  /**
   * 查端口占用。
   *
   * 单项失败（比如系统没装 lsof）不能把整个列表拖垮 —— 每个端口各自兜住异常，
   * 失败的那个返回 error 字段，界面按「查不到」呈现即可。
   */
  ipcMain.handle('ports-inspect', async (_, ports: number[]) => {
    const list = Array.isArray(ports) ? ports.filter((p) => Number.isInteger(p)) : []

    return await Promise.all(
      list.map(async (port) => {
        try {
          const listeners = await inspectPort(port)
          return { port, listeners }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          // lsof 查无结果时以退出码 1 收场，execFile 会把它抛成异常 ——
          // 这不是错误，是「这个端口没人监听」
          const nothingFound = /command failed/i.test(message) && !/permission/i.test(message)
          return {
            port,
            listeners: [],
            ...(nothingFound ? {} : { error: message }),
          }
        }
      }),
    )
  })

  ipcMain.handle('ports-kill', async (_, pid: number) => {
    return await killProcess(pid)
  })

  ipcMain.handle('system-info', async () => {
    // macOS/Linux 的可用内存要走一次 vm_stat / meminfo 读取，改成异步
    return await getSystemHardwareInfo()
  })

  /** 释放可回收内存（macOS：purge 清文件缓存；用户在管理员密码框取消则如实回取消） */
  ipcMain.handle('memory-release', async () => {
    return await releaseMemory()
  })

  ipcMain.handle('system-process-list', async () => {
    return await getProcessMemoryList()
  })

  ipcMain.handle('system-live', () => sampleSystemLive())
  ipcMain.handle('system-live-processes', () => listLiveProcesses())
  ipcMain.handle('system-volumes', () => listVolumes())
  ipcMain.handle('system-process-icons', (_e, paths: string[]) =>
    Array.isArray(paths) ? getProcessIcons(paths.filter((p) => typeof p === 'string')) : {},
  )
  ipcMain.handle('system-process-signal', (_e, pids: number[], action: 'suspend' | 'resume') => {
    if (!Array.isArray(pids) || !['suspend', 'resume'].includes(action)) return { ok: false, failed: 0 }
    return signalProcesses(pids.slice(0, 500), action)
  })
  ipcMain.handle('system-spawn', (_e, command: string) =>
    typeof command === 'string' ? spawnTask(command) : { ok: false, error: '命令无效' },
  )
  ipcMain.handle('system-startup-list', () => listStartupItems())
  ipcMain.handle('system-startup-toggle', (_e, id: string, enabled: boolean) =>
    typeof id === 'string' ? setStartupItemEnabled(id, !!enabled) : { ok: false, error: '参数无效' },
  )
  ipcMain.handle('system-dev-tools', () => checkDeveloperTools())
  ipcMain.handle('market-quotes', (_event, payload: { spot: string[]; contracts: string[] }) => {
    if (!payload || !Array.isArray(payload.spot) || !Array.isArray(payload.contracts)) throw new Error('行情参数无效')
    return fetchMarketQuotes({ spot: payload.spot.slice(0, 30), contracts: payload.contracts.slice(0, 30) })
  })
  ipcMain.handle(
    'market-hot',
    (
      _event,
      payload?: {
        limit?: number
        offset?: number
        assetFilter?: 'all' | 'crypto' | 'equity'
        force?: boolean
      },
    ) => {
      const limit = Number(payload?.limit)
      const offset = Number(payload?.offset)
      const assetFilter = payload?.assetFilter
      return fetchHotFutures({
        limit: Number.isFinite(limit) ? limit : 40,
        offset: Number.isFinite(offset) ? offset : 0,
        assetFilter:
          assetFilter === 'crypto' || assetFilter === 'equity'
            ? assetFilter
            : 'all',
        force: Boolean(payload?.force),
      })
    },
  )
  ipcMain.handle(
    'market-news',
    (
      _event,
      payload?: { page?: number; pageSize?: number; force?: boolean },
    ) => fetchMarketNews(payload ?? {}),
  )
  ipcMain.handle(
    'market-symbol-news',
    (
      _event,
      payload: {
        currency: string
        name?: string
        asset?: 'crypto' | 'equity'
        limit?: number
        force?: boolean
      },
    ) => fetchMarketSymbolNews(payload ?? { currency: '' }),
  )
  ipcMain.handle(
    'market-trades',
    (
      _event,
      payload: {
        symbol: string
        kind: 'contract' | 'spot'
        asset?: 'crypto' | 'equity'
        limit?: number
      },
    ) => {
      if (!payload || typeof payload.symbol !== 'string' || !['contract', 'spot'].includes(payload.kind)) {
        throw new Error('成交参数无效')
      }
      return fetchMarketTrades(payload)
    },
  )
  ipcMain.handle(
    'market-candles',
    (
      _event,
      payload: { symbol: string; kind: 'contract' | 'spot'; interval?: '1h' | '4h' | '1d' },
    ) => {
      if (!payload || typeof payload.symbol !== 'string' || !['contract', 'spot'].includes(payload.kind)) {
        throw new Error('K 线参数无效')
      }
      const interval =
        payload.interval === '4h' || payload.interval === '1d' ? payload.interval : '1h'
      return fetchMarketCandles({ ...payload, interval })
    },
  )
  ipcMain.handle('market-account', () => fetchGateAccount())
  /* AI 研判报告：从 fork 的 daily_stock_analysis 仓库读 markdown 报告 */
  registerStockReportsIpc(store)
  ipcMain.handle('gate-credentials-status', () => gateCredentialStatus())
  /* 保存/清除都要先作废旧凭据代际，再清托盘快照，最后立刻回源一次账户。 */
  ipcMain.handle('gate-credentials-save', (_event, payload: { key: string; secret: string }) => {
    invalidateGateCredentialGeneration()
    const status = saveGateCredentials(payload)
    invalidateTrayMarket()
    refreshTrayAccount(true)
    return status
  })
  ipcMain.handle('gate-credentials-clear', () => {
    invalidateGateCredentialGeneration()
    store.delete(GATE_CREDENTIALS_KEY)
    setGateCredentials('', '')
    invalidateTrayMarket()
    return gateCredentialStatus()
  })

  /* ---------------- 云同步口令（不进明文配置，走系统钥匙串） ---------------- */
  ipcMain.handle('sync-secrets-load', () => loadSyncSecrets())
  ipcMain.handle(
    'sync-secrets-save',
    (_event, payload: { workerToken?: string; encryptionPassword?: string; remember?: boolean }) =>
      saveSyncSecrets(payload || {}),
  )
  ipcMain.handle('sync-secrets-clear', () => clearSyncSecrets())

  /* ---------------- 可下载资源（内核 / 插件）清单与手动下载 ---------------- */
  ipcMain.handle('resources-list', () => listResources())
  /*
   * 进度经 event.sender 回推而不是走 mainWindow：设置弹窗可能被辅助窗口打开，
   * 绑死主窗口会漏事件；sender 在窗口销毁后由 isDestroyed 兜住。
   */
  ipcMain.handle('resources-download', (event, id: string, force: boolean) =>
    downloadResource(String(id || ''), Boolean(force), (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send('resources:progress', progress)
    }),
  )

  ipcMain.handle('system-kill-process', async (_, pid: number) => {
    return await killProcess(pid)
  })

  ipcMain.handle('get-app-version', () => {
    return app.getVersion()
  })

  /**
   * 开机自启（Login Item）状态读写。
   *
   * 仅 macOS / Windows 支持 Electron 原生 setLoginItemSettings：
   * - openAtLogin 直接读操作系统真实登录项状态，避免本地存储与「系统设置 → 登录项」脱节；
   * - openAsHidden 在 store 里留一份镜像，因为部分系统版本 getLoginItemSettings 不回传该位；
   * - 开发模式下（!app.isPackaged）仍透出 isPackaged 标志，界面据此提醒用户打包安装后生效。
   */
  const AUTO_LAUNCH_HIDDEN_KEY = 'autoLaunchOpenAsHidden'
  const readAutoLaunchStatus = () => {
    const supported = process.platform === 'darwin' || process.platform === 'win32'
    if (!supported) {
      return {
        supported: false,
        openAtLogin: false,
        openAsHidden: false,
        isPackaged: app.isPackaged,
      }
    }
    try {
      const settings = app.getLoginItemSettings()
      return {
        supported: true,
        openAtLogin: Boolean(settings.openAtLogin),
        openAsHidden: Boolean(store.get(AUTO_LAUNCH_HIDDEN_KEY, false)),
        isPackaged: app.isPackaged,
      }
    } catch (err) {
      return {
        supported: true,
        openAtLogin: false,
        openAsHidden: false,
        isPackaged: app.isPackaged,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  ipcMain.handle('auto-launch-get', () => readAutoLaunchStatus())

  ipcMain.handle(
    'auto-launch-set',
    (_, payload: { openAtLogin: boolean; openAsHidden?: boolean } | null) => {
      const supported = process.platform === 'darwin' || process.platform === 'win32'
      if (!supported) {
        return {
          ok: false,
          ...readAutoLaunchStatus(),
          error: '当前操作系统暂不支持系统级开机自启',
        }
      }
      const openAtLogin = Boolean(payload?.openAtLogin)
      const openAsHidden =
        payload?.openAsHidden !== undefined
          ? Boolean(payload.openAsHidden)
          : Boolean(store.get(AUTO_LAUNCH_HIDDEN_KEY, false))

      try {
        store.set(AUTO_LAUNCH_HIDDEN_KEY, openAsHidden)
        app.setLoginItemSettings({
          openAtLogin,
          ...(process.platform === 'win32'
            ? { args: openAtLogin && openAsHidden ? ['--hidden'] : [] }
            : {}),
        })
        const next = readAutoLaunchStatus()
        return { ok: true, ...next }
      } catch (err) {
        return {
          ok: false,
          ...readAutoLaunchStatus(),
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }
  )

  /**
   * 保存快捷键配置并立刻生效。
   *
   * 返回 failed：注册失败的 id 列表。调用方要把这个回显到界面上 ——
   * 用户设的键可能被别的应用占着，静默失败会让人以为设成了。
   */
  ipcMain.handle('set-shortcuts', (_, map: Record<string, string>) => {
    store.set(SHORTCUT_STORAGE_KEY, map)
    return applyGlobalShortcuts()
  })

  /** 读当前生效的全局快捷键映射，供设置界面回显 */
  ipcMain.handle('get-shortcuts', () => {
    return readShortcutMap()
  })

  /**
   * 录制快捷键期间暂停 / 恢复全局快捷键。
   *
   * 必须暂停：录制 ⌥A 时如果它已经注册着，按下去会当场把窗口唤起、抢走焦点，
   * 录制框就收不到这次按键了。这里只是临时注销，不动存储里的配置。
   */
  ipcMain.handle('set-shortcut-recording', (_, recording: boolean) => {
    if (recording) globalShortcut.unregisterAll()
    else applyGlobalShortcuts()
  })

  /** 渲染层主动请求开截图（比如翻译页上的按钮） */
  ipcMain.handle('start-capture', () => openCapture('translate'))
  /** 独立截图：框选完成后写入系统剪贴板，不拉起翻译页 */
  ipcMain.handle('start-screenshot', () => openCapture('screenshot'))
  ipcMain.handle('screenshot-settings-get', () => {
    const cornerRadius = Number(store.get('screenshot-corner-radius', 0))
    const shadow = Boolean(store.get('screenshot-shadow', false))
    const storedShadowSize = store.get('screenshot-shadow-size')
    const shadowSize = typeof storedShadowSize === 'number'
      ? Math.max(0, Math.min(64, Math.round(storedShadowSize)))
      : (shadow ? 24 : 0)
    return {
      cornerRadius: Math.max(0, Math.min(32, Math.round(Number.isFinite(cornerRadius) ? cornerRadius : 0))),
      shadow: shadowSize > 0,
      shadowSize,
    }
  })
  ipcMain.handle('screenshot-settings-set', (_event, patch: { cornerRadius?: number; shadow?: boolean; shadowSize?: number }) => {
    const prevRadius = Number(store.get('screenshot-corner-radius', 0))
    const prevShadow = Boolean(store.get('screenshot-shadow', false))
    const prevStoredShadowSize = store.get('screenshot-shadow-size')
    const prevShadowSize = typeof prevStoredShadowSize === 'number' ? prevStoredShadowSize : (prevShadow ? 24 : 0)

    const cornerRadius = patch?.cornerRadius !== undefined
      ? Math.max(0, Math.min(32, Math.round(Number(patch.cornerRadius) || 0)))
      : Math.max(0, Math.min(32, Math.round(Number.isFinite(prevRadius) ? prevRadius : 0)))

    let shadowSize = prevShadowSize
    if (patch?.shadowSize !== undefined) {
      shadowSize = Math.max(0, Math.min(64, Math.round(Number(patch.shadowSize) || 0)))
    } else if (patch?.shadow !== undefined) {
      shadowSize = patch.shadow ? (prevShadowSize > 0 ? prevShadowSize : 24) : 0
    }
    const shadow = shadowSize > 0

    store.set('screenshot-corner-radius', cornerRadius)
    store.set('screenshot-shadow', shadow)
    store.set('screenshot-shadow-size', shadowSize)
    return { cornerRadius, shadow, shadowSize }
  })

  ipcMain.on('capture:ocr-ready', (event) => {
    if (event.sender !== mainWindow?.webContents) return
    markCaptureRendererReady(mainWindow)
  })

  ipcMain.on('capture:session-request', (event) => {
    captureSession.sendSession(event.sender)
  })

  ipcMain.on('capture:ready', (event, sessionId: string) => {
    captureSession.markReady(event.sender, sessionId)
  })

  ipcMain.handle('capture:set-hide-main-window', (event, enabled: boolean) =>
    captureSession.setHideMainWindow(event.sender, enabled),
  )

  ipcMain.handle('capture:commit', (event, payload: { sessionId: string; png: ArrayBuffer; destination?: 'translate' | 'screenshot' }) =>
    captureSession.commit(event.sender, payload.sessionId, payload.png, payload.destination)
  )

  ipcMain.handle('capture:save-png', async (event, png: ArrayBuffer) => {
    if (event.sender !== captureSession.getWindow()?.webContents) return null
    const result = await dialog.showSaveDialog({
      title: '保存截图',
      defaultPath: '截图.png',
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.promises.writeFile(result.filePath, Buffer.from(png))
    return { path: result.filePath, name: path.basename(result.filePath) }
  })

  ipcMain.handle('capture:get-desktop-source', async (event, displayId: string) => {
    const win = captureSession.getWindow()
    if (!win || event.sender !== win.webContents) return null
    return getDesktopSourceIdForDisplay(displayId)
  })

  ipcMain.handle(
    'capture:save-recording',
    async (
      event,
      payload: { data: ArrayBuffer; format: 'mp4' | 'webm' | 'gif'; defaultName?: string },
    ) => {
      const win = captureSession.getWindow()
      if (!win || event.sender !== win.webContents) return null
      const ext = payload.format
      const filterMap: Record<'mp4' | 'webm' | 'gif', { name: string; extensions: string[] }> = {
        mp4: { name: 'MP4 视频', extensions: ['mp4'] },
        webm: { name: 'WebM 视频', extensions: ['webm'] },
        gif: { name: 'GIF 动图', extensions: ['gif'] },
      }
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
      const defaultPath = payload.defaultName || `录屏-${stamp}.${ext}`
      const result = await dialog.showSaveDialog({
        title: ext === 'gif' ? '保存 GIF 动图' : '保存录屏视频',
        defaultPath,
        filters: [filterMap[ext]],
      })
      if (result.canceled || !result.filePath) return null
      await fs.promises.writeFile(result.filePath, Buffer.from(payload.data))
      return { path: result.filePath, name: path.basename(result.filePath) }
    },
  )

  ipcMain.handle('capture:reveal-file', async (event, filePath: string) => {
    const win = captureSession.getWindow()
    if (!win || event.sender !== win.webContents || !filePath) return
    shell.showItemInFolder(filePath)
  })

  /*
   * 录屏完成后立即关闭全屏高优先级录制遮罩窗，打开普通层级的独立预览与保存窗口，
   * 避免系统保存文件夹对话框被 screen-saver 层级遮罩挡住。
   */
  ipcMain.handle(
    'capture:open-recording-preview',
    (
      event,
      payload: {
        sessionId: string
        data: ArrayBuffer
        format: 'mp4' | 'webm' | 'gif'
        width: number
        height: number
        durationMs: number
        displayBounds?: { x: number; y: number; width: number; height: number }
      },
    ) => {
      const win = captureSession.getWindow()
      if (!win || event.sender !== win.webContents) return
      captureSession.cancel('录制完成，打开预览保存窗口', payload.sessionId)
      openRecordingPreviewWindow(payload, {
        getAppTheme: () => {
          const prefs = store.get('ui-prefs-persist-v1') as { state?: { appTheme?: string } } | undefined
          const raw = prefs?.state?.appTheme
          if (raw === 'macaron' || raw === 'frosted-macaron') return 'macaron'
          if (raw === 'tiangong-night' || raw === 'night') return 'tiangong-night'
          if (raw === 'tiangong-jade' || raw === 'jade') return 'tiangong-jade'
          return 'glass'
        },
        onRequestRerecord: () => {
          void captureSession.open('screenshot')
        },
      })
    },
  )

  ipcMain.handle(
    'capture:open-recording-preview-gif-job',
    (
      event,
      payload: {
        sessionId: string
        width: number
        height: number
        durationMs: number
        frames: Array<{ rgba: ArrayBuffer; delayMs: number }>
        displayBounds?: { x: number; y: number; width: number; height: number }
      },
    ) => {
      const win = captureSession.getWindow()
      if (!win || event.sender !== win.webContents) return
      // 立即释放全屏录制遮罩，把 GIF 编码放到独立预览小窗口里执行
      captureSession.cancel('GIF 录制完成，打开预览窗口编码', payload.sessionId)
      openRecordingPreviewGifJobWindow(payload, {
        getAppTheme: () => {
          const prefs = store.get('ui-prefs-persist-v1') as { state?: { appTheme?: string } } | undefined
          const raw = prefs?.state?.appTheme
          if (raw === 'macaron' || raw === 'frosted-macaron') return 'macaron'
          if (raw === 'tiangong-night' || raw === 'night') return 'tiangong-night'
          if (raw === 'tiangong-jade' || raw === 'jade') return 'tiangong-jade'
          return 'glass'
        },
        onRequestRerecord: () => {
          void captureSession.open('screenshot')
        },
      })
    },
  )

  ipcMain.on('recording-preview:request', (event) => {
    sendRecordingPreviewMeta(event.sender)
  })

  ipcMain.handle('recording-preview:take-gif-job', (event, id: string) =>
    takeRecordingPreviewGifJob(event.sender, id),
  )

  ipcMain.handle(
    'recording-preview:commit-media',
    (event, payload: { id: string; data: ArrayBuffer; format: 'mp4' | 'webm' | 'gif' }) =>
      commitRecordingPreviewMedia(event.sender, payload),
  )

  ipcMain.handle('recording-preview:save', (event) => saveRecordingPreviewFile(event.sender))

  ipcMain.handle('recording-preview:copy', (event) => copyRecordingPreviewToClipboard(event.sender))

  ipcMain.handle('recording-preview:reveal', (event, filePath: string) => {
    revealRecordingPreviewFile(event.sender, filePath)
  })

  ipcMain.on('recording-preview:rerecord', (event) => {
    if (!isRecordingPreviewSender(event.sender)) return
    closeRecordingPreviewWindow()
    void captureSession.open('screenshot')
  })

  ipcMain.on('recording-preview:close', (event) => {
    if (!isRecordingPreviewSender(event.sender)) return
    closeRecordingPreviewWindow()
  })

  ipcMain.handle('capture:pin', (event, payload: { sessionId: string; png: ArrayBuffer; x: number; y: number; width: number; height: number }) => {
    if (event.sender !== captureSession.getWindow()?.webContents) return
    captureSession.cancel('贴图置顶', payload.sessionId)
    openPinnedCaptureWindow(payload)
  })

  ipcMain.on('capture:mouse-through', (event, enabled: boolean) => {
    const win = captureSession.getWindow()
    if (!win || event.sender !== win.webContents || win.isDestroyed()) return
    win.setIgnoreMouseEvents(Boolean(enabled), { forward: true })
  })

  /*
   * 长截图期间开启内容保护（macOS NSWindowSharingNone / Windows WDA_EXCLUDEFROMCAPTURE）：
   * 覆盖层上的控制胶囊、选区边框和迷你预览对人眼完全可见，但对系统抓帧完全隐身，
   * 即使全屏长截图把工具栏放在选区上方，也绝不会被录进长图。
   */
  ipcMain.on('capture:exclude-from-shot', (event, enabled: boolean) => {
    const win = captureSession.getWindow()
    if (!win || event.sender !== win.webContents || win.isDestroyed()) return
    win.setContentProtection(Boolean(enabled))
  })

  ipcMain.handle('capture:grab-rect', async (event, rect: { x: number; y: number; width: number; height: number }) => {
    const win = captureSession.getWindow()
    if (!win || event.sender !== win.webContents) return null
    const frame = await grabScreenRect(rect)
    return {
      width: frame.width,
      height: frame.height,
      dataUrl: `data:image/png;base64,${frame.png.toString('base64')}`,
    }
  })

  ipcMain.handle('capture:scroll-wheel', (event, payload: { x: number; y: number; deltaY: number }) => {
    const win = captureSession.getWindow()
    if (!win || event.sender !== win.webContents) return false
    const sendScroll = loadSendScrollWheel()
    if (!sendScroll) return false
    try {
      sendScroll(payload.x, payload.y, payload.deltaY)
      return true
    } catch {
      return false
    }
  })

  ipcMain.on('capture:cancel', (event, sessionId: string) => {
    if (event.sender === captureSession.getWindow()?.webContents) captureSession.cancel('用户取消', sessionId)
  })

  // 旧 IPC 保留一版兼容，调用方统一走会话控制器。
  ipcMain.handle('request-capture-shot', () => ({ error: '截图底图已改由 capture:session 协议提供' }))
  ipcMain.handle('finish-capture', (event, dataUrl: string) => {
    if (event.sender !== captureSession.getWindow()?.webContents) return
    const png = Buffer.from(dataUrl.split(',')[1] ?? '', 'base64')
    const sessionId = captureSession.getSessionId()
    if (!sessionId) return
    return captureSession.commit(event.sender, sessionId, png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength))
  })
  ipcMain.handle('cancel-capture', (event) => {
    if (event.sender === captureSession.getWindow()?.webContents) captureSession.cancel('旧 IPC 取消')
  })

  /**
   * light-ocr（PP-OCRv6 子进程）识别一张图。
   * unsupported = 依赖没装/包不完整；failed = 跑起来但出错。
   * 渲染层两种失败都回退 tesseract，仅 console.warn 记录原因。
   */
  ipcMain.handle(
    'ocr-light-recognize',
    async (
      event,
      dataUrl: string,
      provider?: 'auto' | 'cpu' | 'apple',
      requestId?: number,
      stream?: boolean,
    ) => {
      /*
       * 进度按 requestId 推回发起方窗口。渲染层连截几张图时会有多个请求在路上，
       * 不带 id 的话进度条会被上一张的进度串台。
       */
      const send = (progress: { progress: number; status: string; weight: number }) => {
        if (event.sender.isDestroyed()) return
        event.sender.send('ocr:progress', {
          requestId: requestId ?? 0,
          stage:
            progress.status === '准备识别引擎'
              ? 'engine'
              : progress.status === '分析排版'
                ? 'detect'
                : 'recognize',
          value: progress.progress,
          weight: progress.weight,
        })
      }
      const sendChunk = (chunk: {
        lines: Array<{ text: string; box: { x: number; y: number; width: number; height: number } }>
        imageWidth: number
        imageHeight: number
        progress: number
      }) => {
        if (event.sender.isDestroyed()) return
        event.sender.send('ocr:chunk', {
          requestId: requestId ?? 0,
          ...chunk,
        })
      }
      return lightOcrRecognize(dataUrl, {
        provider,
        stream: Boolean(stream),
        onProgress: send,
        onChunk: stream ? sendChunk : undefined,
      })
    }
  )


  /*
   * 同步读：只给 preload 首屏预读用（智聊恢复上次会话、笔记首屏这类「不给就白屏」的数据）。
   * 与 store-get 路由一致，bulk key 先确保从分文件读进内存，否则首屏拿到 undefined。
   */
  ipcMain.on('store-get-sync', (event, key: string) => {
    try {
      // bulk key 的值只在分文件里，store.get 读到的是 undefined —— 以前这里把
      // bulkGet 的返回值丢掉，首屏同步读 bulk key 永远拿空
      event.returnValue = isBulkKey(key) ? bulkGet(key) : store.get(key)
    } catch {
      event.returnValue = undefined
    }
  })

  // Store operations
  ipcMain.handle('store-get', (_, key: string) => {
    if (isBulkKey(key)) return bulkGet(key)
    return store.get(key)
  })

  /*
   * 统一的写入口：已知/已晋升的大 key 走分文件，其余留在 config.json。
   * 普通 key 写完后按体积判一次，悄悄长大的立刻晋升（见 promoteKeyToBulk），
   * 否则一个从前台长到几十 MB 的 key 会继续把整份 config.json 拖进全量序列化。
   */
  const writeStoreKey = (key: string, value: unknown): void => {
    if (isBulkKey(key)) {
      bulkSet(key, value)
      // 若 config.json 仍残留大 key 则剔除，保持 config.json 轻量
      if (store.has(key)) store.delete(key)
      if (key === CLIPBOARD_HISTORY_KEY && Array.isArray(value)) {
        commitClipboardEntries(value as ClipboardEntry[], false)
      }
      return
    }
    const bytes = serializedSizeOf(value)
    if (bytes >= BULK_THRESHOLD_BYTES && promoteKeyToBulk(key, bytes)) {
      bulkSet(key, value)
      if (store.has(key)) store.delete(key)
      return
    }
    store.set(key, value)
  }

  ipcMain.handle('store-set', (_, key: string, value: any) => {
    writeStoreKey(key, value)
  })

  /*
   * 同步写盘：pagehide / before-quit 来不及 await invoke。
   * 笔记与用量日志的紧急 flush 走这里，替代昔日的 localStorage 同步镜像。
   */
  ipcMain.on('store-set-sync', (event, key: string, value: unknown) => {
    try {
      writeStoreKey(key, value)
      event.returnValue = true
    } catch {
      event.returnValue = false
    }
  })

  ipcMain.handle('store-delete', (_, key: string) => {
    if (isBulkKey(key)) bulkDelete(key)
    store.delete(key)
    if (key === CLIPBOARD_HISTORY_KEY) {
      commitClipboardEntries([], false)
    }
  })

  // 托盘状态显示配置：写入即持久化，并立刻按新配置起/停轮询
  ipcMain.handle('tray-status-get', () => readTrayStatusConfig())
  ipcMain.handle('tray-status-set', (_, cfg: Partial<TrayStatusConfig> | null) => {
    const current = readTrayStatusConfig()
    const nextTitleMode = cfg?.titleMode ? normalizeTrayTitleMode(cfg.titleMode) : current.titleMode
    const nextMetrics = Array.isArray(cfg?.metrics)
      ? normalizeTrayMetrics(cfg.metrics, nextTitleMode)
      : cfg?.titleMode
        ? metricsFromTitleMode(nextTitleMode)
        : current.metrics
    const next: TrayStatusConfig = {
      enabled: cfg?.enabled !== false,
      intervalSec: cfg?.intervalSec === 10 || cfg?.intervalSec === 30 ? cfg.intervalSec : 5,
      titleMode: nextTitleMode,
      metrics: nextMetrics,
      showMarketInMenu: cfg?.showMarketInMenu !== false,
    }
    store.set(TRAY_STATUS_KEY, next)
    invalidateTrayMarket()
    applyTrayStatusPolling()
    return next
  })

  // 剪贴板读写:打包后 file:// 环境下渲染进程 navigator.clipboard 不可靠,由主进程兜底
  // Electron 44 起 readText() 是异步的，这里显式 await 拿到字符串再回给渲染层
  ipcMain.handle('clipboard-read', async () => {
    const text = await clipboard.readText()
    return typeof text === 'string' ? text : ''
  })

  ipcMain.handle('clipboard-write', (_, text: string) => {
    clipboard.writeText(typeof text === 'string' ? text : String(text ?? ''))
  })

  // 翻译 API 代理：使用 Electron net 模块，自动走系统/手动代理
  ipcMain.handle(
    'translate-fetch',
    async (
      _,
      options: {
        url: string
        method?: string
        headers?: Record<string, string>
        body?: string
        timeout?: number
      }
    ) => {
      return fetchViaNet(options)
    }
  )

  /**
   * 流式翻译代理。
   *
   * 不用 invoke 的一问一答，因为流式是「一发多收」：请求一次，结果分很多
   * 次推回来。改成 webContents.send 主动推，渲染层按 requestId 归拢
   * —— 用户连打几个字会并发好几个请求，得能对上号。
   */
  ipcMain.handle(
    'translate-stream-start',
    (
      event,
      options: {
        requestId: string
        url: string
        method?: string
        headers?: Record<string, string>
        body?: string
        timeout?: number
      }
    ) => {
      const { requestId, ...rest } = options
      const send = (channel: string, payload: unknown) => {
        // 窗口可能已经关了，发之前确认一下，否则会抛 "Object has been destroyed"
        if (!event.sender.isDestroyed()) {
          event.sender.send(channel, { requestId, ...(payload as object) })
        }
      }

      const handle = fetchViaNetStream({
        ...rest,
        onChunk: (chunk) => send('translate-stream-chunk', { chunk }),
        onEnd: (error) => {
          // 关键：自然结束也要摘掉 handle。之前只有「用户主动 abort」才 delete，
          // 正常跑完的请求会在 Map 里永久留一个闭包（连带钉住 net.request 与
          // webContents），常驻一天泄漏量 = 全天流式请求数
          streamHandles.delete(requestId)
          send('translate-stream-end', { error })
        },
      })

      streamHandles.set(requestId, handle)
    }
  )

  /** 中断流式请求（用户改了输入、或关掉页面） */
  ipcMain.handle('translate-stream-abort', (_, requestId: string) => {
    streamHandles.get(requestId)?.abort()
    streamHandles.delete(requestId)
  })

  ipcMain.handle('get-proxy-config', () => {
    return getProxyConfig(store)
  })

  ipcMain.handle('set-proxy-config', async (_, config: ProxyConfig) => {
    const saved = setProxyConfig(store, config)
    await applyProxyConfig(store)
    return saved
  })

  ipcMain.handle('get-system-proxy', () => getSystemProxy(store))
  ipcMain.handle('set-system-proxy', (_, config: Partial<SystemProxyConfig>) => setSystemProxy(store, config))
  /*
   * 代理工作台的全部 IPC 在 electron/proxy/index.ts 里统一注册（proxy:* 通道），
   * 这里只负责安装；旧版 proxy-client-* 通道随 proxyClient.ts 一起删除。
   * 安装时传入「渲染层是否可见」与「状态变化通知托盘」，托盘菜单与界面共享同一份状态。
   */
  installProxyIpc(store, {
    isRendererVisible: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    onStateChanged: () => renderTrayTitleAndMenu(readTrayStatusConfig(), lastMemStat),
  })
  /* 流量统计自成一摊：采样常驻主进程（工作台关着也要记），落盘走 bulkStore，不碰 proxy:* 通道 */
  registerTrafficStatsIpc()
  /* 局域网键鼠与剪贴板共享（Deskflow Core Sidecar） */
  installDeskflowIpc(store, {
    getMainWindow: () => mainWindow,
    // 键鼠共享要跟着系统开机自启，应用自身得先有登录项；只在开关从关到开时补注册，不覆盖用户手动关掉的设置
    onAutoStartRequested: () => {
      if (process.platform !== 'darwin' && process.platform !== 'win32') return
      try {
        if (app.getLoginItemSettings().openAtLogin) return
        const openAsHidden = Boolean(store.get(AUTO_LAUNCH_HIDDEN_KEY, false))
        app.setLoginItemSettings({
          openAtLogin: true,
          ...(process.platform === 'win32' ? { args: openAsHidden ? ['--hidden'] : [] } : {}),
        })
      } catch (err) {
        console.error(`[deskflow] 注册应用开机自启失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
  })

  ipcMain.handle('test-proxy', async () => {
    return testGoogleTranslate(store)
  })

  // 渲染层就绪信号:仅接受主窗口(每个窗口都会挂载 NotesProvider,需防 tool 窗口抢占)
  ipcMain.handle('notes-renderer-ready', (event) => {
    if (event.sender === mainWindow?.webContents) {
      rendererReady = true
      flushOpenFiles()
    }
  })

  /*
   * 提醒节拍：日历 / 定时任务的到点检查在渲染层跑（见 useAppReminderRunner），
   * 但主窗口不能再关 backgroundThrottling —— 关掉之后窗口收进托盘，渲染层的定时器和
   * rAF 照样全速空转，这正是挂机时主渲染进程和 GPU 进程内存下不来的原因。
   * 主进程定时器不受 Chromium 后台节流影响，所以由这里每秒推一次节拍，渲染层收到才检查一次；
   * 窗口藏着、被别的窗口完全盖住时也照常到点提醒。订阅方销毁（刷新 / 窗口重建）就停表。
   */
  ipcMain.handle('reminder:subscribe', (event) => {
    const sender = event.sender
    if (reminderTickTimer) clearInterval(reminderTickTimer)
    reminderTickTimer = setInterval(() => {
      if (sender.isDestroyed()) {
        if (reminderTickTimer) clearInterval(reminderTickTimer)
        reminderTickTimer = null
        return
      }
      sender.send('reminder:tick')
    }, 1000)
    return true
  })

  /* Git 工作台：查询与操作都走主进程白名单，命令参数不会经过 shell */
  ipcMain.handle('git-pick-repository', (event) => chooseRepository(windowOf(event)))
  ipcMain.handle('git-pick-clone-destination', (event) => chooseCloneDestination(windowOf(event)))
  ipcMain.handle('git-inspect-repository', (_, repoPath: string) => inspectRepository(repoPath))
  ipcMain.handle('git-inspect-commit', (_, repoPath: string, hash: string) => inspectCommit(repoPath, hash))
  ipcMain.handle('git-staged-diff', (_, repoPath: string) => readStagedDiff(repoPath))
  ipcMain.handle('git-run', (event, request) => runGitOperation(event.sender, request))
  ipcMain.handle('git-clone', (event, request) => runGitClone(event.sender, request))
  ipcMain.handle('git-cancel', (_, requestId: string) => cancelGitOperation(requestId))

  // Markdown 笔记：打开本地文件
  ipcMain.handle('notes-open-file', async () => {
    const result = await dialog.showOpenDialog({
      title: '导入 Markdown 笔记',
      properties: ['openFile'],
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown', 'txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    const filePath = result.filePaths[0]
    // 笔记可能是几十 MB 的长文，同步读会把主进程卡住，窗口跟着顿一下
    const [content, stat] = await Promise.all([
      fs.promises.readFile(filePath, 'utf-8'),
      fs.promises.stat(filePath),
    ])
    return {
      path: filePath,
      name: path.basename(filePath),
      content,
      mtimeMs: stat.mtimeMs,
    }
  })

  // Markdown 笔记：导出本地文件
  ipcMain.handle(
    'notes-save-file',
    async (
      _,
      options: {
        content: string
        defaultPath?: string
      }
    ) => {
      const result = await dialog.showSaveDialog({
        title: '导出 Markdown 笔记',
        defaultPath: options.defaultPath || 'untitled.md',
        filters: [
          { name: 'Markdown', extensions: ['md', 'markdown'] },
          { name: 'Text', extensions: ['txt'] },
        ],
      })

      if (result.canceled || !result.filePath) {
        return null
      }

      await fs.promises.writeFile(result.filePath, options.content ?? '', 'utf-8')
      return {
        path: result.filePath,
        name: path.basename(result.filePath),
      }
    }
  )


  /* 网络探测：ICMP ping 以事件流推给渲染进程，TCP / HTTP 为单次请求 */
  const pingRuns = new Map<number, () => void>()
  let pingCounter = 0
  /* Speedtest® CLI：同一时刻只允许一跑，避免多开占满带宽、结果互相干扰 */
  const speedtestRuns = new Map<number, () => void>()
  let speedtestCounter = 0
  const clamp = (value: unknown, min: number, max: number, fallback: number) => {
    const n = Number(value)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
  }
  ipcMain.handle('speedtest-start', async (event, options?: { useProxy?: boolean }) => {
    for (const stop of speedtestRuns.values()) stop()
    speedtestRuns.clear()
    speedtestCounter += 1
    const id = speedtestCounter
    const useProxy = Boolean(options?.useProxy)
    let proxyUrl: string | undefined
    if (useProxy) {
      // 优先使用内置代理内核的 mixed 端口，其次用户自定义代理、系统代理和环境变量
      const snap = getTraySnapshot(store)
      if (snap.state.running && snap.state.localPort > 0) {
        proxyUrl = `http://127.0.0.1:${snap.state.localPort}`
      } else {
        const cfg = getProxyConfig(store)
        if (cfg.mode === 'custom' && cfg.host && cfg.port) {
          const scheme = cfg.protocol === 'socks5' ? 'socks5' : 'http'
          proxyUrl = `${scheme}://${cfg.host}:${cfg.port}`
        } else {
          const sys = await getSystemProxy().catch(() => null)
          if (sys?.enabled && sys.server && sys.port) {
            proxyUrl = `http://${sys.server}:${sys.port}`
          } else {
            proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY || undefined
          }
        }
      }
    }
    const stop = startSpeedtest(
      (ev) => {
        if (ev.kind === 'done') speedtestRuns.delete(id)
        if (!event.sender.isDestroyed()) event.sender.send('speedtest:event', { id, ...ev })
      },
      { useProxy, proxyUrl },
    )
    speedtestRuns.set(id, stop)
    event.sender.once('destroyed', () => {
      speedtestRuns.get(id)?.()
      speedtestRuns.delete(id)
    })
    return { id }
  })
  ipcMain.handle('speedtest-stop', (_, id: number) => {
    speedtestRuns.get(id)?.()
    speedtestRuns.delete(id)
  })
  ipcMain.handle('net-ping-start', (event, payload: { host: string; count: number; intervalSec: number; timeoutSec: number; size: number }) => {
    const host = validateHost(String(payload?.host ?? ''))
    if (!host) throw new Error('地址格式不对，只能是域名或 IP')
    const opts: PingOptions = {
      count: Math.round(clamp(payload.count, 1, 200, 10)),
      intervalSec: clamp(payload.intervalSec, 0.2, 10, 1),
      timeoutSec: clamp(payload.timeoutSec, 0.5, 10, 2),
      size: Math.round(clamp(payload.size, 8, 1472, 56)),
    }
    pingCounter += 1
    const id = pingCounter
    const stop = startPing(host, opts, (ev) => {
      if (ev.kind === 'done') pingRuns.delete(id)
      if (!event.sender.isDestroyed()) event.sender.send('net-ping:event', { id, ...ev })
    })
    pingRuns.set(id, stop)
    /*
     * 窗口关闭/刷新后渲染层不会再发 net-ping-stop，那些还在跑的 ping
     * 会一直挂在定时器里（且回调里 isDestroyed 早退，等于纯粹空转）。
     * 挂在 sender 上随窗口销毁一起收掉 —— once 保证 watch 用完即卸。
     */
    event.sender.once('destroyed', () => {
      pingRuns.get(id)?.()
      pingRuns.delete(id)
    })
    return { id, host }
  })
  ipcMain.handle('net-ping-stop', (_, id: number) => {
    pingRuns.get(id)?.()
    pingRuns.delete(id)
  })
  ipcMain.handle('net-tcp-probe', async (_, payload: { host: string; port: number; timeoutMs: number }) => {
    const host = validateHost(String(payload?.host ?? ''))
    const port = validatePort(Number(payload?.port))
    if (!host) return { ok: false, ms: null, error: '地址格式不对' }
    if (!port) return { ok: false, ms: null, error: '端口需在 1–65535 之间' }
    return tcpProbe(host, port, clamp(payload.timeoutMs, 300, 10000, 2000))
  })
  /* 文件哈希：主进程流式计算，进度以事件推送 */
  ipcMain.handle('hash-pick', async () => {
    const result = await dialog.showOpenDialog({ title: '选择要计算哈希的文件', properties: ['openFile', 'multiSelections'] })
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle(
    'hash-compute',
    async (event, payload: { paths: string[]; algorithms: string[]; requestId: number }) => {
      if (!Array.isArray(payload?.paths)) throw new Error('无效的文件列表')
      const algorithms = (payload.algorithms ?? []).filter((algo): algo is HashAlgorithm =>
        (HASH_ALGORITHMS as readonly string[]).includes(algo),
      )
      if (algorithms.length === 0) throw new Error('至少选择一种算法')
      /*
       * 进度节流：hashFile 是按块回调的，大文件（几个 G）会每块推一条 IPC，
       * 渲染层也就跟着每块重渲一次。100ms 一次足够让进度条平滑；文件切换
       * （path 变化）时强制推一条，保证界面上文件名的切换即时可见。
       */
      let lastProgressAt = 0
      let lastProgressPath = ''
      return hashFiles(payload.paths.filter((p) => typeof p === 'string' && p), algorithms, (progress) => {
        const now = Date.now()
        const pathChanged = progress.path !== lastProgressPath
        if (!pathChanged && now - lastProgressAt < 100) return
        lastProgressAt = now
        lastProgressPath = progress.path
        if (!event.sender.isDestroyed()) event.sender.send('hash:progress', { requestId: payload.requestId, ...progress })
      })
    },
  )
  ipcMain.handle('netinfo-interfaces', () => listLocalInterfaces())
  ipcMain.handle('netinfo-public-ip', (_, mode: 'direct' | 'proxy') => queryPublicIp(mode === 'proxy' ? 'proxy' : 'direct'))
  /* IP 地址检测：归属地（GeoJS → ipwho.is）+ DNS/网卡/PTR 探针 */
  ipcMain.handle('ip-geo-lookup', (_, ip?: string) => lookupIpGeo(typeof ip === 'string' ? ip : ''))
  ipcMain.handle('ip-geo-lookup-backup', (_, ip?: string) => lookupBackupOnly(typeof ip === 'string' ? ip : ''))
  ipcMain.handle('ip-geo-probe', (_, ip?: string) => collectProbeBundle(typeof ip === 'string' ? ip : ''))
  ipcMain.handle('calendar-locate-auto', () => locateCityByDnsLeak())
  ipcMain.handle('calendar-search-cities', (_, query: string) => searchCities(String(query ?? '')))
  ipcMain.handle('calendar-fetch-weather', (_, payload: { city: string; lat: number; lon: number }) =>
    fetchDetailedWeather({
      city: String(payload?.city || '上海市'),
      lat: Number(payload?.lat ?? 31.2304),
      lon: Number(payload?.lon ?? 121.4737),
    }),
  )
  ipcMain.handle('net-http-probe', (_, payload: { url: string; timeoutMs: number }) =>
    httpProbe(String(payload?.url ?? ''), clamp(payload.timeoutMs, 300, 15000, 5000)),
  )

  /* 局域网中转台：同一 Wi-Fi 下的设备扫一次码即可双向传（文件 / 图片 / 文字） */
  const ensureLanRunning = async () => {
    const st = lanStatus()
    if (st.running) return st
    return startLanTransfer()
  }
  const broadcastLanOutbox = (list: ReturnType<typeof listOutbox>) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('lan:outbox-changed', list)
    }
  }

  setInboxListener(({ entry }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('lan:inbox-received', entry)
    }
  })
  ipcMain.handle('lan-start', () => startLanTransfer())
  ipcMain.handle('lan-stop', () => {
    stopLanTransfer()
    return lanStatus()
  })
  ipcMain.handle('lan-status', () => lanStatus())
  ipcMain.handle('lan-inbox-list', () => listInbox())
  ipcMain.handle('lan-inbox-thumb', (_, id: string) => readInboxThumb(id))
  ipcMain.handle('lan-inbox-image', (_, id: string) => readInboxImage(id))
  ipcMain.handle('lan-rotate-token', () => rotateLanToken())
  ipcMain.handle('lan-peers', () => listPeers())
  ipcMain.handle('lan-peer-rename', (_, id: string, alias: string) => renamePeer(id, alias))
  ipcMain.handle('lan-peer-remove', (_, id: string) => removePeer(id))
  ipcMain.handle('lan-inbox-copy', (_, id: string) => copyInboxItem(id))
  ipcMain.handle('lan-inbox-reveal', (_, id: string) => revealInboxItem(id))
  ipcMain.handle('lan-inbox-update-text', (_, id: string, text: string) => updateInboxText(id, text))
  ipcMain.handle('lan-inbox-delete', (_, id: string) => deleteInboxItem(id))
  ipcMain.handle('lan-inbox-clear', () => clearInbox())
  ipcMain.handle('lan-outbox-list', () => listOutbox())
  ipcMain.handle('lan-outbox-pick', async (event) => {
    const fromClipboard = Boolean(clipboardWindow && !clipboardWindow.isDestroyed() && event.sender === clipboardWindow.webContents)
    if (fromClipboard) suppressClipboardBlurHide = true
    try {
      const result = await dialog.showOpenDialog({ title: '选择要发给手机的文件', properties: ['openFile', 'multiSelections'] })
      if (result.canceled) return listOutbox()
      await ensureLanRunning()
      const next = addOutboxFiles(result.filePaths)
      broadcastLanOutbox(next)
      return next
    } finally {
      if (fromClipboard) {
        suppressClipboardBlurHide = false
        if (clipboardWindow && !clipboardWindow.isDestroyed()) {
          if (canClipboardWindowFocus()) {
            clipboardWindow.show()
            clipboardWindow.focus()
          } else {
            clipboardWindow.showInactive()
          }
        }
      }
    }
  })
  ipcMain.handle('lan-outbox-add-files', async (_, paths: string[]) => {
    await ensureLanRunning()
    const next = addOutboxFiles(Array.isArray(paths) ? paths : [])
    broadcastLanOutbox(next)
    return next
  })
  ipcMain.handle('lan-outbox-add-text', async (_, text: string) => {
    await ensureLanRunning()
    const next = addOutboxText(text)
    broadcastLanOutbox(next)
    return next
  })
  ipcMain.handle('lan-outbox-update-text', (_, id: string, text: string) => {
    const next = updateOutboxText(id, text)
    broadcastLanOutbox(next)
    return next
  })
  ipcMain.handle('lan-outbox-remove', (_, id: string) => {
    const next = removeOutbox(id)
    broadcastLanOutbox(next)
    return next
  })
  ipcMain.handle('lan-outbox-clear', () => {
    const next = clearOutbox()
    broadcastLanOutbox(next)
    return next
  })
  ipcMain.handle('lan-set-auto-copy', (_, on: boolean) => setAutoCopy(!!on))

  /** 剪贴板条目一键互传：自动拉起局域网中转台并推送文本/图片/文件 */
  ipcMain.handle('clipboard-send-to-lan', async (_event, entryId: string) => {
    const entry = clipboardEntries.find((item) => item.id === entryId)
    if (!entry) return { ok: false, error: '未找到该剪贴板条目' }
    try {
      const status = await ensureLanRunning()
      if (entry.type === 'text') {
        const text = entry.text ?? ''
        if (!text.trim()) return { ok: false, error: '内容为空' }
        const outbox = addOutboxText(text)
        broadcastLanOutbox(outbox)
        return { ok: true, status, outbox }
      }
      if (entry.type === 'file') {
        if (!entry.filePath || !fs.existsSync(entry.filePath)) {
          return { ok: false, error: '原文件不存在或已移动' }
        }
        const outbox = addOutboxFiles([entry.filePath])
        broadcastLanOutbox(outbox)
        return { ok: true, status, outbox }
      }
      let filePath = getImageFilePath(entry.imageId || entry.id)
      if (!filePath && entry.imageDataUrl) {
        const saved = await saveImageEntryToDisk(entry)
        filePath = getImageFilePath(saved.imageId || saved.id)
      }
      if (!filePath) return { ok: false, error: '图片文件不存在或已被清理' }
      const outbox = addOutboxFiles([filePath])
      broadcastLanOutbox(outbox)
      return { ok: true, status, outbox }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('open-external', (_, url: string) => {
    if (!url) return
    if (
      url.startsWith('https:') ||
      url.startsWith('http:') ||
      url.startsWith('mailto:') ||
      url.startsWith('x-apple.systempreferences:')
    ) {
      return shell.openExternal(url)
    }
  })
}

// 单实例锁:二次启动(如 Windows 双击关联文件)时把文件转发给已有实例
// dev 下跳过,避免 vite-plugin-electron 热重启时的锁竞争
const gotLock = app.isPackaged || app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_, argv) => {
    extractFilePaths(argv).forEach(queueOpenFile)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    } else {
      createMainWindow()
    }
  })
}

// macOS:双击关联文件 / open -a 打开文件(冷启动时该事件先于 ready 触发,靠队列兜底)
/*
 * 减负开关：只关掉本应用用不到、却会在后台常驻或周期性唤醒的 Chromium 子系统。
 *  - MediaRouter：投屏设备发现（mDNS 轮询），没有任何入口会用到
 *  - OptimizationHints：Chrome 的页面优化提示，需要联网拉模型
 *  - disable-background-networking：Chromium 自己的后台联网（组件更新、安全浏览探测），
 *    与应用自己的 fetch / 自动更新无关，不影响任何功能
 * 这些必须在 app ready 之前追加才生效。
 */
app.commandLine.appendSwitch('disable-features', 'MediaRouter,OptimizationHints')
app.commandLine.appendSwitch('disable-background-networking')

app.on('will-finish-launching', () => {
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    queueOpenFile(filePath)
  })
})

/*
 * 磁盘缓存上限。
 *
 * HTTP 缓存（Cache/）和 V8 代码缓存（Code Cache/）只是加速用的，但 Chromium 按磁盘容量
 * 给配额、旧条目几乎不淘汰：开发期每次 vite 预构建都留下一份带 ?v= 的新条目，这台机器上
 * Cache 涨到 1.3GB、Code Cache 304MB。超限就整目录清空 —— 缓存清掉只是下次重新下载 /
 * 重新编译，不碰任何用户数据。启动时量一次，之后每 6 小时再量一次，防止长挂机又涨回来。
 */
const HTTP_CACHE_LIMIT_BYTES = 300 * 1024 * 1024
const CODE_CACHE_LIMIT_BYTES = 150 * 1024 * 1024
const CACHE_BUDGET_CHECK_MS = 6 * 60 * 60_000

async function directorySize(dir: string): Promise<number> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])
  let total = 0
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      total += await directorySize(full)
    } else if (entry.isFile()) {
      total += (await fs.promises.stat(full).catch(() => null))?.size ?? 0
    }
  }
  return total
}

async function enforceDiskCacheBudget(): Promise<void> {
  const ses = session.defaultSession
  const httpBytes = await ses.getCacheSize().catch(() => 0)
  if (httpBytes > HTTP_CACHE_LIMIT_BYTES) {
    mainLog(`[cache] HTTP 缓存 ${Math.round(httpBytes / 1024 / 1024)}MB 超限，清空`)
    await ses.clearCache().catch(() => undefined)
  }
  const codeCacheDir = path.join(app.getPath('userData'), 'Code Cache')
  const codeBytes = await directorySize(codeCacheDir)
  if (codeBytes > CODE_CACHE_LIMIT_BYTES) {
    mainLog(`[cache] 代码缓存 ${Math.round(codeBytes / 1024 / 1024)}MB 超限，清空`)
    await ses.clearCodeCaches({ urls: [] }).catch(() => undefined)
  }
}

/** 将 macOS 顶部菜单栏触发的应用内动作派发到主窗口（未打开时自动拉起） */
function dispatchMenuAction(action: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
    const created = mainWindow as BrowserWindow | null
    created?.webContents.once('did-finish-load', () => {
      created.webContents.send('app:menu-action', action)
    })
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  mainWindow.webContents.send('app:menu-action', action)
}

/**
 * 配置系统顶部应用菜单。
 *
 * Windows / Linux 无边框窗口不挂菜单栏（Menu.setApplicationMenu(null)）；
 * macOS 的屏幕顶部始终保留应用菜单栏，设成 null 只会留下几乎空的默认壳，
 * 因此在 darwin 上提供完整的中文功能菜单（检查更新、设置、笔记、截图、剪贴板、模块直达等）。
 * 业务项不硬编码容易和用户自定义快捷键冲突的 accelerator，避免拦截渲染层自定义键表。
 */
function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: `关于 ${app.name}` },
        {
          label: '检查更新…',
          click: () => dispatchMenuAction('check-updates'),
        },
        { type: 'separator' },
        {
          label: '系统设置…',
          accelerator: 'Command+,',
          click: () => dispatchMenuAction('open-settings'),
        },
        {
          label: '云端同步设置…',
          click: () => dispatchMenuAction('open-cloud-sync'),
        },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${app.name}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '显示全部' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${app.name}` },
      ],
    },
    {
      label: '文件',
      submenu: [
        {
          label: '新建笔记',
          click: () => dispatchMenuAction('new-note'),
        },
        {
          label: '保存笔记',
          click: () => dispatchMenuAction('save-note'),
        },
        {
          label: '导出当前笔记…',
          click: () => dispatchMenuAction('export-note'),
        },
        { type: 'separator' },
        {
          label: '打开草稿纸',
          click: () => openScratchWindow(),
        },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'pasteAndMatchStyle', label: '粘贴并匹配样式' },
        { role: 'delete', label: '删除' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '工具',
      submenu: [
        {
          label: '全局搜索与命令…',
          click: () => dispatchMenuAction('command-palette'),
        },
        { type: 'separator' },
        {
          label: '截图到剪贴板',
          click: () => void captureSession.open('screenshot'),
        },
        {
          label: '剪贴板历史',
          click: () => openClipboardWindow(),
        },
        {
          label: '打开草稿纸',
          click: () => openScratchWindow(),
        },
        { type: 'separator' },
        { label: '工作区概览', click: () => openToolFromTray('overview') },
        { label: '知识库（笔记）', click: () => openToolFromTray('markdown-notes') },
        { label: '片段库', click: () => openToolFromTray('snippets') },
        { label: '翻译中心', click: () => openToolFromTray('translate') },
        { label: '网络代理', click: () => openToolFromTray('network-proxy') },
        { label: '智聊', click: () => openToolFromTray('ai-chat') },
        { label: '日历', click: () => openToolFromTray('calendar') },
        { label: '电脑配置', click: () => openToolFromTray('sys-suite', 'sys-inspector') },
        { label: '局域网互传', click: () => openToolFromTray('share', undefined, 'lan-transfer') },
        { label: '键鼠共享', click: () => openToolFromTray('share', undefined, 'deskflow') },
        { label: '行情看板', click: () => navigateToMarketBoard() },
      ],
    },
    {
      label: '视图',
      submenu: [
        {
          label: '切换侧边栏',
          click: () => dispatchMenuAction('toggle-sidebar'),
        },
        {
          label: '切换二级目录',
          click: () => dispatchMenuAction('toggle-folder-tree'),
        },
        { type: 'separator' },
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '切换开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '进入全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        {
          label: '显示主窗口',
          click: () => showOrCreateMainWindow(),
        },
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' },
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(async () => {
  // 先把本地日志落盘通道建起来，后面所有排查日志都写进同一个文件
  initDebugLog(app.getPath('userData'))
  registerRendererLogIpc(ipcMain, app.isPackaged)

  // Windows/Linux 无边框窗口关闭菜单栏，macOS 挂载完整中文应用菜单
  setupApplicationMenu()

  // dnclip:// 图片协议：面板缩略图 <img> 直接走它，不经过 IPC/JSON 搬运
  installClipProtocolHandler()
  installCaptureProtocolHandler()

  await applyProxyConfig(store)
  loadGateCredentials()
  // IPC 通道必须在窗口与托盘创建前尽早挂载完毕，防止渲染层启动瞬间由于时序竞争出现 No handler registered
  setupIpc()
  // 立即重启安装前先把代理收干净：Squirrel 关完窗口就接手退出，届时再停代理可能来不及
  setupAutoUpdater({ beforeInstall: () => shutdownProxySystem(store) })
  try {
    createTray()
  } catch (err) {
    console.error('Failed to initialize tray:', err)
  }
  createMainWindow()
  // 主窗就绪后延迟预热截图常驻窗，不抢占冷启动资源，同时保证首次截图秒开
  setTimeout(() => captureSession.warmUp(), 1200)
  // 登录时自动开启代理（有开关才拉起）：放在窗口/托盘建好之后，状态变化才能推到界面与托盘
  autoStartProxyIfEnabled(store)
  // 键鼠共享同样按持久化开关在登录后自动拉起，失败只记日志不阻塞启动
  autoStartDeskflowIfEnabled(store)

  // 处理启动参数中的文件(Windows 关联启动 / 命令行直接传路径)
  extractFilePaths(process.argv).forEach(queueOpenFile)

  // 按用户配置注册全局快捷键（没配置就用内置默认值）
  applyGlobalShortcuts()

  startClipboardCapture()

  // 不 await：量目录大小和清缓存都不该拖住启动
  void enforceDiskCacheBudget()
  setInterval(() => void enforceDiskCacheBudget(), CACHE_BUDGET_CHECK_MS)

  app.on('activate', () => {
    /*
     * macOS 点 Dock 图标（或系统级「重新打开」）唤起。
     * 本应用的窗口策略是常驻复用：托盘点击、外部唤起剪贴板面板等都会把主窗口
     * hide 掉而不是销毁，所以大多数时候窗口还在、只是不可见 —— 旧逻辑只在
     * 「窗口数为 0」时重建，点了 Dock 图标应用永远不出现。
     * 改成：窗口没了才重建，还在就 restore（最小化缩进 Dock 的情况）+ show + focus，
     * 与 second-instance 的处理保持一致。
     */
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow()
      return
    }
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  mainLog('[quit] will-quit')
  globalShortcut.unregisterAll()
  flushBulkStoreSync()
  // 草稿纸是常驻置顶的小窗，退出时得一并收掉，否则会留下一个唤不回的窗口
  closeScratchWindow()
  closeClipboardWindow()
  clipboardStop?.()
  clipboardStop = null
  stopLanTransfer()
  void shutdownDeskflow()
  // 两行仪表的离屏 painter，跟 OCR 子进程一样要主动收掉
  disposeTrayPainter()
  // OCR 引擎子进程是常驻的（模型占一百多 MB），退出时必须主动收掉，
  // 否则会留下一个没有父进程的孤儿 Node 进程
  shutdownLightOcr()
})

/*
 * 退出前给渲染层一次落盘的机会。
 *
 * 托盘「退出」走的是 app.quit()，窗口被直接销毁，渲染层收不到 pagehide；
 * 而笔记默认不自动保存，此时内存里可能还有用户刚敲的内容。这里拦一次
 * before-quit，通知渲染层写完再真正退出。
 *
 * 500ms 是 empirically 够用的量级（storeSetSync + 异步 storeSet 一次 IPC），
 * 到点重新 quit。第二次进来时 notesFlushPending 仍为 true，
 * 直接放行，于是 will-quit 里的清理（全局快捷键、剪贴板监听等）照常执行。
 */
let notesFlushPending = false
let proxyShutdownPending = false
let quitWatchdog: ReturnType<typeof setTimeout> | null = null

/*
 * 退出兜底：第一次收到退出请求就上表，20 秒内进程没退出就强杀内核并直接退出。
 *
 * 这条链路是异步的（停代理 → 落盘 → 关窗口），任何一步卡住都表现为「点了退出 / 立即重启安装
 * 没反应」，而此时更新代理（ShipIt）正等着应用退出，用户只能强杀。正常退出最慢也就几秒。
 */
function armQuitWatchdog() {
  if (quitWatchdog) return
  quitWatchdog = setTimeout(() => {
    mainLog('[quit] 退出链路 20 秒未走完，强杀内核并强制退出')
    forceKillCore()
    app.exit(0)
  }, 20_000)
}

app.on('before-quit', (event) => {
  // 截图会话可能正开着全屏框选层：先统一 teardown，再处理窗口
  quitting = true
  captureSession.setQuitting(true)
  closeAllPinnedCaptureWindows()
  closeRecordingPreviewWindow()
  armQuitWatchdog()
  if (notesFlushPending && proxyShutdownPending) return
  if (!proxyShutdownPending) {
    event.preventDefault()
    proxyShutdownPending = true
    mainLog('[quit] 收到退出请求，开始停代理')
    // 强行退出路径：必须停掉 MITM 并还原系统代理，再杀内核，绝不能把用户断网
    shutdownProxySystem(store)
      .catch((error: unknown) => console.error('[proxy] shutdown cleanup failed', error))
      .finally(() => {
        mainLog('[quit] 代理已停')
        app.quit()
      })
    return
  }
  const win = mainWindow
  if (!win || win.isDestroyed()) return

  event.preventDefault()
  notesFlushPending = true
  requestNotesFlush()
  setTimeout(() => {
    app.quit()
  }, 500)
})
