import React, { Suspense, useEffect, useRef, useState } from 'react'
import { takeToolMode, subscribeToolMode, type ModeRequest } from '../utils/toolModeRequest'
import { dlog } from '../utils/debugLog'
import DevToolboxLoader from '../components/ui/DevToolboxLoader'
import { isToolDirty } from '../utils/toolDirtyBus'
import { isToolBusy } from '../utils/toolTabs'
import { platform } from '../platform'
import {
  AiChatToolLazy,
  BitwiseToolLazy,
  CalendarToolLazy,
  ColorPaletteToolLazy,
  DataConvertToolLazy,
  EncodeToolLazy,
  FileHashToolLazy,
  GitGraphToolLazy,
  ImageConvertToolLazy,
  IpGeoToolLazy,
  JsonToolboxLazy,
  LanTransferToolLazy,
  MobileClipboardToolLazy,
  NotesToolLazy,
  PasswordToolLazy,
  QrCodeToolLazy,
  RegexpToolLazy,
  SignatureToolLazy,
  SnippetsToolLazy,
  TextScratchpadToolLazy,
  TextTranslateToolLazy,
  TimestampToolLazy,
  WebsocketToolLazy,
  preloadRoute,
} from '../utils/routePreload'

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
  return <EncodeToolLazy initialType={initialType} modeRequest={request} />
}

const EnDecodeTool = (props: any) => <EncodeToolEntry toolId="en-decode" {...props} />
const Base64Tool = (props: any) => <EncodeToolEntry toolId="base64" initialType="base64" {...props} />
const UrlTool = (props: any) => <EncodeToolEntry toolId="url" initialType="url" {...props} />

/**
 * 预取某个工具的 chunk（不挂载组件，解析后缓存进 EagerLazy 供同步直出）。
 */
export function prefetchToolChunk(toolId: string): void {
  void preloadRoute(toolId)
}

const toolComponents: Record<string, React.ComponentType<any>> = {
  'markdown-notes': NotesToolLazy,
  'json-toolbox': JsonToolboxLazy,
  'git-graph': GitGraphToolLazy,
  // 移动端壳层底部导航仍直接按 lan-transfer 挂载互传；桌面端的互传/键鼠走 share 大模块
  'lan-transfer': LanTransferToolLazy,
  'mobile-clipboard': MobileClipboardToolLazy,
  'file-hash': FileHashToolLazy,
  'data-convert': DataConvertToolLazy,
  'text-translate': TextTranslateToolLazy,
  'qr-code': QrCodeToolLazy,
  'image-convert': ImageConvertToolLazy,
  'en-decode': EnDecodeTool,
  'timestamp': TimestampToolLazy,
  'regexp': RegexpToolLazy,
  'password': PasswordToolLazy,
  'base64': Base64Tool,
  'url': UrlTool,
  'websocket': WebsocketToolLazy,
  'bitwise': BitwiseToolLazy,
  'snippets': SnippetsToolLazy,
  'scratchpad': TextScratchpadToolLazy,
  'signature': SignatureToolLazy,
  'color-palette': ColorPaletteToolLazy,
  'ip-geo': IpGeoToolLazy,
  'ai-chat': AiChatToolLazy,
  'calendar': CalendarToolLazy,
}

/*
 * 极端兜底的 Suspense 占位（正常切页均先经 preloadRoute 同步直出，不会落到这里）。
 */
const DELAYED_LOADING_MS = 400

function ToolLoading() {
  const [showLoader, setShowLoader] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShowLoader(true), DELAYED_LOADING_MS)
    return () => clearTimeout(timer)
  }, [])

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
}

/**
 * 单个 Keep-Alive 工具容器。
 *
 * 关键性能屏障：
 * 使用 React.memo 配合属性浅比较，彻底切断外层（DashboardLayout / NotesProvider）
 * 重渲染对非活跃工具的级联波及。
 * 当其他工具或顶栏更新时，后台不可见的工具组件完全跳过渲染。
 *
 * 路由入场动画由 DashboardLayout 外层画布唯一驱动（焦散对焦转场），
 * 这里不再叠加局部淡入，避免内外两套动画打架。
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
    prev.Component === next.Component,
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
const KEEP_ALIVE_ALWAYS = new Set(['markdown-notes', 'ai-chat', 'text-translate'])

function isKeepAliveProtected(id: string): boolean {
  const dirtyId = id === 'base64' || id === 'url' ? 'en-decode' : id
  return KEEP_ALIVE_ALWAYS.has(id) || isToolDirty(dirtyId) || isToolBusy(id)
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
   * 挡住，也就自然保留。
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
          />
        )
      })}
    </div>
  )
}
