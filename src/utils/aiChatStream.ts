import { platform } from '../platform'
/*
 * AI 在线会话：流式 SSE 通信核心驱动。
 *
 * 核心特性：
 * 1. 深度适配 Electron 主进程代理（绕过浏览器 CORS，统一走系统/手动代理网络链路）；
 * 2. 具备浏览器端 Web fetch ReadableStream 降级兜底能力；
 * 3. 完美支持 DeepSeek-R1、Qwen-Thinking 等推理模型的深度思考（Reasoning Content / <think>）；
 * 4. 统计首字命中耗时（First Token Latency），保障极致的打字机交互质感；
 * 5. 健壮的网络分块（Chunk）拼帧算法，杜绝多字节字符与拆行 JSON 乱码；
 * 6. OpenAI 兼容 function calling：流式拼合 tool_calls，供应用工具循环使用。
 */

import { buildChatUrl, type AiChannelConfig } from './aiChannel'
import type { OpenAiToolSpec, StreamToolCall } from './aiAppTools/types'

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type ChatMessagePayload =
  | {
      role: 'system' | 'user'
      content: string | ChatContentPart[]
    }
  | {
      role: 'assistant'
      content: string | ChatContentPart[] | null
      tool_calls?: {
        id: string
        type: 'function'
        function: { name: string; arguments: string }
      }[]
      reasoning_content?: string
    }
  | {
      role: 'tool'
      tool_call_id: string
      content: string
    }

export interface StreamChatOptions {
  messages: ChatMessagePayload[]
  config: AiChannelConfig
  temperature?: number
  /** OpenAI 兼容 tools；不传则纯聊天 */
  tools?: OpenAiToolSpec[]
  toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } }
  /**
   * 工具轮次常见「只有 tool_calls、正文为空」——允许把这种情况算成功。
   * 默认 false，保持旧行为。
   */
  allowEmpty?: boolean
  /** 每次收到增量正文时的回调 */
  onDelta: (delta: string, full: string) => void
  /** 收到深度思考（DeepSeek-R1 等推理模型）增量时的回调 */
  onReasoningDelta?: (deltaReasoning: string, fullReasoning: string) => void
  /** 首字返回耗时（毫秒） */
  onFirstToken?: (elapsedMs: number) => void
  /** 中断信号 */
  signal?: AbortSignal
}

export interface StreamChatResult {
  ok: boolean
  text: string
  reasoning: string
  toolCalls?: StreamToolCall[]
  finishReason?: string
  error?: string
  elapsedMs: number
}

