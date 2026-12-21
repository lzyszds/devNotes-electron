/** 用户自定义的在线翻译接口配置（单套配置，同时容纳两种接口形态） */

import { peekLegacyLocalJson, purgeLegacyLocalKeys } from "../store/migrateLocalKey";
import { platform } from "../platform";
import { aiChannelLabel, getCachedAiChannel, isAiChannelConfigured } from "./aiChannel";

export type TranslateProvider = "openai" | "libretranslate" | "tencent" | "volcengine";

export interface OpenAICompatibleConfig {
  /** 含版本段的 Base URL，如 https://api.siliconflow.cn/v1 */
  baseUrl: string;
  apiKey: string;
  /** 如 Qwen/Qwen3-30B-A3B-Instruct-2507、gpt-4o-mini */
  model: string;
  /**
   * 关闭思考模式。
   *
   * 推理模型（Qwen3.5 系列、DeepSeek-R1 等）会先生成一大段思考再输出答案，
   * 翻译场景下纯属浪费 —— 实测 Qwen3.5-9B 首字要 5.4 秒，其中 98% 花在思考上。
   * 打开这个开关会在请求里带上对应的参数让模型直接回答。
   *
   * 各家网关的参数名不统一（见 THINKING_OFF_PARAM 的说明），所以做成可选项
   * 而不是默认行为 —— 不认这个参数的接口会直接报错。
   */
  disableThinking?: boolean;
  /**
   * 关闭思考时用什么参数名。
   *
   * 主流有两种写法，各家兼容网关认的不一样：
   *  - 'enable_thinking'：传 enable_thinking: false（阿里百炼、部分硅基流动模型）
   *  - 'chat_template_kwargs'：传 chat_template_kwargs: { enable_thinking: false }（vLLM 系）
   * 默认用第一种，报错时换第二种。
   */
  thinkingParam?: ThinkingParamStyle;
  /** 当前选中的预设渠道 ID */
  activePreset?: string;
  /** 各渠道服务商独立的 API Key 与 Model 字典，防止共用相互覆盖 */
  presets?: Record<string, { baseUrl?: string; apiKey?: string; model?: string }>;
}

export type ThinkingParamStyle = "enable_thinking" | "chat_template_kwargs";

/**
 * 构造「关闭思考」要带的额外请求字段。
 *
 * 返回空对象表示不关闭。两处请求（流式 / 非流式）都用它，保证行为一致。
 *
 * 参数名各家不统一是这个功能的固有麻烦：`enable_thinking` 是阿里百炼与部分
 * 硅基流动模型的写法，`chat_template_kwargs` 是 vLLM 系的写法。传错的后果
 * 一般是接口报「未知参数」，所以做成用户可切换，而不是猜一个。
 */
export function buildThinkingOffParams(
  config: OpenAICompatibleConfig
): Record<string, unknown> {
  if (!config.disableThinking) return {};
  if (config.thinkingParam === "chat_template_kwargs") {
    return { chat_template_kwargs: { enable_thinking: false } };
  }
  return { enable_thinking: false };
}

/** 服务商预设：填 Base URL 与常见模型，省得用户去翻文档 */
export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  /** 推荐的模型名，第一个作为默认填入 */
  models: string[];
  /** 该服务商的模型列表接口是否需要额外处理 */
  note?: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    models: [
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen2.5-7B-Instruct",
      "Qwen/Qwen3.5-9B",
      "Qwen/Qwen3-30B-A3B-Instruct-2507",
    ],
    note: "国内聚合平台，Qwen3.5 系列默认开思考模式，翻译会很慢，建议打开下方「关闭思考模式」",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  },

  {
    id: "nvidia",
    label: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    // 免费档实测可用（2026-10-16 验证）。其余模型会超时或 404，不列进来。
    models: [
      "openai/gpt-oss-20b",
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
      "stepfun-ai/step-5-preview",
    ],
    note: "免费档实测可用：openai/gpt-oss-20b、nemotron-3.5-super-vl-120b-a12b、stepfun-ai/step-5-preview。注意 /v1/models 列出的模型并非都能调（部分返回 404），点「从接口拉取列表」后再逐个「测试连接」确认",
  },
  {
    id: "ollama",
    label: "Ollama(本地)",
    baseUrl: "http://127.0.0.1:11434/v1",
    models: ["qwen2.5:7b", "llama3.1:8b"],
    note: "本地模型无需 API Key，随便填一个即可",
  },
];

