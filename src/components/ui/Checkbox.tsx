import * as React from 'react'
import { Checkbox as ShadcnCheckbox } from './shadcn/checkbox'
import { Label } from './shadcn/label'
import { cn } from '@/lib/utils'

export interface CheckboxProps extends Omit<React.ComponentPropsWithoutRef<typeof ShadcnCheckbox>, 'onChange'> {
  size?: 'sm' | 'md'
  label?: React.ReactNode
  description?: React.ReactNode
  wrapperClassName?: string
  onChange?: (checked: boolean) => void
}
export const Checkbox = React.forwardRef<React.ElementRef<typeof ShadcnCheckbox>, CheckboxProps>(
  ({ size: _size, label, description, wrapperClassName, onChange, onCheckedChange, id, ...props }, ref) => {
    const generated = React.useId()
    const checkboxId = id ?? generated
    const control = <ShadcnCheckbox {...props} ref={ref} id={checkboxId} aria-describedby={description ? `${checkboxId}-description` : undefined} onCheckedChange={(value) => { onCheckedChange?.(value); onChange?.(value === true) }} />
    if (!label && !description) return control
    return <div className={cn('flex items-start gap-2', wrapperClassName)}>{control}<div className="grid gap-1.5">{label && <Label htmlFor={checkboxId}>{label}</Label>}{description && <p id={`${checkboxId}-description`} className="text-sm text-muted-foreground">{description}</p>}</div></div>
  }
)
Checkbox.displayName = 'Checkbox'
export default Checkbox
