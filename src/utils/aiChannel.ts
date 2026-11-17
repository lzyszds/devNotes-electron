/*
 * 项目级 AI 渠道：一套 OpenAI 兼容接口的配置（Base URL / Key / 模型），
 * 全项目的 AI 功能都从这里取。服务商预设复用翻译配置里的列表，
 * 选「自定义」就是手填任意兼容地址。
 *
 * 与「AI 与翻译」里的翻译接口配置相互独立，互不覆盖。
 */

import { peekLegacyLocalJson, purgeLegacyLocalKeys } from '../store/migrateLocalKey'
import { PROVIDER_PRESETS, type ProviderPreset } from './translateConfig'
import { translateFetch } from './translateFetch'

/** 自定义渠道 ID 前缀：'custom' 是旧版单渠道的遗留取值，其余是 'custom-<时间戳>' */
export const CUSTOM_CHANNEL_PREFIX = 'custom'
export const LEGACY_CUSTOM_CHANNEL_ID = 'custom'

export interface AiChannelItem {
  baseUrl: string
  apiKey: string
  model: string
  /** 自定义渠道的显示名（预设渠道忽略此字段，用 preset.label） */
  name?: string
  /** 已启用的模型清单（多选）；空表示该渠道暂无勾选，选择器里退回展示 model / 预设推荐 */
  enabledModels?: string[]
  /** 最近一次从 /models 拉到的候选模型（设置页勾选清单的来源，也是下次进入时的首屏） */
  fetchedModels?: string[]
  /** fetchedModels 对应的接口签名（Base URL + Key），对不上就说明换了服务，缓存作废 */
  modelsCacheKey?: string
  /** fetchedModels 的拉取时间戳 */
  modelsFetchedAt?: number
  /** 【旧】自定义渠道的模型清单，已迁移到 enabledModels */
  models?: string[]
}

export interface AiChannelConfig {
  /** 当前生效的 Base URL（向下兼容各业务调用点） */
  baseUrl: string
  /** 当前生效的 API Key */
  apiKey: string
  /** 当前生效的模型 */
  model: string
  /** 当前选中的渠道 ID，预设 ID 或自定义渠道 ID（'custom-…'） */
  activeChannel?: string
  /**
   * 各渠道独立的 API Key、Model 与 BaseURL 字典：
   * 彻底杜绝所有渠道共用同一个 key 的问题，切换服务商时自动载入该渠道的专属独立凭据。
   * 预设渠道与自定义渠道共用这张表（预设 ID 固定，自定义渠道 ID 由 createCustomChannelId 生成）。
   */
  channels?: Record<string, Partial<AiChannelItem>>
  /**
   * 自定义渠道的排列顺序。只存 ID —— 内容仍然在 channels 里，
   * 免得同一份 key 在两处各存一份、改了一处另一处还是旧的。
   */
  customChannelOrder?: string[]
  /**
   * 选择器里是否按渠道分组显示（同时显示渠道名与模型）。
   * 关掉后只平铺已启用的模型，不出现任何渠道名 —— 给只关心「用哪个模型」的人。
   */
  showChannelInPicker?: boolean
}

export const AI_CHANNEL_STORAGE_KEY = 'ai-channel-config'

export const DEFAULT_AI_CHANNEL: AiChannelConfig = {
  baseUrl: '',
  apiKey: '',
  model: '',
  activeChannel: 'nvidia',
  channels: {},
  customChannelOrder: [],
  showChannelInPicker: true,
}

export function isCustomChannelId(channelId: string): boolean {
  return channelId.startsWith(CUSTOM_CHANNEL_PREFIX)
}

/** 生成一个不与现有渠道冲突的自定义渠道 ID */
export function createCustomChannelId(existing: Record<string, unknown> = {}): string {
  let id = `${CUSTOM_CHANNEL_PREFIX}-${Date.now().toString(36)}`
  let n = 1
  while (existing[id]) id = `${CUSTOM_CHANNEL_PREFIX}-${Date.now().toString(36)}-${n++}`
  return id
}

