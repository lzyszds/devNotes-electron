import { createContext, forwardRef, useContext } from "react";
import type { ComponentType, ReactNode, Ref } from "react";

/*
 * 顶栏插槽：外层包装器可往子工具的 ToolShell 标题栏里塞一段节点，
 * 而不必改动子工具本体。JSON 工具箱用它把「美化 / 比对 / 多语」
 * 收进共用的 40px 顶栏，避免再单独占一行把全局布局顶松。
 */
const ToolShellHeaderSlotContext = createContext<ReactNode>(null);
const ToolShellTransparentContext = createContext<boolean>(false);

/**
 * 供外层套件容器（如 ShareSuite）声明自身已铺好 bg-sheet/85 底色，
 * 内部 ToolShell 不再重复叠一层半透明底色，既消除顶栏色差也避免切页渐显时底色闪透。
 */
export function ToolShellSurfaceProvider({
  transparent,
  children,
}: {
  transparent: boolean;
  children: ReactNode;
}) {
  return (
    <ToolShellTransparentContext.Provider value={transparent}>
      {children}
    </ToolShellTransparentContext.Provider>
  );
}

export function ToolShellHeaderSlot({
  content,
  children,
}: {
  content: ReactNode;
  children: ReactNode;
}) {
  return (
    <ToolShellHeaderSlotContext.Provider value={content}>
      {children}
    </ToolShellHeaderSlotContext.Provider>
  );
}

type IconComponent = ComponentType<{
  size?: number | string;
  className?: string;
}>;

export type ToolBadgeTone = "brand" | "emerald" | "amber" | "rose";

/*
 * 状态徽章：Notion 极简暖灰阶风格，去霓虹感，仅保留微彩色小圆点
 */
const BADGE_TONES: Record<ToolBadgeTone, { box: string; dot: string }> = {
  brand: {
    box: "bg-cobalt-wash text-cobalt",
    dot: "bg-cobalt",
  },
  emerald: {
    box: "bg-jade-wash text-jade",
    dot: "bg-jade",
  },
  amber: {
    box: "bg-ochre-wash text-ochre",
    dot: "bg-ochre",
  },
  rose: {
    box: "bg-danger-wash text-danger",
    dot: "bg-danger",
  },
};

export interface ToolBadgeProps {
  tone?: ToolBadgeTone;
  /** 左侧状态点 */
  dot?: boolean;
  /** 状态点呼吸效果，用于「在线 / 进行中」 */
  pulse?: boolean;
  /** 传了就渲染成按钮，用于「未配置，点此填写」这类入口 */
  onClick?: () => void;
  /** 追加类名，如窄屏隐藏用 hidden sm:flex */
  className?: string;
  children: ReactNode;
}

/**
 * 标题右侧的状态徽章。
 *
 * 必须转发 ref：Tooltip 是用 cloneElement 把 ref 挂到子元素上来定位气泡的，
 * 函数组件不接 ref 的话，外面套一层 Tooltip 就会报警告、气泡也定位不到。
 */
export const ToolBadge = forwardRef<HTMLElement, ToolBadgeProps>(
  function ToolBadge(
    {
      tone = "emerald",
      dot = true,
      pulse = false,
      onClick,
      className: extraClassName = "",
      children,
    },
    ref,
  ) {
    const { box, dot: dotClass } = BADGE_TONES[tone];
    const className = `inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[11px] font-medium transition min-w-0 shrink-[6] ${box} ${extraClassName}`;
    const content = (
      <>
        {dot && (
          <span
            className={`w-1.5 h-1.5 rounded-full ${dotClass} ${pulse ? "animate-pulse" : ""
              }`}
          />
        )}
        <span className="truncate">{children}</span>
      </>
    );

    if (onClick) {
      return (
        <button
          ref={ref as Ref<HTMLButtonElement>}
          type="button"
          onClick={onClick}
          className={`${className} hover:brightness-[0.97] cursor-pointer`}
        >
          {content}
        </button>
      );
    }
    return (
      <span ref={ref as Ref<HTMLSpanElement>} className={className}>
        {content}
      </span>
    );
  },
);

