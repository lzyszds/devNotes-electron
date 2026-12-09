import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { copyText } from "../../utils/clipboard"

export type ToastTone = "default" | "error" | "success" | "warning" | "info"
export type RichToastType = "ok" | "err" | "warn" | "info"

export interface ToastDetail {
  title: string
  detail: string
}

export interface RichToastListItem {
  label: string
  desc: string
}

export interface RichToastAction {
  label: string
  onClick: (dismiss: () => void) => void
}

export interface RichToastOptions {
  type?: RichToastType
  title: string
  preview?: string
  detail?: string
  code?: string
  items?: RichToastListItem[]
  duration?: number
  action?: RichToastAction
  defaultExpanded?: boolean
}

/*
 * 1:1 还原 expandable-toast-v4 交互与视觉：
 * 1) 默认固定右下角（bottom-right），采用霜白毛玻璃（html.dark 时自动切换曜黑毛玻璃）；
 * 2) 关闭按钮外圈嵌入 60fps SVG 倒计时圆环，悬停、堆叠悬停或展开详情时暂停计时；
 * 3) 最多堆叠 4 条卡片，收起时错位缩放叠放，悬停或展开任意卡片时平滑推开让位；
 * 4) 展开区支持纯文本、等宽日志代码块与列表项，底部提供防误关锁提示、带烟花粒子的复制按钮与主动作按钮。
 */

// 按视觉列宽估算（全角/中文算 2，半角算 1），38 列 ≈ 19 个汉字，保持单行标题利落
const MAX_VISUAL_COLS = 38
const DEFAULT_DURATION_MS = 4800
const DETAIL_DURATION_MS = 6500
const ERROR_DURATION_MS = 7500
const MAX_VISIBLE_TOASTS = 4

const CLOSE_C = 2 * Math.PI * 10
const ICON_C = 2 * Math.PI * 13

