import { useEffect, useMemo, useState } from "react";
import { Check, KeyRound, Loader2, RefreshCw } from "lucide-react";
import {
  PROVIDER_PRESETS,
  type ThinkingParamStyle,
} from "../../utils/translateConfig";
import { fetchModels, type ModelInfo } from "../../utils/fetchModels";
import { useToast } from "../ui/Toast";
import { cn } from "../../lib/utils";
import {
  Button,
  FloatingInput,
  FloatingPasswordInput,
  Select,
  Switch,
  type SelectOption,
} from "../ui";
import {
  getCachedTranslateConfig,
  loadTranslateConfig,
  resolveEffectiveOpenAI,
  saveTranslateConfig,
  type TranslateApiConfig,
  type TranslateProvider,
} from "../../utils/translateConfig";
import { aiChannelLabel, getCachedAiChannel, isAiChannelConfigured } from "../../utils/aiChannel";
import { probeProvider } from "../../utils/translateProviders";
import {
  SegmentedControl,
  SETTING_SELECT_CLS,
  SettingsHeaderSlot,
  SettingGroup,
  SettingPill,
  SettingRow,
} from "./SettingsPrimitives";

const PROVIDER_OPTIONS: { value: TranslateProvider; label: string }[] = [
  { value: "tencent", label: "腾讯云 TMT" },
  { value: "volcengine", label: "火山翻译" },
  { value: "openai", label: "OpenAI 兼容" },
  { value: "libretranslate", label: "LibreTranslate" },
];

/**
 * 全局设置 · 翻译接口：在线翻译引擎、服务商预设与推理延迟优化。
 *
 * 与「AI 渠道」保持一致的主从分栏结构：顶部切换接口类型，下方左侧选择服务商预设，
 * 右侧纵向配置连接凭据与推理延迟优化，避免双栏高度不齐与多排大卡片带来的视觉割裂。
 */
