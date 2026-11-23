/**
 * Platform 统一入口。业务层只 `import { platform } from '@/platform'`。
 *
 * 选择顺序：
 *   1. 存在 window.electronAPI → 桌面端（Electron preload 注入）
 *   2. Capacitor 原生平台     → mobile.ts（Android / iOS）
 *   3. 其余                   → web.ts（浏览器预览，进程内存储）
 */
import { Capacitor } from '@capacitor/core'
import type { Platform } from './types'
import { electronPlatform } from './electron'
import { mobilePlatform } from './mobile'
import { webPlatform } from './web'

function resolve(): Platform {
  if (typeof window !== 'undefined' && window.electronAPI) return electronPlatform
  if (Capacitor.isNativePlatform()) return mobilePlatform
  return webPlatform
}

export const platform: Platform = resolve()

export * from './types'
export { electronPlatform, mobilePlatform, webPlatform }
