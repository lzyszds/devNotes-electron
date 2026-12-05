/*
 * 智聊的呈现层：消息流 + 输入台。
 *
 * 视觉基调（与 devNotes 其它页面一致）：浅灰底、纯排版流、极轻的边框。
 *
 * 1. 助手回复不套卡片、不摆头像，正文直接铺在底色上，只用字号 / 行高 / 段落间距分层；
 * 2. 思考过程是一条 2px 细竖线的时间轴，不是一块大灰盒；
 * 3. 代码块是浅灰微边框容器，复制 / 插入按钮平时透明，hover 到代码块才浮现；
 * 4. 输入台是「单层白底 + 极淡弥散阴影」，底部控件是无边框文字微按钮，激活时才亮一点主题色。
 *
 * 技术上仍然接 assistant-ui：消息框架用 MessagePrimitive，输入台用 ComposerPrimitive
 * —— 自动贴底、Enter 发送、IME 组合态不误发、REPLY 的 canSend 判断这些行为都由库保证，
 * 这里只负责把它们画成上面的样子。
 *
 * 正文没有用 @assistant-ui/react-markdown：那套组件默认给代码块套一层自己的头栏，
 * 想改成「浅灰微边框 + hover 才出按钮」反而要覆盖它一堆默认值。而项目本来就有
 * marked（中文换行更顺手），这里自己排一套 components 映射，样式完全可控。
 */

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type FC,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  AuiIf,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react'
import { marked } from 'marked'
import hljs from 'highlight.js/lib/common'
import {
  AlertCircle,
  ArrowUp,
  BrainCircuit,
  Check,
  ChevronDown,
  Copy,
  FileText,
  GitBranchPlus,
  Loader2,
  Pencil,
  RotateCcw,
  Square,
  Undo2,
  Wrench,
  X,
} from 'lucide-react'
import { cn } from '../../../lib/utils'
import type { AiChatMessage } from '../../../utils/aiChatStorage'
import {
  AiChatRuntimeShell,
  type ChatComposerApi,
  type ChatMessageCustom,
} from './AiChatRuntimeShell'

/** 右侧问答目录的跳转锚点（由 UserMessage 写在 DOM 上） */
export const CHAT_USER_ID_ATTR = 'data-chat-user-id'

/* ============================ 小工具 ============================ */

