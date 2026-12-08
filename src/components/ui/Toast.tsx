import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { AlertCircle, Check, CheckCircle2, ChevronUp, Copy, X } from "lucide-react"
import { toast } from "sonner"
import { Toaster } from "./sonner"
import { copyText } from "../../utils/clipboard"

export type ToastTone = "default" | "error"

export interface ToastDetail {
  title: string
  detail: string
}

/*
 * 全站统一的顶部居中灵动岛胶囊 Toast：
 * 1) 平时是紧凑的圆角胶囊，只显示简短的一行摘要，避免大块弹窗遮挡正文；
 * 2) 当包含多行日志、超过摘要长度，或实际渲染被截断时，右侧自动出现「详情」胶囊按钮，
 *    点击后像 iOS 灵动岛一样原地横向略微加宽并向下弹性展开完整内容；
 * 3) 展开查看详情期间自动暂停倒计时，避免看到一半突然消失。
 */

// 按视觉列宽估算（全角/中文算 2，半角算 1），38 列 ≈ 19 个汉字，保持胶囊小巧利落
const MAX_VISUAL_COLS = 38
const DEFAULT_DURATION_MS = 3800
const DETAIL_DURATION_MS = 4800

/**
 * 剥掉 ANSI 颜色码，保留正文。
 * sing-box 的日志是 `\x1b[31mFATAL\x1b[0m`；但经过 IPC / 日志拼接后有时只剩
 * `[31m` 这种不带 ESC 的残片，两种都清掉，否则用户看到的就是一串 `[31m`。
 */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/\[\d{1,2}(?:;\d{1,2})*m/g, "")
}

/** Electron 的 IPC 错误会带 `Error invoking remote method 'xxx': Error: ` 前缀，对用户没有意义 */
function unwrapIpcError(text: string): string {
  return text.replace(/^Error invoking remote method '[^']*':\s*/i, "").replace(/^Error:\s*/i, "")
}

/** 估算字符串视觉宽度：非 ASCII 字符按 2 列算 */
function visualLength(text: string): number {
  let cols = 0
  for (const ch of text) {
    cols += ch.charCodeAt(0) > 0x7f ? 2 : 1
  }
  return cols
}

/** 按视觉宽度截断并追加省略号 */
function sliceByVisualCols(text: string, maxCols: number): string {
  let cols = 0
  let out = ""
  for (const ch of text) {
    const w = ch.charCodeAt(0) > 0x7f ? 2 : 1
    if (cols + w > maxCols - 1) return `${out}…`
    out += ch
    cols += w
  }
  return out
}

/** 错误原文 → 详情区按原格式（含换行）显示的正文 */
export function formatErrorDetail(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : String(error)
  return stripAnsi(unwrapIpcError(raw)).trim()
}

/** 单行摘要：压掉换行与多余空白，超长按视觉列宽截断 */
export function summarizeError(text: string): string {
  const flat = stripAnsi(unwrapIpcError(text)).replace(/\s+/g, " ").trim()
  if (visualLength(flat) <= MAX_VISUAL_COLS) return flat
  return sliceByVisualCols(flat, MAX_VISUAL_COLS)
}

interface IslandToastProps {
  toastId: string | number
  title: string
  rawText: string
  hasExplicitDetail: boolean
  tone: ToastTone
  defaultExpanded?: boolean
  onToggleExpand: (expanded: boolean) => void
}

