/*
 * 浮动标签文本输入框（FloatingInput）。
 *
 * 与 FloatingPasswordInput 共用 studio-motion.css 中的 .fpi-* 令牌与弹簧动画：
 * 聚焦或有值时标签沿弹簧曲线上浮缩微至顶边，占位示例仅在聚焦后淡入，避免
 * 静止状态下占位文本与标签重叠；支持紧凑尺寸（sm）、等宽字体（mono）及前后缀槽位。
 */
import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface FloatingInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'size' | 'prefix'> {
  label: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  /** 控件尺寸：md 为标准表单高度（46px），sm 为紧凑搜索/工具栏高度（40px） */
  size?: 'md' | 'sm'
  /** 是否使用等宽字体（URL、模型 ID 等） */
  mono?: boolean
  /** 左侧前置图标或内容 */
  prefix?: ReactNode
  /** 右侧后置操作或快捷键提示 */
  suffix?: ReactNode
  error?: boolean
  wrapperClassName?: string
}

const FloatingInput = forwardRef<HTMLInputElement, FloatingInputProps>(
  (
    {
      label,
      value,
      defaultValue = '',
      onChange,
      size = 'md',
      mono = false,
      prefix,
      suffix,
      error = false,
      disabled = false,
      id: idProp,
      type = 'text',
      placeholder,
      className,
      wrapperClassName,
      onFocus,
      onBlur,
      ...rest
    },
    ref
  ) => {
    const autoId = useId()
    const inputId = idProp ?? autoId
    const [innerValue, setInnerValue] = useState(defaultValue)
    const [focused, setFocused] = useState(false)

    const currentValue = value !== undefined ? value : innerValue
    const floated = focused || currentValue.length > 0

    const handleChange = (next: string) => {
      if (value === undefined) setInnerValue(next)
      onChange?.(next)
    }

    return (
      <div
        data-focused={focused ? 'true' : 'false'}
        data-floated={floated ? 'true' : 'false'}
        data-error={error ? 'true' : 'false'}
        data-disabled={disabled ? 'true' : 'false'}
        data-size={size}
        data-has-prefix={prefix ? 'true' : 'false'}
        data-has-suffix={suffix ? 'true' : 'false'}
        className={cn('fpi-wrap', wrapperClassName)}
      >
        {prefix != null && (
          <span aria-hidden className="fpi-prefix">
            {prefix}
          </span>
        )}

        <input
          {...rest}
          ref={ref}
          id={inputId}
          type={type}
          value={currentValue}
          disabled={disabled}
          placeholder={placeholder ?? ' '}
          data-mono={mono ? 'true' : 'false'}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={(e) => {
            setFocused(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            onBlur?.(e)
          }}
          className={cn('fpi-input', className)}
        />

        <label htmlFor={inputId} className="fpi-label">
          {label}
        </label>

        {suffix != null && <div className="fpi-suffix">{suffix}</div>}
      </div>
    )
  }
)

FloatingInput.displayName = 'FloatingInput'

export default FloatingInput
