import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { ModelInfo } from "../../utils/fetchModels";
import {
  AI_PRESETS,
  AI_RECOMMENDED_PRESET_ID,
  aiChannelLabel,
  channelCachedModels,
  channelEnabledModels,
  channelHasKey,
  channelModelsCacheKey,
  chatCompletion,
  createCustomChannelId,
  customChannelIds,
  findAiPreset,
  getCachedAiChannel,
  isCustomChannelId,
  loadAiChannel,
  refreshChannelModels,
  refreshChannelModelsInBackground,
  removeCustomChannel,
  saveAiChannel,
  stashActiveChannel,
  subscribeModelsFetched,
  switchAiChannel,
  withChannelModelsCache,
  type AiChannelConfig,
} from "../../utils/aiChannel";
import { useToast } from "../ui/Toast";
import {
  Button,
  Checkbox,
  FloatingInput,
  FloatingPasswordInput,
  Select,
  Switch,
  confirmAction,
} from "../ui";
import { cn } from "../../lib/utils";
import {
  SettingFeedback,
  SettingsHeaderSlot,
  SettingGroup,
  SettingRow,
  SETTING_SELECT_CLS,
} from "./SettingsPrimitives";

/** 自动续拉模型的防抖：边输 Key 边打请求的话，每个字符都是一次后台上限 15 秒的请求 */
const MODEL_AUTOFETCH_DEBOUNCE_MS = 900;

/** 多选清单排序：勾过的、或正在用的排前面，其余按接口顺序（已按 id 排序） */
function isEnabledOrCurrent(
  model: string,
  enabled: string[],
  current: string
): boolean {
  return enabled.includes(model) || model === current;
}

/**
 * 全局设置 · AI 渠道。
 *
 * 采用「左侧渠道列表 + 右侧连接凭据与模型配置」的主从分栏结构：
 * 预设与自定义渠道统一收进左侧列表并标明密钥状态，右侧专注当前选中渠道的
 * 重命名、凭据填写与可见模型勾选，避免顶部药丸与孤立输入框混排造成的割裂感。
 */
