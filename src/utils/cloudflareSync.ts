import { platform } from '../platform'
import {
  sortNotes,
  visibleFolders,
  visibleNotes,
  type FolderItem,
  type NoteItem,
  type NotesState,
  type ReadingBookmark,
} from './notesStore'
import { useUiPrefsStore } from '../store/uiPrefsStore'
import {
  peekLegacyLocalJson,
  purgeLegacyLocalKeys,
} from '../store/migrateLocalKey'
import { loadSyncSecrets, saveSyncSecrets, deriveSyncCryptKey } from './syncSecrets'

export interface BackupSnapshot {
  id: string
  timestamp: number
  trigger: 'auto' | 'manual' | 'startup' | 'rollback_guard'
  docCount: number
  sizeBytes: number
  noteTitles: string[]
  state: NotesState
}

export interface CloudflareSyncConfig {
  enabled: boolean
  /** Worker 网关地址（只填域名或完整 URL，例如 https://devnotes-sync.xxx.workers.dev） */
  workerUrl: string
  /**
   * 同步口令。只用于登录网关；同时经 SHA-256 派生成本地 AES-256-GCM 密钥。
   * 落盘时加密（见 secrets.ts），不等于云端登录凭据之外还能多拿一份数据。
   */
  workerToken: string
  // 端到端加密：口令非空即恒定开启（旧配置里 enableE2EE=false 已无意义，保留字段仅为兼容）
  enableE2EE: boolean
  encryptionPassword?: string
  // 敏感密钥同步策略：AI / 翻译的 API Key 默认不出本机，显式开启后才随同步上传
  //（上传前会用同步口令派生的密钥单独加密，见 SENSITIVE_SETTING_KEYS）
  syncApiKeys: boolean
  // 自动化策略
  autoSync: boolean // 本地有修改防抖自动上传
  autoSyncOnStartup: boolean // 启动时自动从云端拉取最新
  // 自动备份快照配置
  autoBackupEnabled: boolean // 开启自动备份
  autoBackupIntervalMinutes: number // 自动备份间隔分钟数（默认 10）
  autoBackupOnEdit: boolean // 编辑停止后自动保存快照
  maxSnapshots: number // 保留最多历史快照数（默认 20）
  lastSyncTime?: number
  lastBackupTime?: number
}

export interface StructuredSettings {
  /** 界面与外观主题 */
  appearance?: {
    theme?: string
    codeTheme?: string
    avatar?: string
  }
  /** 编辑器偏好设置 */
  editor?: {
    mode?: string
    split?: string
    view?: string
    zoom?: number
    sidebarWidth?: number
  }
  /** 翻译模块配置 */
  translate?: {
    primaryLang?: string
    apiConfig?: unknown
    prefs?: unknown
  }
  /** 快捷键绑定 */
  shortcuts?: {
    bindings?: Record<string, string>
  }
  /** 工作台导航布局 */
  workspace?: {
    railToolIds?: string[]
  }
  /** 剪贴板历史（云端存储已脱敏：图片被丢弃，以【图片】占位，保护服务器硬盘） */
  clipboard?: {
    history?: unknown[]
  }
  /** 代码片段库 */
  snippets?: unknown
  /** 项目级 AI 渠道多服务商独立配置 */
  aiChannel?: unknown
  /** 各独立工具设置 */
  tools?: {
    speech?: unknown
    jsonI18n?: unknown
    jsonI18nProtectedTerms?: unknown
  }
  [key: string]: unknown
}

export interface SyncPayloadSummary {
  noteCount: number
  folderCount: number
  trashedCount: number
}

export interface SyncPayload {
  app?: string
  version: number
  updatedAt: number
  updatedAtIso?: string
  deviceInfo: string
  encrypted: boolean
  summary?: SyncPayloadSummary
  // 未加密时直接为 NotesState 对象；端到端加密开启时为密文字符串 (ciphertext)
  data: NotesState | string
  /**
   * 应用设置快照（结构化分组存储）。
   * 未加密时直接为 StructuredSettings 对象；加密时为密文字符串。
   */
  settings?: StructuredSettings | SettingsSnapshot | string
}

/**
 * 新版上云的唯一内容：整份信封先 JSON 序列化，再整体 AES-GCM 加密成 `e1::` 密文。
 *
 * 为什么不沿用 SyncPayload 的「JSON 外壳 + 字段各自加密」：
 * 外壳里的 noteCount / updatedAt / deviceInfo 会以明文留在 KV 里，等于把
 * 「这个人有多少篇笔记、什么时候备份的」也一起交出去。整份加密后，
 * KV 里只有一个不透明的字符串，连字段名都看不到。
 * 旧结构保留在 SyncPayload 里，只用于读回历史备份。
 */
export interface SyncEnvelope {
  version: number
  updatedAt: number
  updatedAtIso?: string
  deviceInfo?: string
  summary?: SyncPayloadSummary
  state: NotesState
  settings?: StructuredSettings
}

/**
 * 要上云的设置项。
 *
 * 白名单而不是黑名单：新增的存储键默认不同步，得在这里显式登记。
 * 反过来做的话，某个临时状态或设备相关的键会不知不觉被带到别的机器上。
 *
 * 键名必须与各模块里 `*_KEY` 常量一致 —— 写错既不报错也不会同步到，
 * 改动这里时对着那些常量核一遍。
 */
export const SYNCED_SETTING_KEYS = [
  // 剪贴板历史（上传前自动剔除图片 Base64，用【图片】占位，防止撑爆云端）
  'clipboard-history',
  // 翻译与模型（不含密钥配置 —— API Key 走下面的敏感键通道）
  'text-translate-primary-lang',
  'text-translate-prefs',
  // 快捷键
  'shortcut-bindings',
  // 左侧菜单栏的默认项
  'rail-tool-ids',
  // 外观与界面偏好
  'fehelper-theme',
  'fehelper-code-theme',
  'fehelper-user-avatar',
  'fehelper-editor-mode',
  'fehelper-editor-split',
  'fehelper-editor-view',
  'fehelper-editor-zoom',
  'fehelper-sidebar-width',
  // 朗读设置
  'fehelper-speech-settings',
  // 各工具的局部设置
  'json-i18n-settings',
  'json-i18n-protected-terms',
  // 代码片段库（纯文本、体量小；拉取时按 id 合并而非覆盖，见 applySettings）
  'snippets-hub',
  // 使用统计与操作流水：跨设备保留使用轨迹（计数 + 明细流水，环形上限 2000 条）
  'fehelper-usage-daily',
  'fehelper-usage-last',
  'fehelper-usage-time',
  'fehelper-usage-actions',
  'fehelper-usage-journal',
] as const

/**
 * 含密钥的敏感设置项，独立于普通白名单单独管理。
 *
 * 这些键里存着用户的 API Key（AI 渠道、翻译服务），明文上云等于把密钥
 * 交给同步服务器。因此默认一律不上云；只有用户在设置里显式开启
 * 「同步 API 密钥」（cfConfig.syncApiKeys）后才会收集，且必须先设置
 * 端到端加密密码 —— 密钥单独用该密码加密后（见 SECRET_CIPHER_PREFIX）
 * 才会离开本机，即使整体 payload 未开 E2EE，密钥也始终是密文。
 */
export const SENSITIVE_SETTING_KEYS = [
  // 项目级 AI 渠道配置（各服务商独立配置字典，内含 apiKey）
  'ai-channel-config',
  // 翻译服务配置（内含 apiKey）
  'translate-api-config',
] as const

/** 敏感键上云时的密文前缀，拉取端据此识别需要解密的值 */
export const SECRET_CIPHER_PREFIX = 'e2ee::'

/** 设置快照：键 -> 值。值为 null 表示该项被显式清空 */
export type SettingsSnapshot = Record<string, unknown>

/**
 * 这些键已迁入 uiPrefsStore（zustand persist → electron-store）。
 * 同步时从 store 状态收集 / 写回，不再碰 localStorage。
 */
