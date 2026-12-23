import { createEagerLazy, type EagerLazyComponent } from './eagerLazy'
import { computerSuiteId, shareSuiteId, type ComputerSuiteToolId, type ShareAppId } from '../types'
import { useUiPrefsStore } from '../store/uiPrefsStore'

/*
 * 全站路由模块注册表（EagerLazy 统一管理）。
 *
 * 所有一级大模块与工具页都在这里通过 createEagerLazy 声明，保持原有按需代码分割，
 * 同时提供统一的 preloadRoute / isRouteReady 门控：
 * 1. hover / focus / pointerdown 时抢跑预取；
 * 2. 真正点击切换路由时，若目标尚未就绪，则先保留当前完整画面并 await preloadRoute，
 *    模块与嵌套默认子模块全部解析进 EagerLazy 缓存后再原子提交路由切换；
 * 3. 提交那一帧直接同步渲染真实组件（0 Suspense 挂起、0 空白帧），紧接着触发
 *    统一的「焦散对焦转场」，首次打开与二次切换体验完全一致。
 */

// ---------------- 一级大模块（DashboardLayout 直挂） ----------------

export const ProxyPanelLazy = createEagerLazy(
  () => import('../components/settings/ProxyPanel'),
  'ProxyPanel',
)
export const ComputerSuiteLazy = createEagerLazy(
  () => import('../components/modules/computer-suite/ComputerSuite'),
  'ComputerSuite',
)
export const MarketBoardLazy = createEagerLazy(
  () => import('../components/modules/market-board/MarketBoard'),
  'MarketBoard',
)
export const ShareSuiteLazy = createEagerLazy(
  () => import('../components/modules/share/ShareSuite'),
  'ShareSuite',
)
export const WorkspaceOverviewLazy = createEagerLazy(
  () => import('../components/modules/workspace/WorkspaceOverview'),
  'WorkspaceOverview',
)
export const DesignSystemLabLazy = createEagerLazy(
  () => import('../components/design-system/DesignSystemLab'),
  'DesignSystemLab',
)
export const SettingsModalLazy = createEagerLazy(
  () => import('../components/modals/SettingsModal'),
  'SettingsModal',
)
export const GitWorkbenchLazy = createEagerLazy(() => import('../components/tools/GitGraphTool'), 'GitWorkbench')

// ---------------- 工具页模块（ToolPage Keep-Alive 挂载） ----------------

export const NotesToolLazy = createEagerLazy(() => import('../components/tools/NotesTool'), 'NotesTool')
export const JsonToolboxLazy = createEagerLazy(() => import('../components/tools/JsonToolbox'), 'JsonToolbox')
export const GitGraphToolLazy = createEagerLazy(() => import('../components/tools/GitGraphTool'), 'GitGraphTool')
export const QrCodeToolLazy = createEagerLazy(() => import('../components/tools/QrCodeTool'), 'QrCodeTool')
export const LanTransferToolLazy = createEagerLazy(() => import('../components/tools/LanTransferTool'), 'LanTransferTool')
export const DeskflowToolLazy = createEagerLazy(() => import('../components/tools/DeskflowTool'), 'DeskflowTool')
export const MobileClipboardToolLazy = createEagerLazy(() => import('../components/tools/MobileClipboardTool'), 'MobileClipboardTool')
export const FileHashToolLazy = createEagerLazy(() => import('../components/tools/FileHashTool'), 'FileHashTool')
export const DataConvertToolLazy = createEagerLazy(() => import('../components/tools/DataConvertTool'), 'DataConvertTool')
export const ImageConvertToolLazy = createEagerLazy(() => import('../components/tools/ImageConvertTool'), 'ImageConvertTool')
export const EncodeToolLazy = createEagerLazy(() => import('../components/tools/EncodeTool'), 'EncodeTool')
export const TimestampToolLazy = createEagerLazy(() => import('../components/tools/TimestampTool'), 'TimestampTool')
export const RegexpToolLazy = createEagerLazy(() => import('../components/tools/RegexpTool'), 'RegexpTool')
export const PasswordToolLazy = createEagerLazy(() => import('../components/tools/PasswordTool'), 'PasswordTool')
export const SignatureToolLazy = createEagerLazy(() => import('../components/tools/SignatureTool'), 'SignatureTool')
export const WebsocketToolLazy = createEagerLazy(() => import('../components/tools/WebsocketTool'), 'WebsocketTool')
export const TextTranslateToolLazy = createEagerLazy(
  () => import('../components/modules/text-translate/TextTranslateTool'),
  'TextTranslateTool',
)
export const SnippetsToolLazy = createEagerLazy(
  () => import('../components/modules/snippets/SnippetsTool'),
  'SnippetsTool',
)
export const TextScratchpadToolLazy = createEagerLazy(
  () => import('../components/tools/TextScratchpadTool'),
  'TextScratchpadTool',
)
export const BitwiseToolLazy = createEagerLazy(() => import('../components/tools/BitwiseTool'), 'BitwiseTool')
export const ColorPaletteToolLazy = createEagerLazy(() => import('../components/tools/ColorPaletteTool'), 'ColorPaletteTool')
export const IpGeoToolLazy = createEagerLazy(() => import('../components/tools/IpGeoTool'), 'IpGeoTool')
export const AiChatToolLazy = createEagerLazy(() => import('../components/modules/ai-chat/AiChatTool'), 'AiChatTool')
export const CalendarToolLazy = createEagerLazy(() => import('../components/modules/calendar/CalendarTool'), 'CalendarTool')

