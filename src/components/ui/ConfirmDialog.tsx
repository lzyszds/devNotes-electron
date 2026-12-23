import { useEffect, useState, type ReactNode } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./shadcn/alert-dialog"
import { buttonVariants } from "./shadcn/button"
import { cn } from "@/lib/utils"

/*
 * 全站统一确认弹窗（基于 shadcn AlertDialog）：
 * 彻底替代原生 window.confirm，提供声明式 <ConfirmDialog> 与命令式 confirmAction() 两种用法。
 */

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  confirmText?: string
  cancelText?: string
  danger?: boolean
  onConfirm: () => void
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmText = "确定",
  cancelText = "取消",
  danger = false,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="tray-outer gap-0 overflow-hidden">
        <div className="tray-inner min-w-0 w-full">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[14px] font-bold text-ink">{title}</AlertDialogTitle>
            {description && (
              <AlertDialogDescription className="break-words text-[12.5px] leading-relaxed text-ink-muted [overflow-wrap:anywhere]">{description}</AlertDialogDescription>
            )}
          </AlertDialogHeader>
        </div>
        <AlertDialogFooter className="tray-footer pt-2.5">
          {/* 破坏性操作默认把安全焦点放在「取消」按钮上，避免连按回车误删 */}
          <AlertDialogCancel autoFocus={danger} className="mt-0 h-8 rounded-xl border-line bg-white/80 px-3.5 text-[12px] font-semibold text-ink-muted hover:bg-white hover:text-ink dark:bg-white/10 dark:hover:bg-white/15">
            {cancelText}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className={cn(
              "h-8 rounded-xl px-4 text-[12px] font-semibold",
              danger
                ? buttonVariants({
                    variant: "destructive",
                    size: "sm",
                    className: "h-8 rounded-xl bg-rose-600 px-4 text-white border-rose-600 hover:bg-rose-700",
                  })
                : "bg-[#1C1C1C] text-white hover:bg-[#1C1C1C]/90 dark:bg-white dark:text-[#1C1C1C]",
            )}
          >
            {confirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export interface ConfirmActionOptions {
  title: string
  description?: string
  confirmText?: string
  cancelText?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

type PendingConfirm = ConfirmActionOptions & {
  resolve: (confirmed: boolean) => void
}

let listener: ((req: PendingConfirm | null) => void) | null = null

/**
 * 命令式确认弹窗：在异步回调/右键菜单里直接 `if (!(await confirmAction(...))) return`
 */
export function confirmAction(
  options: string | ConfirmActionOptions
): Promise<boolean> {
  const normalized: ConfirmActionOptions =
    typeof options === "string"
      ? { title: "操作确认", description: options, danger: true }
      : options

  return new Promise<boolean>((resolve) => {
    if (!listener) {
      resolve(false)
      return
    }
    listener({ ...normalized, resolve })
  })
}

export function ConfirmDialogHost() {
  const [pending, setPending] = useState<PendingConfirm | null>(null)

  useEffect(() => {
    listener = setPending
    return () => {
      if (listener === setPending) listener = null
    }
  }, [])

  if (!pending) return null

  const finish = (ok: boolean) => {
    const current = pending
    setPending(null)
    current.resolve(ok)
  }

  return (
    <AlertDialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) finish(false)
      }}
    >
      <AlertDialogContent className="tray-outer gap-0 overflow-hidden">
        <div className="tray-inner min-w-0 w-full">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[14px] font-bold text-ink">{pending.title}</AlertDialogTitle>
            {pending.description && (
              <AlertDialogDescription className="break-words text-[12.5px] leading-relaxed text-ink-muted [overflow-wrap:anywhere]">
                {pending.description}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
        </div>
        <AlertDialogFooter className="tray-footer pt-2.5">
          <AlertDialogCancel
            autoFocus={pending.danger ?? true}
            onClick={() => finish(false)}
            className="mt-0 h-8 rounded-xl border-line bg-white/80 px-3.5 text-[12px] font-semibold text-ink-muted hover:bg-white hover:text-ink dark:bg-white/10 dark:hover:bg-white/15"
          >
            {pending.cancelText ?? pending.cancelLabel ?? "取消"}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => finish(true)}
            className={cn(
              "h-8 rounded-xl px-4 text-[12px] font-semibold",
              (pending.danger ?? true)
                ? "bg-rose-600 text-white border-rose-600 hover:bg-rose-700"
                : "bg-[#1C1C1C] text-white hover:bg-[#1C1C1C]/90 dark:bg-white dark:text-[#1C1C1C]",
            )}
          >
            {pending.confirmText ?? pending.confirmLabel ?? "确定"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