/** 渠道显示名：自定义渠道取用户起的名字，预设取 preset.label */
export function aiChannelLabel(config: AiChannelConfig, channelId: string): string {
  const preset = AI_PRESETS.find((p) => p.id === channelId)
  if (preset) return preset.label
  const customName = config.channels?.[channelId]?.name?.trim()
  if (customName) return customName
  return channelId === LEGACY_CUSTOM_CHANNEL_ID ? '自定义' : '未命名渠道'
}

/**
 * 模型列表缓存的归属签名。
 *
 * 缓存跟着「哪个接口 + 哪把钥匙」走：换了 Base URL 或 Key 就是另一个服务，
 * 旧列表必须作废，否则勾选清单里会混进上一家网关的模型名。
 * Key 只参与哈希，不落明文到多一个地方。
 */
export function channelModelsCacheKey(baseUrl: string, apiKey: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  const key = apiKey.trim()
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0
  }
  return `${base}#${key ? (hash >>> 0).toString(36) : ''}`
}

/** 该渠道的缓存模型（签名对得上才返回，否则空数组） */
export function channelCachedModels(
  config: AiChannelConfig,
  channelId: string,
  baseUrl: string,
  apiKey: string,
): string[] {
  const item = config.channels?.[channelId]
  if (!item || !Array.isArray(item.fetchedModels)) return []
  if (item.modelsCacheKey && item.modelsCacheKey !== channelModelsCacheKey(baseUrl, apiKey)) return []
  return item.fetchedModels.filter((m): m is string => typeof m === 'string' && !!m.trim())
}

/** 把一次拉取结果写回渠道（纯函数，供设置页 setState 用） */
export function withChannelModelsCache(
  config: AiChannelConfig,
  channelId: string,
  baseUrl: string,
  apiKey: string,
  models: string[],
): AiChannelConfig {
  return {
    ...config,
    channels: {
      ...(config.channels || {}),
      [channelId]: {
        ...(config.channels?.[channelId] || {}),
        fetchedModels: [...new Set(models.filter(Boolean))],
        modelsCacheKey: channelModelsCacheKey(baseUrl, apiKey),
        modelsFetchedAt: Date.now(),
      },
    },
  }
}

/**
 * 后台把模型列表落盘。
 *
 * 不 publish 给订阅者：设置页之外的地方（对话页、笔记 AI）不关心候选模型，
 * 却会因为一次通知整树重渲。写入前按最新缓存重算，避免用旧快照把别的渠道刚存的缓存冲掉。
 */
export async function persistChannelModelsCache(
  channelId: string,
  baseUrl: string,
  apiKey: string,
  models: string[],
): Promise<void> {
  const next = withChannelModelsCache(cachedConfig, channelId, baseUrl, apiKey, models)
  cachedConfig = next
  try {
    await window.electronAPI?.storeSet?.(AI_CHANNEL_STORAGE_KEY, next)
  } catch {
    // ignore
  }
}

/** 该渠道已勾选的模型（去重、去空） */
export function channelEnabledModels(item: Partial<AiChannelItem> | undefined): string[] {
  if (!item) return []
  const list = item.enabledModels
  if (!Array.isArray(list)) return []
  return [...new Set(list.map((m) => m.trim()).filter(Boolean))]
}

/** 切换渠道前把表单里的值写回该渠道，避免输入过程中切走就丢了。纯函数，可直接用于 setState */
export function stashActiveChannel(config: AiChannelConfig): AiChannelConfig {
  const currentId = config.activeChannel || AI_RECOMMENDED_PRESET_ID
  const channels: Record<string, Partial<AiChannelItem>> = {
    ...(config.channels || {}),
  }
  channels[currentId] = {
    ...(channels[currentId] || {}),
    baseUrl: config.baseUrl.trim(),
    apiKey: config.apiKey.trim(),
    model: config.model.trim(),
  }
  return { ...config, channels }
}

/** 把自定义渠道（含名字、已勾选模型）从配置里删掉；删的是当前渠道时回落到推荐预设 */
export function removeCustomChannel(config: AiChannelConfig, channelId: string): AiChannelConfig {
  if (!isCustomChannelId(channelId)) return config
  const channels = { ...(config.channels || {}) }
  delete channels[channelId]
  const order = (config.customChannelOrder || []).filter((id) => id !== channelId)

  if (config.activeChannel !== channelId) {
    return { ...config, channels, customChannelOrder: order }
  }

  const fallbackId = AI_RECOMMENDED_PRESET_ID
  return {
    ...config,
    baseUrl: '',
    apiKey: '',
    model: '',
    activeChannel: fallbackId,
    channels,
    customChannelOrder: order,
  }
}

