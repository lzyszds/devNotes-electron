/*
 * ws 的最小类型声明。
 *
 * 仓库没有装 @types/ws，但 ws 的 ESM 入口（wrapper.mjs）是无类型模块，
 * 直接 `import WebSocket from 'ws'` 会触发 TS7016。这里只声明 clashApi 用到的
 * 表面（构造 / open / message / error / close / close()），不是完整的 ws 类型。
 *
 * @types/ws 一旦装进 devDependencies，删掉这个文件并把 clashApi 的
 * `require('ws')` 换成默认导入即可。
 */
declare class DevNotesWebSocket {
  constructor(url: string, options?: { headers?: Record<string, string>; handshakeTimeout?: number })
  on(event: 'open', listener: () => void): this
  on(event: 'error', listener: (error: Error) => void): this
  on(event: 'close', listener: (code?: number, reason?: string) => void): this
  on(event: 'message', listener: (data: { toString(): string }) => void): this
  close(): void
}

interface WebSocket extends DevNotesWebSocket {}