const UI_PREFS_SETTING_KEYS = new Set([
  'fehelper-code-theme',
  'fehelper-user-avatar',
  'fehelper-editor-mode',
  'fehelper-editor-split',
  'fehelper-editor-view',
  'fehelper-editor-zoom',
  'text-translate-primary-lang',
  'fehelper-speech-settings',
])

/** 从 uiPrefsStore 读出云端键对应的值；缺省或空则 undefined（不上云） */
function collectUiPrefValue(key: string): unknown | undefined {
  const s = useUiPrefsStore.getState()
  switch (key) {
    case 'fehelper-code-theme':
      return s.codeBlockTheme || undefined
    case 'fehelper-user-avatar':
      // 空串也要同步出去：用户点击「恢复默认」时需要覆盖掉云端旧头像
      return s.userAvatar ?? ''
    case 'fehelper-editor-mode':
      return s.editorMode || undefined
    case 'fehelper-editor-split':
      // store 用 0~1；云端历史上可能是百分比字符串，收集时统一成 0~1 字符串
      return String(s.editorSplit)
    case 'fehelper-editor-view':
      return s.editorView || undefined
    case 'fehelper-editor-zoom':
      return String(s.editorZoom)
    case 'text-translate-primary-lang':
      return s.primaryLang || undefined
    case 'fehelper-speech-settings':
      return Object.keys(s.speechSettings).length ? s.speechSettings : undefined
    default:
      return undefined
  }
}

/** 把云端值写回 uiPrefsStore；split 同时兼容 0~1 与 20~80 百分比 */
function applyUiPrefValue(key: string, value: unknown): boolean {
  const store = useUiPrefsStore.getState()
  switch (key) {
    case 'fehelper-code-theme':
      if (typeof value === 'string' && value) {
        store.setCodeBlockTheme(value)
        return true
      }
      return false
    case 'fehelper-user-avatar':
      if (typeof value === 'string') {
        store.setUserAvatar(value)
        return true
      }
      return false
    case 'fehelper-editor-mode':
      if (typeof value === 'string' && value) {
        store.setEditorMode(value)
        return true
      }
      return false
    case 'fehelper-editor-split': {
      const n = Number(value)
      if (!Number.isFinite(n)) return false
      if (n > 0 && n < 1) {
        store.setEditorSplit(n)
        return true
      }
      if (n >= 20 && n <= 80) {
        store.setEditorSplit(n / 100)
        return true
      }
      return false
    }
    case 'fehelper-editor-view':
      if (typeof value === 'string' && value) {
        store.setEditorView(value)
        return true
      }
      return false
    case 'fehelper-editor-zoom': {
      const z = Number(value)
      if (Number.isFinite(z) && z > 0) {
        store.setEditorZoom(z)
        return true
      }
      return false
    }
    case 'text-translate-primary-lang':
      if (typeof value === 'string' && value) {
        store.setPrimaryLang(value)
        return true
      }
      return false
    case 'fehelper-speech-settings': {
      if (value && typeof value === 'object') {
        store.setSpeechSettings(value as Record<string, unknown>)
        return true
      }
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value) as Record<string, unknown>
          if (parsed && typeof parsed === 'object') {
            store.setSpeechSettings(parsed)
            return true
          }
        } catch {
          return false
        }
      }
      return false
    }
    default:
      return false
  }
}

/**
 * 从本地存储收集要同步的设置。
 *
 * 分流：uiPrefs 走 zustand 状态；其余走 electron-store。
 * 只取存在且有值的项 —— 没设过的项不上云，免得用空值覆盖别的机器。
 */
export async function collectSettings(): Promise<SettingsSnapshot> {
  const snapshot: SettingsSnapshot = {}

  for (const key of SYNCED_SETTING_KEYS) {
    try {
      if (UI_PREFS_SETTING_KEYS.has(key)) {
        const value = collectUiPrefValue(key)
        if (value !== undefined && value !== null) snapshot[key] = value
        continue
      }
      if (key === 'clipboard-history') {
        /*
         * 桌面端由主进程在源头投影（把图片替换为【图片】占位）；
         * 移动端没有主进程剪贴板历史，直接跳过。
         */
        if (platform.kind === 'electron') {
          const projected = await platform.native.clipboardProjectForSync?.()
          if (Array.isArray(projected)) snapshot[key] = projected
        }
        continue
      }
      // 统一走 platform.store（桌面 electron-store / 移动端 Capacitor Preferences）
      const value = await platform.store.get(key)
      if (value !== undefined && value !== null) {
        snapshot[key] = value
      }
    } catch {
      // 单项读失败不该拖垮整次同步，跳过即可
    }
  }
  return snapshot
}

/**
 * 单独收集敏感（含密钥）设置项。
 *
 * 与普通设置分开读：只在开启「同步 API 密钥」后才会被调用，
 * 且上传前会用同步口令派生密钥独立加密。
 */
async function collectSecretSettings(): Promise<SettingsSnapshot> {
  const snapshot: SettingsSnapshot = {}

  for (const key of SENSITIVE_SETTING_KEYS) {
    try {
      const value = await platform.store.get(key)
      if (value !== undefined && value !== null) snapshot[key] = value
    } catch {
      // 单项读失败不该拖垮整次同步，跳过即可
    }
  }
  return snapshot
}

/**
 * 把敏感键加密后注入设置快照（上云前调用）。
 *
 * 统一走 encryptionPassword 派生的 AES-256-GCM 密钥 —— 与笔记正文 E2EE
 * 同一套加密体系，用户只需记一个密码。值统一加 SECRET_CIPHER_PREFIX
 * 便于拉取端识别；先 JSON.stringify 是因为键值本身可能是对象，
 * 解密端按字符串还原后再 parse 回来。
 */
async function encryptSecretSettings(
  snapshot: SettingsSnapshot,
  password: string
): Promise<void> {
  for (const key of SENSITIVE_SETTING_KEYS) {
    if (!(key in snapshot)) continue
    const plain = JSON.stringify(snapshot[key])
    snapshot[key] = SECRET_CIPHER_PREFIX + (await encryptData(plain, password))
  }
}

/**
 * 拉取端还原敏感键：识别密文前缀并解密。
 *
 * 解不开（密码不对 / 未设密码）的键直接剔除 —— 把密文原样写进本地存储
 * 会让 AI / 翻译功能直接失效，剔除后用户重新填一次 Key 即可，
 * 比静默写坏数据体面。
 */
async function decryptSecretSettings(
  snapshot: SettingsSnapshot,
  password?: string
): Promise<void> {
  for (const key of SENSITIVE_SETTING_KEYS) {
    const value = snapshot[key]
    if (typeof value !== 'string' || !value.startsWith(SECRET_CIPHER_PREFIX)) continue
    if (!password) {
      delete snapshot[key]
      continue
    }
    try {
      const plain = await decryptData(value.slice(SECRET_CIPHER_PREFIX.length), password)
      snapshot[key] = JSON.parse(plain)
    } catch {
      delete snapshot[key]
    }
  }
}

/**
 * 合并剪贴板历史：
 * 1. 按 id 对齐去重；
 * 2. 如果本地已有带真实 imageDataUrl 的图片记录，而云端是脱敏后的【图片】，必须保留本地真实图片；
 * 3. 跨设备同步过来的新文本/记录正常加入；
 * 4. 按采集时间倒序排列，最多保留 1000 条。
 */
