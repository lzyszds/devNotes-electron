import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { takeToolMode, subscribeToolMode, type ModeRequest } from '../utils/toolModeRequest'
import { dlog } from '../utils/debugLog'
import DevToolboxLoader from '../components/ui/DevToolboxLoader'
import { isToolDirty } from '../utils/toolDirtyBus'
import { isToolBusy } from '../utils/toolTabs'
import { platform } from '../platform'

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

/*
 * 所有工具按需加载（lazy）：用户打开哪个工具才渲染那个模块，
 * 不再在启动时把全部工具的 JS 一次性解析执行完。
 */
const NotesTool = lazy(loaders.NotesTool)
const JsonToolbox = lazy(loaders.JsonToolbox)
const QrCodeTool = lazy(loaders.QrCodeTool)
const LanTransferTool = lazy(loaders.LanTransferTool)
const FileHashTool = lazy(loaders.FileHashTool)
const DataConvertTool = lazy(loaders.DataConvertTool)
const ImageConvertTool = lazy(loaders.ImageConvertTool)
const EncodeTool = lazy(loaders.EncodeTool)
const TimestampTool = lazy(loaders.TimestampTool)
const RegexpTool = lazy(loaders.RegexpTool)
const PasswordTool = lazy(loaders.PasswordTool)
const SignatureTool = lazy(loaders.SignatureTool)
const WebsocketTool = lazy(loaders.WebsocketTool)
const TextTranslateTool = lazy(loaders.TextTranslateTool)
const SnippetsTool = lazy(loaders.SnippetsTool)
const TextScratchpadTool = lazy(loaders.TextScratchpadTool)
const BitwiseTool = lazy(loaders.BitwiseTool)
const ColorPaletteTool = lazy(loaders.ColorPaletteTool)
const IpGeoTool = lazy(loaders.IpGeoTool)
const AiChatTool = lazy(loaders.AiChatTool)
const CalendarTool = lazy(loaders.CalendarTool)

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

/**
 * toolId → chunk loader 映射，供「悬停/聚焦导航项时预取单个工具」用。
 *
 * 编码三件套共用 EncodeTool 一个 chunk，所以它们映射到同一个 loader；
 * 只预取用户即将点开的那个，而不是首屏后把全部 21 个 chunk 一次性拉回来
 * （那件事会直接解析执行 cherry-markdown / milkdown / shiki 等大依赖的顶层代码，
 * 基本抵消 React.lazy 的收益，见文档 P1）。
 */
const toolLoaders: Record<string, () => Promise<unknown>> = {
  'markdown-notes': loaders.NotesTool,
  'json-toolbox': loaders.JsonToolbox,
  'lan-transfer': loaders.LanTransferTool,
  'file-hash': loaders.FileHashTool,
  'data-convert': loaders.DataConvertTool,
  'text-translate': loaders.TextTranslateTool,
  'qr-code': loaders.QrCodeTool,
  'image-convert': loaders.ImageConvertTool,
  'en-decode': loaders.EncodeTool,
  'timestamp': loaders.TimestampTool,
  'regexp': loaders.RegexpTool,
  'password': loaders.PasswordTool,
  'base64': loaders.EncodeTool,
  'url': loaders.EncodeTool,
  'websocket': loaders.WebsocketTool,
  'bitwise': loaders.BitwiseTool,
  'snippets': loaders.SnippetsTool,
  'scratchpad': loaders.TextScratchpadTool,
  'signature': loaders.SignatureTool,
  'color-palette': loaders.ColorPaletteTool,
  'ip-geo': loaders.IpGeoTool,
  'ai-chat': loaders.AiChatTool,
  'calendar': loaders.CalendarTool,
}

/**
 * 预取某个工具的 chunk（不挂载组件，只是让浏览器把文件取回模块缓存）。
 *
 * 在侧栏/导航项 hover 或 focus 时调用：用户「瞄准」某个工具的那几十毫秒里
 * 把它的 chunk 提前拉回来，真正点进去时通常已能同步渲染，看不到 Suspense 占位。
 * 未知 id（电脑配置、代理等非 ToolPage 工具）静默忽略；失败也吞掉，
 * 真到点进去时 Suspense 会按需再加载一次并自行报错。
 */
export function prefetchToolChunk(toolId: string): void {
  void toolLoaders[toolId]?.().catch(() => { })
}

