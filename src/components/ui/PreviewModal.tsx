import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Braces,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  Copy,
  FileText,
  ListTree,
  ScanEye,
  Search,
  WrapText,
  X,
} from 'lucide-react'
import { AppDialog } from './AppDialog'
import { Button } from './shadcn/button'
import SpringSegmented from './SpringSegmented'
import JsonTreeView, {
  countNestedJsonStrings,
  type JsonTreeExpandSignal,
} from './JsonTreeView'
import { iconButtonClass } from './ToolKit'
import { copyText } from '../../utils/clipboard'
import { useToast } from './Toast'
import { cn } from '../../lib/utils'

/**
 * 一键预览弹窗：把工具里任意「输入 / 解析结果 / 输出 / 日志」放进大屏双层托盘里查看全文。
 *
 * 设计演进：
 * - 统一迁入 AppDialog 双层同心托盘（26px / 19px / tray-footer），去掉旧版 Notion 暖灰硬边；
 * - 自动检测 JSON 对象 / 数组：命中时默认以树形视图呈现，顶栏支持「树形 / 源码」一键切换，
 *   并提供搜索高亮、全部展开 / 折叠、行号源码、自动换行等查看能力。
 */
export interface PreviewModalState {
  /** 面板标题，如「处理结果」 */
  title: string
  /** 预览正文 */
  content: string
  /** 出处说明（如来源工具名），显示在副标题区域，可不传 */
  source?: string
  /** 初始视图模式；不传时若是合法 JSON 对象/数组默认进入树形视图 */
  defaultMode?: 'tree' | 'text'
}

/** 仅将 JSON 对象或数组识别为可树形展开的结构，避免把纯数字/布尔字符串误当成 JSON 树 */
function tryParseJsonContainer(raw: string): { ok: true; data: unknown; summary: string } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }
  const first = trimmed[0]
  if (first !== '{' && first !== '[') return { ok: false }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (parsed !== null && typeof parsed === 'object') {
      const summary = Array.isArray(parsed)
        ? `JSON 数组 · ${parsed.length} 项`
        : `JSON 对象 · ${Object.keys(parsed as Record<string, unknown>).length} 个顶层键`
      return { ok: true, data: parsed, summary }
    }
  } catch {
    // 非合法 JSON，退回纯文本预览
  }
  return { ok: false }
}

/** 源码视图的高亮行渲染 */
function HighlightLine({ line, query }: { line: string; query: string }) {
  if (!query) return <>{line || ' '}</>
  const lower = line.toLowerCase()
  const qLower = query.toLowerCase()
  const parts: React.ReactNode[] = []
  let cursor = 0
  let idx = lower.indexOf(qLower, cursor)
  let keyIdx = 0
  while (idx !== -1) {
    if (idx > cursor) parts.push(line.slice(cursor, idx))
    parts.push(
      <mark
        key={keyIdx++}
        className="rounded-[4px] bg-ochre-wash px-0.5 text-ochre font-semibold"
      >
        {line.slice(idx, idx + query.length)}
      </mark>,
    )
    cursor = idx + query.length
    idx = lower.indexOf(qLower, cursor)
  }
  if (cursor < line.length) parts.push(line.slice(cursor))
  return <>{parts.length > 0 ? parts : ' '}</>
}

