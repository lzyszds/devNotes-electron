import { useCallback, useEffect, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Toaster } from "./sonner"
import { copyText } from "../../utils/clipboard"

export type ToastTone = "default" | "error"

export interface ToastDetail {
  title: string
  detail: string
}

/*
 * 全站统一的 toast 只负责「一行话 + 去哪看细节」：
 * 主进程会把整段 sing-box / 网络栈日志塞进 message（动辄上百字、带 ANSI 颜色码），
 * 直接丢进 toast 会撑成一大块彩色豆腐，把旁边的内容全挡住。
 * 所以这里约定：toast 文案永远单行截断；完整内容走「查看详情」弹窗（见 ToastDetailHost）。
 */

const MAX_TITLE = 60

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

/** 错误原文 → 弹窗里按原格式（含换行）显示的正文 */
export function formatErrorDetail(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : String(error)
  return stripAnsi(unwrapIpcError(raw)).trim()
}

/** 单行摘要：压掉换行与多余空白，超长截断，保留开头最有信息量的部分 */
export function summarizeError(text: string): string {
  const flat = stripAnsi(unwrapIpcError(text)).replace(/\s+/g, " ").trim()
  if (flat.length <= MAX_TITLE) return flat
  return `${flat.slice(0, MAX_TITLE - 1)}…`
}

let detailListener: ((payload: ToastDetail | null) => void) | null = null

/** 命令式打开详情弹窗：`showToastDetail({ title, detail })` */
export function showToastDetail(payload: ToastDetail) {
  detailListener?.(payload)
}

/*
 * 有完整原文可看时，标题本身就是入口（整行可点，悬浮加下划线），
 * 不再塞一个「详情」按钮 —— 那会把单行标题再挤短一截。
 */
function expandableTitle(title: string, detail: string): ReactNode {
  return (
    <span
      role="button"
      tabIndex={0}
      title="查看完整错误"
      onClick={(event) => {
        event.stopPropagation()
        showToastDetail({ title, detail })
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        event.stopPropagation()
        showToastDetail({ title, detail })
      }}
      className="cursor-pointer decoration-current/40 underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {title}
    </span>
  )
}

/**
 * 需要看原文的 toast（错误、日志类多行文本）：单行摘要作为入口，点开看完整原文。
 * 返回 false 表示内容没什么可展开的，调用方可以退回普通 toast。
 */
function showExpandable(text: string, tone: ToastTone): boolean {
  const detail = stripAnsi(text).trim()
  if (!detail) return false
  const title = summarizeError(detail)
  const worthExpanding = detail.includes("\n") || detail.length > title.length - 1
  if (!worthExpanding) {
    if (tone === "error") toast.error(title)
    else toast(title)
    return false
  }
  const message = expandableTitle(title, detail)
  if (tone === "error") toast.error(message)
  else toast(message)
  return true
}

// 仅适配历史调用签名（toast 文案 + tone），布局、动画和堆叠完全由官方 Sonner 处理。
function showToast(text: string, tone: ToastTone = "default") {
  if (!text) return
  showExpandable(text, tone)
}

/** 错误 toast 专用：自动剥掉 IPC 前缀 / ANSI 颜色码，取单行摘要，完整原文进弹窗 */
function showErrorToast(error: unknown) {
  const detail = formatErrorDetail(error)
  if (!detail) return
  showExpandable(detail, "error")
}

const api = { showToast, showErrorToast, showDetail: showToastDetail }
export function useToast() { return api }

/**
 * 兜底：任意长度的 toast（含框架内部调用 sonner 的地方）都压成一行，
 * 超长 / 多行时自动补「详情」入口，不用逐个调用点去改。
 */
const rawToast = toast as unknown as ((...args: unknown[]) => unknown) & Record<string, unknown>
const wrappedToast = ((message: unknown, data?: unknown) => {
  if (typeof message === "string" && (message.length > MAX_TITLE || message.includes("\n"))) {
    const detail = stripAnsi(message).trim()
    const title = summarizeError(detail)
    return rawToast(expandableTitle(title, detail), data)
  }
  return rawToast(message, data)
}) as typeof toast

for (const [key, value] of Object.entries(rawToast)) {
  if (key === "call" || key === "apply" || key === "bind") continue
  ;(wrappedToast as unknown as Record<string, unknown>)[key] = value
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return <>{children}<Toaster customBody={<ToastDetailHost />} /></>
}

/*
 * 详情弹窗用原生 <dialog>：遮罩、焦点锁定、Esc、关闭后焦点回到触发按钮
 * 全由浏览器提供，不用再手写一套浮层。
 */
function ToastDetailHost() {
  const [payload, setPayload] = useState<ToastDetail | null>(null)

  useEffect(() => {
    detailListener = setPayload
    return () => {
      if (detailListener === setPayload) detailListener = null
    }
  }, [])

  const close = useCallback(() => setPayload(null), [])

  return (
    <dialog
      ref={(node) => {
        if (!node) return
        if (payload && !node.open) node.showModal()
        if (!payload && node.open) node.close()
      }}
      onClose={close}
      onCancel={close}
      aria-labelledby="toast-detail-title"
      onClick={(event) => {
        // 点到 dialog 自身 = 点在遮罩空白处
        if (event.target === event.currentTarget) close()
      }}
      className="toast-detail-dialog w-[min(640px,calc(100vw-2rem))] max-h-[min(560px,calc(100vh-4rem))] rounded-[14px] border border-notion-300 bg-white p-0 text-notion-ink shadow-[0_24px_60px_-16px_rgba(25,25,24,0.35)] backdrop:bg-[#191918]/30 backdrop:backdrop-blur-[2px]"
    >
      {payload && (
        <div className="flex max-h-[inherit] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-[#EDEDEA] bg-notion-50 px-4 py-3">
            <div className="min-w-0">
              <h3 id="toast-detail-title" className="text-[13px] font-semibold text-notion-ink">
                错误详情
              </h3>
              <p className="mt-0.5 break-words text-[11.5px] leading-snug text-[#5F5E5B]">
                {payload.title}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void copyText(payload.detail)}
                className="h-7 rounded-md px-2 text-[11px] font-medium text-[#5F5E5B] transition-colors hover:bg-notion-200 hover:text-notion-ink"
              >
                复制
              </button>
              <button
                type="button"
                onClick={close}
                className="h-7 rounded-md px-2 text-[11px] font-medium text-[#5F5E5B] transition-colors hover:bg-notion-200 hover:text-notion-ink"
              >
                关闭
              </button>
            </div>
          </div>
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-[11.5px] leading-relaxed text-[#2B2B29]">
            {payload.detail}
          </pre>
        </div>
      )}
    </dialog>
  )
}
