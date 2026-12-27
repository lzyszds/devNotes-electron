/*
 * 截图原位 OCR 文本翻译调度。
 *
 * 为什么独立成模块而不是直接塞进 CaptureOverlay.tsx：
 * 1. 截图窗口是独立渲染进程，启动时不会挂载 TranslateContext，需要主动按需读取
 *    electron-store 里的翻译引擎偏好、API 配置与全局 AI 渠道；
 * 2. 原位翻译要按 OCR 识别行一一对应返回译文，同时在用户未配置自定义接口或主引擎
 *    不可用时自动走容灾链（GTX / MyMemory / 已配置的云翻译），保证开箱即用。
 */
import { loadAiChannel } from '../../utils/aiChannel'
import { translateTextBatch, type TranslationAPI } from '../../utils/jsonI18nTranslate'
import {
  buildFallbackChain,
  isProvider,
  isProviderConfigured,
  loadTranslateConfig,
  resolveEffectiveOpenAI,
  type TranslateApiConfig,
} from '../../utils/translateConfig'
import { loadTranslatePrefs } from '../../utils/translatePrefs'

export type InlineTranslateTarget = 'zh' | 'en' | 'ja' | 'ko'

export const INLINE_TRANSLATE_TARGETS: ReadonlyArray<{ code: InlineTranslateTarget; label: string }> = [
  { code: 'zh', label: '中' },
  { code: 'en', label: '英' },
  { code: 'ja', label: '日' },
  { code: 'ko', label: '韩' },
]

/** 根据 OCR 识别文本的语种占比，自动推断默认目标语言：中文为主则译成英文，否则译成中文 */
export function inferDefaultTargetLang(lines: string[]): InlineTranslateTarget {
  const sample = lines.join(' ')
  const cjkCount = (sample.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latinCount = (sample.match(/[A-Za-z]/g) ?? []).length
  const kanaCount = (sample.match(/[\u3040-\u30ff]/g) ?? []).length
  const hangulCount = (sample.match(/[\uac00-\ud7af]/g) ?? []).length

  // 日文/韩文优先译成中文
  if (kanaCount > 2 || hangulCount > 2) return 'zh'
  // 明显以中文为主（汉字数不少于拉丁字母数的 1/3 且至少有 2 个汉字）则默认译成英文
  if (cjkCount >= 2 && cjkCount * 3 >= latinCount) return 'en'
  return 'zh'
}

/** MyMemory 不接受 sourceLang='auto'，按字符集粗推断一个源语言供兜底使用 */
function inferSourceForMyMemory(lines: string[], targetLang: InlineTranslateTarget): string {
  const sample = lines.join(' ')
  if (/[\u3040-\u30ff]/.test(sample)) return 'ja'
  if (/[\uac00-\ud7af]/.test(sample)) return 'ko'
  if (/[\u4e00-\u9fff]/.test(sample)) return 'zh'
  if (/[A-Za-z]/.test(sample)) return 'en'
  return targetLang === 'zh' ? 'en' : 'zh'
}

export interface InlineOcrTranslateOutcome {
  ok: boolean
  results: string[]
  error?: string
}

function buildEffectiveProviderConfig(
  api: TranslationAPI,
  config: TranslateApiConfig,
): TranslateApiConfig {
  if (api !== 'openai') return config
  return {
    ...config,
    provider: 'openai',
    openai: resolveEffectiveOpenAI(config),
  }
}

/**
 * 批量翻译 OCR 识别行，返回与输入 lines 等长、按索引一一对应的译文数组。
 */
export async function translateOcrLines(
  lines: string[],
  targetLang: InlineTranslateTarget,
  signal?: AbortSignal,
): Promise<InlineOcrTranslateOutcome> {
  if (lines.length === 0) return { ok: true, results: [] }
  if (signal?.aborted) return { ok: false, results: lines.slice(), error: '已取消' }

  // 独立截图窗口可能尚未预热配置缓存，先并行读一次 store
  const [prefs, config] = await Promise.all([
    loadTranslatePrefs(),
    loadTranslateConfig(),
    loadAiChannel(),
  ])
  if (signal?.aborted) return { ok: false, results: lines.slice(), error: '已取消' }

  // 选定主引擎：若用户偏好的自定义引擎未配置完整，直接从免 Key 的 gtx 起步
  let primary: TranslationAPI = prefs.api
  if (isProvider(primary) && !isProviderConfigured({ ...config, provider: primary })) {
    primary = 'gtx'
  }

  const candidates: TranslationAPI[] = [primary, ...buildFallbackChain(primary, config)]
  let lastError = '翻译失败'

  for (const candidate of candidates) {
    if (signal?.aborted) return { ok: false, results: lines.slice(), error: '已取消' }

    const sourceLang =
      candidate === 'mymemory' ? inferSourceForMyMemory(lines, targetLang) : 'auto'
    if (candidate === 'mymemory' && sourceLang === targetLang) continue

    const res = await translateTextBatch({
      texts: lines,
      sourceLang,
      targetLang,
      api: candidate,
      providerConfig: buildEffectiveProviderConfig(candidate, config),
      signal,
    })

    if (signal?.aborted) return { ok: false, results: lines.slice(), error: '已取消' }
    if (res.ok) {
      return { ok: true, results: res.results }
    }
    if (res.error) lastError = res.error
  }

  return { ok: false, results: lines.slice(), error: lastError }
}