export const PreviewModal = React.memo(function PreviewModal({
  state,
  onClose,
}: {
  state: PreviewModalState | null
  onClose: () => void
}) {
  /*
   * Radix 退出动画期间会继续渲染 content，但彼时 state 已经是 null ——
   * 用 ref 捏住最后一次非空内容，退出动画播的是原内容而不是空白。
   */
  const last = useRef<PreviewModalState | null>(state)
  if (state) last.current = state
  const shown = state ?? last.current

  const open = state != null
  const text = shown?.content ?? ''

  const jsonInfo = useMemo(() => tryParseJsonContainer(text), [text])
  const isJson = jsonInfo.ok

  const [viewMode, setViewMode] = useState<'tree' | 'text'>('tree')
  const [searchQuery, setSearchQuery] = useState('')
  const [wrapLines, setWrapLines] = useState(true)
  const [parseNestedJson, setParseNestedJson] = useState(true)
  const [expandSignal, setExpandSignal] = useState<JsonTreeExpandSignal | undefined>(undefined)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const { showToast } = useToast()

  const nestedJsonCount = useMemo(
    () => (jsonInfo.ok ? countNestedJsonStrings(jsonInfo.data) : 0),
    [jsonInfo],
  )

  // 关闭时同步清掉折叠指令，避免下一次打开弹窗首帧把旧指令透传给新挂载的 JsonTreeView
  const handleClose = useCallback(() => {
    setExpandSignal(undefined)
    onClose()
  }, [onClose])

  // 每次重新打开弹窗时重置搜索词、折叠信号、内嵌解析开关与默认视图模式
  useEffect(() => {
    if (!open || !state) return
    const parsed = tryParseJsonContainer(state.content)
    setViewMode(state.defaultMode ?? (parsed.ok ? 'tree' : 'text'))
    setSearchQuery('')
    setParseNestedJson(true)
    setExpandSignal(undefined)
  }, [open, state])

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    },
    [],
  )

  const lines = useMemo(() => (text ? text.split('\n') : []), [text])
  const lineCount = lines.length
  const charCount = text.length

  const matchCount = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q || !text) return 0
    const lower = text.toLowerCase()
    let count = 0
    let idx = lower.indexOf(q)
    while (idx !== -1) {
      count += 1
      idx = lower.indexOf(q, idx + q.length)
    }
    return count
  }, [text, searchQuery])

  const handleCopy = useCallback(async () => {
    if (!text) return
    const ok = await copyText(text)
    if (!ok) {
      showToast('复制失败', 'error')
      return
    }
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    setCopied(true)
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false)
      copyTimerRef.current = null
    }, 1300)
  }, [text, showToast])

  const triggerExpand = useCallback((expanded: boolean) => {
    setExpandSignal((prev) => ({ expanded, version: (prev?.version ?? 0) + 1 }))
  }, [])

  if (!shown) return null

  const subtitleParts: string[] = []
  if (shown.source) subtitleParts.push(shown.source)
  if (jsonInfo.ok) {
    subtitleParts.push(jsonInfo.summary)
  } else {
    subtitleParts.push('全文预览')
  }

  const activeMode = isJson ? viewMode : 'text'

  return (
    <AppDialog
      open={open}
      onClose={handleClose}
      dialogName="preview"
      width={920}
      height={760}
      title={shown.title || '内容预览'}
      subtitle={subtitleParts.join(' · ')}
      titleIcon={
        <div
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]',
            isJson ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-2',
          )}
        >
          {isJson ? <Braces size={16} /> : <FileText size={16} />}
        </div>
      }
      headerExtra={
        isJson ? (
          <SpringSegmented
            size="sm"
            value={activeMode}
            onChange={setViewMode}
            options={[
              { value: 'tree', label: '树形', icon: ListTree },
              { value: 'text', label: '源码', icon: Code2 },
            ]}
          />
        ) : undefined
      }
      headerClassName="!h-[56px] !px-5"
      bodyClassName="!overflow-hidden"
      footerStatus={
        <span className="inline-flex items-center gap-2 tabular-nums">
          <span>
            {lineCount.toLocaleString()} 行 · {charCount.toLocaleString()} 字符
          </span>
          {searchQuery.trim() && (
            <span className="rounded-full bg-ochre-wash px-2 py-0.5 text-[11px] font-medium text-ochre">
              匹配 {matchCount} 处
            </span>
          )}
        </span>
      }
      footerActions={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy()}
            disabled={charCount === 0}
            className={cn(
              copied && 'border-jade/30 bg-jade-wash text-jade hover:bg-jade-wash hover:text-jade',
            )}
          >
            {copied ? <Check size={14} strokeWidth={2.4} /> : <Copy size={14} />}
            <span>{copied ? '已复制' : '复制全文'}</span>
          </Button>
          <Button type="button" variant="default" size="sm" onClick={handleClose}>
            关闭
          </Button>
        </>
      }
    >
      {/* 辅助工具条：搜索过滤 + 树形展开折叠 / 源码自动换行 */}
      {charCount > 0 && (
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line-soft bg-wash/50 px-4">
          <div className="relative flex min-w-0 flex-1 max-w-xs items-center">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 text-faint"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={activeMode === 'tree' ? '搜索键名或值...' : '在文本中查找...'}
              className="h-7 w-full rounded-[8px] border border-line bg-sheet pl-7 pr-7 text-xs text-ink placeholder:text-faint transition-colors focus:border-cobalt focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索"
                className="absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-faint hover:bg-wash hover:text-ink cursor-pointer"
              >
                <X size={11} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {activeMode === 'tree' ? (
              <>
                {nestedJsonCount > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setParseNestedJson((prev) => !prev)}
                    className={cn(
                      parseNestedJson &&
                        'bg-cobalt-wash text-cobalt hover:bg-cobalt-wash hover:text-cobalt',
                    )}
                  >
                    <Braces size={13} />
                    <span>
                      {parseNestedJson ? '还原内嵌 JSON' : `解析内嵌 JSON (${nestedJsonCount})`}
                    </span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => triggerExpand(true)}
                >
                  <ChevronsUpDown size={13} />
                  <span>全部展开</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => triggerExpand(false)}
                >
                  <ChevronsDownUp size={13} />
                  <span>全部折叠</span>
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setWrapLines((prev) => !prev)}
                className={cn(wrapLines && 'bg-cobalt-wash text-cobalt hover:bg-cobalt-wash hover:text-cobalt')}
              >
                <WrapText size={13} />
                <span>自动换行</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 主内容区：树形视图或带行号的源码视图 */}
      <div className="flex-1 min-h-0 overflow-auto bg-sheet select-text">
        {charCount === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-faint">
            这里没有内容
          </div>
        ) : activeMode === 'tree' && jsonInfo.ok ? (
          <div className="p-4">
            <JsonTreeView
              data={jsonInfo.data}
              searchQuery={searchQuery}
              expandSignal={expandSignal}
              parseNestedJson={parseNestedJson}
            />
          </div>
        ) : (
          <div className="py-3 font-mono text-[12.5px] leading-[1.65]">
            {lines.map((line, i) => (
              <div
                key={i}
                className="flex hover:bg-wash/55 transition-colors"
              >
                <span className="w-12 shrink-0 select-none border-r border-line-soft pr-3 text-right text-[11px] tabular-nums text-faint/70">
                  {i + 1}
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 pl-3.5 pr-4 text-ink',
                    wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre',
                  )}
                >
                  <HighlightLine line={line} query={searchQuery} />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppDialog>
  )
})

