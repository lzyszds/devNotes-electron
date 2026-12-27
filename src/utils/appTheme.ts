/*
 * 应用主题基础设施：两套皮肤严格隔离，互不串味。
 *
 * - glass           毛玻璃（默认）：完全沿用 HEAD 的 src/glass.css（冷白 + 彩色光斑 + 靛蓝），
 *                   不注入任何额外覆盖规则。
 * - macaron         马卡龙：暖奶油纸面 + 粉彩模切贴纸 + 触感文件袋（design/v4/），
 *                   所有覆盖规则严格收在 src/macaron.css 的 html[data-app-theme="macaron"] 下。
 * - tiangong-night  云宫 · 九霄玄墨：玄墨星海 + 翡翠灵光 + 鎏金角饰（src/tiangong-tokens.css）。
 * - tiangong-jade   云宫 · 玉宇云白：薄荷云白 + 翡翠灵光 + 暖金点缀（src/tiangong-tokens.css）。
 *
 * 真正决定当前主题的是 uiPrefsStore 里的 appTheme（zustand persist →
 * electron-store / localStorage 的 ui-prefs-persist-v1）。这里额外提供同步读取
 * 兜底 peekStoredAppTheme()，让 main.tsx 在 React 挂载前先把属性挂到 <html> 上，
 * 避免冷启动先闪一帧默认毛玻璃再跳到目标皮肤。
 */

export type AppThemeId = 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'

export const DEFAULT_APP_THEME: AppThemeId = 'glass'

export const APP_THEME_IDS: readonly AppThemeId[] = [
  'glass',
  'macaron',
  'tiangong-night',
  'tiangong-jade',
]

/** uiPrefsStore 的 persist 键，与 store/uiPrefsStore.ts 的 PERSIST_NAME 保持一致 */
const UI_PREFS_PERSIST_KEY = 'ui-prefs-persist-v1'

/**
 * 将持久化或外部传入的主题值归一化为合法的 AppThemeId。
 *
 * 兼容旧版未提交实验稿里用过的 'frosted-macaron' / 'notion-warm'，
 * 确保老存档无缝迁移，不会落到未知主题态。
 */
export function normalizeAppTheme(raw: unknown): AppThemeId {
  if (raw === 'macaron' || raw === 'frosted-macaron') {
    return 'macaron'
  }
  if (raw === 'tiangong-night' || raw === 'night') {
    return 'tiangong-night'
  }
  if (raw === 'tiangong-jade' || raw === 'jade') {
    return 'tiangong-jade'
  }
  return 'glass'
}

export function isAppThemeId(value: unknown): value is AppThemeId {
  return (
    value === 'glass' ||
    value === 'macaron' ||
    value === 'tiangong-night' ||
    value === 'tiangong-jade'
  )
}

/**
 * 读取 Electron preload 同步预读进内存的 store 快照。
 * 直接读 window.electronAPI 而不是 platform.native，避免 Web 适配器兜底成空对象后
 * 误判成「有缓存但为空」。
 */
function rawPreloadedStore(): Record<string, unknown> | undefined {
  try {
    return (window as { electronAPI?: { preloadedStore?: Record<string, unknown> } })
      .electronAPI?.preloadedStore
  } catch {
    return undefined
  }
}

/**
 * 同步读取上次持久化的主题，用于首屏挂载前消除 FOUC。
 *
 * 优先读 Electron preload 预读缓存，拿不到时再回退读 localStorage（Web / Capacitor
 * 及非 Electron 调试环境）；两处都没有有效值时返回 null，由调用方回退到默认主题。
 */
export function peekStoredAppTheme(): AppThemeId | null {
  try {
    const preloaded = rawPreloadedStore()?.[UI_PREFS_PERSIST_KEY] as
      | { state?: { appTheme?: unknown } }
      | undefined
    if (typeof preloaded?.state?.appTheme === 'string') {
      return normalizeAppTheme(preloaded.state.appTheme)
    }
  } catch {
    /* 忽略 preloadedStore 读取异常，继续尝试 localStorage */
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const rawText = localStorage.getItem(UI_PREFS_PERSIST_KEY)
      if (rawText) {
        const parsed = JSON.parse(rawText) as { state?: { appTheme?: unknown } } | null
        if (typeof parsed?.state?.appTheme === 'string') {
          return normalizeAppTheme(parsed.state.appTheme)
        }
      }
    }
  } catch {
    /* localStorage 不可用或 JSON 损坏时静默回退 */
  }

  return null
}

/**
 * 将主题状态同步到 <html>。
 *
 * 为什么保留 data-theme="notion-warm" 并移除 .dark：
 * 与 HEAD 保持一致，避免依赖旧 data-theme 属性的第三方样式或选择器行为漂移；
 * 新主题切换统一通过 data-app-theme="glass" | "macaron" 驱动，并清理旧实验稿
 * 遗留的 .theme-tactile 与 data-layout，保证毛玻璃主题零覆盖、零残留。
 */
export function applyAppTheme(theme: AppThemeId): void {
  const root = document.documentElement
  const normalized = normalizeAppTheme(theme)

  root.setAttribute('data-theme', 'notion-warm')
  // 九霄玄墨为深色主题，挂载 .dark 让已有 dark: 变体同步生效；其余三套主题均为浅色
  if (normalized === 'tiangong-night') {
    root.classList.add('dark')
  } else {
    root.classList.remove('dark')
  }
  root.setAttribute('data-app-theme', normalized)

  // 同步 body[data-theme="night" | "jade"]，对齐云宫设计系统双主题契约
  if (document.body) {
    if (normalized === 'tiangong-night') {
      document.body.setAttribute('data-theme', 'night')
    } else if (normalized === 'tiangong-jade') {
      document.body.setAttribute('data-theme', 'jade')
    } else {
      document.body.removeAttribute('data-theme')
    }
  }

  // 清理旧实验稿遗留的触感类与窗口布局属性
  root.classList.remove('theme-tactile')
  root.removeAttribute('data-layout')
}
