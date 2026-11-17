import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { takeToolMode, subscribeToolMode, type ModeRequest } from '../utils/toolModeRequest'
import { dlog } from '../utils/debugLog'
import DevToolboxLoader from '../components/ui/DevToolboxLoader'

/*
 * 所有工具按需加载（lazy）：用户打开哪个工具才加载那个模块，
 * 不再在启动时把全部工具的 JS 一次性解析执行完。
 */
/*
 * 每个工具的 chunk 加载器。
 *
 * lazy() 里只包一层 memo，真正调 loader 要等到渲染那一刻；而首屏稳定后我们想
 * 提前把这些 chunk 拉回来（见 ToolPage 里的空闲预取），所以 loader 单独留一份引用。
 */
const loaders = {
  NotesTool: () => import('../components/tools/NotesTool'),
  JsonToolbox: () => import('../components/tools/JsonToolbox'),
  QrCodeTool: () => import('../components/tools/QrCodeTool'),
  LanTransferTool: () => import('../components/tools/LanTransferTool'),
  FileHashTool: () => import('../components/tools/FileHashTool'),
  DataConvertTool: () => import('../components/tools/DataConvertTool'),
  ImageConvertTool: () => import('../components/tools/ImageConvertTool'),
  EncodeTool: () => import('../components/tools/EncodeTool'),
  TimestampTool: () => import('../components/tools/TimestampTool'),
  RegexpTool: () => import('../components/tools/RegexpTool'),
  PasswordTool: () => import('../components/tools/PasswordTool'),
  SignatureTool: () => import('../components/tools/SignatureTool'),
  WebsocketTool: () => import('../components/tools/WebsocketTool'),
  TextTranslateTool: () => import('../components/modules/text-translate/TextTranslateTool'),
  SnippetsTool: () => import('../components/modules/snippets/SnippetsTool'),
  TextScratchpadTool: () => import('../components/tools/TextScratchpadTool'),
  BitwiseTool: () => import('../components/tools/BitwiseTool'),
  ColorPaletteTool: () => import('../components/tools/ColorPaletteTool'),
  IpGeoTool: () => import('../components/tools/IpGeoTool'),
  AiChatTool: () => import('../components/modules/ai-chat/AiChatTool'),
  CalendarTool: () => import('../components/modules/calendar/CalendarTool'),
} satisfies Record<string, () => Promise<unknown>>
type ToolChunkName = keyof typeof loaders

/*
 * 所有工具按需加载（lazy）：用户打开哪个工具才渲染那个模块，
 * 不再在启动时把全部工具的 JS 一次性解析执行完。
 */
const NotesTool          = lazy(loaders.NotesTool)
const JsonToolbox        = lazy(loaders.JsonToolbox)
const QrCodeTool         = lazy(loaders.QrCodeTool)
const LanTransferTool    = lazy(loaders.LanTransferTool)
const FileHashTool       = lazy(loaders.FileHashTool)
const DataConvertTool    = lazy(loaders.DataConvertTool)
const ImageConvertTool   = lazy(loaders.ImageConvertTool)
const EncodeTool         = lazy(loaders.EncodeTool)
const TimestampTool      = lazy(loaders.TimestampTool)
const RegexpTool         = lazy(loaders.RegexpTool)
const PasswordTool       = lazy(loaders.PasswordTool)
const SignatureTool      = lazy(loaders.SignatureTool)
const WebsocketTool      = lazy(loaders.WebsocketTool)
const TextTranslateTool  = lazy(loaders.TextTranslateTool)
const SnippetsTool       = lazy(loaders.SnippetsTool)
const TextScratchpadTool = lazy(loaders.TextScratchpadTool)
const BitwiseTool        = lazy(loaders.BitwiseTool)
const ColorPaletteTool   = lazy(loaders.ColorPaletteTool)
const IpGeoTool          = lazy(loaders.IpGeoTool)
const AiChatTool         = lazy(loaders.AiChatTool)
const CalendarTool       = lazy(loaders.CalendarTool)

/**
 * 编码类工具的入口（编码转换、URL 编码共用同一个编码页面）。
 * modeRequest 状态保留在这个轻量 wrapper 里，Suspense fallback 期间状态不丢失。
 */
