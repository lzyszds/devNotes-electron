/*
 * 智聊「应用工具」协议。
 *
 * 模型侧走 OpenAI 兼容的 function calling；本地用同一份注册表执行。
 * 会话里只落精简后的 AiToolCallRecord（给 UI 卡片 + 下次续聊不需要重跑）。
 */

/** OpenAI tools[] 里单个 function 的 JSON Schema 片段 */
export type AiAppToolParameters = {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
  additionalProperties?: boolean
}

export type AiAppToolDefinition = {
  name: string
  /** 对话卡片上的中文名 */
  label: string
  description: string
  parameters: AiAppToolParameters
  execute: (args: Record<string, unknown>) => Promise<AiAppToolExecuteResult>
}

export type AiAppToolPreview =
  | { type: 'image'; dataUrl: string; alt?: string }
  | { type: 'link'; url: string; title?: string }

/** handler 执行完交给 loop 的结果 */
export type AiAppToolExecuteResult = {
  ok: boolean
  /** 塞回模型的 tool 消息正文（尽量短、结构化） */
  contentForModel: string
  /** 卡片上一行摘要 */
  summary: string
  preview?: AiAppToolPreview
  error?: string
}

/** 落在助手消息上的一次调用记录 */
export type AiToolCallRecord = {
  id: string
  name: string
  label: string
  args: Record<string, unknown>
  ok: boolean
  summary: string
  preview?: AiAppToolPreview
  error?: string
  durationMs: number
}

/** 发给兼容接口的 tools 条目 */
export type OpenAiToolSpec = {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: AiAppToolParameters
  }
}

/** 流式拼出来的一次 tool_call */
export type StreamToolCall = {
  id: string
  name: string
  arguments: string
}