/** input 里列出的渠道是否已有任何配置（用于按钮上的状态点） */
export function channelHasKey(config: AiChannelConfig, channelId: string): boolean {
  return Boolean(config.channels?.[channelId]?.apiKey?.trim())
}

/** 首次接入的推荐服务商（价格低、中文能力好、接口兼容 OpenAI） */
export const AI_RECOMMENDED_PRESET_ID = 'nvidia'

export const AI_PRESETS: ProviderPreset[] = PROVIDER_PRESETS

/**
 * 该渠道在选择器里要展示的模型。
 *
 * - 已勾选过就只显示勾选的（多选的价值就在这里：过滤掉网关列出的几百个模型）
 * - 没勾选过：当前模型 + 预设推荐（自定义渠道没有推荐，就只剩当前模型）
 */
export function pickerModelsFor(config: AiChannelConfig, channelId: string): string[] {
  const item = config.channels?.[channelId]
  const enabled = channelEnabledModels(item)
  const currentModel = channelId === (config.activeChannel || '') ? config.model.trim() : ''
  if (enabled.length) {
    return currentModel && !enabled.includes(currentModel) ? [currentModel, ...enabled] : enabled
  }
  const preset = AI_PRESETS.find((p) => p.id === channelId)
  const candidates = [...(currentModel ? [currentModel] : []), item?.model?.trim() || '', ...(preset?.models || [])]
  return [...new Set(candidates.map((m) => m.trim()).filter(Boolean))]
}

/** 选择器里的渠道列表：所有预设 + 所有自定义渠道（含顺序） */
export function aiPickerChannels(config: AiChannelConfig): Array<{ id: string; label: string; custom: boolean }> {
  const customIds = customChannelIds(config)
  return [
    ...AI_PRESETS.map((preset) => ({ id: preset.id, label: preset.label, custom: false })),
    ...customIds.map((id) => ({ id, label: aiChannelLabel(config, id), custom: true })),
  ]
}

/** 自定义渠道 ID 列表：按 customChannelOrder 排，字典里有但顺序表漏掉的补在末尾 */
export function customChannelIds(config: AiChannelConfig): string[] {
  const channels = config.channels || {}
  const inChannels = Object.keys(channels).filter((id) => isCustomChannelId(id) && id !== LEGACY_CUSTOM_CHANNEL_ID)
  const ordered = (config.customChannelOrder || []).filter((id) => inChannels.includes(id))
  return [...ordered, ...inChannels.filter((id) => !ordered.includes(id))]
}

export function findAiPreset(baseUrl: string): ProviderPreset | undefined {
  const trimmed = baseUrl.trim()
  return AI_PRESETS.find((preset) => preset.baseUrl === trimmed)
}