export default function TranslateApiPanel() {
  const { showToast } = useToast();
  const [formConfig, setFormConfig] = useState<TranslateApiConfig>(() =>
    getCachedTranslateConfig()
  );
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    JSON.stringify(getCachedTranslateConfig())
  );
  const [isTesting, setIsTesting] = useState(false);
  /** 从 /models 拉到的可选模型，空数组表示还没拉过（退回手填） */
  const [modelOptions, setModelOptions] = useState<ModelInfo[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState("");

  /** 关闭思考的参数写法 */
  const THINKING_PARAM_OPTIONS: SelectOption<ThinkingParamStyle>[] = [
    { value: "enable_thinking", label: "enable_thinking: false" },
    { value: "chat_template_kwargs", label: "chat_template_kwargs" },
  ];

  useEffect(() => {
    loadTranslateConfig().then((latest) => {
      setFormConfig(latest);
      setSavedSnapshot(JSON.stringify(latest));
    });
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(formConfig) !== savedSnapshot,
    [formConfig, savedSnapshot]
  );

  const activePresetId =
    formConfig.openai.activePreset ||
    PROVIDER_PRESETS.find((p) => p.baseUrl === formConfig.openai.baseUrl.trim())
      ?.id ||
    "custom";

  const patchOpenAI = (patch: Partial<TranslateApiConfig["openai"]>) =>
    setFormConfig((prev) => {
      const activeId = prev.openai.activePreset || activePresetId;
      const updatedPresets = {
        ...(prev.openai.presets || {}),
        [activeId]: {
          ...(prev.openai.presets?.[activeId] || {}),
          baseUrl:
            patch.baseUrl !== undefined ? patch.baseUrl : prev.openai.baseUrl,
          apiKey:
            patch.apiKey !== undefined ? patch.apiKey : prev.openai.apiKey,
          model: patch.model !== undefined ? patch.model : prev.openai.model,
        },
      };
      return {
        ...prev,
        openai: {
          ...prev.openai,
          ...patch,
          presets: updatedPresets,
        },
      };
    });

  const handleSelectPreset = (presetId: string) => {
    setModelOptions([]);
    setFetchModelsError("");

    const currentId = formConfig.openai.activePreset || activePresetId;
    const presets = { ...(formConfig.openai.presets || {}) };

    presets[currentId] = {
      baseUrl: formConfig.openai.baseUrl.trim(),
      apiKey: formConfig.openai.apiKey.trim(),
      model: formConfig.openai.model.trim(),
    };

    const targetSaved = presets[presetId];
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);

    let nextBaseUrl = "";
    let nextApiKey = "";
    let nextModel = "";

    if (presetId === "custom") {
      nextBaseUrl = targetSaved?.baseUrl || "";
      nextApiKey = targetSaved?.apiKey || "";
      nextModel = targetSaved?.model || "";
    } else if (preset) {
      nextBaseUrl = targetSaved?.baseUrl || preset.baseUrl;
      nextApiKey = targetSaved?.apiKey || "";
      nextModel = targetSaved?.model || preset.models[0] || "";
    }

    setFormConfig((prev) => ({
      ...prev,
      openai: {
        ...prev.openai,
        baseUrl: nextBaseUrl,
        apiKey: nextApiKey,
        model: nextModel,
        activePreset: presetId,
        presets,
      },
    }));
  };

  const patchLibre = (patch: Partial<TranslateApiConfig["libretranslate"]>) =>
    setFormConfig((prev) => ({
      ...prev,
      libretranslate: { ...prev.libretranslate, ...patch },
    }));

  const activePreset = PROVIDER_PRESETS.find((p) => p.id === activePresetId);
  const activePresetLabel = activePreset ? activePreset.label : "自定义";

  const modelSelectOptions = useMemo(() => {
    const options = modelOptions.map((m) => ({ value: m.id, label: m.label }));
    const current = formConfig.openai.model.trim();
    if (current && !modelOptions.some((m) => m.id === current)) {
      options.unshift({ value: current, label: `${current}（不在列表中）` });
    }
    return options;
  }, [modelOptions, formConfig.openai.model]);

  const handleFetchModels = async () => {
    setIsFetchingModels(true);
    setFetchModelsError("");
    const result = await fetchModels(formConfig.openai);
    setIsFetchingModels(false);
    if (!result.ok) {
      setFetchModelsError(result.error || "拉取失败");
      return;
    }
    setModelOptions(result.models);
    if (!formConfig.openai.model.trim())
      patchOpenAI({ model: result.models[0].id });
  };

  const patchTencent = (patch: Partial<NonNullable<TranslateApiConfig["tencent"]>>) =>
    setFormConfig((prev) => ({
      ...prev,
      tencent: {
        secretId: prev.tencent?.secretId ?? "",
        secretKey: prev.tencent?.secretKey ?? "",
        region: prev.tencent?.region ?? "ap-guangzhou",
        ...patch,
      },
    }));

  const patchVolc = (patch: Partial<NonNullable<TranslateApiConfig["volcengine"]>>) =>
    setFormConfig((prev) => ({
      ...prev,
      volcengine: {
        accessKeyId: prev.volcengine?.accessKeyId ?? "",
        secretAccessKey: prev.volcengine?.secretAccessKey ?? "",
        ...patch,
      },
    }));

  const handleTest = async () => {
    setIsTesting(true);

    const payload =
      formConfig.provider === "openai"
        ? resolveEffectiveOpenAI(formConfig)
        : formConfig.provider === "tencent"
          ? (formConfig.tencent ?? { secretId: "", secretKey: "" })
          : formConfig.provider === "volcengine"
            ? (formConfig.volcengine ?? { accessKeyId: "", secretAccessKey: "" })
            : formConfig.libretranslate;

    const outcome = await probeProvider(formConfig.provider, payload);

    const fmt = (ms: number) =>
      ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
    if (outcome.ok) {
      const head =
        outcome.firstTokenMs !== undefined
          ? `首字 ${fmt(outcome.firstTokenMs)} · `
          : "";
      showToast(
        `测试成功（${head}总计 ${fmt(outcome.elapsedMs)}）：${outcome.text ?? ""}`,
        "success"
      );
    } else {
      showToast(outcome.error || "测试失败", "error");
    }
    setIsTesting(false);
  };

  const handleSave = async () => {
    await saveTranslateConfig(formConfig);
    setSavedSnapshot(JSON.stringify(formConfig));
    showToast("翻译接口配置已保存");
  };

  const currentLabel = PROVIDER_OPTIONS.find(
    (o) => o.value === formConfig.provider
  )?.label;

  return (
    <div className="flex flex-col gap-4">
      <SettingGroup title="翻译引擎">
        <SettingRow
          settingId="translate-engine"
          label="接口类型"
          description={
            formConfig.provider === "openai"
              ? "走任意 OpenAI 兼容接口，译文质量取决于所用模型；支持测首字延迟"
              : "自建 LibreTranslate 实例，术语固定、无需模型，但没有首字延迟数据"
          }
        >
          <SegmentedControl
            value={formConfig.provider}
            options={PROVIDER_OPTIONS}
            onChange={(provider) => {
              setFormConfig((prev) => ({ ...prev, provider }));
                      }}
          />
        </SettingRow>
        <SettingRow
          settingId="translate-auto-fallback"
          label="失败时自动切换备用引擎"
          description="主渠道超时、断网或限流时，自动在国内/海外互补引擎（GTX / MyMemory / 已配置 AI）间容灾"
        >
          <Switch
            checked={formConfig.autoFallback !== false}
            onChange={(checked) =>
              setFormConfig((prev) => ({ ...prev, autoFallback: checked }))
            }
          />
        </SettingRow>
        {formConfig.provider === "openai" && (
          <SettingRow
            settingId="translate-reuse-ai"
            label="复用「AI 渠道」配置"
            description={
              isAiChannelConfigured(getCachedAiChannel())
                ? `当前跟随：${aiChannelLabel(getCachedAiChannel(), getCachedAiChannel().activeChannel || "")} · ${getCachedAiChannel().model || "未设模型"}`
                : "开启后无需重复填写 Key 和模型；请先在「AI 渠道」完成配置"
            }
          >
            <Switch
              checked={formConfig.useAiChannel === true}
              onChange={(checked) => {
                setFormConfig((prev) => ({ ...prev, useAiChannel: checked }));
                          }}
            />
          </SettingRow>
        )}
      </SettingGroup>

      {formConfig.provider === "openai" && formConfig.useAiChannel ? (
        <SettingGroup title="已复用 AI 渠道">
          {formConfig.provider === "openai" ? (
            <SettingRow
              label="当前连接"
              description={getCachedAiChannel().baseUrl || "尚未在「AI 渠道」填写 Base URL"}
            >
              <div className="flex items-center gap-2">
                <SettingPill>
                  {getCachedAiChannel().model || "未设模型"}
                </SettingPill>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isTesting || !isAiChannelConfigured(getCachedAiChannel())}
                  onClick={() => void handleTest()}
                >
                  {isTesting ? <Loader2 size={13} className="animate-spin" /> : null}
                  <span>测试连接</span>
                </Button>
              </div>
            </SettingRow>
          ) : null}
        </SettingGroup>
      ) : formConfig.provider === "openai" ? (
        <div className="flex flex-col lg:flex-row gap-4 items-start">
          {/* 左侧服务商预设列表（与 AI 渠道保持同一主从视觉语言） */}
          <section
            data-setting-id="translate-credentials"
            className="w-full lg:w-[232px] shrink-0 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h3 className="text-[11px] font-mono font-bold text-ink-muted tracking-wider uppercase">
                服务商预设
              </h3>
            </div>

            <div className="sb-inner-group-box p-1.5 space-y-1">
              {PROVIDER_PRESETS.map((preset) => {
                const active = activePresetId === preset.id;
                const hasSavedKey = Boolean(
                  formConfig.openai.presets?.[preset.id]?.apiKey?.trim()
                );
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    title={preset.note ?? preset.baseUrl}
                    className={cn(
                      "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-left transition-all cursor-pointer",
                      active
                        ? "bg-sheet text-ink shadow-xs ring-1 ring-cobalt/35"
                        : "text-ink-2 hover:bg-sheet/60 hover:text-ink"
                    )}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={cn(
                          "w-1.5 h-1.5 rounded-full shrink-0",
                          hasSavedKey ? "bg-jade" : "bg-line-strong"
                        )}
                        title={
                          hasSavedKey
                            ? "已配置该服务商独立 API Key"
                            : "未配置 Key"
                        }
                      />
                      <span
                        className={cn(
                          "text-[12.5px] truncate",
                          active ? "font-bold text-cobalt" : "font-medium"
                        )}
                      >
                        {preset.label}
                      </span>
                    </div>
                    {active && (
                      <Check size={13} className="text-cobalt shrink-0" />
                    )}
                  </button>
                );
              })}

              <div className="pt-1 mt-1 border-t border-line-soft">
                <button
                  type="button"
                  onClick={() => handleSelectPreset("custom")}
                  className={cn(
                    "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-left transition-all cursor-pointer",
                    activePresetId === "custom"
                      ? "bg-sheet text-ink shadow-xs ring-1 ring-cobalt/35"
                      : "text-ink-2 hover:bg-sheet/60 hover:text-ink"
                  )}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span
                      className={cn(
                        "w-1.5 h-1.5 rounded-full shrink-0",
                        formConfig.openai.presets?.custom?.apiKey?.trim()
                          ? "bg-jade"
                          : "bg-line-strong"
                      )}
                    />
                    <span
                      className={cn(
                        "text-[12.5px] truncate",
                        activePresetId === "custom"
                          ? "font-bold text-cobalt"
                          : "font-medium"
                      )}
                    >
                      自定义
                    </span>
                  </div>
                  {activePresetId === "custom" && (
                    <Check size={13} className="text-cobalt shrink-0" />
                  )}
                </button>
              </div>
            </div>

            <p className="px-1 text-[11px] leading-relaxed text-ink-muted">
              各服务商独立保存 Key，切换互不覆盖。
            </p>
          </section>

          {/* 右侧凭据与延迟优化 */}
          <div className="flex-1 min-w-0 w-full flex flex-col gap-4">
            <SettingGroup
              title={`连接凭据 · ${activePresetLabel}`}
              meta={activePreset ? "预设服务商" : "自定义接口"}
            >
              {activePreset?.note && (
                <div className="px-4 py-2.5 text-[11.5px] leading-relaxed text-ochre bg-sheet/40">
                  {activePreset.note}
                </div>
              )}

              <SettingRow
                stack
                label="Base URL"
                description="请包含版本段（如 /v1），DeepSeek、通义、硅基流动、Ollama 等填写各自地址即可"
              >
                <FloatingInput
                  mono
                  label="Base URL"
                  value={formConfig.openai.baseUrl}
                  onChange={(baseUrl) => patchOpenAI({ baseUrl })}
                  placeholder="https://api.openai.com/v1"
                  spellCheck={false}
                  aria-label="翻译接口 Base URL"
                />
              </SettingRow>

              <SettingRow
                stack
                label="API Key"
                badge={
                  <SettingPill>
                    {activePreset
                      ? `${activePreset.label} 专属`
                      : "自定义渠道专属"}
                  </SettingPill>
                }
              >
                <FloatingPasswordInput
                  label="API Key"
                  value={formConfig.openai.apiKey}
                  onChange={(apiKey) => patchOpenAI({ apiKey })}
                  placeholder="sk-..."
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="翻译接口 API Key"
                />
              </SettingRow>

              <SettingRow
                stack
                label="模型名"
                description="翻译场景不必用旗舰模型，实测轻量指令模型首字响应通常快数倍"
              >
                <div className="flex items-center gap-2">
                  {modelOptions.length > 0 ? (
                    <Select
                      value={formConfig.openai.model}
                      onChange={(model) => patchOpenAI({ model })}
                      options={modelSelectOptions}
                      placeholder={`选择模型（共 ${modelOptions.length} 个）`}
                      title="可用模型"
                      className={`flex-1 font-mono ${SETTING_SELECT_CLS}`}
                      menuMinWidth={320}
                    />
                  ) : (
                    <FloatingInput
                      mono
                      label="模型名"
                      value={formConfig.openai.model}
                      onChange={(model) => patchOpenAI({ model })}
                      placeholder="Qwen/Qwen3-30B-A3B-Instruct-2507"
                      aria-label="翻译模型名"
                      wrapperClassName="flex-1 min-w-0"
                    />
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleFetchModels()}
                    disabled={
                      isFetchingModels || !formConfig.openai.baseUrl.trim()
                    }
                  >
                    <RefreshCw
                      size={13}
                      className={isFetchingModels ? "animate-spin" : ""}
                    />
                    {isFetchingModels ? "拉取中" : "拉取列表"}
                  </Button>
                </div>
                {fetchModelsError ? (
                  <p className="text-[11.5px] text-danger">{fetchModelsError}</p>
                ) : (activePreset?.models.length ?? 0) > 0 &&
                  modelOptions.length === 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] text-ink-muted">推荐：</span>
                    {activePreset!.models.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => patchOpenAI({ model: m })}
                        className="px-2 py-0.5 rounded-full bg-sheet border border-line text-[11px] font-mono text-ink-2 hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                ) : null}
              </SettingRow>
            </SettingGroup>

            <SettingGroup title="推理延迟优化" meta="减少等待直接出译文">
              <SettingRow
                settingId="translate-thinking"
                label="关闭思考模式"
                description="跳过 Qwen3.5 / DeepSeek-R1 等推理模型的思维链输出，打开可直接出译文。"
              >
                <Switch
                  ariaLabel="关闭思考模式"
                  checked={formConfig.openai.disableThinking === true}
                  onChange={(checked) =>
                    patchOpenAI({ disableThinking: checked })
                  }
                />
              </SettingRow>

              <SettingRow
                sub
                label="参数写法"
                description="各家网关认的参数名不同；若报「未知参数」就换第二种"
                disabled={!formConfig.openai.disableThinking}
              >
                <Select<ThinkingParamStyle>
                  value={formConfig.openai.thinkingParam ?? "enable_thinking"}
                  onChange={(thinkingParam) => patchOpenAI({ thinkingParam })}
                  options={THINKING_PARAM_OPTIONS}
                  title="关闭思考的参数写法"
                  className={`w-[220px] font-mono ${SETTING_SELECT_CLS}`}
                />
              </SettingRow>
            </SettingGroup>
          </div>
        </div>
      ) : formConfig.provider === "tencent" ? (
        <SettingGroup title="腾讯云机器翻译（TMT）">
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-line-soft">
            <SettingRow
              stack
              label="SecretId"
              description="国内直连，每月 500 万字符免费额度；在腾讯云访问管理获取"
            >
              <FloatingInput
                mono
                label="SecretId"
                value={formConfig.tencent?.secretId ?? ""}
                onChange={(secretId) => patchTencent({ secretId })}
                placeholder="AKID..."
                spellCheck={false}
                aria-label="腾讯云 SecretId"
              />
            </SettingRow>
            <SettingRow
              stack
              label="SecretKey"
              description="与 SecretId 配对使用"
            >
              <FloatingPasswordInput
                label="SecretKey"
                value={formConfig.tencent?.secretKey ?? ""}
                onChange={(secretKey) => patchTencent({ secretKey })}
                placeholder="填入 SecretKey"
                autoComplete="off"
                spellCheck={false}
                aria-label="腾讯云 SecretKey"
              />
            </SettingRow>
          </div>
          <SettingRow
            label="区域（Region）"
            description="默认 ap-guangzhou，国内访问延迟最低"
          >
            <FloatingInput
              mono
              label="区域"
              value={formConfig.tencent?.region ?? "ap-guangzhou"}
              onChange={(region) => patchTencent({ region })}
              placeholder="ap-guangzhou"
              spellCheck={false}
              aria-label="腾讯云区域"
            />
          </SettingRow>
        </SettingGroup>
      ) : formConfig.provider === "volcengine" ? (
        <SettingGroup title="火山翻译（字节跳动）">
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-line-soft">
            <SettingRow
              stack
              label="AccessKey ID"
              description="国内直连，每月 200 万字符免费额度；在火山引擎访问控制获取"
            >
              <FloatingInput
                mono
                label="AccessKey ID"
                value={formConfig.volcengine?.accessKeyId ?? ""}
                onChange={(accessKeyId) => patchVolc({ accessKeyId })}
                placeholder="AKLT..."
                spellCheck={false}
                aria-label="火山翻译 AccessKey ID"
              />
            </SettingRow>
            <SettingRow
              stack
              label="Secret Access Key"
              description="与 AccessKey ID 配对使用"
            >
              <FloatingPasswordInput
                label="Secret Access Key"
                value={formConfig.volcengine?.secretAccessKey ?? ""}
                onChange={(secretAccessKey) => patchVolc({ secretAccessKey })}
                placeholder="填入 Secret Access Key"
                autoComplete="off"
                spellCheck={false}
                aria-label="火山翻译 Secret Access Key"
              />
            </SettingRow>
          </div>
        </SettingGroup>
      ) : (
        <>
          <SettingGroup title="LibreTranslate 服务">
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-line-soft">
              <SettingRow
                stack
                label="服务地址"
                description="自建实例示例：docker run -p 5000:5000 libretranslate/libretranslate"
              >
                <FloatingInput
                  mono
                  label="服务地址"
                  value={formConfig.libretranslate.baseUrl}
                  onChange={(baseUrl) => patchLibre({ baseUrl })}
                  placeholder="http://127.0.0.1:5000"
                  spellCheck={false}
                  aria-label="LibreTranslate 服务地址"
                />
              </SettingRow>

              <SettingRow
                stack
                label="API Key（可选）"
                description="公共实例通常无需填写"
              >
                <FloatingPasswordInput
                  label="API Key（可选）"
                  value={formConfig.libretranslate.apiKey}
                  onChange={(apiKey) => patchLibre({ apiKey })}
                  placeholder="公共实例通常无需填写"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="LibreTranslate API Key"
                />
              </SettingRow>
            </div>
          </SettingGroup>
        </>
      )}

      <div className="flex items-center gap-2 px-1 text-[11.5px] text-ink-muted">
        <KeyRound size={13} className="text-ochre shrink-0" />
        <span>
          密钥以明文保存在本机配置文件中，请勿在共享设备使用，建议使用权限受限的专用 Key。
        </span>
      </div>

      <SettingsHeaderSlot
        status={isDirty ? "有未保存更改" : `当前：${currentLabel}`}
      >
        <Button
          variant="outline"
          size="sm"
          disabled={isTesting}
          onClick={() => void handleTest()}
        >
          {isTesting && <Loader2 size={13} className="animate-spin" />}
          测试翻译
        </Button>
        <Button variant="default" size="sm" onClick={() => void handleSave()}>
          保存设置{isDirty ? " *" : ""}
        </Button>
      </SettingsHeaderSlot>
    </div>
  );
}
