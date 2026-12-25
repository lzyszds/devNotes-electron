import { protocol } from 'electron'
import type { DisplayShot } from './types'

export const CAPTURE_PROTOCOL_SCHEME = 'devnotes-capture'

export type RecordingMediaFormat = 'mp4' | 'webm' | 'gif'

interface StoredRecordingMedia {
  id: string
  buffer: Buffer
  format: RecordingMediaFormat
}

let activeSessionId: string | null = null
let activeShots = new Map<string, DisplayShot>()
let activeRecording: StoredRecordingMedia | null = null

const RECORDING_MIME: Record<RecordingMediaFormat, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  gif: 'image/gif',
}

function serveRecordingMedia(request: Request, media: StoredRecordingMedia): Response {
  const mime = RECORDING_MIME[media.format]
  const total = media.buffer.length
  const rangeHeader = request.headers.get('range')

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
    if (match) {
      const start = match[1] ? Number.parseInt(match[1], 10) : 0
      const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1
      if (start >= 0 && end >= start && start < total) {
        const chunk = media.buffer.subarray(start, end + 1)
        return new Response(new Uint8Array(chunk), {
          status: 206,
          headers: {
            'content-type': mime,
            'content-length': String(chunk.length),
            'content-range': `bytes ${start}-${end}/${total}`,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store',
            'access-control-allow-origin': '*',
          },
        })
      }
    }
  }

  return new Response(new Uint8Array(media.buffer), {
    status: 200,
    headers: {
      'content-type': mime,
      'content-length': String(total),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  })
}

export function installCaptureProtocolHandler(): void {
  protocol.handle(CAPTURE_PROTOCOL_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname === 'recording') {
        const id = url.pathname.replace(/^\//, '').replace(/\.(mp4|webm|gif)$/i, '')
        if (!activeRecording || activeRecording.id !== id) {
          return new Response('not found', { status: 404 })
        }
        return serveRecordingMedia(request, activeRecording)
      }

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

export function setCaptureRecordingMedia(
  id: string,
  buffer: Buffer,
  format: RecordingMediaFormat,
): string {
  activeRecording = { id, buffer, format }
  return `${CAPTURE_PROTOCOL_SCHEME}://recording/${id}.${format}`
}

export function getCaptureRecordingMedia(id?: string): StoredRecordingMedia | null {
  if (!activeRecording) return null
  if (id && activeRecording.id !== id) return null
  return activeRecording
}

export function clearCaptureRecordingMedia(id?: string): void {
  if (id && activeRecording?.id !== id) return
  activeRecording = null
}
