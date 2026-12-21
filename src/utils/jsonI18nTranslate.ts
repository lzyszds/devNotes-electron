import {
  translateFetch,
  isGtxReachable,
  parseGtxSingleResponse,
  buildGtxSingleUrl,
  buildGtxBatchUrl,
  parseGtxBatchResponse,
  gtxRequestHeaders,
  GTX_BATCH_MAX_ITEMS,
  GTX_BATCH_MAX_URL_LENGTH,
} from "./translateFetch";
import { runPool } from "./concurrencyPool";
import { protectTerms, restoreTerms, translateWithProtection } from "./termProtection";
import {
  isProvider,
  isProviderConfigured,
  providerLabel,
  type TranslateApiConfig,
  type TranslateProvider,
} from "./translateConfig";
import { translateWithLibreTranslate, translateWithOpenAI } from "./translateProviders";
import { translateWithTencent, translateWithVolcengine } from "./translateCloud";

export type TranslationAPI = "gtx" | "mymemory" | "openai" | "libretranslate" | "tencent" | "volcengine";

export const LANG_CODE_MAP: Record<string, string> = {
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  en: "en",
  ja: "ja",
  ko: "ko",
  fr: "fr",
  de: "de",
  es: "es",
  ru: "ru",
  pt: "pt",
  it: "it",
  ar: "ar",
  vi: "vi",
  th: "th",
  id: "id",
  ms: "ms",
  tr: "tr",
  pl: "pl",
  nl: "nl",
  hi: "hi",
};

const GTX_SINGLE_URLS = [
  "https://translate.googleapis.com/translate_a/single",
  "https://translate.google.com/translate_a/single",
];

export const DEFAULT_TEXT_CONCURRENCY = 12;
export const DEFAULT_LANG_CONCURRENCY = 3;

/**
 * GTX 批量请求的并发数。
 *
 * 以前每个字符串各发一个 GTX 请求（12 路并发），两千多条就是两千多次往返：
 * 又慢，又容易被 Google 限流 —— 失败的条目回落成原文，看起来就是「一半没翻译」。
 * 批量端点一次能翻几十条，这里按 4 路并发发大块，总请求数降到原来的 1/30 左右。
 * 批量失败时再整块退回单条通道，所以这个值偏保守也没关系。
 */
export const GTX_BATCH_CONCURRENCY = 4;

let gtxReachableCache: boolean | null = null;

export async function checkGtxReachable(force = false, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (!force && gtxReachableCache !== null) return gtxReachableCache;
  const reachable = await isGtxReachable(signal);
  if (signal?.aborted) return false;
  gtxReachableCache = reachable;
  return reachable;
}

export function resetGtxReachableCache() {
  gtxReachableCache = null;
}

async function translateOneGtx(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted || !text.trim()) return text;

  const sl = LANG_CODE_MAP[sourceLang] || sourceLang;
  const tl = LANG_CODE_MAP[targetLang] || targetLang;

  for (const url of GTX_SINGLE_URLS) {
    for (const useDj of [false, true]) {
      if (signal?.aborted) return text;
      try {
        const fullUrl = buildGtxSingleUrl(url, sl, tl, text, useDj);
        const result = await translateFetch(fullUrl, { timeout: 15000, signal });
        if (signal?.aborted) return text;

        if (result.status === 0 || result.error || !result.ok || !result.text) {
          continue;
        }

        const translated = parseGtxSingleResponse(result.text);
        if (translated) return translated;
      } catch {
        // try next
      }
    }
  }

  return text;
}

/**
 * 把一批文本切成能被 GTX 批量端点接受的块。
 *
 * 两条上限各自独立生效：转义后 URL 长度 ≤ GTX_BATCH_MAX_URL_LENGTH，
 * 条数 ≤ GTX_BATCH_MAX_ITEMS。空的 / 纯空白条目原样跳过（不送翻译也不算失败），
 * 返回结果里的索引始终指回原数组，方便写回。
 */