export interface LibreTranslateConfig {
  /** 如 http://127.0.0.1:5000 */
  baseUrl: string;
  /** 公共实例通常无需填写 */
  apiKey: string;
}

export interface TencentTranslateConfig {
  secretId: string;
  secretKey: string;
  region?: string;
}

export interface VolcengineTranslateConfig {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface TranslateApiConfig {
  provider: TranslateProvider;
  /** 开启后，OpenAI 兼容翻译直接复用「设置 → AI 渠道」的 Base URL / Key / 模型 */
  useAiChannel?: boolean;
  /** 失败时自动按国内/海外网络互补顺序切换备用引擎（默认开启） */
  autoFallback?: boolean;
  openai: OpenAICompatibleConfig;
  libretranslate: LibreTranslateConfig;
  tencent?: TencentTranslateConfig;
  volcengine?: VolcengineTranslateConfig;
}

export const TRANSLATE_CONFIG_STORAGE_KEY = "translate-api-config";

export const DEFAULT_TRANSLATE_CONFIG: TranslateApiConfig = {
  provider: "openai",
  useAiChannel: false,
  autoFallback: true,
  openai: { baseUrl: "", apiKey: "", model: "" },
  libretranslate: { baseUrl: "", apiKey: "" },
  tencent: { secretId: "", secretKey: "", region: "ap-guangzhou" },
  volcengine: { accessKeyId: "", secretAccessKey: "" },
};

const PROVIDER_LABELS: Record<TranslateProvider, string> = {
  openai: "OpenAI 兼容",
  libretranslate: "LibreTranslate",
  tencent: "腾讯云 TMT",
  volcengine: "火山翻译",
};

/** 引擎下拉里属于「自定义接口」的取值 */
export function isProvider(api: string): api is TranslateProvider {
  return api === "openai" || api === "libretranslate" || api === "tencent" || api === "volcengine";
}

export function providerLabel(provider: TranslateProvider): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

/** 逐层合并，避免旧配置缺字段时把整组默认值顶掉 */
export function mergeTranslateConfig(
  partial?: Partial<TranslateApiConfig> | null
): TranslateApiConfig {
  const provider =
    partial?.provider && isProvider(partial.provider)
      ? partial.provider
      : DEFAULT_TRANSLATE_CONFIG.provider;

  return {
    provider,
    useAiChannel: partial?.useAiChannel === true,
    // 默认开启容灾，避免国内/海外网络切换时频繁报错中断翻译
    autoFallback: partial?.autoFallback !== false,
    openai: { ...DEFAULT_TRANSLATE_CONFIG.openai, ...(partial?.openai || {}) },
    libretranslate: {
      ...DEFAULT_TRANSLATE_CONFIG.libretranslate,
      ...(partial?.libretranslate || {}),
    },
    tencent: {
      ...DEFAULT_TRANSLATE_CONFIG.tencent!,
      ...(partial?.tencent || {}),
    },
    volcengine: {
      ...DEFAULT_TRANSLATE_CONFIG.volcengine!,
      ...(partial?.volcengine || {}),
    },
  };
}

/**
 * 解析当前实际生效的 OpenAI 兼容翻译配置：
 * 若开启了「复用 AI 渠道」，则直接读取全局 AI 渠道的 Base URL / Key / 模型，
 * 同时保留翻译场景专属的 disableThinking / thinkingParam 设置。
 */
export function resolveEffectiveOpenAI(
  config: TranslateApiConfig | null | undefined
): OpenAICompatibleConfig {
  const own = config?.openai ?? DEFAULT_TRANSLATE_CONFIG.openai;
  if (!config?.useAiChannel) return own;
  const ai = getCachedAiChannel();
  return {
    ...own,
    baseUrl: ai.baseUrl,
    apiKey: ai.apiKey,
    model: ai.model,
  };
}

/**
 * 生成失败时的备用引擎链：
 * - gtx（海外代理快、免 Key）与 mymemory（国内通常可直连、免 Key）互补；
 * - 若用户已配好 OpenAI 兼容或 AI 渠道，也会纳入兜底。
 */
export function buildFallbackChain(
  primary: "gtx" | "mymemory" | "openai" | "libretranslate" | "tencent" | "volcengine",
  config: TranslateApiConfig | null | undefined
): Array<"gtx" | "mymemory" | "openai" | "libretranslate" | "tencent" | "volcengine"> {
  if (config?.autoFallback === false) return [];
  const base = config ?? DEFAULT_TRANSLATE_CONFIG;
  const hasTencent = isProviderConfigured({ ...base, provider: "tencent" });
  const hasVolc = isProviderConfigured({ ...base, provider: "volcengine" });
  const hasOpenAI = isProviderConfigured({ ...base, provider: "openai" });

  // 优先级：国内直连官方云（毫秒级） > 免 Key 互补引擎（GTX / MyMemory） > 已配置的 LLM
  const candidates: Array<"gtx" | "mymemory" | "openai" | "libretranslate" | "tencent" | "volcengine"> = [];
  if (hasTencent) candidates.push("tencent");
  if (hasVolc) candidates.push("volcengine");
  candidates.push("gtx", "mymemory");
  if (hasOpenAI) candidates.push("openai");

  return candidates.filter((item, idx) => item !== primary && candidates.indexOf(item) === idx);
}

/** 当前选中的接口是否已填写必填项 */
export function isProviderConfigured(config: TranslateApiConfig | null | undefined): boolean {
  if (!config) return false;
  if (config.provider === "openai") {
    if (config.useAiChannel) return isAiChannelConfigured(getCachedAiChannel());
    const { baseUrl, apiKey, model } = config.openai;
    return !!(baseUrl.trim() && apiKey.trim() && model.trim());
  }
  if (config.provider === "tencent") {
    return !!(config.tencent?.secretId?.trim() && config.tencent?.secretKey?.trim());
  }
  if (config.provider === "volcengine") {
    return !!(config.volcengine?.accessKeyId?.trim() && config.volcengine?.secretAccessKey?.trim());
  }
  return !!config.libretranslate.baseUrl.trim();
}

function hostOf(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "未填地址";
  try {
    return new URL(trimmed.includes("://") ? trimmed : `http://${trimmed}`).host;
  } catch {
    return trimmed;
  }
}

/** 一行摘要，用于工具里显示当前打的是哪个接口 */
export function describeProvider(config: TranslateApiConfig | null | undefined): string {
  if (!config) return "";
  if (config.provider === "openai") {
    if (config.useAiChannel) {
      const ai = getCachedAiChannel();
      const label = aiChannelLabel(ai, ai.activeChannel || "");
      return `复用 AI 渠道 · ${label}${ai.model ? ` · ${ai.model}` : ""}`;
    }
    const model = config.openai.model.trim() || "未填模型";
    return `OpenAI 兼容 · ${model}`;
  }
  if (config.provider === "tencent") {
    const region = config.tencent?.region?.trim() || "ap-guangzhou";
    return `腾讯云 TMT · ${region}`;
  }
  if (config.provider === "volcengine") {
    return "火山翻译 · 国内直连";
  }
  return `LibreTranslate · ${hostOf(config.libretranslate.baseUrl)}`;
}

// ================= 内存缓存与订阅 =================

let cachedConfig: TranslateApiConfig = DEFAULT_TRANSLATE_CONFIG;

type ConfigListener = (config: TranslateApiConfig) => void;
const configListeners = new Set<ConfigListener>();

/** 同步读取当前配置（翻译时使用） */
export function getCachedTranslateConfig(): TranslateApiConfig {
  return cachedConfig;
}

export function subscribeTranslateConfig(listener: ConfigListener): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

/**
 * 内容没变就不广播。
 *
 * 读盘每次都会 merge 出一个新对象，身份必然变化。翻译页拿配置变化当
 * 「旧译文作废」的信号 —— 若只看身份，光是打开一次设置面板就会把
 * 正在跑的手动翻译掐掉。所以这里按内容比较，真的改了才通知。
 */
function publish(config: TranslateApiConfig) {
  const unchanged = JSON.stringify(config) === JSON.stringify(cachedConfig);
  cachedConfig = config;
  if (unchanged) return;
  configListeners.forEach((listener) => listener(config));
}

/** 只读 electron-store；store 空时一次性迁旧 localStorage */
export async function loadTranslateConfig(): Promise<TranslateApiConfig> {
  try {
    let stored: unknown = null;

    stored = await platform.store.get(TRANSLATE_CONFIG_STORAGE_KEY);

    if (!stored || typeof stored !== "object") {
      const legacy = peekLegacyLocalJson<Partial<TranslateApiConfig>>(
        TRANSLATE_CONFIG_STORAGE_KEY
      );
      if (legacy && typeof legacy === "object") {
        stored = legacy;
        try {
          await platform.store.set(TRANSLATE_CONFIG_STORAGE_KEY, legacy);
        } catch {
          /* ignore */
        }
      }
      purgeLegacyLocalKeys([TRANSLATE_CONFIG_STORAGE_KEY]);
    } else {
      purgeLegacyLocalKeys([TRANSLATE_CONFIG_STORAGE_KEY]);
    }

    if (stored && typeof stored === "object") {
      publish(mergeTranslateConfig(stored as Partial<TranslateApiConfig>));
    }
  } catch {
    // 读取失败时沿用内存中的配置
  }

  return cachedConfig;
}

export async function saveTranslateConfig(
  config: TranslateApiConfig
): Promise<TranslateApiConfig> {
  const normalized = mergeTranslateConfig(config);
  const next: TranslateApiConfig = {
    provider: normalized.provider,
    useAiChannel: normalized.useAiChannel === true,
    autoFallback: normalized.autoFallback !== false,
    openai: {
      baseUrl: normalized.openai.baseUrl.trim(),
      apiKey: normalized.openai.apiKey.trim(),
      model: normalized.openai.model.trim(),
      disableThinking: normalized.openai.disableThinking === true,
      // 没选就落回默认写法，免得存成 undefined 后读取端还要判空
      thinkingParam: normalized.openai.thinkingParam ?? "enable_thinking",
      // 保留各服务商预设与独立 Key/Model，防止保存后切换渠道时配置丢失
      ...(normalized.openai.activePreset ? { activePreset: normalized.openai.activePreset } : {}),
      ...(normalized.openai.presets ? { presets: normalized.openai.presets } : {}),
    },
    libretranslate: {
      baseUrl: normalized.libretranslate.baseUrl.trim(),
      apiKey: normalized.libretranslate.apiKey.trim(),
    },
    tencent: {
      secretId: (normalized.tencent?.secretId || "").trim(),
      secretKey: (normalized.tencent?.secretKey || "").trim(),
      region: (normalized.tencent?.region || "ap-guangzhou").trim() || "ap-guangzhou",
    },
    volcengine: {
      accessKeyId: (normalized.volcengine?.accessKeyId || "").trim(),
      secretAccessKey: (normalized.volcengine?.secretAccessKey || "").trim(),
    },
  };

  publish(next);

  try {
    await platform.store.set(TRANSLATE_CONFIG_STORAGE_KEY, next);
  } catch {
    // ignore
  }

  return next;
}
