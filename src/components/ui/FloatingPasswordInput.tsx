/*
 * 浮动标签 + SVG 密码显隐输入框（FloatingPasswordInput）。
 *
 * 聚焦或有值时，占位标签沿弹簧曲线上浮缩微至顶边；右侧密码切换按钮采用
 * 手绘 SVG 眼睛与 stroke-dashoffset 斜线描边动画，显隐切换时瞳孔轻弹、斜线顺滑收放。
 */
import { forwardRef, useId, useState, type InputHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'
import './studio-motion.css'

export interface FloatingPasswordInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value' | 'size'> {
  label: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  /** 默认是否显示明文 */
  defaultRevealed?: boolean
  /** 控件尺寸 */
  size?: 'md' | 'sm'
  /** 是否使用等宽字体（密钥、Token 默认开启） */
  mono?: boolean
  error?: boolean
  wrapperClassName?: string
}

const FloatingPasswordInput = forwardRef<HTMLInputElement, FloatingPasswordInputProps>(
  (
    {
      label,
      value,
      defaultValue = '',
      onChange,
      defaultRevealed = false,
      size = 'md',
      mono = true,
      error = false,
      disabled = false,
      id: idProp,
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
    const [revealed, setRevealed] = useState(defaultRevealed)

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
        data-revealed={revealed ? 'true' : 'false'}
        data-error={error ? 'true' : 'false'}
        data-disabled={disabled ? 'true' : 'false'}
        data-size={size}
        data-has-suffix="true"
        className={cn('fpi-wrap', wrapperClassName)}
      >
        <input
          {...rest}
          ref={ref}
          id={inputId}
          type={revealed ? 'text' : 'password'}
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

        <button
          type="button"
          data-no-ripple
          disabled={disabled}
          aria-label={revealed ? '隐藏密码' : '显示密码'}
          aria-pressed={revealed}
          onClick={() => setRevealed((prev) => !prev)}
          className="fpi-eye-btn"
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="fpi-eye-svg"
          >
            <path
              className="fpi-eye-outline"
              d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"
            />
            <circle className="fpi-eye-pupil" cx="12" cy="12" r="2.8" />
            <path className="fpi-eye-slash" d="M4 4l16 16" />
          </svg>
        </button>
      </div>
    )
  }
)

FloatingPasswordInput.displayName = 'FloatingPasswordInput'

export default FloatingPasswordInput