export function mergeAiChannel(partial?: Partial<AiChannelConfig> | null): AiChannelConfig {
  const baseUrl = typeof partial?.baseUrl === 'string' ? partial.baseUrl : DEFAULT_AI_CHANNEL.baseUrl
  const apiKey = typeof partial?.apiKey === 'string' ? partial.apiKey : DEFAULT_AI_CHANNEL.apiKey
  const model = typeof partial?.model === 'string' ? partial.model : DEFAULT_AI_CHANNEL.model

  const channels: Record<string, Partial<AiChannelItem>> = {}
  for (const [id, item] of Object.entries(partial?.channels || {})) {
    if (!item || typeof item !== 'object') continue
    // 旧版自定义渠道存的是 models 数组，迁移成 enabledModels
    const { models: legacyModels, ...rest } = item as Partial<AiChannelItem>
    const enabled = Array.isArray(item.enabledModels)
      ? item.enabledModels
      : Array.isArray(legacyModels)
        ? legacyModels
        : undefined
    channels[id] = {
      ...rest,
      ...(enabled ? { enabledModels: [...new Set(enabled.filter((m): m is string => typeof m === 'string' && !!m.trim()))] } : {}),
    }
  }

  // 推断初始激活渠道
  let activeChannel = partial?.activeChannel
  if (!activeChannel) {
    const matched = findAiPreset(baseUrl)
    activeChannel = matched ? matched.id : (baseUrl ? LEGACY_CUSTOM_CHANNEL_ID : AI_RECOMMENDED_PRESET_ID)
  }

  // 保证当前激活渠道在 channels 里有记录
  if (activeChannel && !channels[activeChannel]) {
    channels[activeChannel] = { baseUrl, apiKey, model }
  } else if (activeChannel && channels[activeChannel]) {
    if (!channels[activeChannel].apiKey && apiKey) {
      channels[activeChannel].apiKey = apiKey
    }
  }

  // 旧版唯一的那条 'custom' 也进顺序表，设置页里才看得见、能改名
  const customChannelOrder: string[] = Array.isArray(partial?.customChannelOrder)
    ? partial.customChannelOrder.filter((id): id is string => typeof id === 'string')
    : []
  for (const id of Object.keys(channels)) {
    if (isCustomChannelId(id) && !customChannelOrder.includes(id)) customChannelOrder.push(id)
  }

  return {
    baseUrl,
    apiKey,
    model,
    activeChannel,
    channels,
    customChannelOrder,
    showChannelInPicker: partial?.showChannelInPicker !== false,
  }
}

/**
 * 切换 AI 渠道，自动恢复该渠道此前独立保存的 API Key 与 Model，
 * 绝不同渠道共用混淆。
 */
export function switchAiChannel(
  currentConfig: AiChannelConfig,
  targetChannelId: string
): AiChannelConfig {
  const currentId = currentConfig.activeChannel || AI_RECOMMENDED_PRESET_ID
  const channels: Record<string, Partial<AiChannelItem>> = {
    ...(currentConfig.channels || {}),
  }

  // 先把当前渠道正在输入/使用的值保存进独立字典（名字、已勾选模型等字段原样保留）
  channels[currentId] = {
    ...(channels[currentId] || {}),
    baseUrl: currentConfig.baseUrl.trim(),
    apiKey: currentConfig.apiKey.trim(),
    model: currentConfig.model.trim(),
  }

  const targetSaved = channels[targetChannelId]
  const preset = AI_PRESETS.find((p) => p.id === targetChannelId)

  let nextBaseUrl = ''
  let nextApiKey = ''
  let nextModel = ''

  if (isCustomChannelId(targetChannelId)) {
    nextBaseUrl = targetSaved?.baseUrl || ''
    nextApiKey = targetSaved?.apiKey || ''
    nextModel = targetSaved?.model || channelEnabledModels(targetSaved)[0] || ''
  } else if (preset) {
    nextBaseUrl = targetSaved?.baseUrl || preset.baseUrl
    nextApiKey = targetSaved?.apiKey || ''
    nextModel = targetSaved?.model || channelEnabledModels(targetSaved)[0] || preset.models[0] || ''
  }

  return {
    ...currentConfig,
    baseUrl: nextBaseUrl,
    apiKey: nextApiKey,
    model: nextModel,
    activeChannel: targetChannelId,
    channels,
  }
}

/** 设置页里一次拉取的结果去向：缓存命中的静默成功 / 拉取失败 */
export type ModelsRefreshOutcome = { ok: true; models: string[] } | { ok: false; error: string }

/** 拉取成功的回调（设置页据此把缓存写回 form） */
export type ModelsFetchedListener = (
  channelId: string,
  baseUrl: string,
  apiKey: string,
  models: string[],
) => void

const modelsFetchedListeners = new Set<ModelsFetchedListener>()

/** 订阅「某渠道拉到了新模型」。返回取消订阅 */
export function subscribeModelsFetched(listener: ModelsFetchedListener): () => void {
  modelsFetchedListeners.add(listener)
  return () => {
    modelsFetchedListeners.delete(listener)
  }
}

const inFlightRefreshes = new Map<string, Promise<ModelsRefreshOutcome>>()

/**
 * 主动续拉模型（设置页启动时用）。
 *
 * 直接返回拉到的结果，**不经过订阅者** —— 否则设置页自己既 await 返回、又收通知，
 * 一次拉取会写两遍 form。订阅只留给后台自动拉那条路径（见 refreshChannelModelsInBackground）。
 */
