/**
 * 路由切换「极速轻显影（Crisp Micro-Fade）」驱动工具。
 *
 * 配方：opacity(0.35 -> 1)，130ms，ease-out，无模糊、无缩放、无位移。
 * 适合「固定外框 + 高密度文本/表格大瓷片」的桌面效率工作台：
 * - 半透明起手避免全黑/全白闪暗，视觉连贯；
 * - 无模糊不累眼，无缩放不露边，切换跟手度极高；
 * - 仅动画 opacity，GPU 合成层开销近乎为零，结束或取消时立刻释放 will-change。
 */

export interface RouteRevealOptions {
  /** 动画时长（ms），默认 130ms */
  duration?: number
  /** 起始不透明度，默认 0.35 */
  startOpacity?: number
}

const activeAnimations = new WeakMap<HTMLElement, Animation>()

export function playRouteReveal(
  el: HTMLElement | null | undefined,
  options?: RouteRevealOptions,
): Animation | null {
  if (!el) return null
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return null
  }

  // 取消该容器上尚未播完的旧转场，避免快速连续切页时动画打架
  const prev = activeAnimations.get(el)
  if (prev) {
    prev.cancel()
    activeAnimations.delete(el)
  }

  const duration = options?.duration ?? 130
  const startOpacity = options?.startOpacity ?? 0.35

  el.style.willChange = 'opacity'

  const anim = el.animate(
    [{ opacity: startOpacity }, { opacity: 1 }],
    {
      duration,
      easing: 'ease-out',
    },
  )

  activeAnimations.set(el, anim)

  const cleanup = () => {
    if (activeAnimations.get(el) === anim) {
      activeAnimations.delete(el)
      el.style.willChange = ''
    }
  }
  anim.onfinish = cleanup
  anim.oncancel = cleanup

  return anim
}

/** 兼容旧名导出 */
export const playFocusPull = playRouteReveal