function IslandToast({
  toastId,
  title,
  rawText,
  hasExplicitDetail,
  tone,
  defaultExpanded = false,
  onToggleExpand,
}: IslandToastProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [copied, setCopied] = useState(false)
  const [isOverflowing, setIsOverflowing] = useState(false)
  const titleRef = useRef<HTMLSpanElement | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  const hasDetail = hasExplicitDetail || isOverflowing
  const isError = tone === "error"

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  // 若窄屏或特殊字体下 CSS truncate 仍然发生了溢出，自动补出「详情」入口
  useLayoutEffect(() => {
    const el = titleRef.current
    if (!el) return
    const check = () => {
      setIsOverflowing(el.scrollWidth > el.clientWidth + 1)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [title])

  const toggleExpand = () => {
    const next = !expanded
    setExpanded(next)
    onToggleExpand(next)
  }

  const handleCopy = async () => {
    const ok = await copyText(rawText)
    if (!ok) return
    setCopied(true)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div
      role="status"
      aria-live={isError ? "assertive" : "polite"}
      className={[
        "island-toast no-drag pointer-events-auto mx-auto overflow-hidden",
        "border border-white/10 bg-[#191918] text-[#fbfbfa] dark:bg-[#222220]",
        "ring-1 ring-inset ring-white/[0.06]",
        "shadow-[0_6px_18px_-4px_rgba(25,25,24,0.32),0_2px_6px_rgba(25,25,24,0.12)]",
        "transition-[width,max-width,border-radius,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        expanded
          ? "w-[min(460px,calc(100vw-32px))] rounded-[18px]"
          : "w-fit min-w-[180px] max-w-[min(400px,calc(100vw-32px))] rounded-[20px]",
      ].join(" ")}
    >
      {/* 灵动岛向上展开区：放在胶囊主行上方，grid-rows 过渡让高度从底边向上平滑撑开 */}
      {hasDetail && (
        <div
          className={[
            "grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
            expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          ].join(" ")}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="border-b border-white/10 px-3 pb-2 pt-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium tracking-wide text-[#9a9996]">
                  {isError ? "错误详情" : "通知详情"}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex h-5 items-center gap-1 rounded-full bg-white/10 px-2 text-[10.5px] font-medium text-[#e6e6e3] transition-colors hover:bg-white/20 hover:text-[#fbfbfa]"
                >
                  {copied ? (
                    <>
                      <Check className="h-2.5 w-2.5 text-[#4ade80]" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-2.5 w-2.5" />
                      <span>复制</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="island-toast-detail max-h-[200px] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-black/25 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-[#e6e6e3]">
                {rawText}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* 胶囊主行：状态图标 + 简写提醒 + 右侧详情/关闭 */}
      <div className="flex min-h-[32px] items-center gap-2 py-1 pl-1.5 pr-1.5">
        <span
          className={[
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-full",
            isError ? "bg-[#f87171]/15 text-[#f87171]" : "bg-[#4ade80]/15 text-[#4ade80]",
          ].join(" ")}
          aria-hidden="true"
        >
          {isError ? <AlertCircle className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
        </span>

        <span
          ref={titleRef}
          className="min-w-0 flex-1 truncate text-[12px] font-medium leading-tight text-[#fbfbfa]"
        >
          {title}
        </span>

        <div className="flex shrink-0 items-center gap-1">
          {hasDetail && (
            <button
              type="button"
              onClick={toggleExpand}
              aria-expanded={expanded}
              className="inline-flex h-5 items-center gap-0.5 rounded-full bg-white/14 px-2 text-[11px] font-medium text-[#fbfbfa] transition-colors hover:bg-white/22 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
            >
              <span>{expanded ? "收起" : "详情"}</span>
              <ChevronUp
                className={[
                  "h-2.5 w-2.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  expanded ? "rotate-180" : "",
                ].join(" ")}
              />
            </button>
          )}

          <button
            type="button"
            onClick={() => toast.dismiss(toastId)}
            aria-label="关闭通知"
            className="flex h-5 w-5 items-center justify-center rounded-full text-[#9a9996] transition-colors hover:bg-white/12 hover:text-[#fbfbfa] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  )
}

function presentIslandToast({
  title,
  rawText,
  hasExplicitDetail,
  tone,
  defaultExpanded = false,
}: {
  title: string
  rawText: string
  hasExplicitDetail: boolean
  tone: ToastTone
  defaultExpanded?: boolean
}) {
  const baseDuration = hasExplicitDetail ? DETAIL_DURATION_MS : DEFAULT_DURATION_MS
  let toastRef: string | number = ""

  const render = (id: string | number, expandedState = defaultExpanded) => (
    <IslandToast
      toastId={id}
      title={title}
      rawText={rawText}
      hasExplicitDetail={hasExplicitDetail}
      tone={tone}
      defaultExpanded={expandedState}
      onToggleExpand={(nextExpanded) => {
        // 展开看详情时锁住倒计时，收起后恢复定时关闭
        toast.custom((currentId) => render(currentId, nextExpanded), {
          id: toastRef,
          duration: nextExpanded ? Infinity : baseDuration,
        })
      }}
    />
  )

  toastRef = toast.custom((id) => render(id, defaultExpanded), {
    duration: defaultExpanded ? Infinity : baseDuration,
  })
  return toastRef
}

/** 命令式弹出已展开的灵动岛详情：`showToastDetail({ title, detail })` */
export function showToastDetail(payload: ToastDetail) {
  const rawText = stripAnsi(payload.detail).trim() || payload.title
  const title = summarizeError(payload.title || rawText || "详情")
  presentIslandToast({
    title,
    rawText,
    hasExplicitDetail: true,
    tone: "default",
    defaultExpanded: true,
  })
}

/**
 * 统一展示灵动岛 Toast：
 * 内容较短时直接显示单行简写；包含换行或视觉列宽超过阈值时，自动把原文收进右侧「详情」按钮。
 */
function showExpandable(text: string, tone: ToastTone): boolean {
  const rawText = stripAnsi(unwrapIpcError(text)).trim()
  if (!rawText) return false
  const title = summarizeError(rawText)
  const worthExpanding = rawText.includes("\n") || visualLength(rawText) > MAX_VISUAL_COLS

  presentIslandToast({
    title,
    rawText,
    hasExplicitDetail: worthExpanding,
    tone,
  })
  return worthExpanding
}

function showToast(text: string, tone: ToastTone = "default") {
  if (!text) return
  showExpandable(text, tone)
}

/** 错误 toast 专用：自动剥掉 IPC 前缀 / ANSI 颜色码，取单行摘要，完整原文进灵动岛详情 */
function showErrorToast(error: unknown) {
  const detail = formatErrorDetail(error)
  if (!detail) return
  showExpandable(detail, "error")
}

const api = { showToast, showErrorToast, showDetail: showToastDetail }
export function useToast() {
  return api
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
    </>
  )
}
