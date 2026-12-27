import type { BrowserWindow, Rectangle } from 'electron'

export type CaptureDestination = 'translate' | 'screenshot'

export type CapturePhase =
  | 'idle'
  | 'preparing'
  | 'selecting'
  | 'delivering'
  | 'failed'
  | 'cancelled'

export type CaptureErrorCode =
  | 'PERMISSION_DENIED'
  | 'GRAB_FAILED'
  | 'OVERLAY_LOAD_TIMEOUT'
  | 'OVERLAY_CRASHED'
  | 'DISPLAY_CHANGED'
  | 'COMPOSE_FAILED'
  | 'DELIVER_FAILED'
  | 'CANCELLED'

export interface DisplayShot {
  displayId: string
  bounds: Rectangle
  imageWidth: number
  imageHeight: number
  png: Buffer
}

export interface CaptureWindowRect {
  x: number
  y: number
  width: number
  height: number
  title: string
}

export type CaptureAppTheme = 'glass' | 'macaron' | 'tiangong-night' | 'tiangong-jade'

export interface CaptureOverlaySession {
  sessionId: string
  displayId: string
  bounds: Rectangle
  imageWidth: number
  imageHeight: number
  shotUrl: string
  windows?: CaptureWindowRect[]
  appTheme?: CaptureAppTheme
  hideMainWindow?: boolean
}

export interface CaptureSessionSnapshot {
  id: string
  destination: CaptureDestination
  phase: CapturePhase
}

export interface CaptureWindowRecord {
  displayId: string
  window: BrowserWindow
  sessionId: string | null
}

export interface CaptureDelivery {
  destination: CaptureDestination
  png: Buffer
}
