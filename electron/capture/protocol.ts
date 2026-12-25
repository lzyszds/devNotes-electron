import { protocol } from 'electron'
import type { DisplayShot } from './types'

export const CAPTURE_PROTOCOL_SCHEME = 'devnotes-capture'

let activeSessionId: string | null = null
let activeShots = new Map<string, DisplayShot>()

export function installCaptureProtocolHandler(): void {
  protocol.handle(CAPTURE_PROTOCOL_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const sessionId = url.hostname
      const displayId = url.pathname.replace(/^\//, '').replace(/\.png$/, '')
      if (!activeSessionId || sessionId !== activeSessionId || !displayId) {
        return new Response('not found', { status: 404 })
      }
      const shot = activeShots.get(displayId)
      if (!shot) return new Response('not found', { status: 404 })
      return new Response(new Uint8Array(shot.png), {
        headers: {
          'content-type': 'image/png',
          'cache-control': 'no-store',
          'access-control-allow-origin': '*',
        },
      })
    } catch {
      return new Response('bad request', { status: 400 })
    }
  })
}

export function setCaptureProtocolSession(sessionId: string, shots: DisplayShot[]): void {
  activeSessionId = sessionId
  activeShots = new Map(shots.map((shot) => [shot.displayId, shot]))
}

export function clearCaptureProtocolSession(sessionId?: string): void {
  if (sessionId && activeSessionId !== sessionId) return
  activeSessionId = null
  activeShots = new Map()
}
