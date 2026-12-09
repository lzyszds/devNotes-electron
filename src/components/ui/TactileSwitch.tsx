/*
 * 触感开关：凹陷底座里一颗可以被「按住拉长」的旋钮，松手弹回。
 *
 * 和 shadcn 的 Switch 的区别：那个是扁平滑块，这个是代理页 Master 控制条上
 * 「开 / 关代理」用的实体开关（参考 .power-btn）。按下时旋钮横向拉长，像真的
 * 被手指压住；开时底色走 jade 并带一圈外光。样式在 ./tactile.css（已解出代理作用域）。
 */
import { cn } from '@/lib/utils'
import './tactile.css'

export interface TactileSwitchProps {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  /** 读屏用的名称，必填：它通常是纯图标开关，没有可见文字 */
  label: string
  title?: string
  className?: string
}

export default function TactileSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  title,
  className,
}: TactileSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('px-power px-well', checked && 'is-on', className)}
    >
      <span className="px-power-knob">
        <span
          aria-hidden
          className={cn(
            'block h-1.5 w-1.5 rounded-full transition-colors',
            checked ? 'bg-jade' : 'bg-faint',
          )}
        />
      </span>
    </button>
  )
}