function mergeClipboardHistory(localList: any[], remoteList: any[]): any[] {
  const map = new Map<string, any>()
  for (const item of localList) {
    if (item && item.id) {
      map.set(item.id, item)
    }
  }
  for (const remoteItem of remoteList) {
    if (!remoteItem || !remoteItem.id) continue
    const localItem = map.get(remoteItem.id)
    if (!localItem) {
      map.set(remoteItem.id, remoteItem)
    } else {
      // 本地已有该条目：若本地有真实图片（inline 兜底或文件态 imageId 均算），
      // 远端是【图片】脱敏占位，必须保留本地真实图片，否则图片文件指针被
      // 脱敏文本覆盖后，本地图就成了没人引用的孤儿
      if (
        (localItem.imageDataUrl || localItem.imageId) &&
        (!remoteItem.imageDataUrl || remoteItem.text === '【图片】')
      ) {
        // 保留本地真实图片
      } else if ((remoteItem.at || 0) > (localItem.at || 0)) {
        map.set(remoteItem.id, remoteItem)
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 1000)
}

/** 操作流水合并：按 (t, tool, kind) 去重，保留最近 2000 条（与 usageJournal 上限一致） */
function mergeJournals(localList: any[], remoteList: any[]): any[] {
  const keyOf = (e: any) => `${e?.t ?? 0}|${e?.tool ?? ''}|${e?.kind ?? ''}|${e?.label ?? ''}`
  const map = new Map<string, any>()
  for (const item of [...localList, ...remoteList]) {
    if (!item || typeof item.t !== 'number' || !item.tool) continue
    map.set(keyOf(item), item)
  }
  return Array.from(map.values())
    .sort((a, b) => a.t - b.t)
    .slice(-2000)
}

/**
 * 把云端设置写回本地。
 *
 * 逐项写入而不是整体替换：远端快照可能来自旧版本、缺某些键，
 * 整体替换会把本地已有但远端没有的设置抹掉。
 */
export async function applySettings(snapshot: SettingsSnapshot): Promise<number> {
  let applied = 0
  let aiChannelUpdated = false
  let translateConfigUpdated = false
  for (const key of [...SYNCED_SETTING_KEYS, ...SENSITIVE_SETTING_KEYS]) {
    if (!(key in snapshot)) continue
    // null 表示云端已清空（例如用户关闭了密钥同步），不回写本地，
    // 免得把本机正在使用的配置冲掉
    if (snapshot[key] === null) continue
    try {
      if (UI_PREFS_SETTING_KEYS.has(key)) {
        if (!applyUiPrefValue(key, snapshot[key])) continue
      } else if (key === 'shortcut-bindings') {
        /*
         * 桌面端快捷键需由主进程「写盘 + 全量注销重注册」一次完成；
         * 移动端 / 网页端没有全局快捷键，退回 platform.store 写盘即可。
         */
        if (platform.kind === 'electron' && platform.native.setShortcuts) {
          await platform.native.setShortcuts(snapshot[key] as Record<string, string>)
        } else {
          await platform.store.set(key, snapshot[key])
        }
      } else if (key === 'clipboard-history' && Array.isArray(snapshot[key])) {
        // 剪贴板历史采用安全合并，防止冲掉本地未脱敏的真实图片
        const localCurrent = (await platform.store.get(key)) || []
        const merged = mergeClipboardHistory(
          Array.isArray(localCurrent) ? localCurrent : [],
          snapshot[key] as any[]
        )
        await platform.store.set(key, merged)
      } else if (key === 'snippets-hub' && Array.isArray(snapshot[key])) {
        /*
         * 片段库按 id 合并而不是覆盖：直接 storeSet 会让两台设备互相冲掉对方新加的片段。
         * 合并后写盘，再通知片段的模块级缓存刷新，否则 UI 还停在旧列表上。
         */
        const { mergeSnippets, reloadSnippets } = await import(
          '../components/modules/snippets/useSnippets'
        )
        const localCurrent = (await platform.store.get(key)) || []
        const merged = mergeSnippets(
          Array.isArray(localCurrent) ? (localCurrent as any[]) : [],
          snapshot[key] as any[]
        )
        await platform.store.set(key, merged)
        await reloadSnippets()
      } else if (key === 'fehelper-usage-journal' && Array.isArray(snapshot[key])) {
        /*
         * 操作流水按时间合并而不是覆盖：两台设备各自记各自的轨迹，
         * 覆盖会把对方那段历史冲掉。按 (t, tool, kind) 去重后按时间排序。
         */
        const localCurrent = (await platform.store.get(key)) || []
        const merged = mergeJournals(
          Array.isArray(localCurrent) ? (localCurrent as any[]) : [],
          snapshot[key] as any[]
        )
        await platform.store.set(key, merged)
      } else {
        await platform.store.set(key, snapshot[key])
        if (key === 'ai-channel-config') aiChannelUpdated = true
        if (key === 'translate-api-config') translateConfigUpdated = true
      }
      applied++
    } catch {
      // 同上，单项失败不中断
    }
  }

  // 同步写盘后立刻刷新内存中的 AI / 翻译配置缓存，无需重启应用即可生效
  if (aiChannelUpdated) {
    try {
      const { loadAiChannel } = await import('./aiChannel')
      await loadAiChannel()
    } catch {
      /* ignore */
    }
  }
  if (translateConfigUpdated) {
    try {
      const { loadTranslateConfig } = await import('./translateConfig')
      await loadTranslateConfig()
    } catch {
      /* ignore */
    }
  }

  /*
   * 把云端值落到本地后，还得让「已经加载进内存」的模块知道。
   *
   * 有些设置在模块里缓存了一份（快捷键的 Map、主题的当前值），写盘只改了
   * 存储，内存里还是旧值 —— 不刷新的话，用户会发现键盘按下去还是老键位，
   * 得重启才生效。
   */
  if ('shortcut-bindings' in snapshot) {
    const { refreshShortcutMap } = await import('./shortcutSettings')
    await refreshShortcutMap()
  }

  // 左侧菜单栏同理：Rail 读的是内存里那份缓存，写盘不会让它变
  if ('rail-tool-ids' in snapshot) {
    const { refreshRailToolIds } = await import('./sidebarLayout')
    await refreshRailToolIds()
  }

  return applied
}

/** 将本地扁平键值 map 打包为结构化对象，便于云端存储与后台查阅 */
export function packStructuredSettings(flat: SettingsSnapshot): StructuredSettings {
  const result: StructuredSettings = {}

  if (
    flat['fehelper-theme'] !== undefined ||
    flat['fehelper-code-theme'] !== undefined ||
    flat['fehelper-user-avatar'] !== undefined
  ) {
    result.appearance = {
      theme: flat['fehelper-theme'] as string | undefined,
      codeTheme: flat['fehelper-code-theme'] as string | undefined,
      avatar: flat['fehelper-user-avatar'] as string | undefined,
    }
  }

  if (
    flat['fehelper-editor-mode'] !== undefined ||
    flat['fehelper-editor-split'] !== undefined ||
    flat['fehelper-editor-view'] !== undefined ||
    flat['fehelper-editor-zoom'] !== undefined ||
    flat['fehelper-sidebar-width'] !== undefined
  ) {
    result.editor = {
      mode: flat['fehelper-editor-mode'] as string | undefined,
      split: flat['fehelper-editor-split'] as string | undefined,
      view: flat['fehelper-editor-view'] as string | undefined,
      zoom: flat['fehelper-editor-zoom'] !== undefined ? Number(flat['fehelper-editor-zoom']) : undefined,
      sidebarWidth: flat['fehelper-sidebar-width'] !== undefined ? Number(flat['fehelper-sidebar-width']) : undefined,
    }
  }

  if (
    flat['text-translate-primary-lang'] !== undefined ||
    flat['translate-api-config'] !== undefined ||
    flat['text-translate-prefs'] !== undefined
  ) {
    result.translate = {
      primaryLang: flat['text-translate-primary-lang'] as string | undefined,
      apiConfig: flat['translate-api-config'],
      prefs: flat['text-translate-prefs'],
    }
  }

  if (flat['shortcut-bindings'] !== undefined) {
    result.shortcuts = {
      bindings: flat['shortcut-bindings'] as Record<string, string>,
    }
  }

  if (flat['rail-tool-ids'] !== undefined) {
    result.workspace = {
      railToolIds: flat['rail-tool-ids'] as string[],
    }
  }

  if (flat['clipboard-history'] !== undefined) {
    result.clipboard = {
      history: flat['clipboard-history'] as unknown[],
    }
  }

  if (flat['snippets-hub'] !== undefined) {
    result.snippets = flat['snippets-hub']
  }

  if (flat['ai-channel-config'] !== undefined) {
    result.aiChannel = flat['ai-channel-config']
  }

  if (
    flat['fehelper-speech-settings'] !== undefined ||
    flat['json-i18n-settings'] !== undefined ||
    flat['json-i18n-protected-terms'] !== undefined
  ) {
    result.tools = {
      speech: flat['fehelper-speech-settings'],
      jsonI18n: flat['json-i18n-settings'],
      jsonI18nProtectedTerms: flat['json-i18n-protected-terms'],
    }
  }

  return result
}

/** 将结构化对象解包还原为本地扁平键值 map（双向兼容老版本与新版本） */
export function unpackStructuredSettings(settings: any): SettingsSnapshot {
  if (!settings || typeof settings !== 'object') return {}

  const flat: SettingsSnapshot = {}

  // 1. 兼容老版本直接保存的平铺键（含敏感键：老备份里的密钥是明文平铺存的）
  for (const k of [...SYNCED_SETTING_KEYS, ...SENSITIVE_SETTING_KEYS]) {
    if (k in settings && settings[k] !== undefined) {
      flat[k] = settings[k]
    }
  }

  // 2. 解包新版本的分类结构
  if (settings.appearance && typeof settings.appearance === 'object') {
    if (settings.appearance.theme !== undefined) flat['fehelper-theme'] = settings.appearance.theme
    if (settings.appearance.codeTheme !== undefined) flat['fehelper-code-theme'] = settings.appearance.codeTheme
    if (settings.appearance.avatar !== undefined) flat['fehelper-user-avatar'] = settings.appearance.avatar
  }
  if (settings.editor && typeof settings.editor === 'object') {
    if (settings.editor.mode !== undefined) flat['fehelper-editor-mode'] = settings.editor.mode
    if (settings.editor.split !== undefined) flat['fehelper-editor-split'] = settings.editor.split
    if (settings.editor.view !== undefined) flat['fehelper-editor-view'] = settings.editor.view
    if (settings.editor.zoom !== undefined) flat['fehelper-editor-zoom'] = settings.editor.zoom
    if (settings.editor.sidebarWidth !== undefined) flat['fehelper-sidebar-width'] = settings.editor.sidebarWidth
  }
  if (settings.translate && typeof settings.translate === 'object') {
    if (settings.translate.primaryLang !== undefined) flat['text-translate-primary-lang'] = settings.translate.primaryLang
    if (settings.translate.apiConfig !== undefined) flat['translate-api-config'] = settings.translate.apiConfig
    if (settings.translate.prefs !== undefined) flat['text-translate-prefs'] = settings.translate.prefs
  }
  if (settings.shortcuts && typeof settings.shortcuts === 'object') {
    if (settings.shortcuts.bindings !== undefined) flat['shortcut-bindings'] = settings.shortcuts.bindings
  }
  if (settings.workspace && typeof settings.workspace === 'object') {
    if (settings.workspace.railToolIds !== undefined) flat['rail-tool-ids'] = settings.workspace.railToolIds
  }
  if (settings.clipboard && typeof settings.clipboard === 'object') {
    if (settings.clipboard.history !== undefined) flat['clipboard-history'] = settings.clipboard.history
  }
  if (settings.snippets !== undefined) {
    flat['snippets-hub'] = settings.snippets
  }
  if (settings.aiChannel !== undefined) {
    flat['ai-channel-config'] = settings.aiChannel
  }
  if (settings.tools && typeof settings.tools === 'object') {
    if (settings.tools.speech !== undefined) flat['fehelper-speech-settings'] = settings.tools.speech
    if (settings.tools.jsonI18n !== undefined) flat['json-i18n-settings'] = settings.tools.jsonI18n
    if (settings.tools.jsonI18nProtectedTerms !== undefined) flat['json-i18n-protected-terms'] = settings.tools.jsonI18nProtectedTerms
  }

  return flat
}

export interface SyncResult {
  success: boolean
  message: string
  remoteTime?: number
  mergedCount?: number
}

const CF_CONFIG_STORE_KEY = 'fehelper-cf-sync-config'
export const SNAPSHOTS_STORE_KEY = 'fehelper-backup-snapshots'

/**
 * 默认 Worker 地址：本仓库不再预置任何个人部署的端点。
 * 空串表示「必须由用户填自己部署的 Worker」，避免把某个人的服务器地址写死进开源产物。
 */
export const DEFAULT_SERVER_URL = ''

/** 旧版硬编码的作者个人服务器地址：只用于识别并清空，不再作为默认值 */
const LEGACY_DEFAULT_SERVER_URL = 'https://sync.lzyszds.cn'

export const DEFAULT_CF_CONFIG: CloudflareSyncConfig = {
  enabled: false,
  workerUrl: DEFAULT_SERVER_URL,
  workerToken: '',
  enableE2EE: true,
  encryptionPassword: '',
  // 整份云端信封已是强制 AES-256-GCM 端到端加密，默认开启密钥同步让手机端/新设备开箱即用 AI 与翻译
  syncApiKeys: true,
  autoSync: false,
  autoSyncOnStartup: false,
  autoBackupEnabled: false,
  autoBackupIntervalMinutes: 10,
  autoBackupOnEdit: false,
  maxSnapshots: 20,
  lastSyncTime: 0,
  lastBackupTime: 0,
}

// ================= 1. 端到端加密 (Web Crypto AES-256-GCM) =================
/*
 * 密钥由「同步口令」经 SHA-256 直接派生（不走 PBKDF2）。
 *
 * 取舍：口令本身只由持有 Cloudflare 账号的人生成（64 位随机），不需要再靠
 * 慢哈希拖慢穷举；而且两台设备只要口令一致就必须得到同一把密钥，PBKDF2 每次
 * 随机 salt 反而要多存一份 salt。SHA-256 派生让「客户端 → 网关」和
 * 「网关 → KV」只接触密文，Worker 源码公开也无从解出内容。
 */
const CRYPT_FINGERPRINT_CONTEXT = 'devnotes-sync-e2ee/v1:'
export const CIPHER_PREFIX = 'e1::'

export async function encryptData(plainText: string, password: string): Promise<string> {
  if (!password) throw new Error('缺少同步口令，无法加密')
  const key = await deriveSyncCryptKey(password)
  const iv = window.crypto.getRandomValues(new Uint8Array(12))
  const cipher = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plainText),
  )
  return CIPHER_PREFIX + bufferToBase64(iv.buffer) + '.' + bufferToBase64(cipher)
}