function EncodeToolEntry({ toolId, initialType }: { toolId: string; initialType?: string }) {
  const [request, setRequest] = useState<ModeRequest | null>(() => takeToolMode(toolId))
  useEffect(
    () =>
      subscribeToolMode(() => {
        const next = takeToolMode(toolId)
        if (next) setRequest(next)
      }),
    [toolId],
  )
  return <EncodeTool initialType={initialType} modeRequest={request} />
}

const EnDecodeTool = (props: any) => <EncodeToolEntry toolId="en-decode" {...props} />
const Base64Tool = (props: any) => <EncodeToolEntry toolId="base64" initialType="base64" {...props} />
const UrlTool = (props: any) => <EncodeToolEntry toolId="url" initialType="url" {...props} />

const toolComponents: Record<string, React.ComponentType<any>> = {
  'markdown-notes': NotesTool,
  'json-toolbox':   JsonToolbox,
  'lan-transfer':   LanTransferTool,
  'file-hash':      FileHashTool,
  'data-convert':   DataConvertTool,
  'text-translate': TextTranslateTool,
  'qr-code':        QrCodeTool,
  'image-convert':  ImageConvertTool,
  'en-decode':      EnDecodeTool,
  'timestamp':      TimestampTool,
  'regexp':         RegexpTool,
  'password':       PasswordTool,
  'base64':         Base64Tool,
  'url':            UrlTool,
  'websocket':      WebsocketTool,
  'bitwise':        BitwiseTool,
  'snippets':       SnippetsTool,
  'scratchpad':     TextScratchpadTool,
  'signature':      SignatureTool,
  'color-palette':  ColorPaletteTool,
  'ip-geo':         IpGeoTool,
  'ai-chat':        AiChatTool,
  'calendar':       CalendarTool,
}

/*
 * lazy chunk 的 Suspense 占位。
 *
 * 本地加载一个工具的 chunk 通常只要几十毫秒，直接放「正在加载工具…」的动画
 * 会一闪而过 —— 用户看到的是屏幕闪了一下，比什么都不显示更干扰。
 * 所以先空着（纯白底，和工具页同色，不产生任何视觉跳变），
 * 超过 DELAYED_LOADING_MS 还没到（首次构建、冷缓存、机械硬盘）才把动画放出来。
 *
 * Timer 在 effect 里起、卸载时清掉：Suspense 提前结束时组件随之卸载，
 * 不会留下一个到点再去 setState 的定时器。
 */
const DELAYED_LOADING_MS = 400

function ToolLoading() {
  const [showLoader, setShowLoader] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShowLoader(true), DELAYED_LOADING_MS)
    return () => clearTimeout(timer)
  }, [])

  if (!showLoader) return <div className="h-full w-full bg-white" />

  return (
    <div className="flex h-full items-center justify-center">
      <DevToolboxLoader
        title="正在加载工具…"
        subtitle="按需加载该工具的模块代码（lazy chunk）"
      />
    </div>
  )
}

interface KeepAliveItemProps {
  id: string
  isActive: boolean
  Component: React.ComponentType<any>
}

/**
 * 单个 Keep-Alive 工具容器。
 *
 * 关键性能屏障：
 * 使用 React.memo 配合属性浅比较，彻底切断外层（DashboardLayout / NotesProvider）
 * 重渲染对非活跃工具的级联波及。
 * 当其他工具或顶栏更新时，后台不可见的工具组件完全跳过渲染。
 */
const KeepAliveItem = React.memo(
  function KeepAliveItem({ isActive, Component }: KeepAliveItemProps) {
    /*
     * 挂载/卸载留痕。
     *
     * 之前排查「识别中不显示进度」时，日志里出现「开始识别 → 1ms 后组件卸载
     * → 重新挂载」，识别结果写进了已经消失的那个实例。这条日志就是用来
     * 盯住这类意外重挂的，别删。
     */
    dlog('[keepalive] 渲染', Component.displayName || Component.name, 'isActive =', isActive)
    return (
      <div
        className={`absolute inset-0 flex flex-col overflow-hidden ${
          /* 关闭态用 display:none（hidden）而不是 visibility：visibility 可被
             后代自己的 visible 类反写穿透 —— 快速切换 / lazy chunk 加载窗口期
             曾出现过「上一页工具透出来」的残影（后果是一个页面叠出两套 UI）。
             display:none 对后代无条件生效，且隐藏期间不参与绘制与命中；
             组件状态（编辑器实例、输入草稿）依旧完整保留在内存里。 */
          isActive ? 'visible z-10' : 'hidden'
        }`}
        aria-hidden={!isActive}
      >
        <Suspense fallback={<ToolLoading />}>
          <Component isActive={isActive} />
        </Suspense>
      </div>
    )
  },
  (prev, next) =>
    prev.id === next.id &&
    prev.isActive === next.isActive &&
    prev.Component === next.Component
)

