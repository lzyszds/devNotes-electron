import { useEffect, useRef, useState, type ReactNode } from "react"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./shadcn/alert-dialog"

/*
 * 全站标准「表单弹窗」：和 ConfirmDialog 共用同一套 AlertDialog 外壳
 * （400px 级宽度、10px 圆角、#E6E6E3 细边、白底、居中缩放出现、Esc / 点遮罩关闭），
 * 区别只是正文放任意表单控件、底部按钮由调用方给。
 *
 * 以前各页面自己拿 shadcn Dialog 拼外壳：16px 圆角、灰底标题条、自带一个关闭按钮、
 * 内边距各不相同 —— 同一个应用里弹窗长出四五种样子。需要「表单 + 按钮」的浮层
 * 统一走这里，页面只写内容。
 */

export interface FormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  /** 标题左侧的小图标 */
  icon?: ReactNode
  /** 正文 */
  children?: ReactNode
  /** 底部按钮区，右对齐；不传则不渲染按钮条 */
  footer?: ReactNode
  /** 打开后焦点落在哪个控件上 */
  initialFocusRef?: React.RefObject<HTMLElement | null>
  /** 关闭按钮文案；传 false 表示只有底部按钮能关（长表单用） */
  cancelText?: string | false
}

export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  icon,
  children,
  footer,
  initialFocusRef,
  cancelText = "关闭",
}: FormDialogProps) {
  /*
   * 退出动画期间 Radix 会继续渲染 content，而这时父组件通常已经把内容清空了 ——
   * 用快照保住最近一次的内容，关闭过程播的是原内容而不是空白框。
   */
  const last = useRef({ title, description, icon, children, footer })
  if (open) last.current = { title, description, icon, children, footer }
  const view = open ? { title, description, icon, children, footer } : last.current

  // 从未打开过就不渲染；打开过一次后节点常驻，Radix 才有完整的打开/退出动画
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) setMounted(true)
  }, [open])
  if (!mounted) return null

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {/* 底部有「关闭」按钮，不再额外挂右上角 ×，和 ConfirmDialog 保持一致 */}
      <AlertDialogContent
        className="tray-outer max-h-[min(660px,calc(100vh-4rem))] gap-0 overflow-y-auto"
        style={{ maxWidth: 484, width: "calc(100vw - 2rem)" }}
        onOpenAutoFocus={(event) => {
          if (!initialFocusRef?.current) return
          event.preventDefault()
          initialFocusRef.current.focus()
        }}
      >
        <div className="tray-inner">
          <AlertDialogHeader className="space-y-1">
            <div className="flex items-center gap-2">
              {view.icon}
              <AlertDialogTitle className="text-[14px] font-bold tracking-tight text-notion-ink">
                {view.title}
              </AlertDialogTitle>
            </div>
            {view.description && (
              <AlertDialogDescription className="text-[11.5px] leading-relaxed text-notion-muted">
                {view.description}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>

          {view.children}
        </div>

        {view.footer || cancelText !== false ? (
          <AlertDialogFooter className="tray-footer pt-2.5">
            {cancelText !== false && (
              <AlertDialogCancel
                onClick={() => onOpenChange(false)}
                className="mt-0 h-8 rounded-xl border-line bg-white/80 px-3.5 text-[12px] font-semibold text-ink-muted hover:bg-white hover:text-ink dark:bg-white/10 dark:hover:bg-white/15"
              >
                {cancelText}
              </AlertDialogCancel>
            )}
            {view.footer}
          </AlertDialogFooter>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}

export default FormDialog