export async function decryptData(payload: string, password: string): Promise<string> {
  if (!password) throw new Error('缺少同步口令，无法解密')
  const raw = payload.startsWith(CIPHER_PREFIX) ? payload.slice(CIPHER_PREFIX.length) : payload
  const [ivB64, dataB64] = raw.split('.')
  if (!ivB64 || !dataB64) throw new Error('密文格式不正确')
  const key = await deriveSyncCryptKey(password)
  try {
    const plain = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(base64ToBuffer(ivB64)) },
      key,
      base64ToBuffer(dataB64),
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('解密失败：同步口令与云端数据的加密口令不一致')
  }
}

function bufferToBase64(buffer: ArrayBuffer): string {
  /*
   * 分块转：以前逐字节 binary += CharCode 会反复重建字符串（O(n²)），几十 MB 的
   * 同步包能瞬间制造数百 MB 中间串和 GC 抖动。按 0x8000 一片调 fromCharCode
   * （避开超长参数列表的调用栈上限）再 join 一次。
   */
  const bytes = new Uint8Array(buffer)
  const CHUNK = 0x8000
  const chunks: string[] = []
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)))
  }
  return window.btoa(chunks.join(''))
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = window.atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

/** 仅供测试 / 调试：确认口令派生出的密钥指纹在两台设备上一致 */
export async function syncKeyFingerprint(password: string): Promise<string> {
  const digest = await window.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(CRYPT_FINGERPRINT_CONTEXT + password),
  )
  return bufferToBase64(digest).slice(0, 12)
}

