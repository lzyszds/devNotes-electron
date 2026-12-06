import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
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
 * 所以先空着 —— 不铺自己的底色，露出工具页外壳的暖白瓷片（bg-white/45），
 * 与加载完成后的观感一致；超过 DELAYED_LOADING_MS 还没到（首次构建、冷缓存、
 * 机械硬盘）才把动画放出来。
 *
 * Timer 在 effect 里起、卸载时清掉：Suspense 提前结束时组件随之卸载，
 * 不会留下一个到点再去 setState 的定时器。
 */
const DELAYED_LOADING_MS = 400

function ToolLoading({ onSlow }: { onSlow?: () => void }) {
  const [showLoader, setShowLoader] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShowLoader(true), DELAYED_LOADING_MS)
    return () => clearTimeout(timer)
  }, [])
  // onSlow 只在超时那一刻记一次，之后重渲染（Suspense 正常恢复 / 父级重算）不再重复
  const reportedRef = useRef(false)
  useEffect(() => {
    if (showLoader && !reportedRef.current) {
      reportedRef.current = true
      onSlow?.()
    }
  }, [showLoader, onSlow])

  if (!showLoader) return <div className="h-full w-full rounded-[inherit]" />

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
  /** 该工具的 lazy chunk 超时仍未到达（首次冷加载才可能发生） */
  onSlowLoad?: () => void
  /** 读取并消费「本次切页还没播过入场」标记（实现见 ToolPage 的 pageEnterPendingRef） */
  consumePageEnter: () => boolean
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
  function KeepAliveItem({ id, isActive, Component, onSlowLoad, consumePageEnter }: KeepAliveItemProps) {
    /*
     * 挂载/卸载留痕。
     *
     * 之前排查「识别中不显示进度」时，日志里出现「开始识别 → 1ms 后组件卸载
     * → 重新挂载」，识别结果写进了已经消失的那个实例。这条日志就是用来
     * 盯住这类意外重挂的，别删。
     */
    dlog('[keepalive] 渲染', Component.displayName || Component.name, 'isActive =', isActive)

    /*
     * 入场动画门控（见 ToolPage 的 pageEnterPendingRef）。
     *
     * - enterRef：本次切页还没播过入场，且新页已经能渲染（不再挂起）时置 true，
     *   类名换成 page-enter-fade（只播一次淡入），播完等下一帧再摘掉 —— 摘掉后
     *   该 div 不再带任何动画类，后台组件的 setState 重渲染就不会重播。
     * - holdRef：慢加载期间把子树的 tool-cascade 级联压住（animation: none），
     *   新内容一次性出现，而不是白底 → 半透明淡入 → 又一次重播。
     * 两者都只在「页面身份变化」时改：isActive 只是显示/隐藏，切回来不重播动画。
     */
    const enterRef = useRef(false)
    const holdRef = useRef(false)
    const prevIdRef = useRef(id)
    const frameRef = useRef<number | undefined>(undefined)
    // effect 在 StrictMode 下会重跑，用它判断「rAF 回调是否比 effect 先到」：
    // 先到的回调只把动画类摘掉、不释放标记，否则重跑时会再播一遍
    const effectRanRef = useRef(false)

    if (prevIdRef.current !== id) {
      prevIdRef.current = id
      enterRef.current = false
      holdRef.current = false
      effectRanRef.current = false
    }
    if (isActive && !enterRef.current && consumePageEnter()) {
      enterRef.current = true
      holdRef.current = Boolean(onSlowLoad)
      effectRanRef.current = false
    }

    const ref = useRef<HTMLDivElement>(null)
    useEffect(() => {
      if (!enterRef.current) return
      effectRanRef.current = true
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = undefined
        enterRef.current = false
        if (!effectRanRef.current) return
        // 动画播完：类名已经不存在，这次重渲染只负责摘掉它；标记要等 effect
        // 重跑之后才释放（见上）
        effectRanRef.current = false
        consumePageEnter()
      })
      return () => {
        if (frameRef.current !== undefined) {
          cancelAnimationFrame(frameRef.current)
          frameRef.current = undefined
        }
      }
    }, [id, isActive])
    useEffect(() => {
      if (holdRef.current) ref.current?.setAttribute('data-hold-anim', '')
      else ref.current?.removeAttribute('data-hold-anim')
    }, [id, isActive, onSlowLoad])

    return (
      <div
        ref={ref}
        className={`absolute inset-0 flex flex-col overflow-hidden rounded-[inherit] ${
          /* 关闭态用 display:none（hidden）而不是 visibility：visibility 可被
             后代自己的 visible 类反写穿透 —— 快速切换 / lazy chunk 加载窗口期
             曾出现过「上一页工具透出来」的残影（后果是一个页面叠出两套 UI）。
             display:none 对后代无条件生效，且隐藏期间不参与绘制与命中；
             组件状态（编辑器实例、输入草稿）依旧完整保留在内存里。 */
          isActive ? 'visible z-10' : 'hidden'
          } ${enterRef.current ? 'page-enter-fade' : ''}`}
        aria-hidden={!isActive}
      >
        <Suspense fallback={<ToolLoading onSlow={onSlowLoad} />}>
          <Component isActive={isActive} />
        </Suspense>
      </div>
    )
  },
  (prev, next) =>
    prev.id === next.id &&
    prev.isActive === next.isActive &&
    prev.Component === next.Component &&
    prev.onSlowLoad === next.onSlowLoad &&
    prev.consumePageEnter === next.consumePageEnter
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
   * 当前页的入场动画只能由「用户真的在切路由」触发，不能由加载完后的那次
   * 重渲染触发。
   *
   * 首次进入一个工具时，组件挂上后会自己 setState（读数据、订阅总线、编辑器
   * 初始化），每次都会重跑 tool-cascade / 淡入这类 CSS 入场动画。观感就是：
   * 先空白（chunk 在加载）→ 内容闪一下 → 再整页重播一遍入场，最长能持续一两秒。
   *
   * 做法：切页时给本次访问打一个标记；KeepAliveItem 每帧读取它，读到后立刻
   * 消费掉。从空的 Suspense 回退里恢复出来的组件树读到标记，正常播淡入；
   * 加载期间自己 setState 触发的那次渲染读到的是已消费状态，不再重播。
   */
  const pageEnterPendingRef = useRef(true)
  useEffect(() => {
    pageEnterPendingRef.current = true
  }, [toolId])
  const consumePageEnter = useCallback(() => {
    const pending = pageEnterPendingRef.current
    pageEnterPendingRef.current = false
    return pending
  }, [])

  /*
   * 慢加载（> DELAYED_LOADING_MS 才出动画）才算一次「白屏」：
   * 加载期间画布先铺一块暖白瓷片，压住下面已经不相关的上一页；chunk 到了再淡入正文。
   * 速度快的情况不铺，React 保留旧页直到新页就绪，不会出现白底。
   */
  const [blankHold, setBlankHold] = useState(false)
  // 每次切页重置：同一个工具进了 Suspense 加载分支后，非挂起时才可能再调 markSlowLoad
  const slowLoadMarkedRef = useRef(false)
  useEffect(() => {
    slowLoadMarkedRef.current = false
    setBlankHold(false)
  }, [toolId])
  useEffect(() => {
    if (!blankHold) return
    // 新页已经能渲染（不再挂起）→ 放行正文；150ms 留给淡入起手，避免中间闪一帧
    const timer = setTimeout(() => setBlankHold(false), 150)
    return () => clearTimeout(timer)
  }, [blankHold])
  const markSlowLoad = useCallback(() => {
    if (slowLoadMarkedRef.current) return
    slowLoadMarkedRef.current = true
    setBlankHold(true)
  }, [])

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

  /*
   * 当前工具必须出现在这一帧的渲染列表里，不能等切页后那个 effect 把 visited 补上。
   *
   * visited 的更新发生在提交之后：如果这里只渲染 visited，切到一个没进过的工具时，
   * 这一帧会先把旧工具藏掉、新工具又不渲染 —— 画布空一拍，随后那次补 visited 的
   * 更新才挂载 lazy 组件并落进 Suspense 占位。放进 transition 的路由切换因此无法
   * 「保留旧页面等 chunk」，白屏反而更明显。列表里先带上 toolId，新组件的 lazy
   * 挂起就发生在同一次 transition 里，React 会一直显示旧页直到它加载完成。
   */
  const visibleIds = visited.includes(toolId) ? visited : [...visited, toolId]

  // rounded-[inherit]：内容层顶到边缘，不继承 cf-sheet 的 22px 圆角会把外壳四角切成直角白块。
  /*
   * 这里不再叠毛玻璃：每个工具页都是一整屏内容区，Retina 下 backdrop-blur-2xl
   * 要为全分辨率离屏纹理单独分配显存，而且背后只有一层很淡的光斑、几乎看不出模糊。
   * 改成高不透明度的暖白瓷片，观感几乎一致，GPU 负载和滚动掉帧明显减少。
   * 顶栏/弹窗/浮层的毛玻璃保持不动。
   */
  return (
    <div className="h-full w-full rounded-[inherit] bg-white/45 flex flex-col overflow-hidden relative">
      {visibleIds.map((id) => {
        const ToolComponent = toolComponents[id]
        if (!ToolComponent) return null
        return (
          <KeepAliveItem
            key={id}
            id={id}
            isActive={id === toolId}
            Component={ToolComponent}
            onSlowLoad={id === toolId ? markSlowLoad : undefined}
            consumePageEnter={consumePageEnter}
          />
        )
      })}
      {/* 与 KeepAliveItem 的 bg-white/45 同色：慢加载时正好盖住它在 tool-cascade 下
          「从透明淡入」的入场，配合上方的延迟，新内容一次性完整出现 */}
      {blankHold && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] bg-white/45"
        />
      )}
    </div>
  )
}
