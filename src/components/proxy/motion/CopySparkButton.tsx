/*
 * 节点地址复制按钮（设计稿的「复制火花」）：点一下图标交叉弹成对勾，
 * 同时从按钮中心迸出 6 颗绿色火花，确认这条真的复制了。
 *
 * 两枚图标都常驻 DOM，靠 .is-ok 交叉弹簧切换，而不是 display 切换 ——
 * 后者没有过渡可言，点完只会「啪」地换一下。
 */
import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface CopySparkButtonProps {
  /** 节点显示名，用于无障碍与 Toast 文案 */
  label: string
  /** 真正执行复制；返回 false 表示失败，不播放成功动效 */
  onCopy: () => Promise<boolean> | boolean
}

/*
 * 6 颗火花：角度均分 + 一点随机抖动，距离 16~26px。
 *
 * 火花挂在一个临时「定点层」上而不是按钮本身：复制成功会让按钮重渲染（is-ok 切类），
 * 直接 appendChild 到 React 管的按钮里，下一次提交就可能把火花节点连同父节点一起换掉，
 * 再继续往一个已脱离文档的节点上写属性就会抛错。定点层按按钮当前的位置钉在页面上，
 * 播完自行移除，与 React 无关。
 */
function fireSparks(btn: HTMLElement): void {
  const rect = btn.getBoundingClientRect()
  const layer = document.createElement('div')
  layer.style.cssText = `position:fixed;left:${rect.left + rect.width / 2}px;top:${rect.top + rect.height / 2}px;width:0;height:0;pointer-events:none;z-index:70;`
  document.body.appendChild(layer)
  window.setTimeout(() => layer.remove(), 600)
  for (let i = 0; i < 6; i++) {
    const spark = document.createElement('span')
    spark.style.cssText =
      'position:absolute;left:0;top:0;width:4px;height:4px;border-radius:50%;background:var(--cf-jade);pointer-events:none;'
    layer.appendChild(spark)
    const angle = (Math.PI * 2 / 6) * i + Math.random() * 0.3
    const dist = 16 + Math.random() * 10
    const anim = spark.animate(
      [
        { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
        {
          transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist}px)) scale(0)`,
          opacity: 0,
        },
      ],
      { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    )
    anim.onfinish = () => spark.remove()
    anim.oncancel = () => spark.remove()
  }
}

export default function CopySparkButton({ label, onCopy }: CopySparkButtonProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  return (
    <button
      type="button"
      aria-label={`复制 ${label} 地址`}
      title="复制服务器地址"
      className={cn('px-row-btn', copied && 'is-ok')}
      onClick={async (event) => {
        event.stopPropagation()
        const btn = event.currentTarget
        const ok = await onCopy()
        if (!ok) return
        setCopied(true)
        fireSparks(btn)
        // 连点：重置倒计时而不是叠几个定时器（否则后一个会把前一个提前清掉）
        if (timerRef.current !== null) window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => setCopied(false), 1100)
      }}
    >
      <span className="px-cp-ic" aria-hidden>
        <Copy size={14} strokeWidth={2} className="px-ic-copy" />
        <Check size={14} strokeWidth={2.6} className="px-ic-ok" />
      </span>
    </button>
  )
}