/** 把毫秒折成「12.3 秒」/「1 分 05 秒」这种短文案 */
function formatDuration(ms: number): string {
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m} 分 ${String(s).padStart(2, '0')} 秒`
}

/** 一条消息里所有 text part 拼成的正文（图片、思考过程不参与） */
function promptTextOf(content: readonly { type: string }[]): string {
  let text = ''
  for (const part of content) {
    if (part.type === 'text') text += (part as unknown as { text: string }).text
  }
  return text
}

/* ============================ Markdown 排版 ============================ */

/** 代码高亮 + 解析结果缓存：同一条消息被 hover / 重渲时不重复跑 hljs */
const HIGHLIGHT_CACHE = new Map<string, string>()
const MARKDOWN_CACHE = new Map<string, string>()
const CACHE_LIMIT = 600

function remember(cache: Map<string, string>, key: string, value: string): string {
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, value)
  return value
}

/**
 * 代码块：marked 只负责切块 + 高亮，输出一个带载荷的占位 <pre>；
 * 渲染阶段再由 splitCodeSegments 把占位换成 CodeBlock（那里才有按钮与 hover 态）。
 */
const markedRenderer = new marked.Renderer()

markedRenderer.code = function ({ text, lang }: { text: string; lang?: string }) {
  const language = (lang || '').trim().toLowerCase().split(/\s+/)[0] || ''
  const key = `${language}:${text}`
  let highlighted = HIGHLIGHT_CACHE.get(key)
  if (highlighted === undefined) {
    // 只对已知语言高亮，坚决不触发 highlightAuto 的全量正则轮询
    if (language && hljs.getLanguage(language)) {
      try {
        highlighted = hljs.highlight(text, { language, ignoreIllegals: true }).value
      } catch {
        highlighted = escapeHtml(text)
      }
    } else {
      highlighted = escapeHtml(text)
    }
    remember(HIGHLIGHT_CACHE, key, highlighted)
  }
  // 代码里可能有引号、换行、中文：JSON 化再按 UTF-8 转 base64，塞进属性才不会破坏 HTML
  const payload = btoa(
    new TextEncoder()
      .encode(JSON.stringify({ language, highlighted, code: text }))
      .reduce((acc, byte) => acc + String.fromCharCode(byte), ''),
  )
  return `<pre data-chat-code="${payload}"></pre>`
}

marked.setOptions({ renderer: markedRenderer, gfm: true, breaks: true })

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/** Markdown → HTML（带缓存） */
function renderChatMarkdown(content: string): string {
  if (!content) return ''
  const cached = MARKDOWN_CACHE.get(content)
  if (cached !== undefined) return cached
  let html = ''
  try {
    const parsed = marked.parse(content)
    html = typeof parsed === 'string' ? parsed : ''
  } catch {
    html = escapeHtml(content)
  }
  return remember(MARKDOWN_CACHE, content, html)
}

/**
 * 把 marked 产物切成「HTML 片段 / 代码块」两类。
 *
 * marked 只在块级位置输出占位 <pre data-chat-code="…"></pre>，所以按正则切开是安全的：
 * 正文里的行内代码是 <code>，不会命中 pre。切出来的 HTML 片段原样交给 React，
 * 代码块则转成 CodeBlock 组件。
 */
type MarkdownSegment =
  | { type: 'html'; html: string }
  | { type: 'code'; language: string; code: string; highlighted: string }

const CODE_PLACEHOLDER_RE = /<pre data-chat-code="([^"]*)"><\/pre>/g

function splitCodeSegments(html: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = []
  let cursor = 0
  for (const match of html.matchAll(CODE_PLACEHOLDER_RE)) {
    const index = match.index ?? 0
    if (index > cursor) segments.push({ type: 'html', html: html.slice(cursor, index) })
    const decoded = decodeCodePayload(match[1])
    if (decoded) {
      segments.push({
        type: 'code',
        language: decoded.language,
        code: decoded.code,
        highlighted: decoded.highlighted,
      })
    }
    cursor = index + match[0].length
  }
  if (cursor < html.length) segments.push({ type: 'html', html: html.slice(cursor) })
  return segments
}

/** data-chat-code 里的载荷 → 代码块需要的三个字段 */
function decodeCodePayload(payload: string): { language: string; highlighted: string; code: string } | null {
  try {
    const bytes = Uint8Array.from(atob(payload), (char) => char.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
}


/* ============================ 代码块 ============================ */

/**
 * hljs 的基础配色（浅底版本）。项目没有引入 highlight.js 的主题 CSS，
 * 之前那颗深色代码块自带颜色，换成浅色容器后必须自己补一份，否则高亮等于没开。
 */
const HLJS_THEME = `
[data-chat-code-body] .hljs-keyword,
[data-chat-code-body] .hljs-built_in,
[data-chat-code-body] .hljs-type,
[data-chat-code-body] .hljs-literal { color: #9b2393; }
[data-chat-code-body] .hljs-string,
[data-chat-code-body] .hljs-regexp,
[data-chat-code-body] .hljs-addition { color: #197e4d; }
[data-chat-code-body] .hljs-number,
[data-chat-code-body] .hljs-symbol { color: #1c5fa8; }
[data-chat-code-body] .hljs-comment,
[data-chat-code-body] .hljs-quote { color: #9aa0a6; font-style: italic; }
[data-chat-code-body] .hljs-function,
[data-chat-code-body] .hljs-title,
[data-chat-code-body] .hljs-section { color: #7a3e9d; }
[data-chat-code-body] .hljs-attr,
[data-chat-code-body] .hljs-attribute,
[data-chat-code-body] .hljs-variable,
[data-chat-code-body] .hljs-template-variable { color: #a15c00; }
[data-chat-code-body] .hljs-tag,
[data-chat-code-body] .hljs-name,
[data-chat-code-body] .hljs-selector-tag { color: #1f7a74; }
[data-chat-code-body] .hljs-deletion { color: #b3261e; }
`

/**
 * 代码块容器：浅灰微边框 + 右上角悬浮操作。
 *
 * 操作按钮默认透明，hover / 键盘聚焦到整个代码块时才浮现 —— 视觉噪音减半，
 * 但键盘用户依然可以 tab 到（focus-within 也会触发显示）。
 * 语言标签替代了原先厚重的深色头栏，只占一行小字。
 */
const CodeBlock: FC<{
  language?: string
  code: string
  highlighted: string
  onInsert: (code: string) => void
}> = ({ language, code, highlighted, onInsert }) => {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 计时器在卸载时清掉，避免卸载后 setState 的告警
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )

  const handleCopy = useCallback(() => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1500)
  }, [code])

  return (
    <div className="group/code relative my-4 overflow-hidden rounded-[12px] border border-[var(--cf-line)] bg-[var(--cf-glass-fill)] shadow-[var(--cf-shadow-tile)]">
      {language ? (
        <div className="border-b border-[var(--cf-line)] px-3.5 py-1 font-mono text-[11px] text-[var(--cf-muted)] select-none">
          {language}
        </div>
      ) : null}

      <div className="absolute top-1.5 right-2 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/code:opacity-100 focus-within:opacity-100">
        <CodeAction label={copied ? '已复制' : '复制'} onClick={handleCopy}>
          {copied ? <Check size={11} /> : <Copy size={11} />}
        </CodeAction>
        <CodeAction label="插入笔记" onClick={() => onInsert(code)}>
          <FileText size={11} />
        </CodeAction>
      </div>

      {/*
       * 自己拼 <pre><code> 而不是转发 marked 的 <code>：中文注释里经常有被误判成
       * HTML 标签的片段（如 <Button>），交给 React 渲染正文比注入 innerHTML 踏实。
       * highlighted 里是 hljs 产出的 <span class="hljs-*">，只用来取词法高亮色。
       */}
      <style>{HLJS_THEME}</style>
      <pre
        data-chat-code-body
        className="overflow-x-auto px-4 py-3 font-mono text-[12.5px] leading-6 text-[var(--cf-ink)]"
      >
        <code dangerouslySetInnerHTML={{ __html: highlighted }} />
      </pre>
    </div>
  )
}

/** 代码块右上角的小按钮 */
const CodeAction: FC<{ label: string; onClick: () => void; children: ReactNode }> = ({
  label,
  onClick,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="flex cursor-pointer items-center gap-1 rounded-md border border-[var(--cf-line)] bg-white/90 px-1.5 py-1 text-[11px] text-[var(--cf-muted)] backdrop-blur-sm transition-colors hover:border-[var(--cf-accent)]/30 hover:text-[var(--cf-ink)] focus-visible:ring-1 focus-visible:ring-[var(--cf-accent)] focus-visible:outline-none"
  >
    {children}
  </button>
)

/**
 * 正文 Markdown（流式与落库后的历史共用同一套渲染）。
 *
 * marked 出 HTML，代码块留占位，React 再把占位换成 CodeBlock：
 * - 连"```"未闭合的流式半截代码也稳定（marked 先当段落，闭口后自然变成代码块）；
 * - 超长历史消息省掉一整棵 React 节点树，切会话更轻。
 */
const ChatMarkdown: FC = () => {
  const onInsertCode = useInsertCodeAction()
  const html = useAuiState((s) => renderChatMarkdown(promptTextOf(s.message.content)))
  return (
    <div className="text-[13px] leading-7 break-words text-[var(--cf-ink)] select-text">
      <MarkdownHtml html={html} onInsertCode={onInsertCode} />
    </div>
  )
}

/*
 * 正文排版。
 *
 * 排版写在字面量里而不是 CSS 文件里：只有智聊这一处用。
 * 行高统一 28px（leading-7），段落间距 12px，标题只靠字号 + 字重分层。
 */
const mdP = 'my-3 leading-7 first:mt-0 last:mb-0'
const wrappers: Record<string, { tag: string; className: string }> = {
  h1: { tag: 'h1', className: 'mt-6 mb-3 text-lg leading-7 font-semibold text-[var(--cf-ink)] first:mt-0' },
  h2: { tag: 'h2', className: 'mt-5 mb-2 text-[15px] leading-7 font-semibold text-[var(--cf-ink)] first:mt-0' },
  h3: { tag: 'h3', className: 'mt-4 mb-2 text-[14px] leading-6 font-semibold text-[var(--cf-ink)] first:mt-0' },
  h4: { tag: 'h4', className: 'mt-4 mb-1.5 text-[13px] leading-6 font-semibold text-[var(--cf-ink)] first:mt-0' },
  p: { tag: 'p', className: mdP },
  ul: { tag: 'ul', className: 'my-3 list-disc space-y-1.5 pl-5 text-[var(--cf-ink)] marker:text-[var(--cf-line-strong)] last:mb-0' },
  ol: { tag: 'ol', className: 'my-3 list-decimal space-y-1.5 pl-5 text-[var(--cf-ink)] marker:text-[var(--cf-faint)] last:mb-0' },
  li: { tag: 'li', className: 'leading-7' },
  blockquote: { tag: 'blockquote', className: 'my-3 border-l-2 border-[var(--cf-line)] pl-3 text-[var(--cf-muted)]' },
  hr: { tag: 'hr', className: 'my-5 border-[var(--cf-line)]' },
  pre: { tag: 'div', className: 'my-3 overflow-x-auto' },
  table: { tag: 'table', className: 'my-3 w-full border-collapse text-[12.5px]' },
}

/*
 * React 不允许 void 标签带 children / dangerouslySetInnerHTML。
 * marked 会产出 <hr>，偶发也会有 <br>/<img> 顶层节点，这里统一当空壳渲染。
 */
const VOID_TAGS = new Set(['hr', 'br', 'img', 'input', 'wbr', 'area', 'col', 'embed', 'source', 'track'])

/**
 * 把一段 marked HTML 包进正确的块级外壳，再交给 React。
 *
 * 必须逐元素处理的原因：如果只把整段 HTML 塞进一个 <div>，Tailwind 的 my-3 / leading-7
 * 挂在那个 <div> 上就成了「一个块」，标题、列表、段落全部挤在一起，没有层级可言。
 * 这里按顶层元素拆开，给每个元素套上与它语义匹配的 className。
 */
const RawHtml: FC<{ html: string }> = ({ html }) => {
  const nodes = useMemo(() => {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
    return Array.from(doc.body.children).map((el) => {
      const tag = el.tagName.toLowerCase()
      const spec = wrappers[tag]
      const as = spec?.tag ?? 'div'
      return {
        // 只取子节点：外层标签换成下面按语义选的真标签，属性由我们统一给
        inner: el.innerHTML,
        as,
        className: spec?.className ?? 'my-3 leading-7',
        void: VOID_TAGS.has(as),
      }
    })
  }, [html])

  return (
    <>
      {nodes.map((node, index) => {
        const Tag = node.as as 'div'
        // void 标签（hr/br/img…）绝不能挂 dangerouslySetInnerHTML，否则 React 直接炸
        if (node.void) {
          return <Tag key={index} className={node.className} />
        }
        return (
          <Tag key={index} className={node.className} dangerouslySetInnerHTML={{ __html: node.inner }} />
        )
      })}
    </>
  )
}

/** 正文根节点的排版类：行内元素、链接、行内代码这些最终样式都写在这里 */
const bodyClass = [
  '[&_a]:text-[var(--cf-ink)] [&_a]:underline [&_a]:decoration-[var(--cf-line-strong)] [&_a]:underline-offset-2',
  '[&_a:hover]:decoration-[var(--cf-accent)]',
  '[&_code:not(pre_code)]:rounded [&_code:not(pre_code)]:bg-[var(--cf-wash)] [&_code:not(pre_code)]:border [&_code:not(pre_code)]:border-[var(--cf-line)]',
  '[&_code:not(pre_code)]:px-1.5 [&_code:not(pre_code)]:py-0.5',
  '[&_code:not(pre_code)]:font-mono [&_code:not(pre_code)]:text-[12px] [&_code:not(pre_code)]:text-[var(--cf-ink)]',
  '[&_th]:border-b [&_th]:border-[var(--cf-line)] [&_th]:bg-[var(--cf-glass-fill)] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold [&_th]:text-[var(--cf-ink)]',
  '[&_td]:border-b [&_td]:border-[var(--cf-line)] [&_td]:px-3 [&_td]:py-2 [&_td]:align-top [&_td]:leading-6',
  '[&_strong]:font-semibold [&_strong]:text-[var(--cf-ink)]',
  '[&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-lg',
].join(' ')

/** marked 产物 → React 节点树（代码块换成 CodeBlock，其余交给 dangerouslySetInnerHTML） */
const MarkdownHtml: FC<{ html: string; onInsertCode: (code: string) => void }> = ({
  html,
  onInsertCode,
}) => {
  const segments = useMemo(() => splitCodeSegments(html), [html])
  const containerRef = useRef<HTMLDivElement>(null)

  // 占位节点保留在文档里但不可见，只负责撑出与代码块等高的空间，滚动位置不跳
  return (
    <div ref={containerRef} className={bodyClass}>
      {segments.map((segment, index) =>
        segment.type === 'html' ? (
          <RawHtml key={`h${index}`} html={segment.html} />
        ) : (
          <CodeBlock
            key={`c${index}`}
            language={segment.language || undefined}
            code={segment.code}
            highlighted={segment.highlighted}
            onInsert={onInsertCode}
          />
        ),
      )}
    </div>
  )
}

/* ============================ 思考过程：轻量时间轴 ============================ */

/**
 * Reasoning 折叠块。
 *
 * - 折叠：只有一行浅灰胶囊文字（按钮），不占视觉重量；
 * - 展开：左侧 2px 细竖线 + 小字号浅灰正文，像一段引用，而不是一块灰盒。
 *
 * 流式期间默认展开（让用户看得到正在想什么），落库后的历史默认折叠 —— 由消息
 * 的 running 状态决定初始值，用户可以手动翻过来。
 */
const ReasoningAxis: FC<{ text: string; running: boolean; durationMs?: number }> = ({
  text,
  running,
  durationMs,
}) => {
  const bodyId = useId()
  const [open, setOpen] = useState(running)
  const lastRunning = useRef(running)

  // 流式结束那一刻自动收起：思考过程属于「过程」，回答出来后就该退到背景里
  useEffect(() => {
    if (lastRunning.current && !running) setOpen(false)
    lastRunning.current = running
  }, [running])

  const summary = running
    ? '正在思考…'
    : durationMs
      ? `已思考 ${formatDuration(durationMs)}`
      : '思考过程'

  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex cursor-pointer items-center gap-1.5 rounded-full px-1.5 py-0.5 text-[12px] text-[var(--cf-muted)] transition-colors hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)]"
      >
        <BrainCircuit size={12} className={running ? 'animate-pulse text-[var(--cf-ink)]' : 'text-[var(--cf-muted)]'} />
        <span>{summary}</span>
        <ChevronDown
          size={12}
          className={cn('text-[var(--cf-faint)] transition-transform duration-200', open && 'rotate-180')}
        />
      </button>

      {open && text.trim() ? (
        <div
          id={bodyId}
          className="mt-1.5 border-l-2 border-[var(--cf-line)] py-0.5 pl-3 text-[12px] leading-6 whitespace-pre-wrap text-[var(--cf-muted)] select-text"
        >
          {text}
        </div>
      ) : null}
    </div>
  )
}

/* ============================ 消息正文可折叠 ============================ */

/**
 * 消息正文可折叠容器：默认最多显示 maxLines 行，超出部分隐藏，
 * 点击「展开全部」后撑开显示完整内容。用于避免长消息撑爆视口。
 */
const CollapsibleContent: FC<{
  children: ReactNode
  maxLines?: number
  /** 单行高度（rem），需与正文的实际行高一致，否则折叠切割点会偏 */
  lineHeight?: number
  className?: string
  label?: string
}> = ({ children, maxLines = 4, lineHeight = 1.25, className, label = '展开全部' }) => {
  const [open, setOpen] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const maxHeightRem = lineHeight * maxLines

  // 只有内容真的超过 maxLines 行时才露出「展开全部」，短消息保持原样
  useEffect(() => {
    if (open) return
    const el = contentRef.current
    if (!el) return
    const check = () => {
      setOverflowing(el.scrollHeight > el.clientHeight + 1)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open, maxHeightRem, children])

  return (
    <div className={cn('relative', className)}>
      <div
        ref={contentRef}
        className="transition-all duration-200 ease-out"
        style={{
          maxHeight: open ? 'none' : `${maxHeightRem}rem`,
          overflow: open ? 'visible' : 'hidden',
        }}
      >
        {children}
      </div>
      {!open && overflowing && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-1.5 inline-flex items-center gap-1 cursor-pointer text-[11px] text-[var(--cf-ink)] underline underline-offset-2 hover:text-[var(--cf-accent)]"
        >
          {label}
          <ChevronDown size={10} className="text-[var(--cf-muted)] transition-transform duration-200" />
        </button>
      )}
    </div>
  )
}

/* ============================ 消息 ============================ */

/** 从 runtime 消息上取项目专属字段（模型名 / 耗时 / 引用标签） */
const useMessageCustom = (): ChatMessageCustom =>
  useAuiState((s) => (s.message.metadata?.custom ?? {}) as ChatMessageCustom)

/**
 * 本轮调用过的应用工具：轻量时间轴条目，二维码等带预览图。
 * 不做成重卡片，避免把助手回复区撑成仪表盘。
 */
const ToolCallAxis: FC<{
  records: NonNullable<ChatMessageCustom['toolCalls']>
  running: boolean
}> = ({ records, running }) => {
  if (!records.length) return null
  return (
    <div className="mb-3 flex flex-col gap-1.5 border-l-2 border-[var(--cf-line)] pl-3">
      {records.map((rec) => (
        <div key={rec.id} className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--cf-muted)]">
            {running && !rec.ok && !rec.error ? (
              <Loader2 size={11} className="animate-spin text-[var(--cf-muted)]" />
            ) : (
              <Wrench size={11} className={rec.ok ? 'text-[var(--cf-muted)]' : 'text-[var(--cf-ochre)]'} />
            )}
            <span className="font-medium text-[var(--cf-ink)]">{rec.label}</span>
            <span className="truncate text-[var(--cf-muted)]">{rec.summary}</span>
            {rec.durationMs > 0 ? (
              <span className="font-mono text-[10px] text-[var(--cf-faint)]">{rec.durationMs}ms</span>
            ) : null}
          </div>
          {rec.preview?.type === 'image' ? (
            <img
              src={rec.preview.dataUrl}
              alt={rec.preview.alt || rec.summary}
              className="mt-1.5 h-36 w-36 rounded-md border border-[var(--cf-line)] bg-white object-contain"
            />
          ) : null}
          {rec.preview?.type === 'link' ? (
            <a
              href={rec.preview.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block text-[11px] text-[var(--cf-ink)] underline decoration-[var(--cf-line-strong)] hover:decoration-[var(--cf-accent)]"
            >
              {rec.preview.title || rec.preview.url}
            </a>
          ) : null}
          {rec.error ? (
            <div className="mt-0.5 text-[11px] text-[var(--cf-ochre)]">{rec.error}</div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/**
 * 助手消息：无头像、无卡片边框，纯排版流。
 *
 * 推理部分走 ReasoningAxis，正文走 ChatMarkdown；两者都直接铺在页面上。
 * group/msg 用来让「动作栏 / 尾注」只在这条消息 hover 时浮现。
 */
const AssistantMessage: FC = () => {
  const running = useAuiState((s) => s.message.status?.type === 'running')
  const text = useAuiState((s) => promptTextOf(s.message.content))
  const reasoning = useAuiState((s) => {
    const part = s.message.content.find((p) => p.type === 'reasoning')
    return part && 'text' in part ? (part.text as string) : ''
  })
  const meta = useMessageCustom()
  const toolCalls = meta.toolCalls ?? []

  // 刚发出还没收到任何字节：一行「正在构思」代替空白
  const waiting = !text.trim() && !reasoning.trim() && toolCalls.length === 0

  return (
    <MessagePrimitive.Root data-role="assistant" className="group/msg flex flex-col py-4">
      {reasoning.trim() ? (
        <ReasoningAxis text={reasoning} running={running} durationMs={meta.elapsedMs} />
      ) : null}

      {toolCalls.length > 0 ? <ToolCallAxis records={toolCalls} running={running} /> : null}

      {text.trim() ? <ChatMarkdown /> : null}

      {waiting ? (
        <div className="flex items-center gap-2 py-1 text-xs text-[var(--cf-muted)]">
          <span className="size-1.5 animate-pulse rounded-full bg-[var(--cf-faint)]" />
          <span>正在构思回复…</span>
        </div>
      ) : null}

      {running && !text.trim() && toolCalls.length > 0 ? (
        <div className="flex items-center gap-2 py-1 text-xs text-[var(--cf-muted)]">
          <Loader2 size={12} className="animate-spin" />
          <span>工具结果已就绪，正在整理回答…</span>
        </div>
      ) : null}

      <MessageMeta meta={meta} />

      {/* 生成中不出现动作栏：此时「重新生成」会把正在跑的这条打断 */}
      <AuiIf condition={(s) => !s.thread.isRunning}>
        <AssistantActions text={text} />
      </AuiIf>
    </MessagePrimitive.Root>
  )
}

/** 助手消息的可选尾注（模型名 / 首字 / 耗时），只在有数据时出现 */
const MessageMeta: FC<{ meta: ChatMessageCustom }> = ({ meta }) => {
  const parts: string[] = []
  if (meta.model) parts.push(meta.model)
  if (meta.firstTokenMs) parts.push(`首字 ${meta.firstTokenMs}ms`)
  if (meta.elapsedMs) parts.push(`耗时 ${(meta.elapsedMs / 1000).toFixed(1)}s`)
  if (parts.length === 0) return null
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-[var(--cf-faint)]">
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
    </div>
  )
}

/** 消息动作按钮的统一样式：灰字 + hover 变深，与现有「复制 / 重新生成」一致 */
const msgActionClass =
  'flex cursor-pointer items-center gap-1 transition-colors hover:text-[var(--cf-ink)] disabled:pointer-events-none disabled:opacity-40'

/** 一键复制：点完短暂切成「已复制」 */
const CopyAction: FC<{ text: string; label?: string }> = ({ text, label = '复制' }) => {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text)
        setCopied(true)
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => setCopied(false), 1500)
      }}
      className={msgActionClass}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  )
}

/**
 * 助手回复的动作栏：默认淡出，hover 整条消息才浮现。
 * 「回撤 / 重新编辑 / 从此开新会话」走外层回调；复制与重新生成仍用库内 API。
 */
const AssistantActions: FC<{ text: string }> = ({ text }) => {
  const aui = useAui()
  const messageId = useAuiState((s) => s.message.id)
  const actions = useMessageExtraActions()

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[var(--cf-muted)] opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 focus-within:opacity-100">
      <CopyAction text={text} label="一键复制" />
      <button type="button" onClick={() => aui.message.reload()} className={msgActionClass}>
        <RotateCcw size={11} />
        <span>重新生成</span>
      </button>
      <button
        type="button"
        onClick={() => actions.onUndoTurn(messageId)}
        className={msgActionClass}
        title="撤销本轮问答，提问回到输入框"
      >
        <Undo2 size={11} />
        <span>回撤</span>
      </button>
    </div>
  )
}

/**
 * 用户消息：右侧一条浅暖灰气泡（全篇唯一的「气泡」，用来区分说话人）。
 *
 * data-chat-user-id 供右侧问答目录定位；scroll-mt 让跳转落点别贴着容器顶边。
 * 动作栏右对齐，贴在气泡下方：回撤 / 重新编辑 / 复制 / 从此开新会话。
 */
const UserMessage: FC = () => {
  const messageId = useAuiState((s) => s.message.id)
  const text = useAuiState((s) => promptTextOf(s.message.content))
  const meta = useMessageCustom()
  const actions = useMessageExtraActions()

  return (
    <MessagePrimitive.Root
      {...{ [CHAT_USER_ID_ATTR]: messageId }}
      data-role="user"
      className="group/msg flex scroll-mt-4 justify-end py-4"
    >
      <div className="max-w-[85%]">
        {meta.contextPills && meta.contextPills.length > 0 ? (
          <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
            {meta.contextPills.map((pill, i) => (
              <span
                key={`${pill.label}-${i}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--cf-wash)] px-2 py-0.5 text-[11px] text-[var(--cf-ink-2)]"
              >
                <FileText size={11} className="text-[var(--cf-accent)]" />
                <span>{pill.label}</span>
              </span>
            ))}
          </div>
        ) : null}

        <div className="rounded-[16px] rounded-tr-[6px] bg-[var(--cf-accent-wash)] px-4 py-2.5 text-[13px] leading-6 break-words whitespace-pre-wrap text-[var(--cf-ink)] select-text">
          <CollapsibleContent lineHeight={1} maxLines={4}>
            <MessagePrimitive.Parts components={{ Text: ({ text }) => <>{text}</> }} />
          </CollapsibleContent>
        </div>

        <AuiIf condition={(s) => !s.thread.isRunning}>
          <div className="mt-1.5 flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 text-[11px] text-[var(--cf-muted)] opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={() => actions.onUndoTurn(messageId)}
              className={msgActionClass}
              title="撤销本轮及之后的问答，提问回到输入框"
            >
              <Undo2 size={11} />
              <span>回撤</span>
            </button>
            <button
              type="button"
              onClick={() => actions.onReeditPrompt(messageId)}
              className={msgActionClass}
              title="把这条提问放回输入框，可改后再发"
            >
              <Pencil size={11} />
              <span>重新编辑</span>
            </button>
            <CopyAction text={text} label="一键复制" />
            <button
              type="button"
              onClick={() => actions.onForkFromMessage(messageId)}
              className={msgActionClass}
              title="以当前消息为止的上下文开一场新对话"
            >
              <GitBranchPlus size={11} />
              <span>从此开新会话</span>
            </button>
          </div>
        </AuiIf>
      </div>
    </MessagePrimitive.Root>
  )
}

/* ============================ 插入笔记 / 消息动作的上下文 ============================ */

/*
 * 「插入笔记」由 AiChatTool 的 handleInsertToNote 实现（它知道当前打开的笔记）。
 * 代码块在消息树的深处，一路透传 props 要穿过 Markdown 的 components 映射，
 * 这里用一个很薄的 context 把它交给深层组件。
 */
const InsertCodeContext = createContext<(code: string) => void>(() => {})

const useInsertCodeAction = () => useContext(InsertCodeContext)

/**
 * 回撤 / 重新编辑 / 从此开新会话：逻辑在 AiChatTool（要改会话列表与输入台），
 * 消息组件只拿 id 往上抛，避免把会话状态一路透传。
 */
export type MessageExtraActions = {
  /** 撤销该消息所在一轮（用户提问 + 之后全部），提问回到输入框 */
  onUndoTurn: (messageId: string) => void
  /** 截掉该提问及之后内容，提问回到输入框供改写后再发 */
  onReeditPrompt: (messageId: string) => void
  /** 以该消息为止的上下文复制成一场新对话并切过去 */
  onForkFromMessage: (messageId: string) => void
}

const noopExtraActions: MessageExtraActions = {
  onUndoTurn: () => {},
  onReeditPrompt: () => {},
  onForkFromMessage: () => {},
}

const MessageExtraActionsContext = createContext<MessageExtraActions>(noopExtraActions)

const useMessageExtraActions = () => useContext(MessageExtraActionsContext)

/* ============================ 消息流 ============================ */

export interface ChatThreadViewProps {
  /** 尾部窗口内的已落库消息 */
  messages: AiChatMessage[]
  /** 流式中的那条助手消息（见 AiChatRuntimeShell 的文件头） */
  streamingMessage?: AiChatMessage | null
  hasEarlier: boolean
  onLoadEarlier: () => Promise<void> | void
  onSend: (text: string) => Promise<void> | void
  onCancel: () => void
  onReload: (parentId: string | null) => void
  onEditMessage: (userMessageId: string, content: string) => void
  onDeleteMessage: (messageId: string) => void
  /** 代码块「插入笔记」 */
  onInsertCode: (code: string) => void
  /** 回撤 / 重新编辑 / 从此开新会话（消息动作栏） */
  onUndoTurn: (messageId: string) => void
  onReeditPrompt: (messageId: string) => void
  onForkFromMessage: (messageId: string) => void
  /** 拿到输入台控制口（发送失败把草稿塞回输入框） */
  onComposerReady?: (api: ChatComposerApi) => void
  /** 输入台左侧的项目专属控件（引用笔记 / 深度思考 / 模型选择器） */
  composerTools: ReactNode
  /** 输入台右下角的发送区附加信息（如快捷键提示） */
  composerHint?: ReactNode
  /** 消息区上方的提示条（未配置渠道、引用标签等） */
  topNotice?: ReactNode
  /** 滚动容器句柄（右侧问答目录 / 贴底滚动要量它） */
  viewportRef?: RefObject<HTMLDivElement>
  onViewportScroll?: (element: HTMLDivElement) => void
  /**
   * 空会话（还没发过言）时的自定义画面。
   * 传了它就只画这一块，不渲染消息列表 —— 新对话的「水族箱」开场白走这里，
   * 输入台仍然复用下面这一个，避免出现两套输入框。
   */
  emptyState?: ReactNode
  /** 输入台的 placeholder（空会话时换一句更贴场景的） */
  placeholder?: string
  className?: string
}

/**
 * 整块聊天视图（消息流 + 输入台）。
 *
 * 滚动容器用 ThreadPrimitive.Viewport：它自带「贴着底部时才自动跟随新内容」，
 * 用户往上翻时不会被流式输出拽回去。
 */
export function ChatThreadView(props: ChatThreadViewProps) {
  const {
    messages,
    streamingMessage,
    hasEarlier,
    onLoadEarlier,
    onSend,
    onCancel,
    onReload,
    onEditMessage,
    onDeleteMessage,
    onInsertCode,
    onUndoTurn,
    onReeditPrompt,
    onForkFromMessage,
    onComposerReady,
    composerTools,
    composerHint,
    topNotice,
    viewportRef,
    onViewportScroll,
    emptyState,
    placeholder,
    className,
  } = props

  const extraActions = useMemo<MessageExtraActions>(
    () => ({ onUndoTurn, onReeditPrompt, onForkFromMessage }),
    [onUndoTurn, onReeditPrompt, onForkFromMessage],
  )

  return (
    <InsertCodeContext.Provider value={onInsertCode}>
      <MessageExtraActionsContext.Provider value={extraActions}>
      <AiChatRuntimeShell
        messages={messages}
        streamingMessage={streamingMessage ?? null}
        hasEarlier={hasEarlier}
        onLoadEarlier={onLoadEarlier}
        onSend={onSend}
        onCancel={onCancel}
        onReload={onReload}
        onEditMessage={onEditMessage}
        onDeleteMessage={onDeleteMessage}
        onComposerReady={onComposerReady}
      >
        <ThreadPrimitive.Root className={cn('flex h-full min-h-0 flex-col ', className)}>
          {emptyState ? (
            <div className="min-h-0 flex-1 overflow-hidden">{emptyState}</div>
          ) : (
          <ThreadPrimitive.Viewport ref={viewportRef} onScroll={(event) => onViewportScroll?.(event.currentTarget)} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-1">
            {/*
             * 外层量宽度居中、内层 min-h-full 撑满可视高度：
             * viewportRef 指向实际滚动容器，目录才能读取滚动位置并控制滚动。
             * 内容很少时内层也要有整屏高度，否则 readPercentOf 会立刻读出 100%。
             */}
            <div className="mx-auto w-full max-w-[46rem]">
              <div className="min-h-full">
                {topNotice}
                {hasEarlier ? (
                  <div className="flex justify-center py-2">
                    <ThreadPrimitive.LoadEarlier asChild>
                      <button
                        type="button"
                        className="cursor-pointer rounded-md border border-[var(--cf-line)] bg-[var(--cf-wash)] px-3 py-1 text-[11px] text-[var(--cf-muted)] transition-colors hover:bg-[var(--cf-line)] hover:text-[var(--cf-ink)]"
                      >
                        加载更早的消息
                      </button>
                    </ThreadPrimitive.LoadEarlier>
                  </div>
                ) : null}

                <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
              </div>
            </div>
          </ThreadPrimitive.Viewport>
          )}

          <div className="shrink-0 px-6 pt-2 pb-5">
            <div className="mx-auto w-full max-w-[46rem]">
              <ChatComposer tools={composerTools} hint={composerHint} placeholder={placeholder} />
            </div>
          </div>
        </ThreadPrimitive.Root>
      </AiChatRuntimeShell>
      </MessageExtraActionsContext.Provider>
    </InsertCodeContext.Provider>
  )
}

/* ============================ 输入台 ============================ */

/**
 * 输入台：单层白底 + var(--cf-line) 暖灰边框 + 极淡微投影。
 *
 * 文本 / 发送 / 停止全部走 ComposerPrimitive，键盘行为（Enter 发送、
 * Shift+Enter 换行、输入法组合态不误发）由库处理。
 */
function ChatComposer({
  tools,
  hint,
  placeholder = '问点什么…（Enter 发送，Shift + Enter 换行）',
}: {
  tools: ReactNode
  hint?: ReactNode
  placeholder?: string
}) {
  return (
    <ComposerPrimitive.Root className="rounded-[18px] border border-[var(--cf-line)] bg-[var(--cf-glass-strong)] p-3 shadow-[var(--cf-shadow-tile)] backdrop-blur-xl transition-all duration-150 focus-within:border-[var(--cf-accent)]/45 focus-within:shadow-[var(--cf-shadow-float)]">
      <ComposerPrimitive.Input
        data-slot="aui_composer-input"
        placeholder={placeholder}
        rows={1}
        className="max-h-[180px] min-h-[26px] w-full resize-none bg-transparent px-1 text-[13px] leading-6 text-[var(--cf-ink)] outline-none placeholder:text-[var(--cf-faint)] max-md:text-base"
      />

      <div className="mt-2 flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">{tools}</div>
        <div className="flex shrink-0 items-center gap-2">
          {hint}
          {/*
           * Cancel / Send 必须互斥：库的 ActionButton 在不可用时只是 disabled，
           * 不会卸掉 DOM；Cancel 又没写 disabled 样式，就会一直并排显示两颗黑钮。
           */}
          <AuiIf condition={(s) => s.thread.isRunning}>
            <ComposerPrimitive.Cancel asChild>
              <button
                type="button"
                className="flex size-7 cursor-pointer items-center justify-center rounded-full bg-[var(--cf-accent)] text-white shadow-[0_4px_10px_-4px_rgba(59,91,217,.7)] transition-all hover:brightness-110"
                aria-label="停止生成"
                title="停止生成"
              >
                <Square size={10} className="fill-white" />
              </button>
            </ComposerPrimitive.Cancel>
          </AuiIf>
          <AuiIf condition={(s) => !s.thread.isRunning}>
            <ComposerPrimitive.Send asChild>
              <button
                type="button"
                className="flex size-7 cursor-pointer items-center justify-center rounded-full bg-[var(--cf-accent)] text-white shadow-[0_4px_10px_-4px_rgba(59,91,217,.7)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:bg-[var(--cf-wash)] disabled:text-[var(--cf-faint)] disabled:shadow-none"
                aria-label="发送"
                title="发送"
              >
                <ArrowUp size={14} />
              </button>
            </ComposerPrimitive.Send>
          </AuiIf>
        </div>
      </div>
    </ComposerPrimitive.Root>
  )
}

/* ============================ 输入台里的文字微按钮 ============================ */

/**
 * 统一胶囊/微按钮：支持 forwardRef，可直接作为 Radix PopoverTrigger 的 asChild 子元素。
 */
export interface ComposerTextButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean
}

export const ComposerTextButton = forwardRef<
  HTMLButtonElement,
  ComposerTextButtonProps
>(({ active, onClick, title, children, className, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    onClick={onClick}
    title={title}
    aria-pressed={onClick ? Boolean(active) : undefined}
    className={cn(
      'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors',
      // 激活态用靛蓝浅底 + 靛蓝字，和输入台其他胶囊（模型 / 引用）同一套选中语言，不再用炭黑实心块
      active
        ? 'bg-[var(--cf-accent-wash)] font-semibold text-[var(--cf-accent)]'
        : 'font-medium text-[var(--cf-muted)] hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)]',
      className,
    )}
    {...rest}
  >
    {children}
  </button>
))
ComposerTextButton.displayName = 'ComposerTextButton'

/** 输入台里「已引用的文档」小标签（可移除） */
export const ComposerRefPill: FC<{ label: string; onRemove: () => void }> = ({ label, onRemove }) => (
  <span className="inline-flex max-w-[200px] items-center gap-1 rounded-full bg-[var(--cf-accent-wash)] py-0.5 pr-0.5 pl-2 text-[11px] text-[var(--cf-ink-2)]">
    <FileText size={10} className="shrink-0 text-[var(--cf-accent)]" />
    <span className="truncate">{label}</span>
    <button
      type="button"
      onClick={onRemove}
      className="flex size-4 cursor-pointer items-center justify-center rounded-full text-[var(--cf-muted)] transition-colors hover:bg-white/70 hover:text-[var(--cf-ink)]"
      aria-label={`移除引用 ${label}`}
    >
      <X size={10} />
    </button>
  </span>
)

/** 未配置渠道时的轻提示（不抢眼，但看得见） */
export const ComposerNotice: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] text-[var(--cf-muted)]">
    <AlertCircle size={12} className="shrink-0 text-[var(--cf-ochre)]" />
    {children}
  </div>
)
