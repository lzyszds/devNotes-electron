/*
 * AI 研判工具。
 *
 * 主对话遇到「需要第二视角审阅」的内容（代码 / 方案 / 文档 / 数据 / 交易计划…）时，
 * 可以把它交给这个工具：工具用当前 AI 渠道发起一次独立的研判调用，拿回结构化结论，
 * 主模型再把结论整合进最终回答。本质是一次带研判专用提示词的二次 AI 调用。
 *
 * - 复用当前渠道配置（与主对话同源），不额外要求用户配置；
 * - 内部请求不带 tools，避免工具递归；
 * - 研判提示词要求固定分节（结论 / 风险 / 问题 / 建议 / 评分），摘要从「综合结论」里取。
 */

import { chatStream, type ChatMessagePayload } from '../aiChatStream'
import { getCachedAiChannel, isAiChannelConfigured, loadAiChannel } from '../aiChannel'
import type { AiAppToolDefinition, AiAppToolExecuteResult } from './types'

type AspectKey = 'general' | 'code' | 'security' | 'performance' | 'finance' | 'risk' | 'document'

const ASPECT_LABEL: Record<AspectKey, string> = {
  general: '综合研判',
  code: '代码审查',
  security: '安全研判',
  performance: '性能研判',
  finance: '金融交易研判',
  risk: '风险研判',
  document: '文档方案研判',
}

const ASPECT_FOCUS: Record<AspectKey, string> = {
  general: '从正确性、完整性、可行性与潜在风险四个维度综合评估',
  code: '重点检查逻辑错误、边界条件、并发与资源泄漏、可维护性与编码规范',
  security: '重点排查注入、越权、敏感信息泄露、加密鉴权缺陷与依赖风险',
  performance: '重点分析时间与空间复杂度、热点瓶颈、内存与 IO 开销及可优化点',
  finance: '重点评估盈亏比、仓位与杠杆风险、止损止盈设置、极端行情下的回撤',
  risk: '系统识别潜在风险点、发生概率与影响面，并给出缓释措施',
  document: '重点评估结构逻辑、表达清晰度、遗漏与歧义、结论与论据的一致性',
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

function failResult(error: string): AiAppToolExecuteResult {
  return {
    ok: false,
    contentForModel: JSON.stringify({ ok: false, error }),
    summary: error,
    error,
  }
}

/** 从研判正文里抽出「综合结论」那一段，用于卡片摘要 */
function pickVerdict(report: string): string {
  const matched = report.match(/##\s*综合结论\s*\n+([\s\S]*?)(?:\n##|$)/)
  if (matched && matched[1].trim()) return matched[1].trim()
  const firstLine = report.split('\n').map((l) => l.trim()).find(Boolean)
  return firstLine || '已完成研判'
}

const aiJudgment: AiAppToolDefinition = {
  name: 'ai_judgment',
  label: 'AI研判',
  description:
    '对给定内容（代码 / 方案 / 文档 / 数据 / 交易计划等）进行一次独立的深度研判，输出综合结论、主要风险、存在问题、优化建议与评分。用于需要第二视角审阅、风险排查、方案评估的场景。调用时必须把待研判的原文完整放入 content。',
  parameters: {
    type: 'object',
    properties: {
      content: {
        type: 'string',
        description: '待研判的完整内容原文（代码 / 方案 / 文档 / 数据 / 计划等）',
      },
      aspect: {
        type: 'string',
        enum: ['general', 'code', 'security', 'performance', 'finance', 'risk', 'document'],
        description: '研判侧重方向；省略则按 general 综合研判',
      },
      focus: {
        type: 'string',
        description: '用户特别关注的研判点或背景说明，可省略',
      },
    },
    required: ['content'],
    additionalProperties: false,
  },
  async execute(args) {
    const content = asString(args.content)
    if (!content) return failResult('缺少待研判的内容')

    const aspectRaw = asString(args.aspect) as AspectKey
    const aspect: AspectKey = aspectRaw in ASPECT_LABEL ? aspectRaw : 'general'
    const focus = asString(args.focus)

    let config = getCachedAiChannel()
    if (!isAiChannelConfigured(config)) {
      try {
        config = await loadAiChannel()
      } catch {
        /* 忽略，走下面的未配置分支 */
      }
    }
    if (!isAiChannelConfigured(config) || !config.model.trim()) {
      return failResult('尚未配置 AI 渠道，无法进行研判')
    }

    const systemPrompt = [
      `你是一名资深的${ASPECT_LABEL[aspect]}专家。`,
      `请对用户提供的内容进行专业研判：${ASPECT_FOCUS[aspect]}。`,
      '严格按以下 Markdown 结构输出，不要寒暄、不要复述原文：',
      '## 综合结论',
      '（一段话给出总体判断与推荐意见）',
      '## 主要风险',
      '（逐条列出，括号标注严重程度：高 / 中 / 低）',
      '## 存在问题',
      '（逐条列出具体问题，能定位到原文位置更好）',
      '## 优化建议',
      '（逐条给出可执行的改进建议）',
      '## 综合评分',
      '（X/100，并给一句理由）',
      focus ? `用户特别关注：${focus}` : '',
    ]
      .filter(Boolean)
      .join('\n')

    const messages: ChatMessagePayload[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content },
    ]

    try {
      const result = await chatStream({
        messages,
        config,
        temperature: 0.3,
        onDelta: () => {},
      })
      if (!result.ok || !result.text.trim()) {
        return failResult(result.error || '研判未产生有效结论')
      }
      const report = result.text.trim()
      return {
        ok: true,
        contentForModel: JSON.stringify({
          ok: true,
          aspect: ASPECT_LABEL[aspect],
          report,
          note: '以上为独立研判意见，请结合上下文整合呈现给用户，并注明这是研判参考而非绝对结论。',
        }),
        summary: `已完成${ASPECT_LABEL[aspect]} · ${clip(pickVerdict(report), 60)}`,
      }
    } catch (err) {
      return failResult(err instanceof Error ? err.message : '研判执行异常')
    }
  },
}

export const AI_JUDGE_HANDLERS: AiAppToolDefinition[] = [aiJudgment]