/** 路由 id -> 顶层 EagerLazy 组件映射 */
const routeLazyMap: Record<string, EagerLazyComponent<any>> = {
  overview: WorkspaceOverviewLazy,
  'network-proxy': ProxyPanelLazy,
  [computerSuiteId]: ComputerSuiteLazy,
  'market-board': MarketBoardLazy,
  [shareSuiteId]: ShareSuiteLazy,
  'design-system': DesignSystemLabLazy,
  settings: SettingsModalLazy,
  'git-workbench': GitWorkbenchLazy,
  'markdown-notes': NotesToolLazy,
  'json-toolbox': JsonToolboxLazy,
  'git-graph': GitGraphToolLazy,
  'lan-transfer': LanTransferToolLazy,
  deskflow: DeskflowToolLazy,
  'mobile-clipboard': MobileClipboardToolLazy,
  'file-hash': FileHashToolLazy,
  'data-convert': DataConvertToolLazy,
  'text-translate': TextTranslateToolLazy,
  'qr-code': QrCodeToolLazy,
  'image-convert': ImageConvertToolLazy,
  'en-decode': EncodeToolLazy,
  base64: EncodeToolLazy,
  url: EncodeToolLazy,
  timestamp: TimestampToolLazy,
  regexp: RegexpToolLazy,
  password: PasswordToolLazy,
  websocket: WebsocketToolLazy,
  bitwise: BitwiseToolLazy,
  snippets: SnippetsToolLazy,
  scratchpad: TextScratchpadToolLazy,
  signature: SignatureToolLazy,
  'color-palette': ColorPaletteToolLazy,
  'ip-geo': IpGeoToolLazy,
  'ai-chat': AiChatToolLazy,
  calendar: CalendarToolLazy,
}

/** 带有嵌套子模块（二层 lazy）的路由：预加载外层后顺带把当前子面板一并拉齐 */
const nestedSubPreloaders: Record<string, () => Promise<void>> = {
  'json-toolbox': async () => {
    const mod = await import('../components/tools/JsonToolbox')
    await mod.preloadJsonToolboxSub('format')
  },
  [computerSuiteId]: async () => {
    const mod = await import('../components/modules/computer-suite/ComputerSuite')
    const currentSub = (useUiPrefsStore.getState().suiteSubTool || 'sys-inspector') as ComputerSuiteToolId
    await mod.preloadComputerSuiteSub(currentSub)
  },
  [shareSuiteId]: async () => {
    const mod = await import('../components/modules/share/ShareSuite')
    const currentApp = (useUiPrefsStore.getState().shareApp || 'lan-transfer') as ShareAppId
    await mod.preloadShareApp(currentApp)
  },
  'markdown-notes': async () => {
    const mod = await import('../components/tools/NotesTool')
    await mod.preloadNotesEditorKernel()
  },
  settings: async () => {
    const mod = await import('../components/modals/SettingsModal')
    await mod.preloadSettingsPanel('general')
  },
}

/** 标记含嵌套子模块的路由是否已完整就绪 */
const nestedReadySet = new Set<string>()
const inflightPreloads = new Map<string, Promise<void>>()

/** 判断某路由（含其默认嵌套子模块）是否已经同步就绪 */
export function isRouteReady(routeId: string): boolean {
  const target = routeLazyMap[routeId]
  if (!target) return true
  if (!target.isLoaded()) return false
  if (nestedSubPreloaders[routeId] && !nestedReadySet.has(routeId)) {
    return false
  }
  return true
}

/**
 * 预加载目标路由及其默认嵌套子模块。
 * 同一路由并发调用会复用同一个 Promise，失败时静默清理状态以便下次重试。
 */
export function preloadRoute(routeId: string): Promise<void> {
  if (isRouteReady(routeId)) return Promise.resolve()

  const existing = inflightPreloads.get(routeId)
  if (existing) return existing

  const target = routeLazyMap[routeId]
  if (!target) return Promise.resolve()

  const task = (async () => {
    await target.preload()
    const subLoader = nestedSubPreloaders[routeId]
    if (subLoader) {
      await subLoader()
      nestedReadySet.add(routeId)
    }
  })()
    .catch(() => {
      // 预取失败不抛未捕获异常：真正渲染时外层 Suspense / ErrorBoundary 兜底
    })
    .finally(() => {
      inflightPreloads.delete(routeId)
    })

  inflightPreloads.set(routeId, task)
  return task
}
