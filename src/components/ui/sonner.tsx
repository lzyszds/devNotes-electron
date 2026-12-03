"use client"

import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner> & {
  /** 详情弹窗等挂载点：渲染在 Toaster 内部，保证与通知同一棵子树 */
  customBody?: React.ReactNode
}

/** shadcn registry 的 Sonner 容器；通知本身完全交给 Sonner 管理。 */
const Toaster = ({ style, toastOptions, customBody, ...props }: ToasterProps) => (
  <>
  <Sonner
    position="bottom-right"
    offset={{ right: 16, bottom: 24 }}
    mobileOffset={{ right: 16, left: 16, bottom: 16 }}
    theme="light"
    richColors
    closeButton
    expand={false}
    visibleToasts={3}
    className="toaster group"
    style={{
      "--width": "min(384px, calc(100vw - 32px))",
      // 仅映射普通通知的主题色，error 等状态继续用 Sonner 原生配色。
      "--normal-bg": "hsl(var(--background))",
      "--normal-text": "hsl(var(--foreground))",
      "--normal-border": "hsl(var(--border))",
      ...style,
    } as React.CSSProperties}
    toastOptions={{
      ...toastOptions,
      closeButton: true,
      classNames: {
        ...toastOptions?.classNames,
        toast: "group toast",
        // 单行契约：标题永不换行，超出部分用省略号，详情统一走「详情」按钮
        title: "text-[13px] leading-snug font-medium line-clamp-1 break-all",
        description: "text-[12px] leading-snug",
        actionButton:
          "!h-7 !rounded-lg !border !border-border !bg-white !px-2.5 !text-[12px] !font-medium !text-foreground !shadow-none hover:!bg-muted",
      },
    }}
    {...props}
  />
  {customBody}
  </>
)

export { Toaster }
