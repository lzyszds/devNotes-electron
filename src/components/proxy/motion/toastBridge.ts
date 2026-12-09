/*
 * 悬停结果的小桥：节点行的复制 / 测速这类「行内操作」，反馈（已复制 / 测速结果）
 * 由代理页顶部的灵动岛 Toast 呈现，而不是每行各弹一个气泡。
 *
 * 为什么要经过 zustand 小 store 而不是给 PoliciesView 加一个 prop：
 * 节点行在极简 / 卡片两种视图里各有一份渲染路径，且未来可能被订阅页复用；
 * 走 store 只需在 ProxyWorkbench 订阅一次，任何组件都能用 pushProxyToast 发起。
 *
 * 只是「事件转发」，不持有业务状态：ProxyWorkbench 的一个 effect 里转给 useToast，
 * 由顶部灵动岛 Toast 统一呈现。
 */
import { create } from 'zustand'
import type { LatencyResult } from '../proxyTypes'

/**
 * 测速结果 → 一句话。成功时带上毫秒数，失败时给原因（主进程的超时与 DNS 错误要分开说明，
 * 否则用户以为只是网慢）。
 */
export function latencyMessage(result: LatencyResult | null, label: string): { message: string; kind: 'success' | 'error' } {
  if (!result) return { message: `${label} 测速失败`, kind: 'error' }
  if (!result.ok) return { message: `${label} 测速超时${result.error ? `：${result.error}` : ''}`, kind: 'error' }
  return { message: `${label} ${result.ms} ms`, kind: 'success' }
}

/**
 * 一批测速结果 → 一句话：优先报最优节点，全部失败时给出失败数量。
 * 返回 null 表示没有可统计的结果（还没测完 / 引擎没给数）。
 */
export function testAllSummary(batch: Record<string, LatencyResult>, nameOf: (tag: string) => string): { message: string; kind: 'success' | 'error' } | null {
  const entries = Object.entries(batch)
  if (entries.length === 0) return null
  let best: { label: string; ms: number } | null = null
  let failures = 0
  for (const [tag, result] of entries) {
    if (!result.ok) {
      failures += 1
      continue
    }
    if (!best || result.ms < best.ms) best = { label: nameOf(tag), ms: result.ms }
  }
  if (best) return { message: `全部测速完成，最快 ${best.label} ${best.ms} ms`, kind: 'success' }
  return { message: `全部测速完成，${failures} 个节点均超时`, kind: 'error' }
}

export interface ToastRequest {
  /** 每次递增，让同一条文案连发两次也能触发一次新动画 */
  seq: number
  message: string
  kind?: 'success' | 'error' | 'info'
}

interface ToastBridgeStore {
  last: ToastRequest | null
  push: (message: string, kind?: ToastRequest['kind']) => void
}

export const useToastBridge = create<ToastBridgeStore>((set, get) => ({
  last: null,
  push: (message, kind = 'success') => {
    if (!message) return
    set({ last: { seq: (get().last?.seq ?? 0) + 1, message, kind } })
  },
}))

/** 供组件内部直接调用（非 hook） */
export function pushProxyToast(message: string, kind?: ToastRequest['kind']): void {
  useToastBridge.getState().push(message, kind)
}