function makeRequestId(): string {
  return `ai-chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function finalizeToolCalls(
  accum: Map<number, { id: string; name: string; arguments: string }>,
): StreamToolCall[] {
  return [...accum.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => ({
      id: v.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: v.name,
      arguments: v.arguments || '{}',
    }))
    .filter((c) => c.name)
}

export async function chatStream(options: StreamChatOptions): Promise<StreamChatResult> {
  const {
    messages,
    config,
    temperature = 0.7,
    tools,
    toolChoice,
    allowEmpty = false,
    onDelta,
    onReasoningDelta,
    onFirstToken,
    signal,
  } = options

  const startedAt = performance.now()
  let firstTokenReported = false

  const url = buildChatUrl(config.baseUrl)
  if (!url) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      error: '请先在「系统设置 → AI 渠道」中配置 Base URL 与模型',
      elapsedMs: 0,
    }
  }
  if (!config.model.trim()) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      error: '当前 AI 渠道未指定模型名称',
      elapsedMs: 0,
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  }
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`
  }

  const bodyObj: Record<string, unknown> = {
    model: config.model.trim(),
    messages,
    stream: true,
    temperature,
  }
  if (tools?.length) {
    bodyObj.tools = tools
    bodyObj.tool_choice = toolChoice ?? 'auto'
  }
  const requestBody = JSON.stringify(bodyObj)

  let fullText = ''
  let fullReasoning = ''
  let buffer = ''
  let isDone = false
  let failure: string | undefined
  let finishReason: string | undefined
  const toolCallsAccum = new Map<number, { id: string; name: string; arguments: string }>()

  // 内部思考标签状态检测（针对部分模型将 <think> 直接拼在 content 里的情况）
  let isInsideThinkTag = false

  const reportFirstToken = () => {
    if (!firstTokenReported) {
      firstTokenReported = true
      onFirstToken?.(Math.round(performance.now() - startedAt))
    }
  }

  const buildResult = (): StreamChatResult => {
    const elapsedMs = Math.round(performance.now() - startedAt)
    const toolCalls = finalizeToolCalls(toolCallsAccum)
    if (failure) {
      return {
        ok: false,
        text: fullText,
        reasoning: fullReasoning,
        toolCalls: toolCalls.length ? toolCalls : undefined,
        finishReason,
        error: failure,
        elapsedMs,
      }
    }
    const hasPayload = !!fullText || !!fullReasoning || toolCalls.length > 0
    if (!hasPayload && !allowEmpty) {
      return {
        ok: false,
        text: '',
        reasoning: '',
        error: 'AI 模型未返回任何回复内容',
        elapsedMs,
      }
    }
    return {
      ok: true,
      text: fullText,
      reasoning: fullReasoning,
      toolCalls: toolCalls.length ? toolCalls : undefined,
      finishReason,
      elapsedMs,
    }
  }

  const handleLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed || !trimmed.startsWith('data:')) return
    const payload = trimmed.slice(5).trim()
    if (payload === '[DONE]') {
      isDone = true
      return
    }

    try {
      const parsed = JSON.parse(payload)
      if (parsed?.error) {
        failure = parsed.error.message || '服务商返回错误'
        isDone = true
        return
      }

      const choice = parsed?.choices?.[0]
      const delta = choice?.delta
      if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
        finishReason = choice.finish_reason
      }

      // 0. 流式拼合 tool_calls（按 index 累加 arguments）
      const streamedCalls = delta?.tool_calls
      if (Array.isArray(streamedCalls)) {
        reportFirstToken()
        for (const tc of streamedCalls) {
          const idx = typeof tc?.index === 'number' ? tc.index : 0
          const prev = toolCallsAccum.get(idx) || { id: '', name: '', arguments: '' }
          if (typeof tc?.id === 'string' && tc.id) prev.id = tc.id
          const fn = tc?.function
          if (typeof fn?.name === 'string' && fn.name) {
            /* 多数网关首包给全名；少数会切段，用累加兜底 */
            prev.name = prev.name ? prev.name + fn.name : fn.name
          }
          if (typeof fn?.arguments === 'string' && fn.arguments) {
            prev.arguments += fn.arguments
          }
          toolCallsAccum.set(idx, prev)
        }
      }

      // 1. 优先提取专门的 reasoning_content（DeepSeek-R1 / NVIDIA NIM 等官方规范）
      const reasoningDelta = delta?.reasoning_content
      if (typeof reasoningDelta === 'string' && reasoningDelta) {
        reportFirstToken()
        fullReasoning += reasoningDelta
        onReasoningDelta?.(reasoningDelta, fullReasoning)
      }

      // 2. 提取正文 delta
      const contentDelta = delta?.content
      if (typeof contentDelta === 'string' && contentDelta) {
        reportFirstToken()

        // 容错处理：若模型将 <think> 放在 content 中
        if (contentDelta.includes('<think>')) {
          isInsideThinkTag = true
          const parts = contentDelta.split('<think>')
          if (parts[0]) {
            fullText += parts[0]
            onDelta(parts[0], fullText)
          }
          if (parts[1]) {
            fullReasoning += parts[1]
            onReasoningDelta?.(parts[1], fullReasoning)
          }
          return
        }

        if (contentDelta.includes('</think>')) {
          isInsideThinkTag = false
          const parts = contentDelta.split('</think>')
          if (parts[0]) {
            fullReasoning += parts[0]
            onReasoningDelta?.(parts[0], fullReasoning)
          }
          if (parts[1]) {
            fullText += parts[1]
            onDelta(parts[1], fullText)
          }
          return
        }

        if (isInsideThinkTag) {
          fullReasoning += contentDelta
          onReasoningDelta?.(contentDelta, fullReasoning)
        } else {
          fullText += contentDelta
          onDelta(contentDelta, fullText)
        }
      }
    } catch {
      // 遇到被截断的 JSON 碎片，留在 buffer 下一个 chunk 拼合
    }
  }

  // ================= 优先走 Electron 原生 Stream 代理 =================
  const api = platform.native
  if (api?.startTranslateStream && api?.onTranslateStreamChunk && api?.onTranslateStreamEnd) {
    const startTranslateStream = api.startTranslateStream
    const onTranslateStreamChunk = api.onTranslateStreamChunk
    const onTranslateStreamEnd = api.onTranslateStreamEnd
    const abortTranslateStream = api.abortTranslateStream
    const requestId = makeRequestId()

    return new Promise<StreamChatResult>((resolve) => {
      let settled = false
      const cleanup = () => {
        offChunk?.()
        offEnd?.()
        offAbort?.()
      }

      const finish = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve(buildResult())
      }

      const offChunk = onTranslateStreamChunk((data) => {
        if (data.requestId !== requestId) return
        buffer += data.chunk
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        lines.forEach(handleLine)
        if (isDone) finish()
      })

      const offEnd = onTranslateStreamEnd((data) => {
        if (data.requestId !== requestId) return
        if (buffer.trim()) handleLine(buffer)
        if (data.error) failure = data.error
        finish()
      })

      const offAbort = signal
        ? (() => {
            const onAbort = () => {
              void abortTranslateStream?.(requestId)
              failure = '对话已中止'
              finish()
            }
            signal.addEventListener('abort', onAbort)
            return () => signal.removeEventListener('abort', onAbort)
          })()
        : undefined

      // 启动失败时 done 事件可能永远不来：不接 catch 监听器就永不摘除，Promise 也挂死
      const failStart = (err: unknown) => {
        if (settled) return
        failure = err instanceof Error ? err.message : '连接失败'
        finish()
      }
      Promise.resolve(
        startTranslateStream({
          requestId,
          url,
          method: 'POST',
          headers,
          body: requestBody,
          timeout: 180000,
        }) as unknown,
      ).catch(failStart)
    })
  }

  // ================= 浏览器 / Web 降级实现 (fetch ReadableStream) =================
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: requestBody,
      signal,
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      return {
        ok: false,
        text: '',
        reasoning: '',
        error: `HTTP ${response.status}：${errText.slice(0, 300) || response.statusText}`,
        elapsedMs: Math.round(performance.now() - startedAt),
      }
    }

    if (!response.body) {
      return {
        ok: false,
        text: '',
        reasoning: '',
        error: '当前环境不支持 ReadableStream 流式响应',
        elapsedMs: Math.round(performance.now() - startedAt),
      }
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.forEach(handleLine)
      if (isDone) break
    }

    if (buffer.trim()) handleLine(buffer)

    return buildResult()
  } catch (err: any) {
    const elapsedMs = Math.round(performance.now() - startedAt)
    if (signal?.aborted) {
      return {
        ok: false,
        text: fullText,
        reasoning: fullReasoning,
        toolCalls: finalizeToolCalls(toolCallsAccum),
        error: '对话已中止',
        elapsedMs,
      }
    }
    return {
      ok: false,
      text: fullText,
      reasoning: fullReasoning,
      toolCalls: finalizeToolCalls(toolCallsAccum),
      error: err?.message || '网络连接异常',
      elapsedMs,
    }
  }
}