const toolComponents: Record<string, React.ComponentType<any>> = {
  'markdown-notes': NotesTool,
  'json-toolbox': JsonToolbox,
  'lan-transfer': LanTransferTool,
  'file-hash': FileHashTool,
  'data-convert': DataConvertTool,
  'text-translate': TextTranslateTool,
  'qr-code': QrCodeTool,
  'image-convert': ImageConvertTool,
  'en-decode': EnDecodeTool,
  'timestamp': TimestampTool,
  'regexp': RegexpTool,
  'password': PasswordTool,
  'base64': Base64Tool,
  'url': UrlTool,
  'websocket': WebsocketTool,
  'bitwise': BitwiseTool,
  'snippets': SnippetsTool,
  'scratchpad': TextScratchpadTool,
  'signature': SignatureTool,
  'color-palette': ColorPaletteTool,
  'ip-geo': IpGeoTool,
  'ai-chat': AiChatTool,
  'calendar': CalendarTool,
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

  if (!showLoader) return <div className="h-full w-full rounded-[inherit] bg-white" />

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
        className={`absolute inset-0 flex flex-col overflow-hidden rounded-[inherit] ${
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
/*
 * Keep-Alive 的保活上限。
 *
 * 打开过的工具全量常驻的时候，长时使用后内存只增不减（文档实测 100~250MB）。
 * 现在按最近使用顺序保活：访问一个工具就把它移到队尾（最新），超过上限时
 * 从队头（最久没用）开始淘汰。下面这几类是「绝不能被淘汰」的：
 *  - 核心编辑页：笔记 / AI 智聊（编辑器实例重建代价高，且对话上下文不能丢）；
 *  - 有未保存内容（toolDirtyBus）或在跑任务（toolTabs 的 busy）的工具；
 *  - 正在显示的那个（永远在队尾，天然不会被挑中，这里只是双保险）。
 * 淘汰 = 卸载组件，它内部的 useState 随之释放。恢复时重新挂载、重新加载 chunk。
 */
const KEEP_ALIVE_LIMIT = 5
const KEEP_ALIVE_ALWAYS = new Set(['markdown-notes', 'ai-chat'])

function isKeepAliveProtected(id: string): boolean {
  return KEEP_ALIVE_ALWAYS.has(id) || isToolDirty(id) || isToolBusy(id)
}

export default function ToolPage({ toolId }: { toolId: string }) {
  /*
   * 保活顺序表：队尾 = 最近使用。visitedRef 是它的同步镜像，供 effect 内
   * 判断「是否已挂载」时不依赖渲染期的 state。
   */
  const keepAliveRef = useRef<string[]>([toolId])
  const [visited, setVisited] = useState<string[]>([toolId])

  /*
   * 当前工具变化：把它顶到队尾，再从队头淘汰超限且不受保护的工具。
   * 保证「同一个 id 只出现一次」—— 列表出现重复 key 时 React 会卸载重建，
   * 编辑器实例 / 识别进度都会跟着丢。
   */
  useEffect(() => {
    const next = keepAliveRef.current.filter((id) => id !== toolId)
    next.push(toolId)
    while (next.length > KEEP_ALIVE_LIMIT) {
      const idx = next.findIndex((id) => id !== toolId && !isKeepAliveProtected(id))
      if (idx === -1) break
      const [evicted] = next.splice(idx, 1)
      dlog('[toolpage] LRU 淘汰', evicted)
    }
    keepAliveRef.current = next
    setVisited(next)
    dlog('[toolpage] 当前工具 →', toolId, '保活', next.join(','))
  }, [toolId])

  /*
   * 长时收进托盘后回收后台工具（见 main.ts scheduleHiddenKeepAliveRelease）。
   * 只清「非当前 + 无脏内容 + 没在跑任务」的实例：当前页要保证唤醒零白屏，
   * 有未保存内容的不能动。若此刻还有流式/WS/转换在跑，它会被 isKeepAliveProtected
   * 挡住，也就自然保留。下一次 30 分钟会再问一次。
   */
  useEffect(() => {
    return platform.notes.onKeepAliveReleaseRequest(() => {
      const next = keepAliveRef.current.filter(
        (id) => id === toolId || isKeepAliveProtected(id),
      )
      if (next.length === keepAliveRef.current.length) return
      dlog('[toolpage] 后台回收，保活', next.join(','))
      keepAliveRef.current = next
      setVisited(next)
    })
  }, [toolId])

  /*
   * 原先是「首屏后空闲时段把全部 21 个工具 chunk 顺序预取一遍」。实测这会把
   * cherry-markdown / @milkdown / mermaid / shiki / @assistant-ui / tesseract 等
   * 重依赖的顶层代码全部解析执行，首屏稳定后渲染堆涨几十上百 MB，React.lazy
   * 的收益被吃掉大半。
   * 现在改为按需预取：只在侧栏/导航项 hover 或 focus 时拉取「那一个」chunk
   * （见导出的 prefetchToolChunk），未预取的工具首次进入照旧由 Suspense 兜底。
   */

  // rounded-[inherit]：内容层顶到边缘，不继承 cf-sheet 的 22px 圆角会把外壳四角切成直角白块。
  /*
   * 这里不再叠毛玻璃：每个工具页都是一整屏内容区，Retina 下 backdrop-blur-2xl
   * 要为全分辨率离屏纹理单独分配显存，而且背后只有一层很淡的光斑、几乎看不出模糊。
   * 改成高不透明度的暖白瓷片，观感几乎一致，GPU 负载和滚动掉帧明显减少。
   * 顶栏/弹窗/浮层的毛玻璃保持不动。
   */
  return (
    <div className="h-full w-full rounded-[inherit] bg-[#FBFBFA]/95 flex flex-col overflow-hidden relative">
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
