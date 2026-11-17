/*
 * 应用工具 handler 共用的小工具：参数解析 + 成功/失败结果包装。
 */

import type { AiAppToolExecuteResult } from './types'

export function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback
}

export function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

export function asBool(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v
  if (v === 'true' || v === 1 || v === '1') return true
  if (v === 'false' || v === 0 || v === '0') return false
  return fallback
}

export function okResult(
  payload: Record<string, unknown>,
  summary: string,
  preview?: AiAppToolExecuteResult['preview'],
): AiAppToolExecuteResult {
  return {
    ok: true,
    contentForModel: JSON.stringify(payload),
    summary,
    preview,
  }
}

export function failResult(error: string): AiAppToolExecuteResult {
  return {
    ok: false,
    contentForModel: JSON.stringify({ ok: false, error }),
    summary: error,
    error,
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let n = bytes
  let i = -1
  do {
    n /= 1024
    i++
  } while (n >= 1024 && i < units.length - 1)
  return `${n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)} ${units[i]}`
}
