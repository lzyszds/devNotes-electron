/*
 * 应用工具注册表：定义表 → OpenAI tools 规格 → 按名执行。
 * 后续加工具只改 handlers，不必碰 loop / UI。
 * 勾选过滤：toOpenAiToolSpecs / buildAppToolsSystemHint / execute 都认 enabledNames。
 */

import { APP_TOOL_HANDLERS } from './handlers'
import type {
  AiAppToolDefinition,
  AiAppToolExecuteResult,
  AiToolCallRecord,
  OpenAiToolSpec,
  StreamToolCall,
} from './types'

const byName = new Map<string, AiAppToolDefinition>(
  APP_TOOL_HANDLERS.map((t) => [t.name, t]),
)

export function listAppTools(): AiAppToolDefinition[] {
  return APP_TOOL_HANDLERS
}

export function getAppTool(name: string): AiAppToolDefinition | undefined {
  return byName.get(name)
}

function resolveEnabled(enabledNames?: string[] | null): AiAppToolDefinition[] {
  if (!enabledNames || enabledNames.length === 0) return []
  const set = new Set(enabledNames)
  return APP_TOOL_HANDLERS.filter((t) => set.has(t.name))
}

/** 塞进 chat completions 请求体的 tools 数组（只含已勾选） */
export function toOpenAiToolSpecs(enabledNames?: string[] | null): OpenAiToolSpec[] {
  return resolveEnabled(enabledNames).map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: `${t.label}：${t.description}`,
      parameters: t.parameters,
    },
  }))
}

/** 拼进 system prompt 的短说明；未勾选时返回空串 */
export function buildAppToolsSystemHint(enabledNames?: string[] | null): string {
  const enabled = resolveEnabled(enabledNames)
  if (!enabled.length) return ''
  const lines = enabled.map((t) => `- ${t.name}（${t.label}）：${t.description}`)
  const extra = [
    enabled.some((t) => t.name === 'market_portfolio')
      ? '涉及持仓规划时：先调用 market_portfolio 拿真实仓位，再给分步建议；明确这是分析而非下单指令，并提示风险。'
      : '',
    enabled.some((t) => t.name === 'manage_proxy' || t.name === 'update_ai_config')
      ? '涉及改配置时：先 read_config 读现状（策略组 tag / 节点 id / 规则 id 以读到的为准），把要改的内容讲清楚并得到用户同意后，再带 confirm=true 调用写入工具；不要把配置里的密钥原文复述给用户。'
      : '',
  ]
    .filter(Boolean)
    .join('\n')
  return [
    '【应用内工具】你可以直接调用本应用提供的、用户已勾选的工具获取实时数据或生成产物，不要凭空编造行情、持仓、天气、IP 归属等信息。',
    '当前可用工具：',
    ...lines,
    '需要查数 / 生成产物时优先 tool call；普通知识问答不必调用。',
    extra,
  ]
    .filter(Boolean)
    .join('\n')
}

function parseArgs(raw: string): Record<string, unknown> {
  const trimmed = raw?.trim()
  if (!trimmed) return {}
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return { value: parsed }
  } catch {
    return { _raw: trimmed }
  }
}

/**
 * 执行工具：同时给出落库卡片记录 + 回给模型的完整 content。
 * enabledNames 有值时，未勾选的工具直接拒绝（防模型胡调）。
 * signal 用于长耗时工具被「停止」打断。
 */
export async function executeAppToolCallFull(
  call: StreamToolCall,
  enabledNames?: string[] | null,
  signal?: AbortSignal,
): Promise<{
  record: AiToolCallRecord
  contentForModel: string
}> {
  const started = performance.now()
  const args = parseArgs(call.arguments)
  const id = call.id || `tool_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

  if (enabledNames && !enabledNames.includes(call.name)) {
    const error = `工具「${call.name}」未启用，请让用户在输入台勾选后再试`
    return {
      record: {
        id,
        name: call.name,
        label: getAppTool(call.name)?.label || call.name,
        args,
        ok: false,
        summary: error,
        error,
        durationMs: Math.round(performance.now() - started),
      },
      contentForModel: JSON.stringify({ ok: false, error }),
    }
  }

  const tool = byName.get(call.name)
  if (!tool) {
    const error = `未知工具：${call.name}`
    return {
      record: {
        id,
        name: call.name,
        label: call.name,
        args,
        ok: false,
        summary: error,
        error,
        durationMs: Math.round(performance.now() - started),
      },
      contentForModel: JSON.stringify({ ok: false, error }),
    }
  }

  let result: AiAppToolExecuteResult
  try {
    /*
     * 长耗时工具（测速 / ping）内部未必吃 signal；用 Promise.race
     * 让用户点停止后本轮工具调用也能立刻结束。
     */
    const running = tool.execute(args)
    result = signal
      ? await Promise.race([
          running,
          new Promise<AiAppToolExecuteResult>((_, reject) => {
            if (signal.aborted) {
              reject(new DOMException('对话已中止', 'AbortError'))
              return
            }
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('对话已中止', 'AbortError')),
              { once: true },
            )
          }),
        ])
      : await running
  } catch (err) {
    const aborted =
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.message === '对话已中止')
    const message = aborted
      ? '对话已中止'
      : err instanceof Error
        ? err.message
        : '工具执行异常'
    result = {
      ok: false,
      contentForModel: JSON.stringify({ ok: false, error: message }),
      summary: message,
      error: message,
    }
  }

  return {
    record: {
      id,
      name: tool.name,
      label: tool.label,
      args,
      ok: result.ok,
      summary: result.summary,
      preview: result.preview,
      error: result.error,
      durationMs: Math.round(performance.now() - started),
    },
    contentForModel: result.contentForModel,
  }
}

/** 只要卡片记录时用（不关心回给模型的正文） */
export async function executeAppToolCall(
  call: StreamToolCall,
  enabledNames?: string[] | null,
  signal?: AbortSignal,
): Promise<AiToolCallRecord> {
  const { record } = await executeAppToolCallFull(call, enabledNames, signal)
  return record
}
