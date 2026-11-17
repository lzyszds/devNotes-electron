import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Toaster } from './sonner'

export type ToastTone = 'default' | 'error'

// 仅适配历史调用签名，布局、动画和堆叠完全由官方 Sonner 处理。
function showToast(text: string, tone: ToastTone = 'default') {
  if (!text) return
  if (tone === 'error') toast.error(text)
  else toast(text)
}
const api = { showToast }
export function useToast() { return api }
export function ToastProvider({ children }: { children: ReactNode }) {
  return <>{children}<Toaster /></>
}
export { Toaster }
