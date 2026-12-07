import { platform } from '../../platform'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { ReactNode } from 'react'
import {
  Editor,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  remarkPluginsCtx,
  remarkStringifyOptionsCtx,
  rootCtx,
  serializerCtx,
} from '@milkdown/kit/core'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { cursor } from '@milkdown/kit/plugin/cursor'
import { history } from '@milkdown/kit/plugin/history'
import { indent } from '@milkdown/kit/plugin/indent'
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener'
import { trailing } from '@milkdown/kit/plugin/trailing'
import { commonmark, imageSchema } from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import type { TooltipProvider } from '@milkdown/kit/plugin/tooltip'
import type { SlashProvider } from '@milkdown/kit/plugin/slash'
import { $prose, insert, replaceAll } from '@milkdown/kit/utils'
import { keymap } from '@milkdown/kit/prose/keymap'
import { selectAll } from '@milkdown/kit/prose/commands'
import { highlight, highlightPluginConfig } from '@milkdown/plugin-highlight'
import { useNotes } from '../../context/NotesContext'
import { confirmAction } from '../ui/ConfirmDialog'
import { dismissAppSplash, markAppSplashReady } from '../../utils/splash'
import { subscribeCodeBlockTheme } from '../../utils/codeBlockTheme'
import { refreshMilkdownHighlight, setShikiTheme, shikiParser } from '../../utils/milkdownShiki'
import { createMilkdownAdapter } from '../../utils/milkdownAdapter'
import { inlineHtmlView } from '../../utils/milkdownHtmlView'
import { autolinkTrimPlugin } from '../../utils/milkdownAutolink'
import {
  inlineTagMarks,
  inlineTagRemarkPlugin,
  inlineTagStringifyHandlers,
} from '../../utils/milkdownInlineTag'
import { milkdownSearchPlugin } from '../../utils/milkdownSearch'
import { floatingBar } from '../../utils/milkdownFloatingBar'
import { collectOutline } from '../../utils/milkdownOutline'
import { getZoom, subscribeZoom } from '../../utils/editorZoom'
import type { ReadingBookmark } from '../../utils/notesStore'
import type { OutlineItem } from '../../utils/milkdownOutline'
import {
  consumeNewNoteFocus,
  publishReadingPosition,
  registerFlushPendingEditor,
  subscribeNewNoteFocus,
  subscribeOutline,
  subscribeOutlineJump,
  subscribeReadingJump,
} from '../../utils/editorBus'
import {
  collectHeadingElements,
  findActiveHeadingIndex,
  flashElement,
  jumpToBookmarkLanding,
  readPercentOf,
} from '../../utils/readingBookmark'
import { useEditorContextMenu } from '../../hooks/useEditorContextMenu'
import { usePresence } from '../../hooks/usePresence'
import MarkdownToolbar from './markdown/MarkdownToolbar'
import OutlineCapsule from './markdown/OutlineCapsule'
import BookmarkGutter from './markdown/BookmarkGutter'
import FindReplaceBar from './markdown/FindReplaceBar'
import SlashMenu from './markdown/SlashMenu'
import BlockHandle from './markdown/BlockHandle'
import ImageLightbox, { type LightboxImage } from '../ui/ImageLightbox'
import TableTools from './markdown/TableTools'
import SelectionToolbar from './markdown/SelectionToolbar'
import { registerAiReviewApply } from '../../utils/aiReview'
import {
  bumpEnhanceTheme,
  enhancePluginKey,
  milkdownEnhance,
  syncAllCodeHeaderTones,
} from '../../utils/milkdownEnhance'
import {
  applyAiResult,
  getContextBeforeSelection,
  getCurrentHeadingLevel,
  getMilkdownLinkAtCursor,
  getSelectionText,
  insertBlockMarkdown,
  insertInlineMarkdown,
  insertMilkdownImage,
  runMilkdownCommand,
  setInlineBackgroundColor,
  setInlineFontSize,
  setInlineTextColor,
  setMilkdownHeading,
  setMilkdownLink,
  snapshotSelection,
  toggleHighlight,
  toggleSubscript,
  toggleSuperscript,
  toggleUnderline,
} from './markdown/milkdownCommands'
import { SNIPPETS } from '../../utils/markdownSnippets'
import { uploadSyncImage } from '../../utils/cloudflareSync'
import { imageToCompressedDataUrl } from '../../utils/imageCompress'
import type { MarkdownCommand } from './markdown/toolbarSpec'
import type { ToolbarItemState } from './markdown/MarkdownToolbar'

// Milkdown 自带的排版样式。prosemirror.css 是必需的(定位、断词、gapcursor)；
// 表格与 gapcursor 的样式只在用到对应能力时才有内容,一并引入省得漏。
import '@milkdown/kit/prose/view/style/prosemirror.css'
import '@milkdown/kit/prose/gapcursor/style/gapcursor.css'
import '@milkdown/kit/prose/tables/style/tables.css'

export type MilkdownMarkdownEditorProps = {
  value: string
  /**
   * 正文被外部换过的次数（云端拉取 / 快照恢复 / 文件刷新）。
   *
   * 整篇重载的唯一触发信号。早先这里监听 [value]：用户每敲一个字 value 都会
   * 变成编辑器刚吐出去的那份 markdown，两边字符串只要有任何细微差别就会
   * 触发 replaceAll —— 整篇文档重新解析再序列化，格式全跟着变一遍、光标归位。
   * 自己敲字不推进 revision，这个 effect 就永远不为它跑。
   */
  contentRevision?: number
  onChange?: (markdown: string, noteId?: string) => void
  onRename?: (id: string, title: string) => void
  className?: string
  /** 内容里含 Cherry 专有语法时回调一次,由宿主决定怎么提示 */
  onWarning?: (message: string) => void
  /** 当前笔记标题，供右键菜单的「Front Matter」「当前文档信息」使用 */
  title?: string
  /** 右键菜单里的「全屏」「查找替换」「大纲」由宿主统一分派（两个内核共用一套实现） */
  onToggleFullscreen?: () => void
  onOpenSearch?: () => void
  onToggleOutline?: () => void
  /** 宿主是否处于全屏态，用于短暂屏蔽 Esc 退出全屏之外的干扰 */
  fullscreen?: boolean
  /** 全屏预览态（只读 + 铺满视口）。由宿主统一切换，两个内核共用同一份状态 */
  preview?: boolean
  onTogglePreview?: () => void
  /** 「返回顶部」：状态与回调都在宿主（NotesTool），这里只透传给工具栏 */
  backToTop?: { visible: boolean; onClick: () => void }
  /** 笔记页自己的控件（内核切换、缩放）。摆在工具栏最右端 */
  toolbarExtra?: ReactNode
  /** 笔记页自己的控件（内核切换）。摆在工具栏左端 */
  toolbarLeading?: ReactNode
  /** 当前笔记 id。随阅读位置一起上报，供外壳认领「这份数据是哪一篇的」 */
  noteId?: string
  /** 这篇笔记的阅读书签。数据归宿主（要参与同步），胶囊只负责显示与交互 */
  bookmarks?: ReadingBookmark[]
  onJumpBookmark?: (bookmark: ReadingBookmark) => void
  onDeleteBookmark?: (bookmark: ReadingBookmark) => void
  /** 判断某条书签是否还认得回正文 */
  isBookmarkStale?: (bookmark: ReadingBookmark) => boolean
  /**
   * 在某个正文块上记书签（块手柄那颗按钮）。
   *
   * 宿主收到的是那一块的 DOM，换算成「章节 + 节内偏移」由宿主做 ——
   * 换算要用滚动容器与大标题，而那些都在编辑器组件里，宿主拿不到。
   */
  onBookmarkBlock?: (block: HTMLElement) => void
}