export default function AiChannelPanel() {
  const { showToast } = useToast();
  const [form, setForm] = useState<AiChannelConfig>(() => getCachedAiChannel());
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    JSON.stringify(getCachedAiChannel())
  );
  const [isTesting, setIsTesting] = useState(false);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState("");
  const [customModelInput, setCustomModelInput] = useState("");
  const [modelFilter, setModelFilter] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const [failedModelsKey, setFailedModelsKey] = useState("");
  const autoFetchTimerRef = useRef<number | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    elapsedMs: number;
  } | null>(null);

  useEffect(() => {
    loadAiChannel().then((latest) => {
      const snap = JSON.stringify(latest);
      setSavedSnapshot(snap);
      setForm((prev) => (JSON.stringify(prev) === snap ? prev : latest));
    });
  }, []);

  useEffect(() => {
    return subscribeModelsFetched((channelId, baseUrl, apiKey, models) => {
      const key = channelModelsCacheKey(baseUrl, apiKey);
      setForm((prev) => {
        const item = prev.channels?.[channelId];
        if (
          !item ||
          channelModelsCacheKey(item.baseUrl || "", item.apiKey || "") !== key
        )
          return prev;
        return withChannelModelsCache(prev, channelId, baseUrl, apiKey, models);
      });
      setFetchModelsError((prev) => (prev ? "" : prev));
    });
  }, []);

  useEffect(
    () => () => {
      if (autoFetchTimerRef.current !== null)
        window.clearTimeout(autoFetchTimerRef.current);
    },
    []
  );

  const activeChannelId =
    form.activeChannel ||
    findAiPreset(form.baseUrl)?.id ||
    AI_RECOMMENDED_PRESET_ID;
  const activePreset = AI_PRESETS.find((p) => p.id === activeChannelId);
  const isCustom = isCustomChannelId(activeChannelId);
  const activeItem = form.channels?.[activeChannelId];
  const activeLabel = aiChannelLabel(form, activeChannelId);
  const enabledModels = channelEnabledModels(activeItem);
  const customIds = useMemo(() => customChannelIds(form), [form]);
  const isDirty = useMemo(
    () => JSON.stringify(form) !== savedSnapshot,
    [form, savedSnapshot]
  );

  const modelOptions = useMemo<ModelInfo[]>(
    () =>
      channelCachedModels(form, activeChannelId, form.baseUrl, form.apiKey).map(
        (id) => ({ id, label: id })
      ),
    [form, activeChannelId]
  );

  useEffect(() => {
    if (autoFetchTimerRef.current !== null)
      window.clearTimeout(autoFetchTimerRef.current);
    const url = form.baseUrl.trim();
    const key = form.apiKey.trim();
    if (!url || !key) return;
    autoFetchTimerRef.current = window.setTimeout(() => {
      if (
        document.visibilityState === "visible" &&
        panelRef.current?.offsetParent !== null
      ) {
        refreshChannelModelsInBackground(activeChannelId, url, key);
        return;
      }
      void refreshChannelModels(activeChannelId, url, key).then((outcome) => {
        if (outcome.ok) {
          setForm((prev) =>
            withChannelModelsCache(
              prev,
              activeChannelId,
              url,
              key,
              outcome.models
            )
          );
          setFailedModelsKey("");
        } else {
          setFailedModelsKey(channelModelsCacheKey(url, key));
        }
      });
    }, MODEL_AUTOFETCH_DEBOUNCE_MS);
    return () => {
      if (autoFetchTimerRef.current !== null)
        window.clearTimeout(autoFetchTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId, form.baseUrl, form.apiKey]);

  const currentModelsKey = channelModelsCacheKey(form.baseUrl, form.apiKey);

  useEffect(() => {
    setFetchModelsError(
      failedModelsKey &&
        failedModelsKey === currentModelsKey &&
        modelOptions.length === 0
        ? "自动拉取模型列表失败，可点「拉取模型」重试"
        : ""
    );
  }, [failedModelsKey, currentModelsKey, modelOptions.length]);

  const patch = (next: Partial<AiChannelConfig>) => {
    setForm((prev) => {
      const activeId = prev.activeChannel || activeChannelId;
      const updatedChannels = {
        ...(prev.channels || {}),
        [activeId]: {
          ...(prev.channels?.[activeId] || {}),
          baseUrl: next.baseUrl !== undefined ? next.baseUrl : prev.baseUrl,
          apiKey: next.apiKey !== undefined ? next.apiKey : prev.apiKey,
          model: next.model !== undefined ? next.model : prev.model,
        },
      };
      return {
        ...prev,
        ...next,
        channels: updatedChannels,
      };
    });
    setTestResult(null);
  };

  const patchChannelItem = (
    channelId: string,
    next: { name?: string; enabledModels?: string[] }
  ) => {
    setForm((prev) => ({
      ...prev,
      channels: {
        ...(prev.channels || {}),
        [channelId]: { ...(prev.channels?.[channelId] || {}), ...next },
      },
    }));
  };

  const toggleModel = (model: string, checked: boolean) => {
    const nextSet = new Set(enabledModels);
    if (checked) nextSet.add(model);
    else nextSet.delete(model);
    const next = [...nextSet];
    patchChannelItem(activeChannelId, { enabledModels: next });
    if (!checked && form.model.trim() === model) {
      patch({ model: next[0] || "" });
    } else if (checked && !form.model.trim()) {
      patch({ model });
    }
  };

  const addCustomModel = () => {
    const value = customModelInput.trim();
    if (!value) return;
    if (!enabledModels.includes(value)) {
      const next = [...enabledModels, value];
      patchChannelItem(activeChannelId, { enabledModels: next });
      if (!form.model.trim()) patch({ model: value });
    }
    setCustomModelInput("");
  };

  const handleSelectChannel = (channelId: string) => {
    setFetchModelsError("");
    setTestResult(null);
    setModelFilter("");
    const nextConfig = switchAiChannel(form, channelId);
    setForm(nextConfig);
  };

  const handleAddCustomChannel = () => {
    setFetchModelsError("");
    setTestResult(null);
    setModelFilter("");
    setForm((prev) => {
      const stashed = stashActiveChannel(prev);
      const channels = stashed.channels || {};
      const id = createCustomChannelId(channels);
      const index = customChannelIds(stashed).length + 1;
      return {
        ...stashed,
        baseUrl: "",
        apiKey: "",
        model: "",
        activeChannel: id,
        channels: {
          ...channels,
          [id]: {
            name: `自定义渠道 ${index}`,
            baseUrl: "",
            apiKey: "",
            model: "",
            enabledModels: [],
          },
        },
        customChannelOrder: [...(stashed.customChannelOrder || []), id],
      };
    });
  };

  const handleRemoveCustomChannel = (channelId: string) => {
    const label = aiChannelLabel(form, channelId);
    void confirmAction({
      title: `删除渠道「${label}」？`,
      description: "该渠道的 Base URL、Key 与模型勾选都会一并移除。",
      confirmLabel: "删除渠道",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      setFetchModelsError("");
      setTestResult(null);
      setModelFilter("");
      setForm((prev) =>
        removeCustomChannel(stashActiveChannel(prev), channelId)
      );
    });
  };

  const modelSelectOptions = useMemo(() => {
    const current = form.model.trim();
    const all = [
      ...new Set([current, ...modelOptions.map((m) => m.id)].filter(Boolean)),
    ];
    return all
      .map((model, index) => ({
        model,
        index,
        pinned: isEnabledOrCurrent(model, enabledModels, current),
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.index - b.index)
      .map(({ model }) => ({
        value: model,
        label:
          model === current && !modelOptions.some((m) => m.id === model)
            ? `${model}（不在列表中）`
            : model,
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelOptions, form.model]);

  const checklist = useMemo(() => {
    const current = form.model.trim();
    const all = [
      ...new Set(
        [...enabledModels, current, ...modelOptions.map((m) => m.id)].filter(
          Boolean
        )
      ),
    ];
    return all
      .map((model, index) => ({
        model,
        index,
        pinned: isEnabledOrCurrent(model, enabledModels, current),
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.index - b.index)
      .map((entry) => entry.model);
  }, [modelOptions, enabledModels, form.model]);

  const filteredChecklist = useMemo(() => {
    const kw = modelFilter.trim().toLowerCase();
    if (!kw) return checklist;
    return checklist.filter((m) => m.toLowerCase().includes(kw));
  }, [checklist, modelFilter]);

  const handleSelectAllFiltered = () => {
    const target = filteredChecklist;
    if (target.length === 0) return;
    const next = [...new Set([...enabledModels, ...target])];
    patchChannelItem(activeChannelId, { enabledModels: next });
    if (!form.model.trim()) patch({ model: next[0] });
  };

  const handleClearEnabled = () => {
    patchChannelItem(activeChannelId, { enabledModels: [] });
  };

  const handleFetchModels = async () => {
    setIsFetchingModels(true);
    setFetchModelsError("");
    const outcome = await refreshChannelModels(
      activeChannelId,
      form.baseUrl,
      form.apiKey
    );
    setIsFetchingModels(false);
    if (!outcome.ok) {
      setFetchModelsError(outcome.error || "拉取失败");
      return;
    }
    setForm((prev) =>
      withChannelModelsCache(
        prev,
        activeChannelId,
        form.baseUrl,
        form.apiKey,
        outcome.models
      )
    );
    setFailedModelsKey("");
    if (enabledModels.length === 0) {
      const seed = form.model.trim() || outcome.models[0];
      if (seed) patchChannelItem(activeChannelId, { enabledModels: [seed] });
      if (!form.model.trim() && outcome.models[0])
        patch({ model: outcome.models[0] });
    }
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    const outcome = await chatCompletion(
      [{ role: "user", content: "请只回复两个字：你好" }],
      { temperature: 0, maxTokens: 1024 },
      { baseUrl: form.baseUrl, apiKey: form.apiKey, model: form.model }
    );
    setTestResult({
      ok: outcome.ok,
      message: outcome.ok
        ? `连接成功，模型回复：${outcome.text.trim()}`
        : outcome.error || "测试失败",
      elapsedMs: outcome.elapsedMs,
    });
    setIsTesting(false);
  };

  const handleSave = async () => {
    const saved = await saveAiChannel(form);
    setForm(saved);
    setSavedSnapshot(JSON.stringify(saved));
    showToast("AI 渠道已保存（各渠道独立配置已持久化）");
  };

  return (
    <div className="flex flex-col gap-4" ref={panelRef}>
      {/* 主从分栏：左服务商渠道列表，右当前渠道详细配置 */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* 左侧渠道列表 */}
        <section
          data-setting-id="ai-provider"
          className="w-full lg:w-[232px] shrink-0 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h3 className="text-[11px] font-mono font-bold text-ink-muted tracking-wider uppercase">
              服务商渠道
            </h3>
            <button
              type="button"
              onClick={handleAddCustomChannel}
              title="新增一个自定义渠道，可同时存在多个"
              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-cobalt hover:text-cobalt-deep transition-colors cursor-pointer"
            >
              <Plus size={12} />
              新增渠道
            </button>
          </div>

          <div className="sb-inner-group-box p-1.5 space-y-1">
            {AI_PRESETS.map((preset) => {
              const active = activeChannelId === preset.id;
              const hasKey = channelHasKey(form, preset.id);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectChannel(preset.id)}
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
                        hasKey ? "bg-jade" : "bg-line-strong"
                      )}
                      title={hasKey ? "已配置 API Key" : "未配置 Key"}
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
                  <div className="flex items-center gap-1 shrink-0">
                    {preset.id === AI_RECOMMENDED_PRESET_ID && (
                      <span className="px-1.5 py-0.5 rounded-full bg-jade/15 text-jade text-[9.5px] font-bold leading-none">
                        推荐
                      </span>
                    )}
                    {active && <Check size={13} className="text-cobalt" />}
                  </div>
                </button>
              );
            })}

            {customIds.length > 0 && (
              <div className="pt-1 mt-1 border-t border-line-soft space-y-1">
                <div className="px-2 py-0.5 text-[10px] font-mono font-semibold text-ink-muted uppercase tracking-wider">
                  自定义网关
                </div>
                {customIds.map((id) => {
                  const active = activeChannelId === id;
                  const hasKey = channelHasKey(form, id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectChannel(id)}
                      title={form.channels?.[id]?.baseUrl || "自定义渠道"}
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
                            hasKey ? "bg-jade" : "bg-line-strong"
                          )}
                          title={hasKey ? "已配置 API Key" : "未配置 Key"}
                        />
                        <span
                          className={cn(
                            "text-[12.5px] truncate",
                            active ? "font-bold text-cobalt" : "font-medium"
                          )}
                        >
                          {aiChannelLabel(form, id)}
                        </span>
                      </div>
                      {active && (
                        <Check size={13} className="text-cobalt shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <p className="px-1 text-[11px] leading-relaxed text-ink-muted">
            各渠道独立保存 Key 与模型，切换互不覆盖。
          </p>
        </section>

        {/* 右侧当前渠道配置工作区 */}
        <div className="flex-1 min-w-0 w-full flex flex-col gap-4">
          <SettingGroup
            title={`连接凭据 · ${activeLabel}`}
            meta={activePreset ? "预设渠道" : "自定义网关"}
          >
            {isCustom && (
              <SettingRow
                label="渠道名称"
                description="用于在左侧列表与对话模型选择器中区分多个网关"
              >
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <div className="flex-1 sm:w-[220px] sm:flex-none">
                    <FloatingInput
                      size="sm"
                      label="渠道名称"
                      value={activeItem?.name ?? ""}
                      onChange={(name) =>
                        patchChannelItem(activeChannelId, { name })
                      }
                      placeholder="例如：公司内网网关"
                      aria-label="渠道名称"
                    />
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="shrink-0"
                    onClick={() => handleRemoveCustomChannel(activeChannelId)}
                  >
                    <Trash2 size={13} />
                    删除
                  </Button>
                </div>
              </SettingRow>
            )}

            {activePreset?.note && (
              <div className="px-4 py-2.5 text-[11.5px] leading-relaxed text-ochre bg-sheet/40">
                {activePreset.note}
              </div>
            )}

            <SettingRow
              settingId="ai-credentials"
              stack
              label="Base URL"
              description="支持任意 OpenAI 兼容接口，填到版本段即可（如 /v1），未填会自动补齐"
            >
              <FloatingInput
                mono
                label="Base URL"
                value={form.baseUrl}
                onChange={(baseUrl) => patch({ baseUrl })}
                placeholder="https://api.example.com/v1"
                spellCheck={false}
                aria-label="Base URL"
              />
            </SettingRow>

            <SettingRow
              stack
              label="API Key"
              description="本地模型（如 Ollama）无需 Key，留空即可"
            >
              <FloatingPasswordInput
                label="API Key"
                value={form.apiKey}
                onChange={(apiKey) => patch({ apiKey })}
                placeholder="sk-..."
                autoComplete="off"
                spellCheck={false}
                aria-label="API Key"
              />
            </SettingRow>

            <SettingRow
              stack
              label="默认模型"
              description="对话页默认选中的模型；可在下方勾选多个常用模型以便快速切换"
              badge={
                modelOptions.length > 0 ? (
                  <span className="text-[11px] font-normal text-ink-muted">
                    候选 {modelOptions.length} 个
                  </span>
                ) : undefined
              }
            >
              <div className="flex items-center gap-2">
                {modelOptions.length > 0 ? (
                  <Select
                    value={form.model}
                    onChange={(model) => patch({ model })}
                    options={modelSelectOptions}
                    placeholder={`选择模型（共 ${modelOptions.length} 个）`}
                    title="可用模型"
                    className={`flex-1 font-mono ${SETTING_SELECT_CLS}`}
                    menuMinWidth={320}
                  />
                ) : (
                  <FloatingInput
                    mono
                    label="默认模型"
                    value={form.model}
                    onChange={(model) => patch({ model })}
                    placeholder="deepseek-chat"
                    aria-label="默认模型"
                    wrapperClassName="flex-1 min-w-0"
                  />
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => void handleFetchModels()}
                  disabled={isFetchingModels || !form.baseUrl.trim()}
                >
                  <RefreshCw
                    size={13}
                    className={isFetchingModels ? "animate-spin" : ""}
                  />
                  {isFetchingModels ? "拉取中" : "拉取模型"}
                </Button>
              </div>

              {fetchModelsError ? (
                <p className="text-[11.5px] text-danger">{fetchModelsError}</p>
              ) : (activePreset?.models.length ?? 0) > 0 &&
                modelOptions.length === 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-ink-muted">快速填入：</span>
                  {activePreset!.models.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => patch({ model: m })}
                      className="px-2 py-0.5 rounded-full bg-sheet border border-line text-[11px] font-mono text-ink-2 hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
                    >
                      {m}
                    </button>
                  ))}
                </div>
              ) : null}
            </SettingRow>
          </SettingGroup>

          <SettingGroup
            title="选择器可见模型"
            meta={`已选 ${enabledModels.length} 个${
              modelOptions.length > 0 ? ` / ${modelOptions.length}` : ""
            }`}
          >
            <SettingRow
              stack
              settingId="ai-models"
              label="模型清单"
              description="智聊下拉只显示这里勾选的模型，避免数百条候选干扰查找。"
            >
              {checklist.length > 6 && (
                <div className="flex items-center gap-2">
                  <FloatingInput
                    size="sm"
                    mono
                    label="过滤模型名"
                    value={modelFilter}
                    onChange={setModelFilter}
                    placeholder="输入模型关键词…"
                    aria-label="过滤模型名"
                    prefix={<Search size={13} />}
                    wrapperClassName="flex-1 min-w-0"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleSelectAllFiltered}
                    className="h-8 px-2 text-[11.5px] shrink-0"
                  >
                    全选
                  </Button>
                  {enabledModels.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleClearEnabled}
                      className="h-8 px-2 text-[11.5px] text-ink-muted shrink-0"
                    >
                      清空
                    </Button>
                  )}
                </div>
              )}

              {checklist.length > 0 ? (
                <div className="max-h-[196px] overflow-y-auto overscroll-contain rounded-[9px] border border-line-soft bg-sheet/55 p-1">
                  {filteredChecklist.length > 0 ? (
                    filteredChecklist.map((model) => (
                      <Checkbox
                        key={model}
                        size="sm"
                        checked={enabledModels.includes(model)}
                        onChange={(checked) => toggleModel(model, checked)}
                        label={
                          <span className="font-mono text-[11.5px] break-all">
                            {model}
                          </span>
                        }
                        wrapperClassName="w-full px-2 py-1 rounded-[6px] hover:bg-wash cursor-pointer"
                      />
                    ))
                  ) : (
                    <p className="py-4 text-center text-[11.5px] text-ink-muted">
                      没有匹配「{modelFilter}」的模型
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-[9px] border border-dashed border-line px-3 py-3.5 text-center text-[11.5px] text-ink-muted">
                  填好 Base URL 与 API Key 后会自动拉取列表，也可在下方手动添加。
                </div>
              )}

              <div className="flex items-center gap-1.5 pt-0.5">
                <FloatingInput
                  size="sm"
                  mono
                  label="手动添加模型名"
                  value={customModelInput}
                  onChange={setCustomModelInput}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomModel();
                    }
                  }}
                  placeholder="例如：gpt-4o-mini"
                  aria-label="手动添加模型名"
                  wrapperClassName="flex-1 min-w-0"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addCustomModel}
                  disabled={!customModelInput.trim()}
                  className="shrink-0"
                >
                  添加
                </Button>
              </div>

              <span className="text-[11px] text-ink-muted truncate">
                {activeItem?.modelsFetchedAt
                  ? `列表缓存于 ${new Date(
                      activeItem.modelsFetchedAt
                    ).toLocaleString()}`
                  : "尚未缓存模型列表"}
              </span>
            </SettingRow>

            <SettingRow
              label="模型选择器按渠道分组"
              description="开启后同时显示渠道名与模型（多个自定义渠道时更容易区分）；关闭后仅平铺已勾选模型。"
            >
              <Switch
                ariaLabel="模型选择器按渠道分组"
                checked={form.showChannelInPicker !== false}
                onChange={(checked) =>
                  setForm((prev) => ({ ...prev, showChannelInPicker: checked }))
                }
              />
            </SettingRow>
          </SettingGroup>

          {testResult && (
            <SettingFeedback tone={testResult.ok ? "ok" : "err"}>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span>{testResult.message}</span>
                <span className="text-[11px] opacity-75 font-mono">
                  耗时 {testResult.elapsedMs} ms
                </span>
              </div>
            </SettingFeedback>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 px-1 text-[11.5px] text-ink-muted">
        <KeyRound size={13} className="text-ochre shrink-0" />
        <span>
          密钥以明文保存在本机配置文件中，请勿在共享设备使用，建议配置权限受限的专用 Key。
        </span>
      </div>

      <SettingsHeaderSlot
        status={
          isDirty
            ? "有未保存更改"
            : form.model.trim()
              ? `${activeLabel} · ${form.model.trim()}`
              : "尚未配置模型"
        }
      >
        <Button
          variant="outline"
          size="sm"
          disabled={isTesting || !form.baseUrl.trim() || !form.model.trim()}
          onClick={() => void handleTest()}
        >
          {isTesting ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Sparkles size={13} />
          )}
          测试连接
        </Button>
        <Button variant="default" size="sm" onClick={() => void handleSave()}>
          保存设置{isDirty ? " *" : ""}
        </Button>
      </SettingsHeaderSlot>
    </div>
  );
}