export async function refreshChannelModels(
  channelId: string,
  baseUrl: string,
  apiKey: string,
): Promise<ModelsRefreshOutcome> {
  const url = baseUrl.trim()
  if (!url) return { ok: false, error: '未填写 Base URL' }
  const { fetchModels } = await import('./fetchModels')
  const result = await fetchModels({ baseUrl: url, apiKey: apiKey.trim(), model: '' })
  if (!result.ok) return { ok: false, error: result.error || '拉取失败' }
  const models = result.models.map((m) => m.id)
  await persistChannelModelsCache(channelId, url, apiKey, models)
  return { ok: true, models }
}

/**
 * 后台静默续拉某个渠道的模型列表，把结果写给订阅者（设置页）。
 *
 * - 没有 Key 不拉：本地模型虽然免 Key，但公网渠道多半是填漏了，空跑只会刷出 401
 * - 同一渠道 + 同一接口签名同时在飞的请求合并成一个，切来切去不会叠请求
 * - 失败不写缓存、不报错 —— 缓存里那份旧列表继续用，设置页只在「手动拉取」失败时才提示
 */
export function refreshChannelModelsInBackground(channelId: string, baseUrl: string, apiKey: string): void {
  const url = baseUrl.trim()
  if (!url || !apiKey.trim()) return
  const jobKey = `${channelId}::${channelModelsCacheKey(url, apiKey)}`
  if (inFlightRefreshes.has(jobKey)) return

  const job = (async (): Promise<ModelsRefreshOutcome> => {
    try {
      const outcome = await refreshChannelModels(channelId, url, apiKey)
      if (outcome.ok) {
        modelsFetchedListeners.forEach((listener) => listener(channelId, url, apiKey, outcome.models))
      }
      return outcome
    } finally {
      inFlightRefreshes.delete(jobKey)
    }
  })()

  inFlightRefreshes.set(jobKey, job)
  void job
}

export function isAiChannelConfigured(config: AiChannelConfig | null | undefined): boolean {
  if (!config) return false
  return !!(config.baseUrl.trim() && config.model.trim())
}

// ================= 内存缓存与订阅 =================

let cachedConfig: AiChannelConfig = DEFAULT_AI_CHANNEL

type AiChannelListener = (config: AiChannelConfig) => void
const listeners = new Set<AiChannelListener>()

export function getCachedAiChannel(): AiChannelConfig {
  return cachedConfig
}