/**
 * 工具页容器 —— Keep-Alive 模式。
 *
 * 核心思路：曾经打开过的工具保持 DOM 挂载，切走时只用 CSS 隐藏（display:none），
 * 切回来时立即可见，不再重新初始化编辑器。
 *
 * 性能保护：通过 KeepAliveItem 的 memo 屏障，非当前工具在后台零重绘零开销。
 */
export default function ToolPage({ toolId }: { toolId: string }) {
  const visitedRef = useRef<Set<string>>(new Set())
  const [visited, setVisited] = useState<string[]>(() => {
    // 初始只挂载第一个活跃工具，避免启动时批量渲染
    visitedRef.current.add(toolId)
    return [toolId]
  })
  /*
   * 保证「同一个 id 只出现一次」。列表里出现重复 key 时 React 会卸载重建，
   * 工具组件里的所有状态（编辑器实例、识别进度）都会跟着丢 —— 这就是
   * 「识别到一半组件被重挂」的直接原因之一。
   */

  useEffect(() => {
    dlog('[toolpage] 当前工具 →', toolId, '已挂载', [...visitedRef.current].join(','))
    if (visitedRef.current.has(toolId)) return
    visitedRef.current.add(toolId)
    setVisited((prev) => (prev.includes(toolId) ? prev : [...prev, toolId]))
  }, [toolId])

  /*
   * 空闲时把还没打开过的工具 chunk 预取一遍。
   *
   * 效果渲染本来就是按需懒加载的，代价是「第一次进某个工具」要先等 chunk 下载 +
   * 解析，期间只有一个空白的 Suspense 占位。这里在首屏稳定后的空闲时段把剩下的
   * chunk 提前拉进 HTTP/模块缓存（不挂载组件，不执行 UI，只是让浏览器把文件取回来），
   * 之后第一次点进去基本能同步渲染，连占位都看不到。
   *
   * 三个约束：
   * 1. 一个一个排：并发 20 多个 chunk 会和其他首屏请求抢带宽，反而拖慢当前页；
   * 2. requestIdleCallback 兜底成 setTimeout：老版本 Chromium / WebView 没有这个 API；
   * 3. 文档不可见时挂起 —— 最小化 / 托盘时抢 IO 没有意义，等窗口重新可见再继续。
   */
  useEffect(() => {
    const pending = Object.keys(loaders) as ToolChunkName[]
    if (pending.length === 0) return

    let cancelled = false
    let cursor = 0
    let idleHandle: number | null = null
    let timerHandle: ReturnType<typeof setTimeout> | null = null

    const schedule = (fn: () => void) => {
      if (typeof window.requestIdleCallback === 'function') {
        idleHandle = window.requestIdleCallback(fn, { timeout: 2000 })
      } else {
        timerHandle = setTimeout(fn, 250)
      }
    }

    const step = () => {
      if (cancelled) return
      // 应用在后台（托盘 / 最小化）就不烧 IO：等用户回来，下一帧会被重新调起
      if (typeof document !== 'undefined' && document.hidden) {
        document.addEventListener('visibilitychange', step, { once: true })
        return
      }
      const name = pending[cursor]
      cursor += 1
      // 失败（离线 / 文件被删）就跳过，真到点进去时 Suspense 会自己报错
      if (name) void loaders[name]().catch(() => {})
      if (cursor < pending.length) schedule(step)
    }

    schedule(step)
    return () => {
      cancelled = true
      if (idleHandle !== null) window.cancelIdleCallback?.(idleHandle)
      if (timerHandle !== null) clearTimeout(timerHandle)
      document.removeEventListener('visibilitychange', step)
    }
    // 只在首次挂载排一次：visitedRef 会随切换变化，但预取本就是「把没开过的都拉一遍」
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="h-full w-full bg-white flex flex-col overflow-hidden relative">
      {visited.map((id) => {
        const ToolComponent = toolComponents[id]
        if (!ToolComponent) return null
        return (
          <KeepAliveItem
            key={id}
            id={id}
            isActive={id === toolId}
            Component={ToolComponent}
          />
        )
      })}
    </div>
  )
}