function chunkForGtxBatch(texts: string[]): Array<Array<{ index: number; text: string }>> {
  const baseLength = buildGtxBatchUrl("zh-CN", "en", []).length;
  const chunks: Array<Array<{ index: number; text: string }>> = [];
  let current: Array<{ index: number; text: string }> = [];
  let currentLength = baseLength;

  texts.forEach((text, index) => {
    if (!text.trim()) return;
    // URLSearchParams 的转义规则与这里保持一致，才能准确预估长度
    const encodedLength = new URLSearchParams({ q: text }).toString().length;
    if (
      current.length > 0 &&
      (current.length >= GTX_BATCH_MAX_ITEMS ||
        currentLength + encodedLength > GTX_BATCH_MAX_URL_LENGTH)
    ) {
      chunks.push(current);
      current = [];
      currentLength = baseLength;
    }
    current.push({ index, text });
    currentLength += encodedLength;
  });

  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * 一次批量请求。返回 null 表示整请求不可用（网络 / 非 2xx / 结构对不上），
 * 由调用方把这块拆小重试或退回单条通道。
 */
async function translateGtxChunk(
  chunk: Array<{ index: number; text: string }>,
  sl: string,
  tl: string,
  signal?: AbortSignal
): Promise<string[] | null> {
  if (signal?.aborted) return null;
  const url = buildGtxBatchUrl(sl, tl, chunk.map((item) => item.text));
  const result = await translateFetch(url, {
    timeout: 15000,
    signal,
    headers: gtxRequestHeaders(),
  });
  if (signal?.aborted || result.status === 0 || result.error || !result.ok) return null;
  return parseGtxBatchResponse(result.text, chunk.length);
}

/**
 * GTX 批量通道：块内并发，失败块二分后重试，最小块退回单条函数。
 *
 * 不直接丢弃失败块的原因：批量端点偶发 400 / 截断时，单条通道往往还是通的；
 * 而整块失败一个请求就重试二分，最多多打 log2(块大小) 次请求，代价很小。
 */
async function translateAllGtxBatch(
  texts: string[],
  sourceLang: string,
  targetLang: string,
  protectedTerms: string[],
  onProgress: ((done: number, total: number) => void) | undefined,
  shouldStop: (() => boolean) | undefined,
  signal?: AbortSignal
): Promise<string[]> {
  const sl = LANG_CODE_MAP[sourceLang] || sourceLang;
  const tl = LANG_CODE_MAP[targetLang] || targetLang;
  const results = texts.slice();

  /*
   * 保护词先替换成占位符再切块：占位符只有几个字符，不会把块撑爆；
   * 译文回来后再统一还原。与 translateWithProtection 走同一套 protectTerms /
   * restoreTerms，只是把「翻译那一步」推迟到批量请求里。
   */
  const protections = texts.map((text) =>
    text.trim() ? protectTerms(text, protectedTerms) : null
  );
  const submitTexts = texts.map((text, index) => protections[index]?.text ?? text);

  let done = 0;
  const chunks = chunkForGtxBatch(submitTexts);
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  onProgress?.(0, total);

  const runChunk = async (
    chunk: Array<{ index: number; text: string }>
  ): Promise<void> => {
    if (signal?.aborted || shouldStop?.()) return;
    if (chunk.length === 0) return;

    if (chunk.length === 1) {
      const [item] = chunk;
      results[item.index] = await translateOneGtx(item.text, sourceLang, targetLang, signal);
    } else {
      const translated = await translateGtxChunk(chunk, sl, tl, signal);
      if (translated) {
        chunk.forEach((item, i) => {
          results[item.index] = translated[i] || item.text;
        });
      } else {
        // 整块失败：对半拆开各重试一次，最小块走单条兜底
        const mid = Math.ceil(chunk.length / 2);
        await runChunk(chunk.slice(0, mid));
        await runChunk(chunk.slice(mid));
      }
    }

    done += chunk.length;
    onProgress?.(done, total);
  };

  await runPool(chunks, runChunk, GTX_BATCH_CONCURRENCY, undefined, shouldStop, signal);

  return results.map((text, index) => {
    const protection = protections[index];
    if (!protection || protection.slots.length === 0) return text;
    return restoreTerms(text, protection.slots, protectedTerms);
  });
}

async function translateOneMyMemory(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted || !text.trim()) return text;

  const sl = LANG_CODE_MAP[sourceLang] || sourceLang;
  const tl = LANG_CODE_MAP[targetLang] || targetLang;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${sl}|${tl}`;

  try {
    const response = await fetch(url, { signal });
    if (signal?.aborted || !response.ok) return text;
    const data = await response.json();
    if (signal?.aborted) return text;
    if (data.responseStatus === 200 && data.responseData?.translatedText) {
      return data.responseData.translatedText;
    }
  } catch {
    // fallback to original
  }
  return text;
}

export interface TranslateBatchOptions {
  texts: string[];
  sourceLang: string;
  targetLang: string;
  api: TranslationAPI;
  /** 自定义接口（openai / libretranslate）所需配置 */
  providerConfig?: TranslateApiConfig;
  textConcurrency?: number;
  protectedTerms?: string[];
  onProgress?: (done: number, total: number) => void;
  /** 返回 true 时不再派发新的翻译请求（用于「暂停」） */
  shouldStop?: () => boolean;
  /** 取消在途请求并阻止重试、回退；与仅停止派发的暂停语义独立 */
  signal?: AbortSignal;
}

export interface TranslateBatchResult {
  results: string[];
  apiUsed: string;
  /** 是否全部条目都翻译成功 */
  ok: boolean;
  error?: string;
}

export async function translateTextBatch(
  options: TranslateBatchOptions
): Promise<TranslateBatchResult> {
  const {
    texts,
    sourceLang,
    targetLang,
    api,
    providerConfig,
    textConcurrency = DEFAULT_TEXT_CONCURRENCY,
    protectedTerms = [],
    onProgress,
    shouldStop,
    signal,
  } = options;

  const cancelled = (): TranslateBatchResult => ({
    results: texts.slice(), apiUsed: "已取消", ok: false, error: "已取消",
  });
  if (signal?.aborted) return cancelled();

  // 自定义接口走独立路径：失败即报错，绝不改道 MyMemory
  if (isProvider(api)) {
    return translateBatchWithProvider(
      texts,
      sourceLang,
      targetLang,
      api,
      providerConfig,
      textConcurrency,
      protectedTerms,
      onProgress,
      shouldStop,
      signal
    );
  }

  const translateOneMyMemoryProtected = (text: string) =>
    translateWithProtection(text, protectedTerms, (t) =>
      translateOneMyMemory(t, sourceLang, targetLang, signal)
    );

  /** 只回填「批量通道没翻出来的条目」，已拿到译文的绝不二次请求覆盖 */
  const fillGaps = async (
    current: string[],
    worker: (text: string, index: number) => Promise<string>,
    onGapProgress: (done: number, total: number) => void
  ): Promise<string[]> => {
    const next = current.slice();
    const gaps = next
      .map((text, index) => ({ index, text }))
      .filter(({ index, text }) => !text || !text.trim() || text === texts[index]);
    let done = 0;
    onGapProgress(0, gaps.length);
    await runPool(gaps, async ({ index, text }) => {
      next[index] = await worker(text, index);
      done++;
      onGapProgress(done, gaps.length);
    }, Math.min(3, textConcurrency), undefined, shouldStop, signal);
    return next;
  };

  if (api === "gtx") {
    const gtxOk = await checkGtxReachable(false, signal);
    if (signal?.aborted) return cancelled();
    if (gtxOk) {
      try {
        /*
         * 先走批量端点：一次请求翻几十条，总请求数比逐条少两个数量级。
         * 失败块在 translateAllGtxBatch 内部会二分重试并退回单条通道，
         * 这里拿到的结果里仍等于原文的条目，才是真正需要 MyMemory 兜底的。
         */
        let results = await translateAllGtxBatch(
          texts,
          sourceLang,
          targetLang,
          protectedTerms,
          onProgress,
          shouldStop,
          signal
        );
        if (signal?.aborted) return cancelled();

        const hasAny = results.some((r, i) => r && r.trim() && r !== texts[i]);
        if (hasAny) {
          // 批量通道仍有残漏时，用 MyMemory 逐条补，不让它们静默留成原文
          if (results.some((r, i) => !r || !r.trim() || r === texts[i])) {
            results = await fillGaps(
              results,
              (text) => translateOneMyMemoryProtected(text),
              (done, total) => onProgress?.(Math.min(done, total), total)
            );
            if (signal?.aborted) return cancelled();
          }
          const gaps = results.filter((r, i) => !r || !r.trim() || r === texts[i]).length;
          return {
            results,
            apiUsed: gaps === 0 ? "GTX 批量 (并发)" : "GTX 批量 + MyMemory",
            ok: gaps === 0,
            error: gaps === 0 ? undefined : `${texts.length - gaps}/${texts.length} 条翻译成功，其余保留原文`,
          };
        }
      } catch (e) {
        console.warn("[翻译] GTX 批量失败:", (e as Error).message);
      }
    }
  }

  if (signal?.aborted) return cancelled();

  // MyMemory 限速，降低并发
  const results = await runPool(
    texts,
    translateOneMyMemoryProtected,
    Math.min(3, textConcurrency),
    onProgress,
    shouldStop,
    signal
  );
  if (signal?.aborted) return cancelled();
  const hasAny = results.some((r, i) => r && r.trim() && r !== texts[i]);
  if (hasAny) {
    return { results, apiUsed: "MyMemory (并发)", ok: true };
  }

  return {
    results: texts.map((t) => t),
    apiUsed: "失败（原文保留）",
    ok: false,
    error: "GTX 与 MyMemory 均不可用",
  };
}

async function translateBatchWithProvider(
  texts: string[],
  sourceLang: string,
  targetLang: string,
  provider: TranslateProvider,
  config: TranslateApiConfig | undefined,
  textConcurrency: number,
  protectedTerms: string[],
  onProgress?: (done: number, total: number) => void,
  shouldStop?: () => boolean,
  signal?: AbortSignal
): Promise<TranslateBatchResult> {
  const label = providerLabel(provider);

  if (!config || config.provider !== provider || !isProviderConfigured(config)) {
    return {
      results: texts.map((t) => t),
      apiUsed: "未配置",
      ok: false,
      error: `尚未配置「${label}」接口，请先在顶栏「翻译接口」设置中填写。`,
    };
  }

  const errors: string[] = [];
  let failed = 0;

  const translateOne = (text: string) =>
    translateWithProtection(text, protectedTerms, async (t) => {
      const outcome =
        provider === "openai"
          ? await translateWithOpenAI(t, sourceLang, targetLang, config.openai, signal)
          : provider === "tencent"
            ? await translateWithTencent(
                t,
                sourceLang,
                targetLang,
                config.tencent ?? { secretId: "", secretKey: "" },
                signal
              )
            : provider === "volcengine"
              ? await translateWithVolcengine(
                  t,
                  sourceLang,
                  targetLang,
                  config.volcengine ?? { accessKeyId: "", secretAccessKey: "" },
                  signal
                )
              : await translateWithLibreTranslate(
                  t,
                  sourceLang,
                  targetLang,
                  config.libretranslate,
                  signal
                );

      if (!outcome.ok || !outcome.text) {
        failed++;
        const reason = outcome.error || "翻译失败";
        if (!errors.includes(reason)) errors.push(reason);
        return t;
      }
      return outcome.text;
    });

  // 第三方实例与 LLM 普遍限流，压低并发
  const results = await runPool(
    texts,
    translateOne,
    Math.min(4, textConcurrency),
    onProgress,
    shouldStop,
    signal
  );

  if (signal?.aborted) {
    return { results: texts.slice(), apiUsed: "已取消", ok: false, error: "已取消" };
  }

  if (failed === 0) {
    return { results, apiUsed: `${label} (${texts.length})`, ok: true };
  }

  const succeeded = texts.length - failed;
  return {
    results,
    apiUsed: `${label} (${succeeded}/${texts.length})`,
    ok: false,
    error:
      succeeded > 0
        ? `部分条目翻译失败（${succeeded}/${texts.length} 成功）：${errors[0]}`
        : errors[0] || "全部条目翻译失败",
  };
}

export interface JsonNode {
  path: string;
  key: string;
  value: string;
}

export function extractStrings(
  obj: unknown,
  currentPath = "",
  results: JsonNode[] = []
): JsonNode[] {
  if (obj === null || obj === undefined) return results;

  if (typeof obj === "string") {
    results.push({
      path: currentPath,
      key: currentPath.split(".").pop() || currentPath,
      value: obj,
    });
  } else if (typeof obj === "object") {
    if (Array.isArray(obj)) {
      obj.forEach((item, index) => {
        extractStrings(item, `${currentPath}[${index}]`, results);
      });
    } else {
      Object.keys(obj).forEach((key) => {
        const newPath = currentPath ? `${currentPath}.${key}` : key;
        extractStrings((obj as Record<string, unknown>)[key], newPath, results);
      });
    }
  }

  return results;
}

export function applyTranslations(
  obj: unknown,
  translations: Map<string, string>,
  currentPath = ""
): unknown {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === "string") {
    const translated = translations.get(currentPath);
    return translated !== undefined ? translated : obj;
  }

  if (typeof obj === "object") {
    if (Array.isArray(obj)) {
      return obj.map((item, index) =>
        applyTranslations(item, translations, `${currentPath}[${index}]`)
      );
    }
    const result: Record<string, unknown> = {};
    Object.keys(obj).forEach((key) => {
      const newPath = currentPath ? `${currentPath}.${key}` : key;
      result[key] = applyTranslations(
        (obj as Record<string, unknown>)[key],
        translations,
        newPath
      );
    });
    return result;
  }

  return obj;
}

export interface LangTranslateResult {
  lang: string;
  data: unknown;
  apiUsed: string;
  translatedCount: number;
  totalCount: number;
  status: "done" | "error";
  error?: string;
}

export interface MultiLangTranslateOptions {
  parsed: unknown;
  stringsToTranslate: JsonNode[];
  sourceLang: string;
  targetLangs: string[];
  api: TranslationAPI;
  /** 自定义接口（openai / libretranslate）所需配置 */
  providerConfig?: TranslateApiConfig;
  textConcurrency?: number;
  langConcurrency?: number;
  protectedTerms?: string[];
  /** 返回 true 时不再派发新的翻译请求（用于「暂停」） */
  shouldStop?: () => boolean;
  /** 取消在途请求并阻止重试、回退；与仅停止派发的暂停语义独立 */
  signal?: AbortSignal;
  onLangStart?: (lang: string) => void;
  onLangProgress?: (lang: string, done: number, total: number) => void;
  onLangComplete?: (result: LangTranslateResult) => void;
  onOverallProgress?: (done: number, total: number) => void;
}

export async function translateMultiLang(
  options: MultiLangTranslateOptions
): Promise<LangTranslateResult[]> {
  const {
    parsed,
    stringsToTranslate,
    sourceLang,
    targetLangs,
    api,
    providerConfig,
    textConcurrency = DEFAULT_TEXT_CONCURRENCY,
    langConcurrency = DEFAULT_LANG_CONCURRENCY,
    protectedTerms = [],
    shouldStop,
    signal,
    onLangStart,
    onLangProgress,
    onLangComplete,
    onOverallProgress,
  } = options;

  const texts = stringsToTranslate.map((s) => s.value);
  const totalWork = stringsToTranslate.length * targetLangs.length;
  let overallDone = 0;

  const translateOneLang = async (targetLang: string): Promise<LangTranslateResult> => {
    onLangStart?.(targetLang);

    try {
      const { results, apiUsed, ok, error } = await translateTextBatch({
        texts,
        sourceLang,
        targetLang,
        api,
        providerConfig,
        textConcurrency,
        protectedTerms,
        shouldStop,
        signal,
        onProgress: (done, total) => {
          onLangProgress?.(targetLang, done, total);
        },
      });

      const translations = new Map<string, string>();
      let translatedCount = 0;

      stringsToTranslate.forEach((item, index) => {
        const translated = results[index];
        if (translated && translated !== item.value) {
          translations.set(item.path, translated);
          translatedCount++;
        } else {
          translations.set(item.path, item.value);
        }
      });

      overallDone += stringsToTranslate.length;
      onOverallProgress?.(overallDone, totalWork);

      const result: LangTranslateResult = {
        lang: targetLang,
        data: applyTranslations(parsed, translations),
        apiUsed,
        translatedCount,
        totalCount: stringsToTranslate.length,
        status: ok ? "done" : "error",
        error: ok ? undefined : error,
      };
      onLangComplete?.(result);
      return result;
    } catch (err) {
      overallDone += stringsToTranslate.length;
      onOverallProgress?.(overallDone, totalWork);

      const result: LangTranslateResult = {
        lang: targetLang,
        data: parsed,
        apiUsed: "",
        translatedCount: 0,
        totalCount: stringsToTranslate.length,
        status: "error",
        error: (err as Error).message,
      };
      onLangComplete?.(result);
      return result;
    }
  };

  return runPool(targetLangs, translateOneLang, langConcurrency, undefined, shouldStop, signal);
}
