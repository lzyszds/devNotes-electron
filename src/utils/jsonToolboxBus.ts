import type { JsonToolboxMode } from '../types'

/*
 * JSON 工具箱的深链接通道，从 JsonToolbox.tsx 抽出来单独成文件。
 *
 * App.openTool 在首屏就要把旧 id（json-diff 等）解析成工具箱子模式并发请求；
 * 如果 requestJsonToolboxMode 还挂在 JsonToolbox.tsx 上，App 静态导入它会
 * 把整个 JSON 工具箱（连带三个子工具）的首屏 lazy 拆分包击穿——首屏就把它们
 * 拉回来了。总线本身只有两个变量，单独放这里，双方都从这里取，lazy 才真正生效。
 *
 * 语义：工具箱未挂载时先存 pendingMode，挂载即消费一次；已挂载则直接广播切模式。
 */

let pendingMode: JsonToolboxMode | null = null
const modeListeners = new Set<(m: JsonToolboxMode) => void>()

export function requestJsonToolboxMode(mode: JsonToolboxMode): void {
  pendingMode = mode
  modeListeners.forEach((fn) => fn(mode))
}

/** 工具箱挂载时取走一次性深链接请求（取走即清空，StrictMode 双跑也不丢） */
export function takePendingJsonToolboxMode(): JsonToolboxMode | null {
  const mode = pendingMode
  pendingMode = null
  return mode
}

/** 订阅运行时模式切换（工具箱已挂载时收到新请求） */
export function subscribeJsonToolboxMode(listener: (m: JsonToolboxMode) => void): () => void {
  modeListeners.add(listener)
  return () => {
    modeListeners.delete(listener)
  }
}