/**
 * 自带弹窗的预览按钮 —— 集成一行搞定。
 *
 * 弹窗状态收在按钮自己体内：调用方不用接 state / 不用渲染 modal，
 * 往卡片头部设计的 actions 槽里并排放一个 <PreviewButton …> 即可。
 * content 传函数可延迟取值（与 CopyButton 的 value 同一个思路，
 * 渲染期不用为了这个按钮拼一遍大字符串）。
 */
export const PreviewButton = React.memo(function PreviewButton({
  title,
  content,
  source,
  defaultMode,
  disabled = false,
  className = '',
}: {
  title: string
  /** 预览正文或取值函数（点击时才读，拿到的是当下最新值） */
  content: string | (() => string)
  /** 标题旁的出处说明（选填） */
  source?: string
  /** 初始视图模式（选填；合法 JSON 默认进入树形视图） */
  defaultMode?: 'tree' | 'text'
  disabled?: boolean
  className?: string
}) {
  const [state, setState] = useState<PreviewModalState | null>(null)

  const handleOpen = useCallback(() => {
    const text = typeof content === 'function' ? content() : content
    setState({ title, content: text, source, defaultMode })
  }, [content, title, source, defaultMode])

  return (
    <>
      <button
        type="button"
        title="一键预览全文"
        aria-label="一键预览全文"
        onClick={handleOpen}
        disabled={disabled}
        className={`${iconButtonClass('neutral')} cursor-pointer ${className}`}
      >
        <ScanEye size={15} />
      </button>
      <PreviewModal state={state} onClose={() => setState(null)} />
    </>
  )
})