/** 标题下拉的选项。0 表示退回正文,与 Cherry 侧的「正文」项对齐 */
const HEADING_OPTIONS: { level: number; label: string }[] = [
  { level: 1, label: '标题 1' },
  { level: 2, label: '标题 2' },
  { level: 3, label: '标题 3' },
  { level: 4, label: '标题 4' },
  { level: 5, label: '标题 5' },
  { level: 6, label: '标题 6' },
  { level: 0, label: '正文' },
]

/** 需要先收一个参数才能执行的命令,点击后弹出输入层 */
type PopupKind = 'heading' | 'link' | 'image'

/**
 * 大纲重扫的延迟(ms)。打字是高频事件,跟着每次 value 变更就扫全文等于
 * 「每敲一个键都全文遍历一次」,停手后扫的那一次才是用户真正会看的。
 */
const OUTLINE_REFRESH_DELAY_MS = 250

/** 勾选框热区宽度(px)。方框本身 13px,留点余量;再往右就是正文了,点那儿应该是放光标 */
const TASK_CHECKBOX_HIT_AREA = 20

/**
 * 点击任务项左侧的方框切换勾选。
 *
 * gfm 只把勾选状态落成了 list_item 的 DOM 属性,没有配任何点击处理 ——
 * 不补这个插件,index.css 里画出来的方框就是个点不动的摆设。
 */
const taskListClickPlugin = $prose(
  () =>
    new Plugin({
      props: {
        handleClickOn(view, _pos, node, nodePos, event) {
          if (node.type.name !== 'list_item' || node.attrs.checked == null) return false

          const dom = view.nodeDOM(nodePos)
          if (!(dom instanceof HTMLElement)) return false
          // 只在左侧方框那一小块当勾选用,点正文交给默认行为放光标
          if (event.clientX - dom.getBoundingClientRect().left > TASK_CHECKBOX_HIT_AREA) {
            return false
          }

          view.dispatch(
            view.state.tr.setNodeMarkup(nodePos, undefined, {
              ...node.attrs,
              checked: !node.attrs.checked,
            })
          )
          return true
        },
      },
    })
)

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/**
 * 所见即所得内核(Milkdown)。
 *
 * 与 Cherry 那套「构造原生实例 + 隐形原生工具栏」不同,Milkdown 没有 UI 外壳,
 * 自己就是 ProseMirror 的 EditorView,所以工具栏是纯 React 的、命令直连(见 milkdownCommands.ts)。
 *
 * 内容同步的三层防回环:
 *   1. suppressChangeRef 标记程序化写入,期间不往外抛 onChange
 *   2. 整篇重载只认 contentRevision(外部换过正文),用户自己敲字不推进它 ——
 *      早先监听 [value] 会把「刚吐出去的 markdown 回流」也当成外部修改,
 *      触发 replaceAll 把整篇重新序列化一遍,格式全变
 *   3. 写入后 requestAnimationFrame 复位标志,避开同一帧里 listener 的延迟回调
 */
