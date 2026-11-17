"use client"

import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner>

/** shadcn registry 的 Sonner 容器；通知本身完全交给 Sonner 管理。 */
const Toaster = ({ style, toastOptions, ...props }: ToasterProps) => (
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
        toast:
          "group toast",
        title: "text-[14px] leading-tight font-medium",
        description: "text-[13px] leading-tight",
        actionButton:
          "!h-8 !rounded-lg !border !border-border !bg-white !px-3 !text-[13px] !font-medium !text-foreground !shadow-none hover:!bg-muted",
      },
    }}
    {...props}
  />
)

export { Toaster }
