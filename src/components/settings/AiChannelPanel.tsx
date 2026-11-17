import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, KeyRound, Loader2, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { ModelInfo } from '../../utils/fetchModels'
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
} from '../../utils/aiChannel'
import { useToast } from '../ui/Toast'
import { Checkbox, NoteCard, Select, Switch } from '../ui'
import Tooltip from '../ui/Tooltip'

const INPUT_CLASS =
  'w-full px-3 py-2 text-xs bg-white  border border-slate-200/80  rounded-xl outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 text-slate-800  placeholder:text-slate-400 transition-all shadow-2xs'

const LABEL_CLASS = 'block text-xs font-semibold text-slate-700  mb-1.5'

const CHIP_BASE =
  'px-2.5 h-7 rounded-lg text-[11px] font-medium border transition-colors inline-flex items-center gap-1.5'
const CHIP_ACTIVE = 'border-brand-300 bg-brand-50 text-brand-700    shadow-2xs'
const CHIP_IDLE =
  'border-slate-200  text-slate-600  hover:border-slate-300 hover:bg-slate-50 '

/** 自动续拉模型的防抖：边输 Key 边打请求的话，每个字符都是一次后台上限 15 秒的请求 */
const MODEL_AUTOFETCH_DEBOUNCE_MS = 900

/** 多选清单排序：勾过的、或正在用的排前面，其余按接口顺序（已按 id 排序） */
function isEnabledOrCurrent(model: string, enabled: string[], current: string): boolean {
  return enabled.includes(model) || model === current
}

/**
 * 全局设置 · AI 渠道。
 *
 * 预设渠道 + 任意多个「自定义渠道」，每个渠道独立保存 Base URL / Key / 模型 / 已勾选模型。
 * 模型多选的意义：网关的 /models 动辄几百条，全塞进对话页的选择器里根本没法找，
 * 这里勾一次，选择器里就只剩常用的那几个。
 */
