/*
 * 工具「有未保存内容」标志。
 *
 * ToolPage 的 Keep-Alive 对打开过的工具再加一层 LRU：超过保活上限时，
 * 最先打开、且「干净」的工具会在切走时被卸载，把内存还给系统。
 *
 * 但绝大多数工具（正则、密码、时间戳、JSON、翻译……）的输入只有一个
 * 组件内 useState，切走不卸载正是为了保住它 —— 卸载就等于用户输入凭空消失。
 * 所以淘汰前必须问一句「这个工具现在有没有会被丢的东西」。本总线就是那面旗：
 *  - 有输入/未保存结果/正在跑的任务 → 上报 true，永不淘汰；
 *  - 输入清空、任务结束、结果清掉 → 上报 false，重新变得可淘汰。
 *
 * 只报不订阅：ToolPage 淘汰时同步读一次即可，不需要让外壳跟着重渲染。
 */

import { useEffect } from 'react'

const dirtyIds = new Set<string>()

/** 工具自己上报是否「有未保存内容」。id 用 ToolPage 的 toolId */
export function setToolDirty(id: string, isDirty: boolean) {
  if (isDirty) dirtyIds.add(id)
  else dirtyIds.delete(id)
}

export function isToolDirty(id: string): boolean {
  return dirtyIds.has(id)
}

/**
 * 工具根组件里一行接上：`useToolDirty('regexp', !!(pattern || testText))`。
 * 卸载（包括被 LRU 淘汰）时自动清掉，避免标志留在总线上把下次打开也标脏。
 */
export function useToolDirty(id: string, isDirty: boolean) {
  useEffect(() => {
    setToolDirty(id, isDirty)
  }, [id, isDirty])
  useEffect(() => () => setToolDirty(id, false), [id])
}
