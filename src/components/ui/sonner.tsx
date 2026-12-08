"use client"

import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner> & {
  /** 详情弹窗等挂载点：渲染在 Toaster 内部，保证与通知同一棵子树 */
  customBody?: React.ReactNode
}

/**
 * 底部居中容器；避开 Electron 顶部拖拽区，实际通知卡片由 `Toast.tsx` 的
 * `toast.custom` 渲染为可向上展开的灵动岛胶囊。
 */
const Toaster = ({ style, toastOptions, customBody, ...props }: ToasterProps) => (
  <>
  <Sonner
    position="bottom-center"
    offset={{ bottom: 28 }}
    mobileOffset={{ bottom: 20, left: 16, right: 16 }}
    theme="dark"
    richColors
    closeButton={false}
    expand={true}
    visibleToasts={3}
    className="toaster group no-drag"
    style={{
      // 与 IslandToast 展开态最大宽度保持一致，确保 Sonner 居中容器不偏左、不溢出
      "--width": "min(460px, calc(100vw - 32px))",
      "--normal-bg": "#191918",
      "--normal-text": "#fbfbfa",
      "--normal-border": "rgba(255, 255, 255, 0.1)",
      ...style,
    } as React.CSSProperties}
    toastOptions={{
      ...toastOptions,
      classNames: {
        ...toastOptions?.classNames,
        toast: "group toast no-drag",
        title: "text-[12px] leading-tight font-medium truncate",
        description: "text-[11px] leading-snug text-[#9a9996]",
        actionButton:
          "!h-5 !rounded-full !border !border-white/15 !bg-white/12 !px-2 !text-[11px] !font-medium !text-[#fbfbfa] !shadow-none hover:!bg-white/20",
      },
    }}
    {...props}
  />
  {customBody}
  </>
)

export { Toaster }