// ================= 2. 网络传输适配层 (Electron 跨域优先，浏览器原生 fallback) =================
async function executeRequest(
  url: string,
  options: {
    method?: string
    headers?: Record<string, string>
    body?: string
  }
): Promise<{ ok: boolean; status: number; text: string }> {
  // 1. Electron 代理，彻底避免 CORS 跨域问题
  if (platform.translate.fetch) {
    try {
      const res = await platform.translate.fetch({
        url,
        method: options.method || 'GET',
        headers: options.headers,
        body: options.body,
        timeout: 15000,
      })
      return {
        ok: res.ok,
        status: res.status,
        text: res.text,
      }
    } catch {
      // fallback to browser fetch
    }
  }

  // 2. 标准 fetch（浏览器 / 非 Electron 环境）
  //
  // 必须带超时：Electron 那一路自己有 15s 的 timeout，浏览器这一路原来裸调，
  // 服务器半死不活（连上但不回包）时会一直挂着 —— 界面上就是「同步按钮点了
  // 转圈永远不停」。AbortController 到点中断，按失败返回让上层给出提示。
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    })
    const text = await res.text()
    return {
      ok: res.ok,
      status: res.status,
      text,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 当前客户端专属应用租户标识（Worker 用它在 KV key 里分命名空间）
 */
export const APP_SYNC_ID = 'notes'

/**
 * 把用户填的 Worker 地址规范化成三个端点。
 *
 * 用户可能只填 `devnotes.xxx.workers.dev`（没有协议头），也可能直接粘了带 `/sync`
 * 或 `/health` 的完整 URL，这里统一收敛到 `https://<域>/sync` + `/health`。
 */
export function resolveSyncEndpoints(
  rawServerUrl: string,
  appId: string = APP_SYNC_ID,
): { healthUrl: string; syncUrl: string; conflicts?: string } {
  let base = (rawServerUrl || '').trim()
  if (!base) throw new Error('请填写你的 Worker 地址（例如 https://devnotes-sync.xxx.workers.dev）')
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`
  base = base.replace(/\/+$/, '')
  if (base.endsWith('/sync')) base = base.slice(0, -5)
  if (base.endsWith('/health')) base = base.slice(0, -7)
  base = base.replace(/\/+$/, '')
  return {
    healthUrl: `${base}/health`,
    syncUrl: `${base}/sync?app=${encodeURIComponent(appId)}`,
  }
}

/**
 * 同步口令同时是网关登录凭据和本地加密密钥。
 *
 * 先校验再上传：口令太短一旦上云，等于给暴力破解留了口子；长度不够宁可当场拒绝。
 */
function requireSyncToken(config: CloudflareSyncConfig): string {
  const token = (config.workerToken || '').trim()
  if (token.length < 32) {
    throw new Error('同步口令未设置或长度不足 32 位：请填入部署时生成的随机口令')
  }
  return token
}

/**
 * 上传图片附件 —— 已下线。
 *
 * 旧的统一多租户服务器（/notes/upload）随本轮改造一起删除，Cloudflare Worker 网关
 * 只承接笔记 + 设置的加密快照，不承接二进制附件。调用方收到 ok:false 后会退回
 * Data URL 内联存储，图片仍能正常显示，只是不跨设备搬运。
 */
export async function uploadSyncImage(
  _fileOrBase64?: unknown,
  _filename?: string,
): Promise<{ ok: boolean; url?: string; error?: string }> {
  return { ok: false, error: '图片直传已下线，改为随笔记内联保存' }
}

// ================= 3. Cloudflare Worker 网关 =================
export async function testCloudflareConnection(config: CloudflareSyncConfig): Promise<{
  ok: boolean
  message: string
}> {
  try {
    const token = requireSyncToken(config)
    const { healthUrl, syncUrl } = resolveSyncEndpoints(config.workerUrl)
    const res = await executeRequest(healthUrl, {
      headers: { 'X-App-Id': APP_SYNC_ID, 'x-sync-token': token },
    })
    if (!res.ok) {
      return { ok: false, message: `Worker 无响应 (HTTP ${res.status}): ${res.text.slice(0, 120)}` }
    }

    /* /health 不校验口令，所以要再拿真口令打一次 /sync：401 才算真连上 */
    const probe = await executeRequest(syncUrl, {
      headers: { Authorization: `Bearer ${token}`, 'X-App-Id': APP_SYNC_ID, 'x-sync-token': token },
    })
    if (probe.status === 401) {
      return { ok: false, message: 'Worker 在线，但同步口令不正确（401）：请核对 Worker 的 SYNC_TOKEN' }
    }
    if (probe.status === 404) {
      return { ok: true, message: '连接成功：Worker 在线、口令通过校验，云端暂无备份（首次备份即可）' }
    }
    if (!probe.ok) {
      return { ok: false, message: `云端返回异常 (HTTP ${probe.status}): ${probe.text.slice(0, 120)}` }
    }
    return { ok: true, message: '连接成功：Worker 在线、口令通过校验，已读到云端加密快照' }
  } catch (err: any) {
    return { ok: false, message: err?.message || '无法连接到 Worker' }
  }
}

/**
 * 生成要上传的状态：**回收站里的文档只留墓碑，不留内容**。
 *
 * 回收站按「本机保留即可」处理 —— 它的内容没必要占用云端空间、也没必要
 * 跟着同步到别的设备。但**不能整条剔除**：别的设备若还持有这篇活着的老副本，
 * 剔除掉就等于本地没有「它已被删」的记忆，下次同步它会从对面复活。
 * 所以留下 id + deletedAt 的骨架，正文与标题一并清空。
 */
function toSyncPayload(state: NotesState): NotesState {
  return {
    ...state,
    notes: state.notes.map((note) => {
      if (!note.deletedAt) return note
      // 只留传「这篇已删」所需的最小字段，正文与标题一律不带出去
      const skeleton: NoteItem = {
        id: note.id,
        title: '',
        content: '',
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        deletedAt: note.deletedAt,
      }
      return skeleton
    }),
  }
}

// 推送备份到云端
export async function pushToCloudflare(
  state: NotesState,
  config: CloudflareSyncConfig,
): Promise<SyncResult> {
  try {
    const token = requireSyncToken(config)
    const syncState = toSyncPayload(state)

    // 收集本地设置并转换为分类结构
    const rawSettings = await collectSettings()

    /*
     * API 密钥（AI 渠道 / 翻译服务）默认不出本机。用户显式开启同步密钥时，
     * 密钥用同一把口令派生密钥单独加密后才注入快照 —— 即使整份 payload 的
     * 加密方式将来变了，密钥也始终是独立密文。
     */
    if (config.syncApiKeys) {
      const secretSettings = await collectSecretSettings()
      await encryptSecretSettings(secretSettings, token)
      Object.assign(rawSettings, secretSettings)
    }

    const structuredSettings = packStructuredSettings(rawSettings)

    // 统计摘要（在本地算完一起进密文，云端看不到）
    const aliveNotes = syncState.notes.filter((note) => !note.deletedAt)
    const summary: SyncPayloadSummary = {
      noteCount: aliveNotes.length,
      folderCount: syncState.folders?.length || 0,
      trashedCount: syncState.notes.length - aliveNotes.length,
    }

    /*
     * 整份快照一次加密：body 就是一个 `e1::` 开头的字符串，没有 JSON 外壳。
     * Worker 只校验前缀、原样存进 KV —— 它既解不开，也看不到字段名与计数。
     * encryptData 自带前缀，这里不要再拼一次。
     */
    const envelope: SyncEnvelope = {
      version: 3,
      updatedAt: Date.now(),
      updatedAtIso: new Date().toISOString(),
      deviceInfo: 'devNotes Desktop',
      summary,
      state: syncState,
      settings: structuredSettings,
    }
    const body = await encryptData(JSON.stringify(envelope), token)

    const { syncUrl } = resolveSyncEndpoints(config.workerUrl)
    const res = await executeRequest(syncUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
        Authorization: `Bearer ${token}`,
        'X-App-Id': APP_SYNC_ID,
        'x-sync-token': token,
      },
      body,
    })

    if (!res.ok) {
      throw new Error(`云端上传失败 (HTTP ${res.status}): ${res.text.slice(0, 120)}`)
    }

    return {
      success: true,
      message: `备份成功（已加密同步 ${aliveNotes.length} 篇文档）`,
      remoteTime: envelope.updatedAt,
    }
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || '备份至云端失败',
    }
  }
}

/** 去掉上传前加上的密文前缀；老版本密文没有前缀，原样返回 */
function stripCipherPrefix(value: string): string {
  return value.startsWith(CIPHER_PREFIX) ? value.slice(CIPHER_PREFIX.length) : value
}

// 从云端拉取备份数据
export async function pullFromCloudflare(config: CloudflareSyncConfig): Promise<{
  success: boolean
  message: string
  remoteState?: NotesState
  /** 云端保存的设置快照。旧版本备份没有这一项 */
  remoteSettings?: SettingsSnapshot
  remoteTime?: number
}> {
  try {
    const token = requireSyncToken(config)
    const { syncUrl } = resolveSyncEndpoints(config.workerUrl)
    const res = await executeRequest(syncUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-App-Id': APP_SYNC_ID,
        'x-sync-token': token,
      },
    })

    if (res.status === 404) {
      return { success: false, message: '云端暂无备份数据，请先执行一次备份' }
    }
    if (res.status === 401) {
      return { success: false, message: '同步口令不正确（401）：请核对 Worker 的 SYNC_TOKEN' }
    }
    if (!res.ok) {
      throw new Error(`云端拉取失败 (HTTP ${res.status}): ${res.text.slice(0, 120)}`)
    }

    const raw = res.text.trim()
    let remoteNotesState: NotesState | undefined
    let remoteSettings: SettingsSnapshot | undefined
    let remoteTime: number | undefined

    if (raw.startsWith(CIPHER_PREFIX)) {
      /* 新版：整份信封一次加密；口令不对时 decryptData 会抛「解密失败」 */
      const envelope = JSON.parse(await decryptData(raw, token)) as SyncEnvelope
      if (!envelope || typeof envelope !== 'object' || !envelope.state) {
        throw new Error('云端数据解密后结构不正确：可能不是 devNotes 的备份')
      }
      remoteNotesState = envelope.state
      remoteTime = envelope.updatedAt
      if (envelope.settings) {
        try {
          remoteSettings = unpackStructuredSettings(envelope.settings)
          // 敏感键是独立密文（e2ee:: 前缀），按需解密；解不开的键会被剔除
          await decryptSecretSettings(remoteSettings, token)
        } catch {
          // 设置解不开不该让整次拉取失败 —— 笔记才是主体，设置是附带的
        }
      }
    } else {
      /* 旧版：JSON 外壳 + 字段各自加密。只读不写，用来找回历史备份 */
      const payload = JSON.parse(raw) as SyncPayload
      if (!payload || typeof payload !== 'object' || !payload.data) {
        throw new Error('云端返回的数据格式无法解析')
      }

      if (payload.encrypted) {
        if (typeof payload.data !== 'string') {
          throw new Error('云端数据格式异常：加密标记与数据类型不匹配')
        }
        remoteNotesState = JSON.parse(await decryptData(stripCipherPrefix(payload.data), token))
      } else if (typeof payload.data === 'string') {
        remoteNotesState = JSON.parse(payload.data)
      } else if (payload.data && typeof payload.data === 'object') {
        remoteNotesState = payload.data as NotesState
      } else {
        throw new Error('备份文档数据为空或格式不正确')
      }
      remoteTime = payload.updatedAt

      if (payload.settings) {
        try {
          let rawSettingsObj: any
          if (payload.encrypted && typeof payload.settings === 'string') {
            rawSettingsObj = JSON.parse(
              await decryptData(stripCipherPrefix(payload.settings), token),
            )
          } else if (typeof payload.settings === 'string') {
            rawSettingsObj = JSON.parse(payload.settings)
          } else {
            rawSettingsObj = payload.settings
          }
          remoteSettings = unpackStructuredSettings(rawSettingsObj)
          await decryptSecretSettings(remoteSettings, token)
        } catch {
          // 设置解不开不该让整次拉取失败 —— 笔记才是主体，设置是附带的
        }
      }
    }

    if (!remoteNotesState) {
      throw new Error('备份文档数据为空或格式不正确')
    }

    return {
      success: true,
      message: '拉取成功',
      remoteState: remoteNotesState,
      remoteSettings,
      remoteTime,
    }
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || '从云端拉取失败',
    }
  }
}

/**
 * 文件夹合并：**以 id 对齐**，同名不算同一个。
 *
 * 两机各自建的「工作」是两个不同 id 的文件夹，合并后都保留（可能出现同名并列）。
 * 这是刻意的 —— 按名字合并会把两边同名文件夹里的文档混在一起，而文件夹重名
 * 恰恰是「两件不同的事恰好取了同一个名字」，混起来比并列更难收拾。
 *
 * 删除靠墓碑（deletedAt）传播：删文件夹不是抹掉条目，而是打标记留在数组里。
 * 只有墓碑比对面「活着」的版本更新时才认定删除成立，否则对面后建的会赢。
 */
/**
 * 合并两端的阅读书签。
 *
 * 与文件夹的墓碑机制不同，书签没有「删除也需要传播」的问题 ——
 * 删掉一条就少一条，下一次合并时对面那份若还在，会被当成「对面新加的书签」又回来。
 *
 * 这是刻意的取舍：给书签再加墓碑的话，每条都要常驻一个 deletedAt，
 * 而书签本来就是「随手记的临时位置」，为了跨设备删除而永久保留墓碑得不偿失。
 * 本机删掉后若又被别的设备带回来，再删一次即可 —— 代价远小于墓碑的复杂度。
 * （跨设备同步的正常路径是「在这台记、在那台用」，删除极少跨设备发生。）
 *
 * 同 id 的两条按 at 取新，这样「在 A 机改了备注、在 B 机没动」能正确合并。
 */
function mergeReadingBookmarks(
  localBookmarks: ReadingBookmark[] | undefined,
  remoteBookmarks: ReadingBookmark[] | undefined
): ReadingBookmark[] {
  const result = new Map<string, ReadingBookmark>()
  localBookmarks?.forEach((bookmark) => result.set(bookmark.id, bookmark))

  remoteBookmarks?.forEach((remoteBookmark) => {
    const localBookmark = result.get(remoteBookmark.id)
    if (!localBookmark || remoteBookmark.at > localBookmark.at) {
      result.set(remoteBookmark.id, remoteBookmark)
    }
  })

  // 按创建时刻排，最近记的在前 —— 与「书签列表」在 UI 上的顺序一致
  return Array.from(result.values()).sort((a, b) => b.at - a.at)
}

function mergeFolders(
  localFolders: FolderItem[],
  remoteFolders: FolderItem[]
): { folders: FolderItem[]; addedFromRemote: number; removedByRemote: number } {
  const result = new Map<string, FolderItem>()
  localFolders.forEach((folder) => result.set(folder.id, folder))

  let addedFromRemote = 0
  let removedByRemote = 0

  const stampOf = (folder: FolderItem) => folder.updatedAt ?? folder.createdAt ?? 0

  remoteFolders.forEach((remoteFolder) => {
    const localFolder = result.get(remoteFolder.id)
    if (!localFolder) {
      // 本地没见过这个 id：墓碑也是有效信息（对端删过、本机从没见过它）
      result.set(remoteFolder.id, remoteFolder)
      if (!remoteFolder.deletedAt) addedFromRemote++
      return
    }

    /*
     * 墓碑优先于存活版本，**不看时间戳**。
     *
     * 删除是终态：另一台设备在不知情的情况下重命名了它（updatedAt 反而更新），
     * 若按时间戳让存活版赢，A 机上刚被清空的归属要跟着一起被搅乱 ——
     * 「删了又被别人的改名复活」比「改名在删除面前失效」难解释得多。
     *
     * 两端都是墓碑时按时间戳取新的（保留最近一次删除的时间，够用即可）。
     */
    const localDead = Boolean(localFolder.deletedAt)
    const remoteDead = Boolean(remoteFolder.deletedAt)

    if (localDead && !remoteDead) return // 本地墓碑胜出，忽略对方的改名
    if (remoteDead && !localDead) {
      removedByRemote++
      result.set(remoteFolder.id, remoteFolder)
      return
    }
    // 都是墓碑 或 都活着：谁的时间戳新听谁的
    if (stampOf(remoteFolder) > stampOf(localFolder)) {
      result.set(remoteFolder.id, remoteFolder)
    }
  })

  /*
   * 墓碑**永不丢弃**。曾试过给个 30 天 TTL 清理，但那是错的：
   * 丢掉之后本地就没有「这个 id 已删」的记忆了，任何一台离线超过 TTL 的设备
   * 一旦上线，它那份还活着的旧数据会在 !localFolder 分支被当成新文件夹收回来 ——
   * 删除等于没做。单条墓碑只有几十字节，留着比复活便宜得多。
   */
  const folders = Array.from(result.values())

  return { folders, addedFromRemote, removedByRemote }
}

// ================= 4. 智能文档合并算法 (Smart Merge) =================
export function smartMergeNotes(local: NotesState, remote: NotesState): {
  mergedState: NotesState
  addedFromRemote: number
  updatedFromRemote: number
  /** 因对端删除而消失的文件夹数，用于在同步结果里提示用户 */
  removedFolders: number
} {
  const localMap = new Map<string, NoteItem>()
  local.notes.forEach((note) => localMap.set(note.id, note))

  let addedFromRemote = 0
  let updatedFromRemote = 0

  const resultMap = new Map<string, NoteItem>(localMap)

  remote.notes.forEach((remoteNote) => {
    const localNote = localMap.get(remoteNote.id)
    if (!localNote) {
      // 本地没有这篇，吸收云端新笔记
      resultMap.set(remoteNote.id, remoteNote)
      addedFromRemote++
    } else if (localNote.deletedAt) {
      /*
       * 本地这篇在回收站里：一律以本地为准，整条保留。
       *
       * 云端的回收站条目是剥掉正文的骨架（见 toSyncPayload），
       * 若按 updatedAt 让远端赢，本机回收站的正文就被清空了 ——
       * 回收站内容按定位只存本机，没有「从云端取回」这回事。
       */
    } else if (remoteNote.deletedAt) {
      /*
       * 对端把它删了、本地还活着：采用墓碑（删除优先于内容更新）。
       * 同样保留本地的正文 —— 本机并没有删它，只是要跟上「它已经不在活跃列表」。
       * 内容留着，万一之后又从回收站还原，正文还在。
       */
      resultMap.set(localNote.id, { ...localNote, deletedAt: remoteNote.deletedAt })
    } else {
      /*
       * 双方都活着，逐字段各取其新：
       *   正文/标题等按 updatedAt 整体取最新的一份；
       *   归类按 folderMovedAt 单独比 —— 归类不动 updatedAt，
       *   没有这个字段就只能盲选，远端「拖进新文件夹」的动作会整个丢掉。
       * 老数据没有 folderMovedAt，兜成 0，于是一律以本地归类为准（旧行为）。
       */
      const contentWinner = remoteNote.updatedAt > localNote.updatedAt ? remoteNote : localNote
      const localMoved = localNote.folderMovedAt ?? 0
      const remoteMoved = remoteNote.folderMovedAt ?? 0
      const folderWinner = remoteMoved > localMoved ? remoteNote : localNote

      // 阅读书签同理，按各自的 at 逐条比，理由见 ReadingBookmark.at 的注释
      const bookmarks = mergeReadingBookmarks(
        localNote.readingBookmarks,
        remoteNote.readingBookmarks
      )

      if (contentWinner === remoteNote) updatedFromRemote++
      resultMap.set(contentWinner.id, {
        ...contentWinner,
        folderId: folderWinner.folderId,
        ...(folderWinner.folderMovedAt !== undefined
          ? { folderMovedAt: folderWinner.folderMovedAt }
          : {}),
        ...(bookmarks.length ? { readingBookmarks: bookmarks } : {}),
      })
    }
  })

  const mergedNotes = Array.from(resultMap.values()).sort(
    (a, b) => b.updatedAt - a.updatedAt
  )

  // 书签组优先 + 更新时间倒序，与侧栏列表同一口径；回收站文档不能被选为活动文档
  const alive = sortNotes(visibleNotes(mergedNotes))
  const activeId =
    (local.activeId && alive.some((n) => n.id === local.activeId)
      ? local.activeId
      : alive[0]?.id) || null

  const { folders, removedByRemote } = mergeFolders(
    local.folders || [],
    remote.folders || []
  )

  /* 归属校验必须对着**未删除**的文件夹做：远端可能把某文件夹删了（墓碑还在），
     那些文档就得落回未分类，否则侧栏会出现一个点不到的归属 */
  const folderIds = new Set(visibleFolders(folders).map((folder) => folder.id))
  const mergedNotesWithFolder = mergedNotes.map((note) =>
    note.folderId && !folderIds.has(note.folderId) ? { ...note, folderId: null } : note
  )

  return {
    mergedState: { notes: mergedNotesWithFolder, folders, activeId },
    addedFromRemote,
    updatedFromRemote,
    removedFolders: removedByRemote,
  }
}

// ================= 5. 配置读写与持久化 =================
/** 旧配置里可能残留的字段：统一在加载时抹掉，避免继续被当作可用凭据 */
type LegacySyncConfig = Partial<CloudflareSyncConfig> & {
  mode?: string
  kvAccountId?: string
  kvNamespaceId?: string
  kvApiToken?: string
}

function migrateStoredConfig(
  stored: LegacySyncConfig | null,
  sessionToken: string,
  sessionEncryptionPassword: string,
): { config: CloudflareSyncConfig; dropped: string[]; legacyPlainToken: string } {
  const dropped: string[] = []
  const cfg: CloudflareSyncConfig = { ...DEFAULT_CF_CONFIG, ...(stored || {}) }

  /*
   * 清除云端账号级凭据（Cloudflare API Token / Account ID / KV 直连）。
   *
   * 这套直连通道已下线：它要求把账号 API Token 存在客户端配置里，仓库开源后
   * 任何人都能把它读出来。现在客户端只拿「Worker 地址 + 同步口令」，账号级凭据
   * 永远留在 Cloudflare 控制台。旧值留着只会继续泄漏，这里读到就删。
   */
  if (stored?.kvApiToken) dropped.push('kvApiToken')
  if (stored?.kvAccountId) dropped.push('kvAccountId')
  if (stored?.kvNamespaceId) dropped.push('kvNamespaceId')

  const legacyPlainToken = String(stored?.workerToken || '').trim()

  cfg.enableE2EE = true
  /* 口令优先用主进程钥匙串里的；钥匙串没配过时才回落到旧配置里的明文值（随后会被搬走） */
  cfg.workerToken = (sessionToken || legacyPlainToken).trim()
  /*
   * 备用加密口令同样只认钥匙串：明文 store 里那一栏永远是 ''。
   * 早先这里写死成 ''，钥匙串里存了也读不回来，用户每次启动都得重填一遍。
   */
  cfg.encryptionPassword = (sessionEncryptionPassword || '').trim()
  cfg.workerUrl = (cfg.workerUrl || '').trim()
  /* 旧版默认地址指向作者的个人服务器，开源产物里不再预置；指向它的旧配置一律清空重填 */
  if (cfg.workerUrl === LEGACY_DEFAULT_SERVER_URL) cfg.workerUrl = ''
  return { config: cfg, dropped, legacyPlainToken }
}

export interface LoadSyncConfigResult {
  config: CloudflareSyncConfig
  /** 从旧配置里清理掉的字段名，界面据此提示用户去 Cloudflare 控制台作废旧 Token */
  dropped: string[]
  /** 主进程是否记住了口令（钥匙串可用且用户勾过「本机记住」） */
  remembered: boolean
  /** 当前系统是否提供安全存储（macOS / Linux 钥匙串） */
  secretsAvailable: boolean
  /** 本次运行才输入、还没落盘的口令：界面可以用它测试连接 */
  hasSessionToken: boolean
}

export async function loadCloudflareConfig(): Promise<LoadSyncConfigResult> {
  try {
    const secrets = await loadSyncSecrets()
    let stored: LegacySyncConfig | null = null
    if (platform.store.get) {
      const raw = await platform.store.get(CF_CONFIG_STORE_KEY)
      if (raw && typeof raw === 'object') {
        stored = raw as LegacySyncConfig
        purgeLegacyLocalKeys([CF_CONFIG_STORE_KEY])
      }
    }
    if (!stored) {
      // 一次性从旧 localStorage 迁进 electron-store
      const legacy = peekLegacyLocalJson<LegacySyncConfig>(CF_CONFIG_STORE_KEY)
      if (legacy && typeof legacy === 'object') stored = legacy
      purgeLegacyLocalKeys([CF_CONFIG_STORE_KEY])
    }

    const { config, dropped, legacyPlainToken } = migrateStoredConfig(
      stored,
      secrets.workerToken,
      secrets.encryptionPassword,
    )

    /*
     * 旧配置里的明文口令：搬进主进程钥匙串（如果可用），并从明文 store 里删掉。
     * 这一步是「泄漏后的止损」—— 之前那份明文 JSON 里就躺着 Cloudflare API Token
     * 和同步口令，继续留着等于把旧凭据又存了一遍。
     */
    if (legacyPlainToken && !secrets.workerToken) {
      await saveSyncSecrets({ workerToken: legacyPlainToken, remember: secrets.available })
    }
    if (stored) {
      await platform.store.set?.(CF_CONFIG_STORE_KEY, {
        ...config,
        workerToken: '',
        encryptionPassword: '',
        kvAccountId: '',
        kvNamespaceId: '',
        kvApiToken: '',
      })
    }

    return {
      config,
      dropped,
      remembered: secrets.remembered,
      secretsAvailable: secrets.available,
      hasSessionToken: Boolean(config.workerToken),
    }
  } catch {
    return {
      config: DEFAULT_CF_CONFIG,
      dropped: [],
      remembered: false,
      secretsAvailable: false,
      hasSessionToken: false,
    }
  }
}

/**
 * 保存配置。
 *
 * 口令只经单向前送交给主进程：`remember` 决定它是否进钥匙串；
 * 明文配置文件里永远写 `workerToken: ''` —— 泄漏一次就够了。
 *
 * `remember` 不传 = 调用方没表态（只是记一下上次备份时间这类无关字段），
 * 主进程据此**不动钥匙串**。早先这里默认 `false`，而 `false` 在主进程是「删掉条目」，
 * 于是每次自动备份 / 拉取都把存好的口令清掉 —— 这才是「每次登录都要重填」的另一半原因。
 */
export async function saveCloudflareConfig(
  config: CloudflareSyncConfig,
  remember?: boolean,
): Promise<{ remembered: boolean; available: boolean }> {
  const { workerToken, encryptionPassword, ...rest } = config
  const result = await saveSyncSecrets({
    workerToken: workerToken || undefined,
    encryptionPassword,
    remember,
  }).catch(() => ({ remembered: false, available: false }))
  try {
    await platform.store.set?.(CF_CONFIG_STORE_KEY, {
      ...rest,
      workerToken: '',
      encryptionPassword: '',
      kvAccountId: '',
      kvNamespaceId: '',
      kvApiToken: '',
      mode: undefined,
    })
  } catch {
    // ignore
  }
  return result
}

export async function loadBackupSnapshots(): Promise<BackupSnapshot[]> {
  /*
   * 本地快照已下线：备份只写 Cloudflare（加密后退回网关调用，一次请求就完事）。
   *
   * 旧版本在 electron-store 里存过最多 20 份「完整笔记库」，那是明文、且体积可观；
   * 这里读到就删掉，不再回填 —— 用户的备份以云端为准，本地只留 localStorage 兜底
   * 形态的轻量 copySnapshot 供「清空数据」前一次性找回，不做多版本备份。
   */
  try {
    purgeLegacyLocalKeys([SNAPSHOTS_STORE_KEY])
    if (platform.store.get) {
      const stored = await platform.store.get(SNAPSHOTS_STORE_KEY)
      if (stored !== undefined && stored !== null) {
        await platform.store.set(SNAPSHOTS_STORE_KEY, [])
      }
    }
  } catch {
    // ignore
  }
  return []
}

export async function saveBackupSnapshots(snapshots: BackupSnapshot[]): Promise<void> {
  /*
   * 只写 electron-store（大 key 走 bulk 分文件 + 防抖异步落盘）。
   *
   * 原来的 localStorage 镜像每存一次快照就把「最多 20 份完整笔记库」整套
   * stringify 再同步写一遍 —— 库 1MB 时每次备份就是 20MB 的同步写，
   * Local Storage 的 leveldb 就是这么被撑到近百 MB 的。快照属于「能从笔记库
   * 重建」的冗余数据，不值得占着渲染主线程和存储配额。
   */
  try {
    if (platform.store.set) {
      await platform.store.set(SNAPSHOTS_STORE_KEY, snapshots)
    }
  } catch {
    // ignore
  }
}

export function createSnapshotFromState(
  state: NotesState,
  trigger: 'auto' | 'manual' | 'startup' | 'rollback_guard'
): BackupSnapshot {
  /*
   * 快照要存一份「此刻的完整状态」。原先是 stringify → new Blob 量字节 →
   * JSON.parse 再转回对象，等于对整库做三遍全量处理（库到 MB 级时每次自动
   * 备份都要几十 ms）。现在只 stringify 一次，字节数按 UTF-8 长度估算
   * （先按字符数计，非 ASCII 再按编码后的长度修正），对象直接用原 state ——
   * 调用方传进来的 state 已经是不可变快照（每次编辑都换新对象），不会被子
   * 后续写回改掉。
   */
  const alive = state.notes.filter((note) => !note.deletedAt)
  let sizeBytes = 0
  try {
    const jsonStr = JSON.stringify(state)
    // 字符数 ≤ 字节数；纯 ASCII 时两者相等，中文按 3 字节估算
    sizeBytes = jsonStr.length + (jsonStr.length - jsonStr.replace(/[^\x00-\x7f]/g, '').length) * 2
  } catch {
    sizeBytes = 0
  }
  return {
    id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    trigger,
    docCount: alive.length,
    sizeBytes,
    noteTitles: alive.map((n) => n.title || '未命名笔记').slice(0, 5),
    state,
  }
}

// Worker 网关源码不在客户端里手抄一份，见 utils/cfWorkerScript（从 cloudflare/sync-worker 内联）
