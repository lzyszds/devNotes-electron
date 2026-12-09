/*
 * 带内置粘贴钮的输入框 / 文本域（原「导入订阅」弹窗里的 12px 同心输入区）。
 *
 * 账号 Token、分享链接、配置片段这类东西，用户几乎总是先复制再粘过来。
 * 把「粘贴」放在输入框右端内侧，比让用户多走一次键盘 / 右键菜单短得多。
 * 以前这段 JSX 只活在 ImportDialog 里，展示页没有、别处想复用得整段抄。
 *
 * 样式（.tray-input-shell）在 ./paste-field.css。外壳是哑光的，聚焦时变白并浮一圈
 * 浅光；粘贴按钮与外壳之间留 1px 呼吸位，视觉上「嵌进去」而不是「贴上去」。
 */
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { ClipboardPaste } from 'lucide-react'
import { cn } from '@/lib/utils'
import './paste-field.css'

export interface PasteFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** 读屏名称；输入框没有可见 label */
  ariaLabel: string
  /** 按 Enter 提交（仅单行模式） */
  onSubmit?: () => void
  /** false 渲染多行文本域，粘贴钮贴右下角 */
  multiline?: boolean
  rows?: number
  mono?: boolean
  disabled?: boolean
  /** 文本域右下角的额外内容（字数统计等），与粘贴钮并排 */
  footer?: ReactNode
  className?: string
  inputRef?: Ref<HTMLInputElement>
  textareaRef?: Ref<HTMLTextAreaElement>
}

export default function PasteField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  onSubmit,
  multiline = false,
  rows = 5,
  mono = true,
  disabled = false,
  footer,
  className,
  inputRef,
  textareaRef,
}: PasteFieldProps) {
  const [justPasted, setJustPasted] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (!text) return
      onChange(text)
      setJustPasted(true)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setJustPasted(false), 1200)
    } catch {
      // 浏览器未授权剪贴板权限时静默忽略，不打断手动粘贴
    }
  }

  const textClass = cn(
    'min-w-0 bg-transparent text-[12px] leading-relaxed text-ink outline-none placeholder:text-faint',
    mono && 'font-mono',
  )

  const pasteButton = (
    <button
      type="button"
      onClick={() => void paste()}
      disabled={disabled}
      aria-label="粘贴剪贴板内容"
      className={cn(
        'flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-line bg-sheet px-2.5 text-[11px] font-semibold text-ink shadow-2xs transition hover:bg-wash active:scale-95 disabled:cursor-not-allowed disabled:opacity-50',
        multiline ? 'h-7' : 'h-8',
      )}
    >
      <ClipboardPaste size={multiline ? 11 : 12} />
      <span>{justPasted ? '已粘贴' : '粘贴'}</span>
    </button>
  )

  return (
    <div
      className={cn(
        'tray-input-shell',
        multiline ? 'relative p-1' : 'flex items-center p-1',
        disabled && 'opacity-60',
        className,
      )}
    >
      {multiline ? (
        <>
          <textarea
            ref={textareaRef}
            rows={rows}
            value={value}
            disabled={disabled}
            aria-label={ariaLabel}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            className={cn('w-full resize-none p-2.5', textClass)}
          />
          <div className="absolute right-2.5 bottom-2.5 flex items-center gap-2">
            {footer}
            {pasteButton}
          </div>
        </>
      ) : (
        <>
          <input
            ref={inputRef}
            type="text"
            value={value}
            disabled={disabled}
            aria-label={ariaLabel}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && onSubmit) {
                event.preventDefault()
                onSubmit()
              }
            }}
            placeholder={placeholder}
            className={cn('h-9 flex-1 px-2.5', textClass)}
          />
          {pasteButton}
        </>
      )}
    </div>
  )
}