const ICON_MAP: Record<RichToastType, { cls: string; ring: string; svg: ReactNode }> = {
  ok: {
    cls: "s-ok",
    ring: "#16a35e",
    svg: (
      <svg viewBox="0 0 24 24">
        <path d="M5 13l4 4L19 7" />
      </svg>
    ),
  },
  err: {
    cls: "s-err",
    ring: "#dc3545",
    svg: (
      <svg viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
    ),
  },
  warn: {
    cls: "s-warn",
    ring: "#d98218",
    svg: (
      <svg viewBox="0 0 24 24">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  },
  info: {
    cls: "s-info",
    ring: "#3b63e6",
    svg: (
      <svg viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <line x1="12" y1="16" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12.01" y2="8" />
      </svg>
    ),
  },
}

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

/** 错误原文 -> 详情区按原格式（含换行）显示的正文 */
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

function fireSparks(btn: HTMLElement | null) {
  if (!btn) return
  for (let i = 0; i < 6; i++) {
    const sp = document.createElement("span")
    sp.style.cssText =
      "position:absolute;left:50%;top:50%;width:4px;height:4px;border-radius:50%;background:#16a35e;pointer-events:none;"
    btn.appendChild(sp)
    const ang = ((Math.PI * 2) / 6) * i + Math.random() * 0.3
    const dist = 16 + Math.random() * 10
    const anim = sp.animate(
      [
        { transform: "translate(-50%,-50%) scale(1)", opacity: 1 },
        {
          transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(0)`,
          opacity: 0,
        },
      ],
      { duration: 420, easing: "cubic-bezier(0.16,1,0.3,1)" }
    )
    anim.onfinish = () => sp.remove()
  }
}

interface ToastEntry {
  id: number
  type: RichToastType
  title: string
  preview?: string
  detail?: string
  code?: string
  items?: RichToastListItem[]
  action?: RichToastAction
  duration: number
  expanded: boolean
  hovered: boolean
  leaving: boolean
  entered: boolean
  remain: number
  total: number
  last: number
  el: HTMLDivElement | null
}

let seq = 0
let stackHovered = false
let toasts: ToastEntry[] = []
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function layoutToasts() {
  const active = toasts.filter((t) => !t.leaving)
  const dir = -1 // bottom-right 向上堆叠
  const anyExpanded = active.some((t) => t.expanded)
  const spread = stackHovered || anyExpanded
  let offset = 0

  active.forEach((t, idx) => {
    const el = t.el
    if (!el || !t.entered) return
    el.style.zIndex = String(50 - idx)
    if (spread) {
      el.style.transform = `translate3d(0, ${dir * offset}px, 0) scale(1)`
      el.style.opacity = idx < MAX_VISIBLE_TOASTS ? "1" : "0"
      el.style.pointerEvents = idx < MAX_VISIBLE_TOASTS ? "auto" : "none"
      offset += el.offsetHeight + 10
    } else {
      const y = dir * idx * 10
      const scale = Math.max(0.84, 1 - idx * 0.055)
      el.style.transform = `translate3d(0, ${y}px, 0) scale(${scale})`
      el.style.opacity = idx < 3 ? String(1 - idx * 0.24) : "0"
      el.style.pointerEvents = idx === 0 ? "auto" : "none"
    }
  })
}

function dismissToast(id: number) {
  const target = toasts.find((t) => t.id === id)
  if (!target || target.leaving) return
  target.leaving = true
  if (target.el) {
    target.el.style.opacity = "0"
    target.el.style.transform = "translate3d(0, 18px, 0) scale(0.92)"
    target.el.style.pointerEvents = "none"
  }
  layoutToasts()
  window.setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }, 340)
}

function addToast(options: RichToastOptions): number {
  const id = ++seq
  const duration = options.duration ?? DEFAULT_DURATION_MS
  const entry: ToastEntry = {
    id,
    type: options.type ?? "info",
    title: options.title,
    preview: options.preview,
    detail: options.detail,
    code: options.code,
    items: options.items,
    action: options.action,
    duration,
    expanded: Boolean(options.defaultExpanded),
    hovered: false,
    leaving: false,
    entered: false,
    remain: duration,
    total: duration,
    last: performance.now(),
    el: null,
  }

  toasts = [entry, ...toasts]

  // 超出最大可见数时自动关闭最旧的活跃通知
  const active = toasts.filter((t) => !t.leaving)
  if (active.length > MAX_VISIBLE_TOASTS) {
    const oldest = active[active.length - 1]
    if (oldest) dismissToast(oldest.id)
  }

  emit()
  return id
}

function ToastItem({ entry }: { entry: ToastEntry }) {
  const [expanded, setExpanded] = useState(entry.expanded)
  const [copied, setCopied] = useState(false)
  const [isOverflowing, setIsOverflowing] = useState(false)

  const itemRef = useRef<HTMLDivElement | null>(null)
  const titleRef = useRef<HTMLSpanElement | null>(null)
  const clArcRef = useRef<SVGCircleElement | null>(null)
  const icArcRef = useRef<SVGCircleElement | null>(null)
  const washRef = useRef<HTMLDivElement | null>(null)
  const cpBtnRef = useRef<HTMLButtonElement | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  const hasExplicitDetail = Boolean(
    entry.detail || entry.code || (entry.items && entry.items.length > 0)
  )
  const hasDetail = hasExplicitDetail || isOverflowing
  const meta = ICON_MAP[entry.type] || ICON_MAP.info

  // 同步引用与入场帧动画
  useLayoutEffect(() => {
    const el = itemRef.current
    if (!el) return
    entry.el = el

    // 入场初始态（bottom-right 向上浮出）
    el.style.opacity = "0"
    el.style.transform = "translate3d(0, 24px, 0) scale(0.92)"

    const raf1 = requestAnimationFrame(() => {
      entry.entered = true
      layoutToasts()
    })

    const ro = new ResizeObserver(() => layoutToasts())
    ro.observe(el)

    return () => {
      cancelAnimationFrame(raf1)
      ro.disconnect()
      if (entry.el === el) entry.el = null
    }
  }, [entry])

  // 若窄屏或长标题触发 CSS truncate 溢出，自动补出「详情」入口
  useLayoutEffect(() => {
    const el = titleRef.current
    if (!el) return
    const check = () => {
      setIsOverflowing(el.scrollWidth > el.clientWidth + 1)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [entry.title])

  // 60fps 倒计时圆环与自动关闭驱动
  useEffect(() => {
    let rafId = 0
    entry.last = performance.now()

    const loop = (now: number) => {
      if (entry.leaving) return
      if (!(entry.hovered || entry.expanded || stackHovered)) {
        entry.remain -= now - entry.last
        const pct = Math.max(0, entry.remain / entry.total)
        if (clArcRef.current) {
          clArcRef.current.style.strokeDashoffset = (CLOSE_C * (1 - pct)).toFixed(2)
        }
        if (icArcRef.current) {
          icArcRef.current.style.strokeDashoffset = (ICON_C * (1 - pct)).toFixed(2)
        }
        if (washRef.current) {
          washRef.current.style.transform = `scaleX(${pct.toFixed(4)})`
        }
        if (entry.remain <= 0) {
          dismissToast(entry.id)
          return
        }
      }
      entry.last = now
      rafId = requestAnimationFrame(loop)
    }

    rafId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(rafId)
  }, [entry])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const toggleExpand = () => {
    if (!hasDetail) return
    const next = !expanded
    entry.expanded = next
    entry.last = performance.now()
    setExpanded(next)
    requestAnimationFrame(() => layoutToasts())
  }

  const copyRaw = [
    entry.title,
    entry.preview,
    entry.detail,
    entry.code,
    entry.items ? entry.items.map((i) => `${i.label}: ${i.desc}`).join("\n") : "",
  ]
    .filter(Boolean)
    .join("\n")

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const ok = await copyText(copyRaw)
    if (!ok) return
    setCopied(true)
    fireSparks(cpBtnRef.current)
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1300)
  }

  // 如果仅因 title 溢出触发 hasDetail 而没有显式 detail/code，展开后展示完整 title
  const fallbackDetail = !hasExplicitDetail && isOverflowing ? entry.title : ""

  return (
    <div
      ref={itemRef}
      role="status"
      aria-live={entry.type === "err" ? "assertive" : "polite"}
      data-type={entry.type}
      className={[
        "t-item",
        hasDetail ? "has-detail" : "",
        expanded ? "is-expanded" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onMouseEnter={() => {
        entry.hovered = true
      }}
      onMouseLeave={() => {
        entry.hovered = false
        entry.last = performance.now()
      }}
    >
      <div className="t-wash-bg" ref={washRef} />

      <div
        className="t-head"
        onClick={(e) => {
          if (!hasDetail) return
          if ((e.target as HTMLElement).closest("[data-close]")) return
          toggleExpand()
        }}
      >
        <div className="t-ic-wrap">
          <svg className="t-ic-ring" viewBox="0 0 30 30">
            <circle cx="15" cy="15" r="13" fill="none" stroke="var(--t-ring-track)" strokeWidth="1.8" />
            <circle
              ref={icArcRef}
              cx="15"
              cy="15"
              r="13"
              fill="none"
              stroke={meta.ring}
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeDasharray={ICON_C.toFixed(2)}
              strokeDashoffset="0"
            />
          </svg>
          <span className={`t-ic ${meta.cls}`}>{meta.svg}</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span ref={titleRef} className="truncate text-[12.5px] font-bold text-[var(--t-fg)]">
              {entry.title}
            </span>
            <div className="t-head-ctrls">
              {hasDetail && (
                <button
                  type="button"
                  className="t-exp-btn"
                  aria-expanded={expanded}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleExpand()
                  }}
                >
                  <span>{expanded ? "收起" : "详情"}</span>
                  <svg viewBox="0 0 24 24">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                data-close
                className="t-close"
                title="关闭"
                aria-label="关闭通知"
                onClick={(e) => {
                  e.stopPropagation()
                  dismissToast(entry.id)
                }}
              >
                <svg className="t-close-ring" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="10" fill="none" stroke="var(--t-ring-track)" strokeWidth="1.6" />
                  <circle
                    ref={clArcRef}
                    cx="12"
                    cy="12"
                    r="10"
                    fill="none"
                    stroke={meta.ring}
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeDasharray={CLOSE_C.toFixed(2)}
                    strokeDashoffset="0"
                  />
                </svg>
                <svg className="ic-x" viewBox="0 0 24 24">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </div>
          {entry.preview && <div className="t-preview">{entry.preview}</div>}
        </div>
      </div>

      {hasDetail && (
        <div className="t-body-grid">
          <div className="t-body-inner">
            <div className="t-body-content">
              {(entry.detail || fallbackDetail) && (
                <div className="t-detail-scroll">{entry.detail || fallbackDetail}</div>
              )}
              {entry.code && (
                <div className="t-detail-scroll">
                  <pre className="t-code">{entry.code}</pre>
                </div>
              )}
              {entry.items && entry.items.length > 0 && (
                <div className="t-detail-scroll flex flex-col gap-1.5">
                  {entry.items.map((it, i) => (
                    <div key={i} className="t-list-row">
                      <span className="truncate text-[11px] font-semibold text-[var(--t-fg)]">
                        {it.label}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--t-muted)]">
                        {it.desc}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="t-foot">
                <span className="t-lock">
                  <svg viewBox="0 0 24 24">
                    <rect x="6" y="4" width="4" height="16" rx="1" />
                    <rect x="14" y="4" width="4" height="16" rx="1" />
                  </svg>
                  <span>已暂停关闭</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    ref={cpBtnRef}
                    type="button"
                    className={`t-btn t-btn-sec ${copied ? "is-ok" : ""}`}
                    onClick={(e) => void handleCopy(e)}
                  >
                    <span className="t-btn-ic">
                      <svg className="ic-a" viewBox="0 0 24 24">
                        <rect x="9" y="9" width="13" height="13" rx="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                      <svg className="ic-b" viewBox="0 0 24 24">
                        <path d="M5 13l4 4L19 7" strokeWidth="2.6" />
                      </svg>
                    </span>
                    <span>{copied ? "已复制" : "复制全文"}</span>
                  </button>
                  {entry.action && (
                    <button
                      type="button"
                      className="t-btn t-btn-pri"
                      onClick={(e) => {
                        e.stopPropagation()
                        entry.action?.onClick(() => dismissToast(entry.id))
                      }}
                    >
                      <svg viewBox="0 0 24 24">
                        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                        <polyline points="21 3 21 9 15 9" />
                      </svg>
                      <span>{entry.action.label}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ToastViewport() {
  const [list, setList] = useState<ToastEntry[]>(() => toasts)

  useEffect(() => {
    const update = () => setList([...toasts])
    listeners.add(update)
    return () => {
      listeners.delete(update)
    }
  }, [])

  return (
    <div
      className="toast-viewport no-drag"
      data-pos="bottom-right"
      data-theme="light"
      data-radius="20"
      data-progress="close-ring"
      onMouseEnter={() => {
        stackHovered = true
        layoutToasts()
      }}
      onMouseLeave={() => {
        stackHovered = false
        const now = performance.now()
        toasts.forEach((t) => {
          t.last = now
        })
        layoutToasts()
      }}
    >
      {list.map((entry) => (
        <ToastItem key={entry.id} entry={entry} />
      ))}
    </div>
  )
}

function mapToneToType(tone: ToastTone): RichToastType {
  if (tone === "error") return "err"
  if (tone === "warning") return "warn"
  if (tone === "info") return "info"
  return "ok"
}

/** 命令式弹出已展开的详情：`showToastDetail({ title, detail })` */
export function showToastDetail(payload: ToastDetail) {
  const rawText = stripAnsi(payload.detail).trim() || payload.title
  const title = summarizeError(payload.title || rawText || "详情")
  addToast({
    type: "info",
    title,
    detail: rawText,
    duration: DETAIL_DURATION_MS,
    defaultExpanded: true,
  })
}

/** 展示富媒体可扩展 Toast（支持预览、代码块、列表与主操作按钮） */
export function showRichToast(options: RichToastOptions) {
  return addToast(options)
}

/**
 * 统一展示可扩展 Toast：
 * 内容较短时直接显示单行简写；包含换行或视觉列宽超过阈值时，自动收进「详情」并支持一键复制。
 */
function showExpandable(text: string, tone: ToastTone): boolean {
  const rawText = stripAnsi(unwrapIpcError(text)).trim()
  if (!rawText) return false
  const type = mapToneToType(tone)
  const title = summarizeError(rawText)
  const worthExpanding = rawText.includes("\n") || visualLength(rawText) > MAX_VISUAL_COLS

  if (!worthExpanding) {
    addToast({
      type,
      title,
      duration: DEFAULT_DURATION_MS,
    })
    return false
  }

  const flatPreview = rawText.replace(/\s+/g, " ").trim()
  const preview = flatPreview !== title ? flatPreview : undefined

  addToast({
    type,
    title,
    preview,
    detail: type === "err" ? undefined : rawText,
    code: type === "err" ? rawText : undefined,
    duration: type === "err" ? ERROR_DURATION_MS : DETAIL_DURATION_MS,
  })
  return true
}

function showToast(text: string, tone: ToastTone = "default") {
  if (!text) return
  showExpandable(text, tone)
}

/** 错误 toast 专用：自动剥掉 IPC 前缀 / ANSI 颜色码，取单行摘要，完整原文进等宽日志详情 */
function showErrorToast(error: unknown) {
  const detail = formatErrorDetail(error)
  if (!detail) return
  showExpandable(detail, "error")
}

const api = {
  showToast,
  showErrorToast,
  showDetail: showToastDetail,
  showRich: showRichToast,
}

export function useToast() {
  return api
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <ToastViewport />
    </>
  )
}