export function subscribeAiChannel(listener: AiChannelListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function publish(config: AiChannelConfig) {
  cachedConfig = config
  listeners.forEach((listener) => listener(config))
}

/** 只读 electron-store；store 空时一次性迁旧 localStorage */
export async function loadAiChannel(): Promise<AiChannelConfig> {
  try {
    let stored: unknown = null

    if (window.electronAPI?.storeGet) {
      stored = await window.electronAPI.storeGet(AI_CHANNEL_STORAGE_KEY)
    }

    if (!stored || typeof stored !== 'object') {
      const legacy = peekLegacyLocalJson<Partial<AiChannelConfig>>(AI_CHANNEL_STORAGE_KEY)
      if (legacy && typeof legacy === 'object') {
        stored = legacy
        try {
          await window.electronAPI?.storeSet?.(AI_CHANNEL_STORAGE_KEY, legacy)
        } catch {
          /* ignore */
        }
      }
      purgeLegacyLocalKeys([AI_CHANNEL_STORAGE_KEY])
    } else {
      purgeLegacyLocalKeys([AI_CHANNEL_STORAGE_KEY])
    }

    if (stored && typeof stored === 'object') {
      publish(mergeAiChannel(stored as Partial<AiChannelConfig>))
    }
  } catch {
    // 读取失败时沿用内存中的配置
  }

  return cachedConfig
}

/** 表单里的模型缓存比内存里那份旧时，换成内存里的（后台刚拉完、用户还没来得及保存） */
function freshModelsCache(
  formItem: Partial<AiChannelItem> | undefined,
  cachedItem: Partial<AiChannelItem> | undefined,
): Partial<AiChannelItem> {
  const cachedAt = cachedItem?.modelsFetchedAt || 0
  if (!cachedAt || cachedAt <= (formItem?.modelsFetchedAt || 0)) return {}
  return {
    fetchedModels: cachedItem!.fetchedModels,
    modelsCacheKey: cachedItem!.modelsCacheKey,
    modelsFetchedAt: cachedItem!.modelsFetchedAt,
  }
}

export async function saveAiChannel(config: AiChannelConfig): Promise<AiChannelConfig> {
  const activeChannel = config.activeChannel || AI_RECOMMENDED_PRESET_ID
  const channels: Record<string, Partial<AiChannelItem>> = {
    ...(config.channels || {}),
  }

  // 同步写进当前渠道专属字典（名字、已勾选模型等字段必须原样带回，否则一保存就丢）
  channels[activeChannel] = {
    ...(channels[activeChannel] || {}),
    /*
     * 刚拉到的模型缓存若比表单新（后台拉完还没点保存），以缓存那份为准，
     * 否则「保存设置」会把这一轮自动拉取的结果覆盖回旧列表。
     */
    ...(freshModelsCache(channels[activeChannel], cachedConfig.channels?.[activeChannel])),
    baseUrl: config.baseUrl.trim(),
    apiKey: config.apiKey.trim(),
    model: config.model.trim(),
  }

  const next: AiChannelConfig = {
    baseUrl: config.baseUrl.trim(),
    apiKey: config.apiKey.trim(),
    model: config.model.trim(),
    activeChannel,
    channels,
    customChannelOrder: customChannelIds({ ...config, channels }),
    showChannelInPicker: config.showChannelInPicker !== false,
  }

  publish(next)

  try {
    await window.electronAPI?.storeSet?.(AI_CHANNEL_STORAGE_KEY, next)
  } catch {
    // ignore
  }

  return next
}

// ================= 调用 =================

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface AiChatOptions {
  temperature?: number
  maxTokens?: number
}

export interface AiChatResult {
  ok: boolean
  text: string
  error?: string
  elapsedMs: number
}

/** 与 fetchModels 保持一致：没写版本段就补 /v1 */
export function buildChatUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  return /\/v\d+$/.test(trimmed) ? `${trimmed}/chat/completions` : `${trimmed}/v1/chat/completions`
}

/**
 * 非流式调用 chat/completions，返回完整回复文本。
 * 走主进程代理（绕开 CORS、复用代理配置）。需要流式的功能再单独加。
 */
export async function chatCompletion(
  messages: AiChatMessage[],
  options: AiChatOptions = {},
  config: AiChannelConfig = cachedConfig,
): Promise<AiChatResult> {
  const startedAt = Date.now()
  const fail = (error: string): AiChatResult => ({
    ok: false,
    text: '',
    error,
    elapsedMs: Date.now() - startedAt,
  })

  const url = buildChatUrl(config.baseUrl)
  if (!url) return fail('未填写 Base URL')
  if (!config.model.trim()) return fail('未选择模型')

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }
  if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`

  const result = await translateFetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: config.model.trim(),
      messages,
      stream: false,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens,
    }),
    // 推理模型（先思考再回答）单次可能要一两分钟，别按普通模型定超时
    timeout: 180000,
  })

  if (result.status === 0 || result.error) {
    return fail(result.error || '请求失败')
  }
  if (!result.ok) {
    return fail(`HTTP ${result.status}：${result.text.slice(0, 200)}`)
  }

  try {
    const parsed = JSON.parse(result.text)
    const message = parsed?.choices?.[0]?.message
    const content = message?.content
    if (typeof content === 'string' && content.trim()) {
      return { ok: true, text: content, elapsedMs: Date.now() - startedAt }
    }

    // 推理模型（NVIDIA NIM 的 nemotron / step / glm 等）会把思考写在
    // reasoning_content，正式回答在 content。token 预算不够时思考没跑完就被
    // 截断，content 会是 null —— 这时至少把思考内容返回，别报「没有回复内容」。
    const reasoning = message?.reasoning_content
    if (typeof reasoning === 'string' && reasoning.trim()) {
      return { ok: true, text: reasoning, elapsedMs: Date.now() - startedAt }
    }

    return fail('返回中没有回复内容')
  } catch {
    return fail('返回不是合法的 JSON')
  }
}