export interface ToolShellProps {
  /** 标题栏左侧的小图标（lucide 组件） */
  icon: IconComponent;
  /** 图标块色调。muted 用于「未连接 / 未就绪」这类状态 */
  iconTone?: "brand" | "muted";
  title: string;
  /**
   * 原顶栏的说明文字。顶栏移除后说明文字不再渲染，
   * 入参保留是为了不必逐个修改各工具的调用处。
   */
  subtitle?: ReactNode;
  /** 标题右侧的状态徽章，通常传 <ToolBadge> */
  badge?: ReactNode;
  /** 顶部标题栏右端操作区：引擎下拉、历史记录按钮等 */
  actions?: ReactNode;
  /**
   * 「中控命令轨」：标题下方的一条白色工具栏，放模式切换、引擎选择等高频控件。
   * 传了就在标题与内容区之间渲染一条 command-rail 风格的横条。
   */
  rail?: ReactNode;
  /**
   * 内容区是否套一层带内边距的滚动容器（默认套）。
   * 满高双栏这类自己要管滚动的布局传 false。
   */
  scroll?: boolean;
  /** 复杂工作台已有自己的主工具栏时隐藏通用标题栏。 */
  showHeader?: boolean;
  /** 追加类名 */
  contentClassName?: string;
  /** 追加到顶部标题栏的类名（如代理页给它铺一层与内容一致的底色） */
  headerClassName?: string;
  /**
   * 顶部操作区右侧预留空间（已废弃的 200px 窗口按钮避让，默认关闭）。
   * 仅保留入参以兼容旧调用处。
   */
  noActionsReserve?: boolean;
  /** 浮层（历史记录等）。必须挂在根节点下 —— .history-overlay 靠 absolute 定位 */
  overlay?: ReactNode;
  children: ReactNode;
}

/**
 * 工具页统一外壳：顶部紧凑标题栏（状态点 + 小图标 + 标题 + 徽章 + 右侧操作）+ 内容区。
 * 原先的 68px 大顶栏已改为这条 40px 细条，标题与操作都保留但形态收小；
 * 底部不再放任何状态栏。
 * 视觉：冷白 · 玻璃 · 靛蓝 —— 外壳透明，标题栏是一条更白的磨砂细带。
 */
export default function ToolShell({
  icon: Icon,
  iconTone = "brand",
  title,
  badge,
  actions,
  rail,
  scroll = true,
  showHeader = true,
  contentClassName = "",
  headerClassName = "",
  noActionsReserve = true,
  overlay,
  children,
}: ToolShellProps) {
  const headerSlot = useContext(ToolShellHeaderSlotContext);
  const transparentSurface = useContext(ToolShellTransparentContext);

  return (
    /*
     * 底色透明：工具页住在 DashboardLayout 的 .cf-sheet 玻璃瓷片里，
     * 自己再铺一层白底会把背后的光斑整块盖掉。文字色统一取 --cf-ink。
     */
    <div className="relative flex h-full min-h-0 overflow-hidden text-ink">
      <div className={`flex-1 flex flex-col min-w-0 min-h-0 ${transparentSurface ? "" : "us-stage us-stage-grid"}`}>
        {/*
         * 顶部紧凑标题栏（h-11）：状态点 + 小图标块 + 标题 + 外层插槽 + 徽章，右侧是 actions。
         * 窄屏时标题截断、操作区横向滚动。
         */}
        {showHeader && <header data-tool-shell-header className={`relative z-10 h-11 px-3 md:px-4 flex items-center justify-between gap-3 flex-shrink-0 min-w-0 border-b border-transparent ${headerClassName}`}>
          {headerSlot}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`h-5 w-5 rounded-[6px] flex items-center justify-center flex-shrink-0 transition-colors ${iconTone === "brand"
                ? "bg-cobalt-wash text-cobalt"
                : "bg-[rgba(17,21,28,0.04)] text-faint"
                }`}
            >
              <Icon size={11} />
            </span>
            <span className="text-xs font-semibold text-ink tracking-[-0.2px] truncate">
              {title}
            </span>
            {badge}
          </div>

          {actions && (
            <div className={`tool-topbar-actions flex items-center gap-1.5 flex-shrink-0 overflow-x-auto no-scrollbar ${noActionsReserve ? "" : "pr-50"}`}>
              {actions}
            </div>
          )}
        </header>}

        {scroll ? (
          <div
            /*
             * scrollbar-gutter: stable —— 滚动条弹出这个项目是占位当量（index.css
             * 里自定义了 5px 的 webkit 滚动条，不是 macOS overlay）。不预留的话，
             * 内容高度每次跨过可视高度的瞬间（如进程数变化、徽章出现/消失）
             * 滚动条插进/退场，整页内容宽度抖 5px，居中卡片跟着左右变形。
             */
            className={`flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 [scrollbar-gutter:stable] ${contentClassName}`}
          >
            {rail && (
              <div className="bg-sheet/75 border border-line rounded-2xl px-3 py-1.5 flex items-center justify-between gap-3 flex-wrap shadow-tile shrink-0">
                {rail}
              </div>
            )}
            {children}
          </div>
        ) : (
          <div className={`flex-1 min-h-0 flex flex-col overflow-hidden ${contentClassName}`}>
            {rail && (
              <div className="mx-4 mt-3 bg-sheet/75 border border-line rounded-2xl px-3 py-1.5 flex items-center justify-between gap-3 flex-wrap shadow-tile shrink-0">
                {rail}
              </div>
            )}
            {children}
          </div>
        )}
      </div>

      {overlay}
    </div>
  );
}
