/*
 * 智聊应用工具循环：发 tools → 收 tool_calls → 本地执行 → 再问模型，直到出正文或达上限。
 *
 * 渠道若不支持 function calling（常见报错里带 tools / tool_calls / function），
 * 自动剥掉 tools 再试一次，避免整轮对话直接失败。
 *
 * enabledToolNames 为空则退化为纯聊天；只把用户勾选的工具塞给模型。
 */

import {
  chatStream,
  type ChatMessagePayload,
  type StreamChatOptions,
  type StreamChatResult,
} from '../aiChatStream'
import {
  buildAppToolsSystemHint,
  executeAppToolCallFull,
  toOpenAiToolSpecs,
} from './registry'
import type { AiToolCallRecord } from './types'

const MAX_TOOL_ROUNDS = 4

export type AppToolLoopOptions = Omit<StreamChatOptions, 'messages'> & {
  messages: ChatMessagePayload[]
  /** 用户勾选的工具名；空 / 省略 = 不启用工具 */
  enabledToolNames?: string[]
  /** 每执行完一个工具回调一次（用于流式卡片） */
  onToolRecord?: (records: AiToolCallRecord[]) => void
}

export type AppToolLoopResult = Omit<StreamChatResult, 'toolCalls'> & {
  toolCalls: AiToolCallRecord[]
  /** 本轮是否因为渠道不支持 tools 而降级 */
  toolsDegraded?: boolean
}

function looksLikeToolsUnsupported(error?: string): boolean {
  if (!error) return false
  const e = error.toLowerCase()
  return (
    e.includes('tool') ||
    e.includes('function') ||
    e.includes('tool_choice') ||
    e.includes('does not support') ||
    e.includes('not supported') ||
    e.includes('unknown field') ||
    e.includes('unsupported')
  )
}

function injectToolsHint(
  messages: ChatMessagePayload[],
  enabledToolNames: string[],
): ChatMessagePayload[] {
  const hint = buildAppToolsSystemHint(enabledToolNames)
  if (!hint) return messages
  const next = messages.map((m) => ({ ...m }))
  const sys = next.find((m) => m.role === 'system')
  if (sys && typeof sys.content === 'string') {
    sys.content = `${sys.content}\n\n${hint}`
    return next
  }
  return [{ role: 'system', content: hint }, ...next]
}

export async function chatWithAppTools(options: AppToolLoopOptions): Promise<AppToolLoopResult> {
  const {
    enabledToolNames = [],
    onToolRecord,
    messages: inputMessages,
    ...streamOpts
  } = options

  const enabled = enabledToolNames.filter(Boolean)
  const tools = toOpenAiToolSpecs(enabled)

  if (!tools.length) {
    const result = await chatStream({ ...streamOpts, messages: inputMessages })
    return { ...result, toolCalls: [] }
  }

  let messages = injectToolsHint(inputMessages, enabled)
  const allRecords: AiToolCallRecord[] = []
  let toolsDegraded = false
  let last: StreamChatResult | null = null

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (streamOpts.signal?.aborted) {
      return {
        ok: false,
        text: last?.text || '',
        reasoning: last?.reasoning || '',
        error: '对话已中止',
        elapsedMs: last?.elapsedMs || 0,
        toolCalls: allRecords,
        toolsDegraded,
      }
    }

    let result = await chatStream({
      ...streamOpts,
      messages,
      tools: toolsDegraded ? undefined : tools,
      toolChoice: toolsDegraded ? undefined : 'auto',
      /*
       * 工具轮次里模型可能只吐 tool_calls、正文为空 —— 这是正常的，
       * 不要被 chatStream「未返回任何回复」判成失败。
       */
      allowEmpty: !toolsDegraded,
    })

    /* 渠道拒收 tools：剥掉再打一轮，本会话后续也不再带 tools */
    if (!result.ok && !toolsDegraded && looksLikeToolsUnsupported(result.error)) {
      toolsDegraded = true
      result = await chatStream({
        ...streamOpts,
        messages,
        allowEmpty: false,
      })
      last = result
      break
    }

    last = result

    if (!result.ok) break

    const calls = result.toolCalls ?? []
    if (!calls.length) {
      /*
       * allowEmpty 是为了「只有 tool_calls」的中间轮；最终若既无工具也无正文，
       * 仍按失败处理，避免空白气泡落库。
       */
      if (!result.text && !result.reasoning) {
        last = {
          ...result,
          ok: false,
          error: result.error || 'AI 模型未返回任何回复内容',
        }
      }
      break
    }

    /* 把助手的 tool_calls 消息写进上下文，再追加每条 tool 结果 */
    messages = [
      ...messages,
      {
        role: 'assistant',
        content: result.text || null,
        tool_calls: calls.map((c) => ({
          id: c.id,
          type: 'function' as const,
          function: { name: c.name, arguments: c.arguments || '{}' },
        })),
      },
    ]

    for (const call of calls) {
      if (streamOpts.signal?.aborted) {
        return {
          ok: false,
          text: last.text,
          reasoning: last.reasoning,
          error: '对话已中止',
          elapsedMs: last.elapsedMs,
          toolCalls: allRecords,
          toolsDegraded,
        }
      }
      const { record, contentForModel } = await executeAppToolCallFull(
        call,
        enabled,
        streamOpts.signal,
      )
      allRecords.push(record)
      onToolRecord?.([...allRecords])

      if (streamOpts.signal?.aborted || record.error === '对话已中止') {
        return {
          ok: false,
          text: last.text,
          reasoning: last.reasoning,
          error: '对话已中止',
          elapsedMs: last.elapsedMs,
          toolCalls: allRecords,
          toolsDegraded,
        }
      }

      messages = [
        ...messages,
        {
          role: 'tool',
          tool_call_id: record.id,
          content: contentForModel,
        },
      ]
    }

    /*
     * 工具轮次的正文通常是空的；下一轮开始前清掉流式缓冲，
     * 避免偶发的半截字残在卡片上，直到最终回答覆盖。
     */
    streamOpts.onDelta('', '')
    streamOpts.onReasoningDelta?.('', '')
  }

  if (!last) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      error: '工具循环未产生结果',
      elapsedMs: 0,
      toolCalls: allRecords,
      toolsDegraded,
    }
  }

  return {
    ...last,
    toolCalls: allRecords,
    toolsDegraded,
  }
}
