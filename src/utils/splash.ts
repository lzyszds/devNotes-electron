/**
 * 应用启动遮罩（index.html 中的 #app-splash）的阶段进度与退场控制器。
 *
 * 设计意图：
 * 1. 进度条由 index.html 内联的帧率无关阻尼器（rAF）从第 0ms 起连续推进，
 *    各阶段只抬高下限（floor）与允许天花板（ceiling），彻底消除“卡住一段再突然跳一截”的阶梯感；
 * 2. 真实跟踪冷启动里程碑：HTML 解析 -> App 框架挂载 -> NotesTool 懒加载 chunk
 *    -> 本地笔记读盘（NotesContext.ready）-> 编辑器引擎（Cherry / Milkdown）就绪；
 * 3. 收尾时由阻尼器平滑冲线至 100%，随后淡出并从 DOM 移除节点。
 */

interface InlineSplashController {
  advance: (floor?: number, ceiling?: number, statusText?: string) => void
  finish: (statusText?: string, onDone?: () => void) => void
  stop: () => void
}

declare global {
  interface Window {
    __DN_SPLASH_START__?: number
    __DN_SPLASH_FAILSAFE__?: ReturnType<typeof setTimeout>
    __DN_SPLASH__?: InlineSplashController
  }
}

/*
 * 启动页最短停留。首屏改成「引擎自检」后，视觉节奏是 0.5 秒起笔、六枚模块每 0.38 秒点亮一枚，
 * 3 秒左右走完（最后一枚点亮约 2.6s）；本地冷启动往往在 400ms 内就绪，照旧 380ms 就撤只会看到一闪。
 * 这里按第一次推进到真实进度时的状态给足时间，真实就绪晚于它时照常等就绪。
 */
const MIN_SPLASH_MS = 3100

/*
 * 退场汇合：编辑器内核（Cherry / Milkdown）或空库视图随时可能就绪，
 * 但它们可能在概览页背后以隐藏状态初始化 —— 那一刻撤掉遮罩，用户根本看不到启动画面。
 *
 * 所以两边各管一件事：
 * - 渲染层（NotesTool / 编辑器）只调 `markAppSplashReady()` 登记「内核好了」；
 * - 本模块负责最短停留计时，到点若内核也已就绪就撤，内核晚到时由后者立刻收尾。
 */
let engineReady = false
let leaveTimer: number | undefined
/*
 * 本次会话已经跑过启动页。
 *
 * 主窗口是常驻复用的（托盘点一下是 hide/show，不是新进程），React 组件树也不会重新挂载，
 * 所以正常情况下不需要这个标记。但主进程在窗口被销毁（Dock 图标唤起路径、崩溃恢复）
 * 时会重建窗口、重新加载渲染层 —— 那是同一次运行，再去播一遍「自检六个模块」是假的。
 * 用 sessionStorage 区分「同一次运行」与「重新启动应用」：后者 sessionStorage 自然清空。
 * 读取侧在 main.tsx 入口同步执行（要赶在首帧之前摘掉遮罩），这里只负责写。
 */
function rememberSplashShown(): void {
  try {
    sessionStorage.setItem('dn-splash-shown', '1')
  } catch {
    /* 隐私模式或禁用存储时忽略：退化为每次加载都播 */
  }
}

function startedAt(): number {
  return window.__DN_SPLASH_START__ ?? 0
}

/** 内核 ↔ 最短停留都满足时退场；两边任一先到都走这里判断一次 */
function finishIfReady(): void {
  if (dismissed || !engineReady) return
  const remain = MIN_SPLASH_MS - (performance.now() - startedAt())
  if (remain <= 0) {
    dismissAppSplash()
    return
  }
  if (leaveTimer === undefined) {
    leaveTimer = window.setTimeout(() => {
      leaveTimer = undefined
      finishIfReady()
    }, remain)
  }
}

/** 编辑器内核（或空库视图）报告「可以退场了」 */
export function markAppSplashReady(): void {
  engineReady = true
  finishIfReady()
}

let dismissed = false

function removeSplashElement(el: HTMLElement) {
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    window.__DN_SPLASH__?.stop()
    el.remove()
  }

  el.classList.add('is-leaving')

  // 若用户开启了减少动态效果且当前没有任何运行中的过渡，直接移除节点
  if (typeof el.getAnimations === 'function' && el.getAnimations().length === 0) {
    cleanup()
    return
  }

  el.addEventListener(
    'transitionend',
    (event) => {
      if (event.target === el) cleanup()
    },
    { once: true },
  )

  // 兜底：防止某些平台窗口隐藏或后台节流导致 transitionend 未触发
  setTimeout(cleanup, 360)
}

/**
 * 推进启动遮罩的阶段区间与状态文案（退场后自动空操作）。
 */
export function setAppSplashProgress(
  floor: number,
  statusText?: string,
  ceiling = Math.min(0.96, floor + 0.2),
): void {
  if (dismissed) return
  window.__DN_SPLASH__?.advance(floor, ceiling, statusText)
}

export function dismissAppSplash(immediate = false): void {
  rememberSplashShown()
  if (dismissed) return
  dismissed = true

  if (window.__DN_SPLASH_FAILSAFE__ !== undefined) {
    clearTimeout(window.__DN_SPLASH_FAILSAFE__)
    window.__DN_SPLASH_FAILSAFE__ = undefined
  }

  const el = document.getElementById('app-splash')
  if (!el) {
    window.__DN_SPLASH__?.stop()
    return
  }

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  if (prefersReducedMotion || immediate) {
    window.__DN_SPLASH__?.advance(1, 1, '工作台已就绪')
    removeSplashElement(el)
    return
  }

  const startedAt = window.__DN_SPLASH_START__ ?? 0
  const elapsed = Math.max(0, performance.now() - startedAt)
  const minRemain = Math.max(0, MIN_SPLASH_MS - elapsed)

  const beginLeave = () => {
    // 冲线到 100% 后停顿 1 帧让用户看到满格状态，再平滑淡出
    setTimeout(() => {
      requestAnimationFrame(() => removeSplashElement(el))
    }, 60)
  }

  const triggerFinish = () => {
    if (window.__DN_SPLASH__) {
      window.__DN_SPLASH__.finish('工作台已就绪', beginLeave)
    } else {
      beginLeave()
    }
  }

  if (minRemain > 0) {
    setTimeout(triggerFinish, minRemain)
  } else {
    triggerFinish()
  }
}
