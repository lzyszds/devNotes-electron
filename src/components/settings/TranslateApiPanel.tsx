import { useEffect, useMemo, useState } from "react";
import { KeyRound, Loader2, RefreshCw } from "lucide-react";
import {
  PROVIDER_PRESETS,
  type ThinkingParamStyle,
} from "../../utils/translateConfig";
import { fetchModels, type ModelInfo } from "../../utils/fetchModels";
import { useToast } from "../ui/Toast";
import { Select, type SelectOption } from "../ui";
import {
  getCachedTranslateConfig,
  loadTranslateConfig,
  saveTranslateConfig,
  type TranslateApiConfig,
  type TranslateProvider,
} from "../../utils/translateConfig";
import { probeProvider } from "../../utils/translateProviders";
import {
  SegmentedControl,
  SETTING_SELECT_CLS,
  SettingButton,
  SettingsFooterSlot,
  SettingGroup,
  SettingInput,
  SettingPill,
  SettingRow,
  SettingSwitch,
  SecretInput,
} from "./SettingsPrimitives";

const PROVIDER_OPTIONS: { value: TranslateProvider; label: string }[] = [
  { value: "openai", label: "OpenAI 兼容" },
  { value: "libretranslate", label: "LibreTranslate" },
];

/** 全局设置 · 翻译接口：在线翻译引擎、服务商预设与推理延迟优化 */
export default function TranslateApiPanel() {
  const { showToast } = useToast();
  // 同步直读内存缓存，首帧即展现真实配置，避免空白闪屏与二次异步拉取
  const [formConfig, setFormConfig] = useState<TranslateApiConfig>(() =>
    getCachedTranslateConfig()
  );
  const [isTesting, setIsTesting] = useState(false);
  /** 从 /models 拉到的可选模型，空数组表示还没拉过（退回手填） */
  const [modelOptions, setModelOptions] = useState<ModelInfo[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState("");

  /** 关闭思考的参数写法。带说明是因为名字本身看不出区别 */
  const THINKING_PARAM_OPTIONS: SelectOption<ThinkingParamStyle>[] = [
    { value: "enable_thinking", label: "enable_thinking: false" },
    { value: "chat_template_kwargs", label: "chat_template_kwargs" },
  ];
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    /** 总耗时（毫秒），失败时也有 */
    elapsedMs: number;
    /** 首字延迟，仅 OpenAI 兼容接口有 */
    firstTokenMs?: number;
    /** 测试发生的时刻，便于对比多次结果 */
    at: number;
  } | null>(null);

  // 面板挂载即读盘，避免显示上一次会话的旧值
  useEffect(() => {
    loadTranslateConfig().then(setFormConfig);
  }, []);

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
    setTestResult(null);

    const currentId = formConfig.openai.activePreset || activePresetId;
    const presets = { ...(formConfig.openai.presets || {}) };

    // 先存下当前正在编辑的值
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

  /** 当前命中的预设，用于提示 */
  const activePreset = PROVIDER_PRESETS.find((p) => p.id === activePresetId);

  /**
   * 模型下拉的选项。
   *
   * 手填过、但这次拉取的列表里没有的模型，额外补一项 —— 否则用户切一下
   * 下拉就把原来的值弄丢了（下拉里没有它，Select 会显示成空）。
   */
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
    // 列表拉到了但还没选模型，顺手填第一个，省一次点击
    if (!formConfig.openai.model.trim())
      patchOpenAI({ model: result.models[0].id });
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);

    const startedAt = Date.now();
    const outcome = await probeProvider(
      formConfig.provider,
      formConfig.provider === "openai"
        ? formConfig.openai
        : formConfig.libretranslate
    );

    setTestResult({
      ok: outcome.ok,
      message: outcome.ok
        ? `连接成功，接口返回：${outcome.text}`
        : outcome.error || "测试失败",
      elapsedMs: outcome.elapsedMs,
      firstTokenMs: outcome.firstTokenMs,
      at: startedAt,
    });
    setIsTesting(false);
  };

  /** 毫秒转可读文本 */
  const fmtMs = (ms: number) =>
    ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;

  /**
   * 底栏状态里那句测试结论：首字延迟才是体感速度（决定「按下到看见字开始动」），
   * 总耗时受译文长短影响，只作参考。失败时直接给原因。
   */
  const testSummary = (() => {
    if (!testResult) return null;
    if (!testResult.ok) return { ok: false, text: testResult.message };
    const head =
      testResult.firstTokenMs !== undefined
        ? `首字 ${fmtMs(testResult.firstTokenMs)}`
        : undefined;
    return {
      ok: true,
      text: [head, `总计 ${fmtMs(testResult.elapsedMs)}`]
        .filter(Boolean)
        .join(" · "),
    };
  })();

  const handleSave = async () => {
    await saveTranslateConfig(formConfig);
    showToast("翻译接口配置已保存");
  };

  const currentLabel = PROVIDER_OPTIONS.find(
    (o) => o.value === formConfig.provider
  )?.label;

  const presetChipClass = (active: boolean) =>
    `h-7 px-2.5 rounded-[7px] border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
      active
        ? "bg-[var(--cf-accent)] border-[var(--cf-accent)] text-white"
        : "bg-white border-[var(--cf-line)] text-[var(--cf-ink-2)] hover:border-[var(--cf-accent)] hover:text-[var(--cf-ink)]"
    }`;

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
              setTestResult(null);
            }}
          />
        </SettingRow>
      </SettingGroup>

      {formConfig.provider === "openai" ? (
        <SettingGroup
          title="服务商预设"
          meta="各服务商独立保存各自 Key，切换不覆盖"
        >
          <SettingRow
            stack
            settingId="translate-credentials"
            label="当前服务商"
          >
            <div className="flex flex-wrap gap-1.5">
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
                    className={presetChipClass(active)}
                  >
                    {preset.label}
                    {hasSavedKey && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#22C55E] shrink-0"
                        title="已配置该服务商独立 API Key"
                      />
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => handleSelectPreset("custom")}
                className={presetChipClass(activePresetId === "custom")}
              >
                自定义
                {Boolean(formConfig.openai.presets?.custom?.apiKey?.trim()) && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[#22C55E] shrink-0"
                    title="已配置自定义 Key"
                  />
                )}
              </button>
            </div>
            {activePreset?.note && (
              <p className="text-[11.5px] leading-relaxed text-[var(--cf-ochre)]">
                {activePreset.note}
              </p>
            )}
          </SettingRow>

          <SettingRow
            stack
            label="Base URL"
            description="请包含版本段（如 /v1）。DeepSeek、通义、硅基流动、Ollama 等兼容服务填各自的地址即可"
          >
            <SettingInput
              mono
              value={formConfig.openai.baseUrl}
              onChange={(e) => patchOpenAI({ baseUrl: e.target.value })}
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
                {activePreset ? `${activePreset.label} 专属` : "自定义渠道专属"}
              </SettingPill>
            }
          >
            <SecretInput
              value={formConfig.openai.apiKey}
              onChange={(e) => patchOpenAI({ apiKey: e.target.value })}
              placeholder="sk-..."
              autoComplete="off"
              spellCheck={false}
              aria-label="翻译接口 API Key"
            />
          </SettingRow>

          <SettingRow
            stack
            label="模型名"
            description="越小越快。翻译场景不必用旗舰模型，实测小模型首字通常快数倍"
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
                <SettingInput
                  mono
                  value={formConfig.openai.model}
                  onChange={(e) => patchOpenAI({ model: e.target.value })}
                  placeholder="Qwen/Qwen3-30B-A3B-Instruct-2507"
                  aria-label="翻译模型名"
                />
              )}
              <SettingButton
                className="shrink-0"
                onClick={() => void handleFetchModels()}
                disabled={isFetchingModels || !formConfig.openai.baseUrl.trim()}
              >
                <RefreshCw
                  size={13}
                  className={isFetchingModels ? "animate-spin" : ""}
                />
                {isFetchingModels ? "拉取中" : "拉取列表"}
              </SettingButton>
            </div>
            {fetchModelsError ? (
              <p className="text-[11.5px] text-[var(--cf-danger)]">{fetchModelsError}</p>
            ) : formConfig.openai.model ? (
              <p className="text-[11.5px] text-[var(--cf-muted)]">
                当前：
                <span className="font-mono">{formConfig.openai.model}</span>
              </p>
            ) : null}
          </SettingRow>

          <SettingRow
            settingId="translate-thinking"
            label="关闭思考模式"
            description="推理模型（Qwen3.5 系列、DeepSeek-R1 等）会先生成一大段思考再输出，翻译场景下纯属浪费 —— 实测 Qwen3.5-9B 首字要等 5.4 秒。打开此项可直接出译文。"
          >
            <SettingSwitch
              ariaLabel="关闭思考模式"
              checked={formConfig.openai.disableThinking === true}
              onChange={(checked) => patchOpenAI({ disableThinking: checked })}
            />
          </SettingRow>

          <SettingRow
            sub
            label="参数写法"
            description="各家网关认的参数名不同。默认第一种；若报「未知参数」就换第二种"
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
      ) : (
        <SettingGroup title="LibreTranslate 服务">
          <SettingRow
            stack
            label="服务地址"
            description="自建实例示例：docker run -p 5000:5000 libretranslate/libretranslate"
          >
            <SettingInput
              mono
              value={formConfig.libretranslate.baseUrl}
              onChange={(e) => patchLibre({ baseUrl: e.target.value })}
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
            <SecretInput
              value={formConfig.libretranslate.apiKey}
              onChange={(e) => patchLibre({ apiKey: e.target.value })}
              placeholder="公共实例通常无需填写"
              autoComplete="off"
              spellCheck={false}
              aria-label="LibreTranslate API Key"
            />
          </SettingRow>
        </SettingGroup>
      )}

      <SettingGroup title="安全与测试">
        <SettingRow
          label={
            <span className="inline-flex items-center gap-2">
              <KeyRound size={13} className="text-[var(--cf-ochre)]" />
              密钥以明文保存在本机配置文件
            </span>
          }
          description="请勿在共享设备上使用，建议使用权限受限的专用 Key。"
        />
      </SettingGroup>

      <SettingsFooterSlot
        status={
          <span className="flex items-center gap-2 min-w-0">
            <span className="truncate shrink-0">当前：{currentLabel}</span>
            {testSummary && (
              <span
                className={`truncate ${
                  testSummary.ok ? "text-[var(--cf-jade)]" : "text-[var(--cf-danger)]"
                }`}
                title={testSummary.text}
              >
                · {testSummary.text}
              </span>
            )}
          </span>
        }
        actions={
          <>
            <SettingButton
              disabled={isTesting}
              onClick={() => void handleTest()}
            >
              {isTesting && <Loader2 size={13} className="animate-spin" />}
              测试翻译
            </SettingButton>
            <SettingButton variant="primary" onClick={() => void handleSave()}>
              保存设置
            </SettingButton>
          </>
        }
      />
    </div>
  );
}
