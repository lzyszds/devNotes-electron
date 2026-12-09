import { useId, type ReactNode } from 'react'
import { Switch as ShadcnSwitch } from './shadcn/switch'
import { Label } from './shadcn/label'
import { cn } from '@/lib/utils'

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  size?: 'sm' | 'md'
  label?: ReactNode
  description?: ReactNode
  ariaLabel?: string
  className?: string
  id?: string
}
export default function Switch({ checked, onChange, disabled, label, description, ariaLabel, className, id }: SwitchProps) {
  const generated = useId()
  const switchId = id ?? generated
  const control = (
    <ShadcnSwitch
      id={switchId}
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-describedby={description ? `${switchId}-description` : undefined}
    />
  )
  if (!label && !description) return <span className={cn('inline-flex items-center', className)}>{control}</span>
  return (
    <div className={cn('flex items-center justify-between gap-4', className)}>
      <div className="grid gap-1.5">
        {label && <Label htmlFor={switchId}>{label}</Label>}
        {description && <p id={`${switchId}-description`} className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {control}
    </div>
  )
}