export default function MilkdownMarkdownEditor({
  value,
  contentRevision = 0,
  onChange,
  onRename,
  className = '',
  onWarning,
  title = '',
  onToggleFullscreen,
  onOpenSearch,
  onToggleOutline,
  fullscreen = false,
  preview = false,
  onTogglePreview,
  backToTop,
  toolbarExtra,
  toolbarLeading,
  noteId = '',
  bookmarks,
  onJumpBookmark,
  onDeleteBookmark,
  isBookmarkStale,
  onBookmarkBlock,
}: MilkdownMarkdownEditorProps) {
  const { registerInsertHandler, handleExport } = useNotes()

  const scrollRef = useRef<HTMLDivElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const onChangeRef = useRef(onChange)
  const onRenameRef = useRef(onRename)
  const onWarningRef = useRef(onWarning)
  // 只在挂载时喂给 Milkdown;挂载 effect 不能依赖 value,否则每次打字都重建实例
  const latestValueRef = useRef(value)
  // 自己最近一次抛出去的 markdown,用来把回流认出来
  const lastEmittedRef = useRef(value)
  // 程序化写入期间屏蔽 listener,防「写入 → listener → onChange → setState → 再写入」回环
  const suppressChangeRef = useRef(false)
  // create() 是异步的,就绪前 listener 拿不到实例、也不该收外部写入
  const readyRef = useRef(false)
  // 跟踪当前编辑归属的 noteId 与尚未落进 onChange 的脏编辑，防切笔记/卸载丢最后 200ms 输入
  const activeNoteIdRef = useRef(noteId)
  activeNoteIdRef.current = noteId
  const prevNoteIdRef = useRef(noteId)
  const dirtyNoteIdRef = useRef<string | null>(null)
  const measureReadingRef = useRef<(() => void) | null>(null)

  // 文档顶部内联标题编辑态
  const [draftTitle, setDraftTitle] = useState(title)
  const isComposingTitleRef = useRef(false)
  const renameTimerRef = useRef<number | null>(null)
  useEffect(() => {
    setDraftTitle(title)
  }, [noteId, title])

  const [popup, setPopup] = useState<PopupKind | null>(null)
  const [popupText, setPopupText] = useState('')
  const [headingLevel, setHeadingLevel] = useState(0)
  // 与 CSS 里 .fe-pop[data-state='closed'] 的时长一致
  const { mounted: popupMounted, state: popupState } = usePresence(Boolean(popup), 130)
  /**
   * 收起期间 popup 已经置空，面板却还要在 DOM 里多留一会儿播退出动画。
   * 留住最后一次的类型快照，否则渲染到一半就不知道该画哪一块内容了。
   */
  const lastPopupRef = useRef<PopupKind | null>(null)
  if (popup) lastPopupRef.current = popup
  const shownPopup = popup ?? lastPopupRef.current
  // 右侧悬浮大纲：条目、展开与否、当前读到的条目、已读百分比
  const [outlineItems, setOutlineItems] = useState<OutlineItem[]>([])
  const [outlineExpanded, setOutlineExpanded] = useState(false)
  const [outlineActive, setOutlineActive] = useState(-1)
  /* 上一次测出的「当前章节」与标题数量:滚动测量靠它决定要不要重新逐节点量坐标 */
  const activeHeadingRef = useRef(-1)
  const activeHeadingSignatureRef = useRef(-1)
  const [readPercent, setReadPercent] = useState(0)
  // 滚动位置：左侧书签标记盖在滚动容器外，得靠它把标记挪到正确高度
  const [scrollTop, setScrollTop] = useState(0)
  // 缩放倍率：标记的横向位置与留白宽度都按倍率换算，变了要跟着重画
  const [zoom, setZoom] = useState(getZoom)
  useEffect(() => subscribeZoom(setZoom), [])
  // 查找替换条只由编辑器自己管：宿主那边没有别的入口会打开它
  const [searchOpen, setSearchOpen] = useState(false)

  // 移动端顶栏的「大纲」按钮在别的组件里，靠总线把开关递进来
  useEffect(() => subscribeOutline(setOutlineExpanded), [])
  /**
   * 实例就绪后才把编辑器交给斜杠菜单/块手柄。
   *
   * 这两个组件的 Provider 需要 editor.ctx 与已挂载的 DOM，
   * 而 editorRef 是 ref、变了不触发渲染，所以额外用一份 state 做「已就绪」信号。
   */
  const [ready, setReady] = useState<Editor | null>(null)

  /**
   * 两条浮出工具条的 Provider。
   *
   * 引用放在这里而不是各自的组件里：驱动它们的 ProseMirror 插件必须在
   * `editor.create()` 之前注册好（见 milkdownFloatingBar.ts），而插件要闭包捕获
   * 这两个 ref。组件那边只负责把建好的实例写进来。
   */
  const selectionBarRef = useRef<TooltipProvider | null>(null)
  const slashMenuRef = useRef<SlashProvider | null>(null)
  const tableToolsRef = useRef<TooltipProvider | null>(null)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onRenameRef.current = onRename
  }, [onRename])

  useEffect(() => {
    onWarningRef.current = onWarning
  }, [onWarning])

  useEffect(() => {
    latestValueRef.current = value
  }, [value])

  /** 命令执行后焦点会留在工具栏按钮上,补一次聚焦,否则接着打字没反应 */
  const focusEditor = useCallback(() => {
    editorRef.current?.action((ctx) => ctx.get(editorViewCtx).focus())
  }, [])

  /** 标题框按 Enter / Down 后直接把光标放到正文开头 */
  const focusEditorAtStart = useCallback(() => {
    editorRef.current?.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const tr = view.state.tr.setSelection(TextSelection.atStart(view.state.doc))
      view.dispatch(tr)
      view.focus()
    })
  }, [])

  const focusTitleForNewNote = useCallback(() => {
    requestAnimationFrame(() => {
      const input = titleInputRef.current
      if (!input) return
      input.focus()
      input.select()
    })
  }, [])

  const commitTitle = useCallback(
    (rawTitle: string, targetId = activeNoteIdRef.current) => {
      if (renameTimerRef.current) {
        window.clearTimeout(renameTimerRef.current)
        renameTimerRef.current = null
      }
      const trimmed = rawTitle.trim().slice(0, 80)
      if (!trimmed) {
        setDraftTitle(title)
        return
      }
      if (targetId && trimmed !== title) {
        onRenameRef.current?.(targetId, trimmed)
      }
    },
    [title]
  )

  /** 把防抖队列里尚未抛给 NotesContext 的最新正文同步序列化并冲刷出去 */
  const flushPendingChanges = useCallback(() => {
    const dirtyId = dirtyNoteIdRef.current
    const editor = editorRef.current
    if (!dirtyId || !editor || !readyRef.current) return
    dirtyNoteIdRef.current = null
    try {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const markdown = ctx.get(serializerCtx)(view.state.doc)
        if (markdown !== lastEmittedRef.current) {
          latestValueRef.current = markdown
          lastEmittedRef.current = markdown
          onChangeRef.current?.(markdown, dirtyId)
        }
      })
    } catch {
      // 编辑器正在销毁时不阻塞卸载流程
    }
  }, [])

  useEffect(() => registerFlushPendingEditor(flushPendingChanges), [flushPendingChanges])

  useEffect(() => {
    return subscribeNewNoteFocus((targetId) => {
      if (targetId === activeNoteIdRef.current && consumeNewNoteFocus(targetId)) {
        focusTitleForNewNote()
      }
    })
  }, [focusTitleForNewNote])

  /** 导出直接落到 .md（Cherry 侧走它自己的多格式导出菜单，见 CherryMarkdownEditor） */
  const handleExportRef = useRef(handleExport)
  useEffect(() => {
    handleExportRef.current = handleExport
  }, [handleExport])

  /**
   * 适配器只建一次 —— cherryRef/editorRef 都是 ref，读它永远是当前实例，
   * 每次渲染重建会让整棵右键菜单树跟着重建。
   */
  const adapter = useMemo(
    () =>
      createMilkdownAdapter(editorRef, {
        onExport: () => void handleExportRef.current(),
      }),
    []
  )

  /**
   * 展开/收起右侧大纲胶囊。
   * 定义在 useEditorContextMenu 之前 —— 那个 hook 要把「大纲」这一项的开关传下去，
   * 而它是在渲染期取值的，放在后面会撞上 const 的暂时性死区。
   */
  const toggleOutlinePanel = useCallback(() => setOutlineExpanded((prev) => !prev), [])

  const { onEditorContextMenu } = useEditorContextMenu({
    adapter,
    title,
    onRequestFullscreen: onToggleFullscreen,
    onRequestSearch: onOpenSearch,
    // 宿主（Cherry）没接管时用自绘的这一套
    onRequestOutline: onToggleOutline ?? toggleOutlinePanel,
  })

  /** 编辑区即整个可编辑范围（所见即所得没有独立的只读预览区），不用像 Cherry 那样分流 */
  const handleContextMenu = useCallback(
    (event: ReactMouseEvent) => {
      if (!editorRef.current) return
      onEditorContextMenu(event)
    },
    [onEditorContextMenu]
  )

  /*
   * 点图片放大预览。左右键切的是「整篇笔记里的所有图片」，而不是只看点中的那一张：
   * 按文档顺序收集 ProseMirror 里的 img，点中的那张就是起始位置。
   */
  const [lightbox, setLightbox] = useState<{ images: LightboxImage[]; index: number }>({
    images: [],
    index: -1,
  })
  useEffect(() => {
    const root = mountRef.current
    if (!root) return

    const handleImageClick = (e: MouseEvent) => {
      // 第一次点击会选中图片，选中态可能盖上一层元素，点击目标就不再是 <img>。
      // 所以按坐标找出点中位置下的图片，不依赖事件目标。
      const hit = document
        .elementsFromPoint(e.clientX, e.clientY)
        .find((el) => el.tagName === 'IMG' && root.contains(el)) as HTMLImageElement | undefined
      if (!hit) return
      const images = Array.from(root.querySelectorAll<HTMLImageElement>('.ProseMirror img'))
      const index = images.indexOf(hit)
      if (index < 0) return
      e.preventDefault()
      setLightbox({
        images: images.map((img) => ({ src: img.currentSrc || img.src, alt: img.alt })),
        index,
      })
    }

    root.addEventListener('click', handleImageClick)
    return () => root.removeEventListener('click', handleImageClick)
  }, [])

  // 监听超链接点击，统一在系统默认浏览器中安全打开
  useEffect(() => {
    const root = mountRef.current
    if (!root) return

    const handleLinkClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      const link = target?.closest<HTMLAnchorElement>('a')
      if (!link) return
      const href = link.getAttribute('href')
      if (!href) return

      if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:')) {
        e.preventDefault()
        // 笔记里的链接多半是随手记下来的，误点就跳走会打断写作，先确认一次
        void confirmAction({
          title: '要在浏览器中打开这个链接吗？',
          description: href,
          confirmLabel: '打开链接',
        }).then((ok) => {
          if (!ok) return
          if (platform.shell.openExternal) {
            void platform.shell.openExternal(href)
          } else {
            window.open(href, '_blank', 'noopener,noreferrer')
          }
        })
      }
    }

    root.addEventListener('click', handleLinkClick)
    return () => root.removeEventListener('click', handleLinkClick)
  }, [])

  /*
   * 接住侧栏的「插入」请求。
   *
   * AI 结果只放在侧栏里，用户点确认后才会调到这里写回文档 —— 这样原文不会被
   * 无声覆盖。写入时用生成那一刻记下的选区快照定位回去。
   */
  useEffect(() => {
    return registerAiReviewApply((draft) =>
      applyAiResult(editorRef.current, draft.suggested, draft.mode, draft.snapshot)
    )
  }, [])

  // ================= 构造与销毁 =================
  useEffect(() => {
    const root = mountRef.current
    if (!root) return

    // create() 尚未 resolve 时组件就卸载了,靠这个标志把迟到的实例直接销毁掉
    let disposed = false
    readyRef.current = false

    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root)
        ctx.set(defaultValueCtx, latestValueRef.current)
        // 挂一个自有类名,换肤时不用去猜 ProseMirror 的内部结构，同时接管剪贴板/拖拽图片上传
        ctx.set(editorViewOptionsCtx, {
          attributes: { class: 'milkdown-content' },
          handlePaste: (_view, event) => {
            const files = event.clipboardData?.files
            if (files && files.length > 0) {
              const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'))
              if (imageFile) {
                void (async () => {
                  try {
                    const res = await uploadSyncImage(imageFile, imageFile.name)
                    const url = res.ok && res.url ? res.url : await imageToCompressedDataUrl(imageFile, fileToDataUrl)
                    insertMilkdownImage(editorRef.current, url, imageFile.name)
                  } catch (err) {
                    console.error('Milkdown 图片上传/插入失败:', err)
                  }
                })()
                return true
              }
            }
            return false
          },
          handleDrop: (_view, event) => {
            const files = event.dataTransfer?.files
            if (files && files.length > 0) {
              const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'))
              if (imageFile) {
                void (async () => {
                  try {
                    const res = await uploadSyncImage(imageFile, imageFile.name)
                    const url = res.ok && res.url ? res.url : await imageToCompressedDataUrl(imageFile, fileToDataUrl)
                    insertMilkdownImage(editorRef.current, url, imageFile.name)
                  } catch (err) {
                    console.error('Milkdown 图片上传/插入失败:', err)
                  }
                })()
                return true
              }
            }
            return false
          },
        })
        // 代码块高亮走 shiki，parser 的形态与坑见 milkdownShiki.ts
        ctx.set(highlightPluginConfig.key, { parser: shikiParser })

        /*
         * 行内样式（span / u / sup / sub）在 schema 里是 mark —— 文字节点保持可编辑，
         * 这一点必须成立，否则套上颜色那段字就成了一块改不动的原子节点。
         * 但 Markdown 侧写的仍是内联 HTML，mdast 里没有「包在文字外面的 mark」这种结构，
         * 所以两头都要自己接一段，缺一不可：
         *   解析：remark 插件把 `html`+内容+`html` 三个兄弟节点并成一个自定义节点
         *   序列化：往 remark-stringify 的 handlers 里塞同名处理器，写回内联 HTML
         * 放在 config 里是因为它跑在所有内部插件注入之后、InitReady 之前 ——
         * 早于 schema 读 remarkPluginsCtx，也早于 init 拿 remarkStringifyOptionsCtx 建 processor。
         */
        ctx.update(remarkPluginsCtx, (list) => [
          ...list,
          { plugin: inlineTagRemarkPlugin, options: {} },
          // GFM 的自动链接遇到中文全角标点不收尾，会把后半句一并吞进链接里。
          // 必须排在 gfm 之后（放列表末尾即可），见 milkdownAutolink.ts
          { plugin: autolinkTrimPlugin, options: {} },
        ])
        ctx.update(remarkStringifyOptionsCtx, (prev) => ({
          ...prev,
          handlers: { ...prev.handlers, ...inlineTagStringifyHandlers },
        }))

        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => {
          if (suppressChangeRef.current) return
          const currentId = activeNoteIdRef.current
          // 切笔记后旧防抖定时器如果晚一步才触发，直接丢弃以免串篇
          if (dirtyNoteIdRef.current && dirtyNoteIdRef.current !== currentId) return
          dirtyNoteIdRef.current = null
          if (markdown === latestValueRef.current) return
          latestValueRef.current = markdown
          lastEmittedRef.current = markdown
          onChangeRef.current?.(markdown, currentId)
        })
      })
      .use(commonmark)
      // Markdown 里没有标题的图片 `![alt](src)` 会被解析成 title: null，
      // 而 schema 要求字符串，读回笔记时直接抛 RangeError、图片消失。这里解析时统一补成空串。
      .use(
        imageSchema.extendSchema((prev) => (ctx) => {
          const base = prev(ctx)
          return {
            ...base,
            parseMarkdown: {
              match: ({ type }) => type === 'image',
              runner: (state, node, type) => {
                state.addNode(type, {
                  src: node.url ?? '',
                  alt: node.alt ?? '',
                  title: node.title ?? '',
                })
              },
            },
          }
        }),
      )
      .use(gfm)
      .use(listener)
      .use(history)
      .use(clipboard)
      .use(cursor)
      .use(indent)
      .use(trailing)
      .use(highlight)
      .use(taskListClickPlugin)
      .use(inlineHtmlView)
      .use(inlineTagMarks)
      .use(milkdownSearchPlugin)
      // 跟踪是否有尚未出防抖队列的用户改动，切笔记/落盘前靠它精准冲刷
      .use(
        $prose(
          () =>
            new Plugin({
              state: {
                init: () => null,
                apply: (tr) => {
                  if (tr.docChanged && !suppressChangeRef.current && tr.getMeta('addToHistory') !== false) {
                    dirtyNoteIdRef.current = activeNoteIdRef.current
                  }
                  return null
                },
              },
            })
        )
      )
      // 三处浮出 UI（选区格式条 / 斜杠菜单 / 表格加行列）：全部由 floatingBar 驱动。
      // 左侧块手柄改走鼠标悬停驱动（见 BlockHandle.tsx），打字期间保持画布安静。
      .use(floatingBar('selection', () => selectionBarRef.current))
      .use(floatingBar('slash', () => slashMenuRef.current))
      .use(floatingBar('table-tools', () => tableToolsRef.current))
      // 容器面板 / 目录 / Mermaid 图表 / 代码行号：全部走 ProseMirror 装饰器，
      // 不碰编辑区 DOM —— 直接改 contenteditable 会让标记外溢、文字并进链接，见该文件注释
      .use(milkdownEnhance)
      /*
       * 全选。
       * 浏览器默认只在 Windows/Linux 上把 Ctrl+A 当全选；macOS 上 Ctrl+A 是「移到行首」
       * （emacs 习惯），Cmd+A 才是全选。这里两个都显式接管，免得按 Ctrl+A 毫无反应、
       * 看着像「全选没有高亮」。
       */
      .use($prose(() => keymap({ 'Mod-a': selectAll, 'Ctrl-a': selectAll })))

    editor.create().then((instance) => {
      if (disposed) {
        void instance.destroy()
        return
      }
      editorRef.current = instance
      readyRef.current = true
      setReady(instance)

      // 构造期间外部可能已改过 value(挂载 effect 的依赖只有 value,那一次会被 readyRef 挡掉),补一次同步
      if (latestValueRef.current !== lastEmittedRef.current) {
        const next = latestValueRef.current
        suppressChangeRef.current = true
        try {
          instance.action(replaceAll(next, true))
          lastEmittedRef.current = next
        } finally {
          requestAnimationFrame(() => {
            suppressChangeRef.current = false
          })
        }
      }

      setOutlineItems(collectOutline(instance))
      if (consumeNewNoteFocus(activeNoteIdRef.current)) {
        focusTitleForNewNote()
      }

      // 等 Milkdown 把第一帧正文节点渲染进 DOM 再收起启动遮罩
      requestAnimationFrame(() => {
        if (!disposed) markAppSplashReady()
      })
    })
    // 初始化失败原本没人接,表现成「编辑区能打字、工具栏却点不动」的静默故障,
    // 这里显式打出来,免得下次还要靠端到端调试才找得到
    .catch((err) => {
      console.error('[Milkdown] 编辑器初始化失败:', err)
      if (!disposed) dismissAppSplash(true)
    })

    return () => {
      // 卸载前先冲刷尚未出防抖队列的正文，避免切去别的工具时丢掉最后 200ms 的输入
      flushPendingChanges()
      disposed = true
      readyRef.current = false
      editorRef.current = null
      // 同步置空，避免销毁后子组件还拿着旧实例去建 Provider
      setReady(null)
      try {
        void editor.destroy()
      } catch {
        // 卸载途中销毁失败无需处理
      }
    }
  }, [])

  // ================= 代码块主题 =================
  /*
   * 换档位只需要换主题 + 让已有装饰重算一遍，不必重建编辑器。
   *
   * 顺序要紧：主题是按需载入的，得等 setShikiTheme resolve 之后再重刷 ——
   * 反过来的话这次重刷用的还是旧主题，界面看着像没换。
   * 编辑器还没建好时不用重算：它创建时读到的就已经是新主题了。
   */
  useEffect(
    () =>
      subscribeCodeBlockTheme((id) => {
        void setShikiTheme(id).then(() => {
          editorRef.current?.action((ctx) => refreshMilkdownHighlight(ctx.get(editorViewCtx)))
          /*
           * 表头 widget 不会被这次刷新重建（key 没变），得手动让它重新读一次底色 ——
           * 否则换了主题，代码块变了、上面那条表头还是旧配色。
           * 推一帧：shiki 的装饰是异步重算的，这一帧 <pre> 上的变量还是旧值。
           */
          requestAnimationFrame(syncAllCodeHeaderTones)
        })
      }),
    []
  )

  // ================= 大纲 =================
  /*
   * 文档一变就重扫，但延迟 250ms 且只在停手后才真的扫。
   *
   * 常态收集 —— 胶囊折叠时也要显示骨架条，不能只在展开时才扫。慢的是
   * collectOutline 本身（它要遍历整篇 ProseMirror 文档），若跟着 [value] 每次都跑，
   * 就等于「每敲一个键都全文扫一遍」；停手 250ms 后扫的那一次足够新，
   * 用户看大纲也不会在打字中途频繁跳。
   */
  useEffect(() => {
    if (!ready) return
    const timer = window.setTimeout(() => {
      setOutlineItems(collectOutline(editorRef.current))
    }, OUTLINE_REFRESH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [value, ready])

  /** 取编辑器里的标题元素。DOM 顺序与 collectOutline 的条目顺序都是文档序，可以按下标一一对应 */
  const headingElements = useCallback(
    () => mountRef.current?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'),
    []
  )

  /**
   * 滚动同步：已读百分比 + 当前读到第几节。
   *
   * 用 rAF 节流 —— scroll 的触发频率远高于渲染帧，逐个直接 setState 会白算很多次。
   *
   * 位置一并上报给外壳：书签的抓取与还原都要用编辑器的滚动容器算坐标，
   * 而容器只存在于这里。大纲胶囊的数据也走这条，两个消费方共用同一份测量结果。
   */
  /**
   * 滚动同步：已读百分比 + 当前读到第几节。
   *
   * 只在编辑器就绪时绑定一次（不把 value / noteId 放进依赖里）：
   * 早先依赖 [value, ready, noteId] 会导致每敲一个键就拆装一次 scroll 监听
   * 并同步遍历全部标题做 getBoundingClientRect()，打字越长越发黏。
   */
  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return

    let frame = 0
    let lastMeasureAt = 0
    const measure = () => {
      frame = 0
      const now = performance.now()
      const headings = collectHeadingElements(scroll)

      let active = activeHeadingRef.current
      const signature = headings.length
      if (signature !== activeHeadingSignatureRef.current || now - lastMeasureAt >= 100) {
        lastMeasureAt = now
        activeHeadingSignatureRef.current = signature
        active = findActiveHeadingIndex(scroll, headings)
        activeHeadingRef.current = active
      }

      const percent = readPercentOf(scroll)
      setReadPercent(percent)
      setScrollTop(scroll.scrollTop)
      setOutlineActive(active)
      publishReadingPosition({
        noteId: activeNoteIdRef.current,
        activeIndex: active,
        percent,
        heading: active >= 0 ? headings[active]?.textContent?.trim() ?? '' : '',
        container: scroll,
      })
    }

    measureReadingRef.current = measure

    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(measure)
    }

    measure()
    scroll.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroll.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
      if (measureReadingRef.current === measure) {
        measureReadingRef.current = null
      }
    }
  }, [ready])

  /** 跳到某一节：滚进视野并闪一下，方便确认落在哪 */
  const pickOutlineItem = useCallback(
    (index: number) => {
      const target = headingElements()?.[index]
      if (!target) return
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      target.classList.add('fe-outline-flash')
      window.setTimeout(() => target.classList.remove('fe-outline-flash'), 900)
    },
    [headingElements]
  )

  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  /*
   * 两个跳转入口都从总线进来（触发方是外壳的书签按钮与目录）。
   * 空依赖：订阅者随组件生命周期存在，跳转目标每次都从 ref 现取。
   */
  useEffect(
    () =>
      subscribeOutlineJump((index) => {
        const target = headingElements()?.[index]
        if (!target) return
        // scroll-margin-top（index.css）会把标题推到工具栏下方，不会被盖住
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
        flashElement(target)
      }),
    [headingElements]
  )

  useEffect(
    () =>
      subscribeReadingJump((target) => {
        const scroll = scrollRef.current
        if (!scroll) return
        // 滚动 + 到位后高亮落点所在的那一块，两个内核共用同一条实现
        jumpToBookmarkLanding(scroll, target)
      }),
    []
  )

  /** 工具栏按钮的 active 态。只标「开着/关着」这类开关，不做光标处的格式嗅探 */
  const toolbarState = useMemo<Record<string, ToolbarItemState>>(
    () => ({
      fullscreen: { active: fullscreen },
      search: { active: searchOpen },
      outline: { active: outlineExpanded },
    }),
    [fullscreen, searchOpen, outlineExpanded]
  )

  /*
   * 全屏预览是只读的：把 ProseMirror 的 editable 关掉。
   * 只这一处就够 —— 块手柄、选区浮条各自都有一条只读守卫
   * （见 BlockHandle / SelectionToolbar），会跟着一起安静下来。
   *
   * editable 是 EditorView 的构造期 prop，建好之后要改只能走 setProps。
   * 顺带在进入预览时收掉查找条，免得它悬在只读的正文上面。
   */
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !readyRef.current) return
    if (preview) setSearchOpen(false)
    editor.action((ctx) => {
      ctx.get(editorViewCtx).setProps({ editable: () => !preview })
    })
  }, [preview, ready])

  // ================= 切笔记：原地切换文档并重置撤销栈 =================
  useEffect(() => {
    const prevId = prevNoteIdRef.current
    if (prevId === noteId) return
    prevNoteIdRef.current = noteId

    // 切走前先把上一篇尚未落进 onChange 的标题和正文冲刷回去
    if (renameTimerRef.current) {
      window.clearTimeout(renameTimerRef.current)
      renameTimerRef.current = null
    }
    flushPendingChanges()

    const editor = editorRef.current
    if (!editor || !readyRef.current) return

    setSearchOpen(false)
    setPopup(null)
    setLightbox({ images: [], index: -1 })
    activeHeadingRef.current = -1
    activeHeadingSignatureRef.current = -1
    dirtyNoteIdRef.current = null

    suppressChangeRef.current = true
    latestValueRef.current = value
    lastEmittedRef.current = value
    lastRevisionRef.current = contentRevision

    try {
      // flush=true：重建 EditorState，连带清空撤销栈与选区装饰，免得 ⌘Z 退回上一篇
      editor.action(replaceAll(value, true))
    } finally {
      if (scrollRef.current) scrollRef.current.scrollTop = 0
      setScrollTop(0)
      setOutlineItems(collectOutline(editor))
      requestAnimationFrame(() => {
        suppressChangeRef.current = false
        measureReadingRef.current?.()
      })
    }

    if (consumeNewNoteFocus(noteId)) {
      focusTitleForNewNote()
    }
  }, [noteId, value, contentRevision, flushPendingChanges, focusTitleForNewNote])

  // ================= 外部 value 回流 =================
  /*
   * 只在「正文被外部换过」时整篇重载，触发信号是 contentRevision 而不是 value。
   *
   * 早先这里依赖 [value]，问题出在：用户每敲一个字，value 都会变成编辑器刚
   * 吐出去的那份 markdown，而序列化往返（尾部换行、HTML 标签写法、表格对齐）
   * 很难保证两边字节级一致 —— 一旦有差，就会 replaceAll 整篇重载，文档被重新
   * 解析再序列化，通篇格式变一遍、光标回到开头。看起来就是「改一个小东西，
   * 整篇笔记的格式全乱了」。
   *
   * 改成 revision 后：自己敲字不推进它，这个 effect 永远不会为用户输入而跑；
   * 只有云端拉取、快照恢复、文件刷新才会（见 NotesContext.applyExternalState）。
   */
  const lastRevisionRef = useRef(contentRevision)
  useEffect(() => {
    const editor = editorRef.current
    if (!editor || !readyRef.current) return
    if (contentRevision === lastRevisionRef.current) return
    lastRevisionRef.current = contentRevision
    // 外部换进来的正文与编辑器里现有的一致时不必重写（例如合并后仍是本地赢）
    if (value === lastEmittedRef.current) return

    suppressChangeRef.current = true
    dirtyNoteIdRef.current = null
    lastEmittedRef.current = value
    try {
      editor.action(replaceAll(value, true))
    } finally {
      // 给渲染一帧时间,避免把程序写入当作用户编辑
      requestAnimationFrame(() => {
        suppressChangeRef.current = false
        measureReadingRef.current?.()
      })
    }
  }, [contentRevision, value])

  // ================= 深浅色切换时重绘装饰器 =================
  // 图表卡片要跟着换配色。装饰器由 state 驱动，这里推一个空事务让它重算，
  // 同时自增 stamp 让 widget 的 key 变化、强制重建 DOM。
  useEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => {
      const editor = editorRef.current
      if (!editor || !readyRef.current) return
      bumpEnhanceTheme()
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        view.dispatch(view.state.tr.setMeta(enhancePluginKey, { theme: Date.now() }))
      })
    })
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  // ================= 外部片段插入 =================
  // 与 Cherry 不同,这里按 markdown 解析后以节点形式插到光标处,
  // 直接塞字符串的话会原样显示成 `**加粗**` 这种源码
  useEffect(() => {
    registerInsertHandler((prefix: string, suffix = '') => {
      const editor = editorRef.current
      if (!editor || !readyRef.current) return
      try {
        editor.action(insert(prefix + suffix))
        focusEditor()
      } catch (err) {
        console.error('插入文本失败:', err)
      }
    })
  }, [registerInsertHandler, focusEditor])

  // ================= 工具栏 =================
  const handleCommand = useCallback(
    (command: MarkdownCommand, _anchor: HTMLElement) => {
      // 大纲：Cherry 走它自带浮层，Milkdown 这套是自绘的，所以只有传了宿主回调时才外抛
      if (command.id === 'outline') {
        if (onToggleOutline) onToggleOutline()
        else toggleOutlinePanel()
        return
      }
      if (command.id === 'fullscreen') {
        onToggleFullscreen?.()
        return
      }
      if (command.id === 'preview') {
        onTogglePreview?.()
        return
      }
      // 查找替换同理：宿主没接管时用编辑器自带的这条
      if (command.id === 'search') {
        if (onOpenSearch) onOpenSearch()
        else setSearchOpen((prev) => !prev)
        return
      }
      if (command.id === 'export') {
        void handleExportRef.current()
        return
      }
      // 标题先标出当前级别再弹层
      if (command.id === 'heading') {
        setHeadingLevel(getCurrentHeadingLevel(editorRef.current))
        setPopup('heading')
        return
      }
      if (command.id === 'link' || command.id === 'image') {
        // 光标已经落在某条链接里时回填它现有的地址，面板就是「编辑链接」而不是新建
        setPopupText(command.id === 'link' ? getMilkdownLinkAtCursor(editorRef.current) : '')
        setPopup(command.id)
        return
      }
      runMilkdownCommand(editorRef.current, command.id)
      focusEditor()
    },
    [focusEditor, onOpenSearch, onToggleFullscreen, onToggleOutline, onTogglePreview, toggleOutlinePanel]
  )

  /**
   * 分组折叠菜单里的命令。
   *
   * 与 handleCommand 分开是因为入口形态不同：平铺按钮传的是整条命令声明，
   * 菜单传的是 id 加一个可选的值（字号档位、色值、表情）。
   * 「清除格式 / 缩进」不走 milkdownCommands —— 那两条实现在适配器上
   * （unwrapSelection / indentLines），它们同时要服务右键菜单，不宜在这里再抄一份。
   */
  const handleMenuCommand = useCallback(
    (id: string, payload?: string | number) => {
      const editor = editorRef.current
      if (!editor || !readyRef.current) return

      switch (id) {
        // —— 格式菜单：行内样式 ——
        case 'underline':
          toggleUnderline(editor)
          break
        case 'superscript':
          toggleSuperscript(editor)
          break
        case 'subscript':
          toggleSubscript(editor)
          break
        case 'highlight':
          toggleHighlight(editor)
          break
        // 清除格式与缩进落在适配器上，与右键菜单共用同一份实现
        case 'clear-format':
          adapter.unwrapSelection()
          break
        case 'indent':
          adapter.indentLines(1)
          break
        case 'outdent':
          adapter.indentLines(-1)
          break
        case 'font-size':
          setInlineFontSize(editor, Number(payload) || 0)
          break
        case 'text-color':
          setInlineTextColor(editor, String(payload ?? ''))
          break
        case 'bg-color':
          setInlineBackgroundColor(editor, String(payload ?? ''))
          break

        // —— 插入菜单 ——
        // 块级片段强制以独立块形式落盘，确保 ::: 位于行首；表情走行内模式
        case 'md-panel':
          insertBlockMarkdown(editor, SNIPPETS.panel)
          break
        case 'md-timeline':
          insertBlockMarkdown(editor, SNIPPETS.timeline)
          break
        case 'md-chart':
          insertBlockMarkdown(editor, SNIPPETS.mermaid)
          break
        case 'md-toc':
          insertBlockMarkdown(editor, SNIPPETS.toc)
          break
        case 'md-footnote':
          insertBlockMarkdown(editor, SNIPPETS.footnote)
          break
        case 'md-math':
          insertBlockMarkdown(editor, SNIPPETS.math)
          break
        case 'md-emoji':
          insertInlineMarkdown(editor, String(payload ?? ''))
          break
        default:
          return
      }
      focusEditor()
    },
    [adapter, focusEditor]
  )

  // Esc 关掉查找条。只在条子开着时挂监听，且不抢输入框自己的 Esc
  useEffect(() => {
    if (!searchOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [searchOpen])

  /**
   * ⌘F 唤出查找条。
   *
   * 只在鼠标/焦点落在本编辑器内时接管 —— 全站还有别的工具在跑，
   * 全局抢 ⌘F 会让别的页面按下没反应。判断依据是 activeElement 是否在挂载点上，
   * 这比「当前是否可见」准确：同屏切换工具时不可见的那个编辑器也会留着监听。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'f') return
      const root = scrollRef.current
      const active = document.activeElement
      if (!root || !active || !root.contains(active)) return

      event.preventDefault()
      if (onOpenSearch) onOpenSearch()
      else setSearchOpen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onOpenSearch])

  const closePopup = useCallback(() => {
    setPopup(null)
    setPopupText('')
  }, [])

  const confirmPopup = useCallback(() => {
    const text = popupText.trim()
    if (popup === 'link') {
      // 光标停在空白处时无处可挂，明确提示而不是静默改成「之后输入都变链接」
      if (!setMilkdownLink(editorRef.current, text)) {
        onWarningRef.current?.('请先选中要加链接的文字，或把光标放到某个词上再试。')
        return
      }
    } else if (popup === 'image') {
      insertMilkdownImage(editorRef.current, text)
    }
    closePopup()
    focusEditor()
  }, [popup, popupText, closePopup, focusEditor])

  const pickHeading = useCallback(
    (level: number) => {
      setMilkdownHeading(editorRef.current, level)
      closePopup()
      focusEditor()
    },
    [closePopup, focusEditor]
  )

  return (
    <div className={`milkdown-notes-editor relative box-border bg-transparent flex h-full min-h-0 flex-col ${className}`}>
      <ImageLightbox
        images={lightbox.images}
        index={lightbox.index}
        onClose={() => setLightbox((prev) => ({ ...prev, index: -1 }))}
      />
      {/* 预览态是只读的，工具栏上每一颗按钮都点不出效果。
          移动端把工具栏挪到底部，当作键盘上方的格式配件条。 */}
      {!preview && (
        <div className="max-md:order-2 max-md:bg-white max-md:pb-[env(safe-area-inset-bottom)]">
          <MarkdownToolbar
            engine="milkdown"
            onCommand={handleCommand}
            // 分组折叠菜单（格式 / 插入）里的命令走这条，与平铺按钮分开
            onMenuCommand={handleMenuCommand}
            // Milkdown 不像 Cherry 那样把状态渲染进 DOM，active 态由这里给出
            state={toolbarState}
            backToTop={backToTop}
            extra={toolbarExtra}
            leading={toolbarLeading}
          />
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden max-md:order-1">
        <div
          ref={scrollRef}
          onContextMenu={handleContextMenu}
          className="milkdown-scroll h-full w-full overflow-y-auto"
        >
          <div
            className="milkdown-paper-inner min-h-full flex flex-col"
            onMouseDown={(event) => {
              const target = event.target as HTMLElement
              if (target.closest('.milkdown-content, .milkdown-title-bar, a, button, input, textarea')) return
              event.preventDefault()
              focusEditor()
            }}
          >
            {/* 文档内联标题栏：与正文同宽同轴，支持回车直达正文、新建时自动聚焦全选 */}
            <div className="milkdown-title-bar">
              {preview ? (
                <div className="milkdown-title-input select-text">
                  {draftTitle || '未命名笔记'}
                </div>
              ) : (
                <input
                  ref={titleInputRef}
                  type="text"
                  value={draftTitle}
                  placeholder="无标题笔记"
                  maxLength={80}
                  onCompositionStart={() => {
                    isComposingTitleRef.current = true
                  }}
                  onCompositionEnd={(event) => {
                    isComposingTitleRef.current = false
                    const val = event.currentTarget.value
                    setDraftTitle(val)
                    if (renameTimerRef.current) window.clearTimeout(renameTimerRef.current)
                    const trimmed = val.trim().slice(0, 80)
                    if (trimmed && trimmed !== title) {
                      const targetId = activeNoteIdRef.current
                      renameTimerRef.current = window.setTimeout(() => {
                        onRenameRef.current?.(targetId, trimmed)
                      }, 350)
                    }
                  }}
                  onChange={(event) => {
                    const val = event.target.value
                    setDraftTitle(val)
                    if (isComposingTitleRef.current) return
                    if (renameTimerRef.current) window.clearTimeout(renameTimerRef.current)
                    const trimmed = val.trim().slice(0, 80)
                    if (trimmed && trimmed !== title) {
                      const targetId = activeNoteIdRef.current
                      renameTimerRef.current = window.setTimeout(() => {
                        onRenameRef.current?.(targetId, trimmed)
                      }, 350)
                    }
                  }}
                  onBlur={() => commitTitle(draftTitle)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Enter' || event.key === 'ArrowDown') {
                      event.preventDefault()
                      commitTitle(draftTitle)
                      focusEditorAtStart()
                    }
                  }}
                  className="milkdown-title-input"
                />
              )}
            </div>

            <div ref={mountRef} className="milkdown-host flex-1 flex flex-col" />
          </div>
        </div>

        {/*
          左侧书签标记。放在滚动容器外面，靠 scrollTop 贴合对应块。
        */}
        <BookmarkGutter
          container={scrollRef.current}
          bookmarks={bookmarks}
          content={value}
          scrollTop={scrollTop}
          zoom={zoom}
          onJump={(bookmark) => onJumpBookmark?.(bookmark)}
          onDelete={(bookmark) => onDeleteBookmark?.(bookmark)}
        />

        {/* 右侧悬浮大纲与操作胶囊 */}
        <OutlineCapsule
          items={outlineItems}
          activeIndex={outlineActive}
          readPercent={readPercent}
          expanded={outlineExpanded}
          onExpandedChange={setOutlineExpanded}
          onPick={pickOutlineItem}
          onScrollTop={scrollToTop}
          bookmarks={bookmarks}
          onJumpBookmark={onJumpBookmark}
          onDeleteBookmark={onDeleteBookmark}
          isBookmarkStale={isBookmarkStale}
          searchOpen={searchOpen}
          onToggleSearch={() => setSearchOpen((prev) => !prev)}
          fullscreen={fullscreen}
          onToggleFullscreen={onToggleFullscreen}
          preview={preview}
          onTogglePreview={onTogglePreview}
          onExport={() => void handleExportRef.current()}
        />

        {/* 浮层统一挂到 document.body（fixed 定位），避免被滚动容器裁掉 */}
        <SlashMenu editor={ready} providerRef={slashMenuRef} />
        <BlockHandle
          editor={ready}
          onBookmarkBlock={onBookmarkBlock}
        />
        <TableTools editor={ready} providerRef={tableToolsRef} />
        <SelectionToolbar
          editor={ready}
          providerRef={selectionBarRef}
          onClearFormat={() => adapter.unwrapSelection()}
          getSelectedText={() => getSelectionText(ready)}
          getContextBefore={() => getContextBeforeSelection(ready)}
          snapshotSelection={() => snapshotSelection(ready)}
          getNoteId={() => noteId}
        />

        {/* 常驻挂载：开关交给 open，退出动画才有机会跑完（见 usePresence） */}
        {!onOpenSearch && (
          <FindReplaceBar
            editor={editorRef.current}
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
          />
        )}

        {popupMounted && shownPopup && (
          <>
            {/* 点空白处收起。铺一层透明背板比监听全局 click 简单,也不会和工具栏的点击打架 */}
            <div className="absolute inset-0 z-20" onMouseDown={closePopup} />

            {/* 外层只负责居中，动画挂在内层 —— 关键帧里的 transform 会盖掉 -translate-x-1/2，
                两者放同一个元素上会让面板在动画期间整体右移半个身位 */}
            <div className="absolute left-1/2 top-3 z-30 w-[21rem] max-w-[calc(100%-2rem)] -translate-x-1/2">
              <div
                data-state={popupState}
                className="fe-pop rounded-xl border border-line/80 bg-white p-2 shadow-lg  "
              >
                {shownPopup === 'heading' ? (
                  <div className="grid grid-cols-2 gap-0.5">
                    {HEADING_OPTIONS.map((option) => (
                      <button
                        key={option.level}
                        type="button"
                        onClick={() => pickHeading(option.level)}
                        className={`rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                          option.level === headingLevel
                            ? 'bg-cobalt-wash font-semibold text-cobalt  '
                            : 'text-ink-muted hover:bg-wash  '
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      autoFocus
                      value={popupText}
                      onChange={(event) => setPopupText(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') confirmPopup()
                        if (event.key === 'Escape') closePopup()
                      }}
                      placeholder={
                        shownPopup === 'link' ? '链接地址 https://…' : '图片地址 https://…'
                      }
                      className="h-7 min-w-0 flex-1 rounded-md border border-line/80 bg-white/70 px-2 text-xs text-ink outline-none placeholder:text-faint focus:border-cobalt   "
                    />
                    <button
                      type="button"
                      onClick={confirmPopup}
                      disabled={!popupText.trim()}
                      className="h-7 flex-shrink-0 rounded-md bg-cobalt px-2.5 text-xs font-medium text-white transition-colors hover:bg-cobalt-deep disabled:opacity-40"
                    >
                      确定
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