export default function AiChannelPanel() {
  const { showToast } = useToast()
  // 优先从内存缓存中同步获取，首帧即是最新数据，告别异步二次加载与跳变
  const [form, setForm] = useState<AiChannelConfig>(() => getCachedAiChannel())
  const [showKey, setShowKey] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [isFetchingModels, setIsFetchingModels] = useState(false)
  const [fetchModelsError, setFetchModelsError] = useState('')
  const [customModelInput, setCustomModelInput] = useState('')
  /** 面板根节点：切到别的设置页后它仍在 DOM 里，只是 display:none，用来判断用户是否还在看这块 */
  const panelRef = useRef<HTMLDivElement>(null)
  /*
   * 当前渠道拉取失败的签名（channelModelsCacheKey）。缓存已经先显示出来了，
   * 后台那次静默拉失败、但签名没变时不该刷红字；换了 URL / Key 才重新报一次。
   */
  const [failedModelsKey, setFailedModelsKey] = useState('')
  /*
   * 「自动静默拉取」的防抖计时器：边输 Key 边请求的话，每敲一个字符都是一次后台上限 15 秒的请求。
   * 停手 MODEL_AUTOFETCH_DEBOUNCE_MS 再拉。
   */
  const autoFetchTimerRef = useRef<number | null>(null)
  const [testResult, setTestResult] = useState<{
    ok: boolean
    message: string
    elapsedMs: number
  } | null>(null)

  useEffect(() => {
    // 异步校验一次最新配置，若有变动则平滑对齐
    loadAiChannel().then((latest) => {
      setForm((prev) => (JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest))
    })
  }, [])

  // 后台拉回来的新列表：只并入模型缓存，别的字段一律不动（用户可能正在改 URL / Key）
  useEffect(() => {
    return subscribeModelsFetched((channelId, baseUrl, apiKey, models) => {
      const key = channelModelsCacheKey(baseUrl, apiKey)
      setForm((prev) => {
        const item = prev.channels?.[channelId]
        if (!item || channelModelsCacheKey(item.baseUrl || '', item.apiKey || '') !== key) return prev
        return withChannelModelsCache(prev, channelId, baseUrl, apiKey, models)
      })
      setFetchModelsError((prev) => (prev ? '' : prev))
    })
  }, [])

  useEffect(() => () => {
    if (autoFetchTimerRef.current !== null) window.clearTimeout(autoFetchTimerRef.current)
  }, [])

  const activeChannelId = form.activeChannel || findAiPreset(form.baseUrl)?.id || AI_RECOMMENDED_PRESET_ID
  const activePreset = AI_PRESETS.find((p) => p.id === activeChannelId)
  const isCustom = isCustomChannelId(activeChannelId)
  const activeItem = form.channels?.[activeChannelId]
  const activeLabel = aiChannelLabel(form, activeChannelId)
  const enabledModels = channelEnabledModels(activeItem)
  const customIds = useMemo(() => customChannelIds(form), [form])

  /*
   * 候选模型一律来自缓存（form.channels[id].fetchedModels），不再单独放一份 state：
   * 切换渠道时首屏就是上次拉到的列表，想勾哪个直接勾，不用先等一轮网络。
   */
  const modelOptions = useMemo<ModelInfo[]>(
    () => channelCachedModels(form, activeChannelId, form.baseUrl, form.apiKey).map((id) => ({ id, label: id })),
    [form, activeChannelId],
  )

  /**
   * 进入渠道详情就续拉一次：有 Key 才拉（没 Key 拉也是 401），
   * 缓存那份先顶上，拉到了再静默替换。
   *
   * 设置弹窗的各个面板是切走就 display:none、内容不卸载，所以不能只靠 mount 触发；
   * 依赖 (渠道, URL, Key) 一起看，切走再切回来、或改了地址就会再拉一遍。
   */
  useEffect(() => {
    if (autoFetchTimerRef.current !== null) window.clearTimeout(autoFetchTimerRef.current)
    const url = form.baseUrl.trim()
    const key = form.apiKey.trim()
    if (!url || !key) return
    autoFetchTimerRef.current = window.setTimeout(() => {
      /*
       * 面板是 hidden 的（用户已经切到别的设置页）就等结果回来直接写本地；
       * 还停留在面板里就走后台通道 —— 结果经订阅回来，不会和这里的 setForm 写两遍。
       */
      if (document.visibilityState === 'visible' && panelRef.current?.offsetParent !== null) {
        refreshChannelModelsInBackground(activeChannelId, url, key)
        return
      }
      void refreshChannelModels(activeChannelId, url, key).then((outcome) => {
        if (outcome.ok) {
          setForm((prev) => withChannelModelsCache(prev, activeChannelId, url, key, outcome.models))
          setFailedModelsKey('')
        } else {
          setFailedModelsKey(channelModelsCacheKey(url, key))
        }
      })
    }, MODEL_AUTOFETCH_DEBOUNCE_MS)
    return () => {
      if (autoFetchTimerRef.current !== null) window.clearTimeout(autoFetchTimerRef.current)
    }
    // 依赖里不放 form 其它字段：改名字、勾模型都不该再触发一次网络请求
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId, form.baseUrl, form.apiKey])

  const currentModelsKey = channelModelsCacheKey(form.baseUrl, form.apiKey)

  // 缓存里没有、最近一次又拉失败（且签名没变）才提示，避免已有列表时刷红字
  useEffect(() => {
    setFetchModelsError(
      failedModelsKey && failedModelsKey === currentModelsKey && modelOptions.length === 0
        ? '自动拉取模型列表失败，可点「立即刷新」重试'
        : '',
    )
  }, [failedModelsKey, currentModelsKey, modelOptions.length])

  const patch = (next: Partial<AiChannelConfig>) => {
    setForm((prev) => {
      const activeId = prev.activeChannel || activeChannelId
      const updatedChannels = {
        ...(prev.channels || {}),
        [activeId]: {
          ...(prev.channels?.[activeId] || {}),
          baseUrl: next.baseUrl !== undefined ? next.baseUrl : prev.baseUrl,
          apiKey: next.apiKey !== undefined ? next.apiKey : prev.apiKey,
          model: next.model !== undefined ? next.model : prev.model,
        },
      }
      return {
        ...prev,
        ...next,
        channels: updatedChannels,
      }
    })
    setTestResult(null)
  }

  /** 只改当前渠道里的附加字段（名字 / 已勾选模型），不动表单上的 URL/Key/Model */
  const patchChannelItem = (channelId: string, next: { name?: string; enabledModels?: string[] }) => {
    setForm((prev) => ({
      ...prev,
      channels: {
        ...(prev.channels || {}),
        [channelId]: { ...(prev.channels?.[channelId] || {}), ...next },
      },
    }))
  }

  const toggleModel = (model: string, checked: boolean) => {
    const nextSet = new Set(enabledModels)
    if (checked) nextSet.add(model)
    else nextSet.delete(model)
    const next = [...nextSet]
    patchChannelItem(activeChannelId, { enabledModels: next })
    // 当前模型被取消勾选时换成剩下的第一个，别让选择器里出现一个「没勾选却正在用」的模型
    if (!checked && form.model.trim() === model) {
      patch({ model: next[0] || '' })
    } else if (checked && !form.model.trim()) {
      patch({ model })
    }
  }

  const addCustomModel = () => {
    const value = customModelInput.trim()
    if (!value) return
    if (!enabledModels.includes(value)) {
      const next = [...enabledModels, value]
      patchChannelItem(activeChannelId, { enabledModels: next })
      if (!form.model.trim()) patch({ model: value })
    }
    setCustomModelInput('')
  }

  const handleSelectChannel = (channelId: string) => {
    setFetchModelsError('')
    setTestResult(null)
    const nextConfig = switchAiChannel(form, channelId)
    setForm(nextConfig)
  }

  const handleAddCustomChannel = () => {
    setFetchModelsError('')
    setTestResult(null)
    setForm((prev) => {
      const stashed = stashActiveChannel(prev)
      const channels = stashed.channels || {}
      const id = createCustomChannelId(channels)
      const index = customChannelIds(stashed).length + 1
      return {
        ...stashed,
        baseUrl: '',
        apiKey: '',
        model: '',
        activeChannel: id,
        channels: {
          ...channels,
          [id]: { name: `自定义渠道 ${index}`, baseUrl: '', apiKey: '', model: '', enabledModels: [] },
        },
        customChannelOrder: [...(stashed.customChannelOrder || []), id],
      }
    })
  }

  const handleRemoveCustomChannel = (channelId: string) => {
    const label = aiChannelLabel(form, channelId)
    if (!window.confirm(`删除渠道「${label}」？该渠道的 Base URL、Key 与模型勾选都会一并移除。`)) return
    setFetchModelsError('')
    setTestResult(null)
    setForm((prev) => removeCustomChannel(stashActiveChannel(prev), channelId))
  }

  const modelSelectOptions = useMemo(() => {
    const current = form.model.trim()
    const all = [...new Set([current, ...modelOptions.map((m) => m.id)].filter(Boolean))]
    return all
      .map((model, index) => ({ model, index, pinned: isEnabledOrCurrent(model, enabledModels, current) }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.index - b.index)
      .map(({ model }) => ({
        value: model,
        label: model === current && !modelOptions.some((m) => m.id === model) ? `${model}（不在列表中）` : model,
      }))
    // enabledModels 换了但当前模型没变时不必重排
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelOptions, form.model])

  /** 多选清单：候选模型（缓存）+ 已勾选 + 当前模型，保证它们都能被看到、能取消勾选。勾过的排前面，长列表里不用翻 */
  const checklist = useMemo(() => {
    const current = form.model.trim()
    const all = [...new Set([...enabledModels, current, ...modelOptions.map((m) => m.id)].filter(Boolean))]
    return all
      .map((model, index) => ({ model, index, pinned: isEnabledOrCurrent(model, enabledModels, current) }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.index - b.index)
      .map((entry) => entry.model)
  }, [modelOptions, enabledModels, form.model])

  const handleFetchModels = async () => {
    setIsFetchingModels(true)
    setFetchModelsError('')
    const outcome = await refreshChannelModels(activeChannelId, form.baseUrl, form.apiKey)
    setIsFetchingModels(false)
    if (!outcome.ok) {
      setFetchModelsError(outcome.error || '拉取失败')
      return
    }
    setForm((prev) => withChannelModelsCache(prev, activeChannelId, form.baseUrl, form.apiKey, outcome.models))
    setFailedModelsKey('')
    // 从没勾选过时，把当前模型（或列表第一个）补进勾选，避免保存后多选清单是空的
    if (enabledModels.length === 0) {
      const seed = form.model.trim() || outcome.models[0]
      if (seed) patchChannelItem(activeChannelId, { enabledModels: [seed] })
      if (!form.model.trim() && outcome.models[0]) patch({ model: outcome.models[0] })
    }
  }

  const handleTest = async () => {
    setIsTesting(true)
    setTestResult(null)
    const outcome = await chatCompletion(
      [{ role: 'user', content: '请只回复两个字：你好' }],
      // 给足预算，慢一点但测得准
      { temperature: 0, maxTokens: 1024 },
      { baseUrl: form.baseUrl, apiKey: form.apiKey, model: form.model },
    )
    setTestResult({
      ok: outcome.ok,
      message: outcome.ok ? `连接成功，模型回复：${outcome.text.trim()}` : outcome.error || '测试失败',
      elapsedMs: outcome.elapsedMs,
    })
    setIsTesting(false)
  }

  const handleSave = async () => {
    const saved = await saveAiChannel(form)
    setForm(saved)
    showToast('AI 渠道已保存（各渠道独立配置已持久化）')
  }

  return (
    <div className="space-y-4" ref={panelRef}>
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className={LABEL_CLASS}>服务商渠道</label>
          <span className="text-[10px] text-slate-400">各渠道拥有独立 Key 与模型，切换不丢失</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {AI_PRESETS.map((preset) => {
            const active = activeChannelId === preset.id
            const recommended = preset.id === AI_RECOMMENDED_PRESET_ID
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectChannel(preset.id)}
                title={preset.note ?? preset.baseUrl}
                className={`${CHIP_BASE} ${active ? CHIP_ACTIVE : CHIP_IDLE}`}
              >
                {preset.label}
                {recommended && (
                  <span className="text-[9px] font-semibold text-emerald-600 ">推荐</span>
                )}
                {channelHasKey(form, preset.id) && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
                    title="已配置该渠道独立 API Key"
                  />
                )}
              </button>
            )
          })}
          {customIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => handleSelectChannel(id)}
              title={form.channels?.[id]?.baseUrl || '自定义渠道'}
              className={`${CHIP_BASE} max-w-[180px] ${activeChannelId === id ? CHIP_ACTIVE : CHIP_IDLE}`}
            >
              <span className="truncate">{aiChannelLabel(form, id)}</span>
              {channelHasKey(form, id) && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" title="已配置该渠道 Key" />
              )}
            </button>
          ))}
          <button
            type="button"
            onClick={handleAddCustomChannel}
            title="新增一个自定义渠道，可同时存在多个"
            className={`${CHIP_BASE} border-dashed ${CHIP_IDLE}`}
          >
            <Plus className="w-3 h-3" />
            自定义
          </button>
        </div>
        {activePreset?.note && (
          <p className="text-[10px] text-amber-600  mt-1.5">{activePreset.note}</p>
        )}
      </div>

      {isCustom && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className={LABEL_CLASS}>渠道名称</label>
            <button
              type="button"
              onClick={() => handleRemoveCustomChannel(activeChannelId)}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-600 hover:underline"
            >
              <Trash2 size={10} />
              删除该渠道
            </button>
          </div>
          <input
            type="text"
            value={activeItem?.name ?? ''}
            onChange={(e) => patchChannelItem(activeChannelId, { name: e.target.value })}
            placeholder="例如：公司内网网关 / 自建 vLLM"
            className={INPUT_CLASS}
          />
          <p className="text-[10px] text-slate-400 mt-1">
            只影响显示名；切换渠道时按钮和模型选择器里都用这个名字。
          </p>
        </div>
      )}

      <div>
        <label className={LABEL_CLASS}>Base URL</label>
        <input
          type="text"
          value={form.baseUrl}
          onChange={(e) => {
            patch({ baseUrl: e.target.value })
          }}
          placeholder="https://api.example.com/v1"
          className={`${INPUT_CLASS} font-mono`}
        />
        <p className="text-[10px] text-slate-400 mt-1">
          任何 OpenAI 兼容接口都可以，填到版本段即可（如 /v1），没写会自动补上。
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className={LABEL_CLASS}>API Key</label>
          <span className="text-[10px] text-brand-600  font-medium">
            {activeLabel} 专属独立密钥
          </span>
        </div>
        <div className="relative">
          <input
            type={showKey ? 'text' : 'password'}
            value={form.apiKey}
            onChange={(e) => patch({ apiKey: e.target.value })}
            placeholder="sk-..."
            className={`${INPUT_CLASS} pr-9 font-mono`}
          />
          <Tooltip content={showKey ? '隐藏' : '显示'}>
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="p-1 text-slate-400 hover:text-slate-600 absolute right-2 top-1/2 -translate-y-1/2"
            >
              {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </Tooltip>
        </div>
        <p className="text-[10px] text-slate-400 mt-1">本地模型（如 Ollama）无需 Key，留空即可。</p>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className={LABEL_CLASS}>默认模型</label>
          {modelOptions.length > 0 && (
            <span className="text-[10px] text-slate-400">候选 {modelOptions.length} 个</span>
          )}
        </div>

        {modelOptions.length > 0 ? (
          <Select
            value={form.model}
            onChange={(model) => patch({ model })}
            options={modelSelectOptions}
            placeholder={`选择模型（共 ${modelOptions.length} 个）`}
            title="可用模型"
            className="w-full font-mono"
            menuMinWidth={320}
          />
        ) : (
          <input
            type="text"
            value={form.model}
            onChange={(e) => patch({ model: e.target.value })}
            placeholder="deepseek-chat"
            className={`${INPUT_CLASS} font-mono`}
          />
        )}

        {fetchModelsError && (
          <p className="text-[10px] text-rose-600  mt-1">{fetchModelsError}</p>
        )}
        {!fetchModelsError && (activePreset?.models.length ?? 0) > 0 && modelOptions.length === 0 && (
          <p className="text-[10px] text-slate-400 mt-1 select-text">
            推荐：{activePreset!.models.join('、')}
          </p>
        )}
      </div>

      {/* 多选：决定对话页选择器里出现哪些模型 */}
      <div className="rounded-xl border border-slate-200/70  p-3">
        <div className="flex items-center justify-between">
          <label className={LABEL_CLASS}>选择器显示的模型</label>
          <span className="text-[10px] text-slate-400">
            已选 {enabledModels.length} 个{modelOptions.length > 0 ? ` · 候选 ${modelOptions.length} 个` : ''}
          </span>
        </div>
        <p className="text-[10px] text-slate-400 mb-2">
          对话页模型选择器只列出这里勾选的模型。填好 Base URL 与 Key 后会自动拉取候选列表，下次进来直接用本地缓存。
        </p>

        {checklist.length > 0 ? (
          <div className="max-h-52 overflow-y-auto overscroll-contain rounded-lg border border-slate-100  p-1.5 space-y-0.5">
            {checklist.map((model) => (
              <Checkbox
                key={model}
                size="sm"
                checked={enabledModels.includes(model)}
                onChange={(checked) => toggleModel(model, checked)}
                label={<span className="font-mono text-[11px] break-all">{model}</span>}
                wrapperClassName="w-full px-1.5 py-1 rounded-md hover:bg-slate-50 "
              />
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-slate-400 py-1.5">
            填好 Base URL 与 API Key 后会自动拉取候选列表，也可以手动添加模型名。
          </p>
        )}

        <div className="flex items-center justify-between gap-2 mt-1.5">
          <p className="text-[10px] text-slate-400 truncate">
            {activeItem?.modelsFetchedAt
              ? `缓存更新于 ${new Date(activeItem.modelsFetchedAt).toLocaleString()}`
              : '尚未缓存模型列表'}
            {isFetchingModels && <span className="text-brand-600"> · 拉取中…</span>}
          </p>
          <button
            type="button"
            onClick={() => void handleFetchModels()}
            disabled={isFetchingModels || !form.baseUrl.trim()}
            className="shrink-0 inline-flex items-center gap-1 text-[10px] font-medium text-brand-600  hover:underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
          >
            {isFetchingModels ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
            {isFetchingModels ? '拉取中…' : '立即刷新'}
          </button>
        </div>

        <div className="flex items-center gap-1.5 mt-2">
          <input
            type="text"
            value={customModelInput}
            onChange={(e) => setCustomModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addCustomModel()
              }
            }}
            placeholder="手动添加模型名"
            className={`${INPUT_CLASS} py-1.5 font-mono`}
          />
          <button
            type="button"
            onClick={addCustomModel}
            disabled={!customModelInput.trim()}
            className="shrink-0 h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-700  bg-slate-100 hover:bg-slate-200/80  border border-slate-200/60  transition-colors disabled:opacity-40"
          >
            添加
          </button>
        </div>
      </div>

      {/* 选择器展示方式 */}
      <div className="rounded-xl border border-slate-200/70  p-3">
        <Switch
          checked={form.showChannelInPicker !== false}
          onChange={(checked) => setForm((prev) => ({ ...prev, showChannelInPicker: checked }))}
          label="模型选择器按渠道分组"
          description="开启后同时显示渠道名与模型（多个自定义渠道时才分得清谁是谁）；关闭后只平铺已勾选的模型，不显示渠道名。"
        />
      </div>

      <NoteCard variant="warning" icon={KeyRound} title="密钥安全提示">
        密钥以明文保存在本机配置文件中，请勿在共享设备上使用，建议使用权限受限的专用 Key。
      </NoteCard>

      {testResult && (
        <NoteCard variant={testResult.ok ? 'success' : 'danger'}>
          <span className="break-all select-text">{testResult.message}</span>
          <span className="block text-[11px] opacity-70 pt-1">耗时 {testResult.elapsedMs} ms</span>
        </NoteCard>
      )}

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 ">
        <span className="text-[10px] text-slate-400 truncate">
          {form.model.trim() ? `当前：${activeLabel} · ${form.model.trim()}` : '尚未配置模型'}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isTesting || !form.baseUrl.trim() || !form.model.trim()}
            onClick={handleTest}
            className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200/80   text-slate-700  text-xs font-medium rounded-lg border border-slate-200/60  transition-all active:scale-[0.98] flex items-center gap-1.5 disabled:opacity-50"
          >
            {isTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
            <span>测试连接</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold rounded-lg shadow-xs shadow-brand-500/20 transition-all active:scale-[0.98]"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  )
}
