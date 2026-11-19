/*
 * AI 在线会话：会话持久化存储与会话生命周期管理。
 *
 * 持久化只走 electron-store（storeGet/storeSet；Capacitor 桥接同名 API）。
 * 同步首屏读内存缓存，由异步 load 填入；旧 localStorage 仅做一次性迁移。
 * 允许用户新建、切换、重命名、删除会话，以及将整场会话一键导出为 Markdown 或 JSON。
 */

import { getPresetById } from './aiChatPresets'
import {
  peekLegacyLocalJson,
  peekLegacyLocalString,
  purgeLegacyLocalKeys,
} from '../store/migrateLocalKey'

/** 助手消息上挂的一次应用工具调用（与 utils/aiAppTools 的 AiToolCallRecord 同形） */
export interface AiChatToolCallRecord {
  id: string
  name: string
  label: string
  args: Record<string, unknown>
  ok: boolean
  summary: string
  preview?:
    | { type: 'image'; dataUrl: string; alt?: string }
    | { type: 'link'; url: string; title?: string }
  error?: string
  durationMs: number
}

export interface AiChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  /** 图片以 data URL 保存，历史消息可在后续多模态请求中继续使用。 */
  images?: { name: string; dataUrl: string }[]
  /** 深度思考内容（针对 DeepSeek-R1 / Qwen-Thinking 等模型） */
  reasoningContent?: string
  /** 本轮回答过程中调用过的应用工具 */
  toolCalls?: AiChatToolCallRecord[]
  createdAt: number
  model?: string
  elapsedMs?: number
  firstTokenMs?: number
  /** 用户消息引用的上下文小标签（如关联笔记、关联工具等） */
  contextPills?: { icon?: string; label: string }[]
}

export interface AiChatSession {
  id: string
  title: string
  presetId: string
  messages: AiChatMessage[]
  createdAt: number
  updatedAt: number
  /** 是否置顶在顶部工作流卡片区 */
  pinned?: boolean
  /** 是否收藏 */
  starred?: boolean
  /** 关联绑定的知识库笔记 ID 列表 */
  attachedNoteIds?: string[]
  /** 会话自定义覆盖的 System Prompt */
  customSystemPrompt?: string
  /** 严谨度参数 0.0 ~ 1.0 */
  temperature?: number
  /** 附带历史消息数 */
  historyLimit?: number
}

export const AI_CHAT_SESSIONS_STORAGE_KEY = 'devnotes-ai-chat-sessions'
export const AI_CHAT_ACTIVE_ID_KEY = 'devnotes-ai-chat-active-id'

export function createNewSession(presetId = 'general', title = '新对话'): AiChatSession {
  const now = Date.now()
  return {
    id: `session_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    presetId,
    messages: [],
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * 按 session.id 去重：
 * 若历史数据因重入更新出现相同 id 的重复项，保留消息更多或更新时间更新的那条，
 * 彻底杜绝重复 key 引发的「一次新建出两条、删一条把另一条也删掉」及 React 僵尸节点问题。
 */
function dedupeSessions(sessions: AiChatSession[]): AiChatSession[] {
  const map = new Map<string, AiChatSession>()
  for (const s of sessions) {
    if (!s || typeof s.id !== 'string') continue
    const existing = map.get(s.id)
    if (!existing) {
      map.set(s.id, s)
    } else {
      const existingLen = existing.messages?.length ?? 0
      const curLen = s.messages?.length ?? 0
      if (
        curLen > existingLen ||
        (curLen === existingLen && (s.updatedAt ?? 0) >= (existing.updatedAt ?? 0))
      ) {
        map.set(s.id, s)
      }
    }
  }
  return Array.from(map.values())
}

/** 异步 load 填入后的会话列表；首屏在 load 完成前用默认空会话 */
let cachedSessions: AiChatSession[] | null = null
/** 当前活跃会话 ID 的内存副本 */
let cachedActiveId = ''

type SessionsListener = (sessions: AiChatSession[]) => void
type ActiveIdListener = (id: string) => void
export type AiChatSidebarAction =
  | { type: 'select'; sessionId: string }
  | { type: 'create'; presetId?: string }
  | { type: 'change-preset'; presetId: string }
  | { type: 'toggle-pin'; sessionId: string }
  | { type: 'toggle-star'; sessionId: string }
  | { type: 'rename'; sessionId: string; title: string }
  | { type: 'delete'; sessionId: string }
  | { type: 'clear-current' }

const sessionListeners = new Set<SessionsListener>()
const activeIdListeners = new Set<ActiveIdListener>()
let actionHandler: ((action: AiChatSidebarAction) => void) | null = null

export function subscribeChatSessions(listener: SessionsListener): () => void {
  sessionListeners.add(listener)
  return () => {
    sessionListeners.delete(listener)
  }
}

export function subscribeActiveSessionId(listener: ActiveIdListener): () => void {
  activeIdListeners.add(listener)
  return () => {
    activeIdListeners.delete(listener)
  }
}

export function registerAiChatActionHandler(
  handler: ((action: AiChatSidebarAction) => void) | null
): () => void {
  actionHandler = handler
  return () => {
    if (actionHandler === handler) actionHandler = null
  }
}

export function dispatchAiChatAction(action: AiChatSidebarAction): boolean {
  if (actionHandler) {
    actionHandler(action)
    return true
  }
  return false
}

/*
 * 首屏同步种子：preload 在渲染层脚本执行前就把这两个键同步读进 window.electronAPI.preloadedStore
 * （见 electron/preload.ts 的 PRELOADED_STORE_KEYS）。
 *
 * 没有它的时候，刷新后首屏只能先渲染一个默认空会话 —— 也就是先看到「新对话」开场，
 * 等异步 storeGet 回来再跳到真正的内容。这两个键都是单个 JSON，量级远小于笔记库，
 * 同步读一次换来的是「打开即定位到上次的会话」。
 *
 * 只在第一次取缓存时消费一次，之后一律以异步 load / save 的结果为准（那份一定更新）。
 */
let seeded = false

function seedFromPreload(): void {
  seeded = true
  const preloaded = window.electronAPI?.preloadedStore
  if (!preloaded) return

  const storedSessions = preloaded[AI_CHAT_SESSIONS_STORAGE_KEY]
  if (
    !cachedSessions &&
    Array.isArray(storedSessions) &&
    storedSessions.length > 0 &&
    typeof (storedSessions[0] as AiChatSession)?.id === 'string'
  ) {
    cachedSessions = dedupeSessions(storedSessions as AiChatSession[])
  }

  const storedActiveId = preloaded[AI_CHAT_ACTIVE_ID_KEY]
  if (!cachedActiveId && typeof storedActiveId === 'string') {
    cachedActiveId = storedActiveId
  }
}

/** 同步读取缓存的历史会话列表（供组件初次挂载时即刻渲染，消除空白闪烁与异步延迟） */
export function getCachedChatSessions(): AiChatSession[] {
  if (!seeded) seedFromPreload()
  // 防抖还没落地时，内存里的那份一定比已落盘的新（首次进入组件就先拿它）
  if (pendingSessions) return pendingSessions
  if (cachedSessions) return cachedSessions
  cachedSessions = [createNewSession('general', '新对话')]
  return cachedSessions
}

/** 同步读取缓存的当前活跃会话 ID */
export function getCachedActiveSessionId(): string {
  if (!seeded) seedFromPreload()
  return cachedActiveId
}

/** 读取所有历史会话列表（electron-store；空则一次性迁 localStorage 遗留） */
export async function loadChatSessions(): Promise<AiChatSession[]> {
  // 若内存中已有未落盘的新增/修改，优先以内存最新状态为准，防止异步读盘覆盖刚新建的会话
  if (pendingSessions && pendingSessions.length > 0) {
    return pendingSessions
  }
  try {
    let stored: unknown = null
    if (window.electronAPI?.storeGet) {
      stored = await window.electronAPI.storeGet(AI_CHAT_SESSIONS_STORAGE_KEY)
    }

    if (!stored || !Array.isArray(stored) || stored.length === 0) {
      const legacy = peekLegacyLocalJson<AiChatSession[]>(AI_CHAT_SESSIONS_STORAGE_KEY)
      if (Array.isArray(legacy) && legacy.length > 0) {
        stored = legacy
        try {
          await window.electronAPI?.storeSet?.(AI_CHAT_SESSIONS_STORAGE_KEY, legacy)
        } catch {
          /* ignore */
        }
      }
      purgeLegacyLocalKeys([AI_CHAT_SESSIONS_STORAGE_KEY])
    } else {
      purgeLegacyLocalKeys([AI_CHAT_SESSIONS_STORAGE_KEY])
    }

    if (pendingSessions && pendingSessions.length > 0) {
      return pendingSessions
    }

    if (Array.isArray(stored) && stored.length > 0) {
      const rawList = stored as AiChatSession[]
      const deduped = dedupeSessions(rawList)
      cachedSessions = deduped
      if (deduped.length !== rawList.length) {
        window.electronAPI?.storeSet?.(AI_CHAT_SESSIONS_STORAGE_KEY, deduped).catch(() => {})
      }
      sessionListeners.forEach((fn) => fn(cachedSessions!))
      return cachedSessions
    }
  } catch {
    // ignore
  }

  if (cachedSessions && cachedSessions.length > 0) {
    sessionListeners.forEach((fn) => fn(cachedSessions!))
    return cachedSessions
  }

  // 默认赠送一个初始空会话
  const defaultSession = createNewSession('general', '新对话')
  cachedSessions = [defaultSession]
  sessionListeners.forEach((fn) => fn(cachedSessions!))
  return cachedSessions
}

let saveSessionsTimer: ReturnType<typeof setTimeout> | null = null
/** 防抖窗口内最新的那份会话列表：等防抖结束再写盘，避免每次流式追加都整库 stringify */
let pendingSessions: AiChatSession[] | null = null

/** 持久化保存所有会话列表（防抖 300ms 异步持久化至磁盘，避免高频 IPC 阻塞主线程） */
export function saveChatSessions(sessions: AiChatSession[]): void {
  /*
   * 流式回复期间消息会高频追加，每次都对「全部会话 + 全部消息」做一次
   * JSON.stringify / IPC 是切会话卡顿的老来源之一。与磁盘写入共用同一个
   * 300ms 防抖，窗口关闭时由 flushChatSessions 兜底。
   */
  const cleaned = dedupeSessions(sessions)
  pendingSessions = cleaned
  cachedSessions = cleaned
  sessionListeners.forEach((fn) => fn(cleaned))

  if (saveSessionsTimer) clearTimeout(saveSessionsTimer)
  saveSessionsTimer = setTimeout(() => {
    flushChatSessions()
  }, 300)
}

/**
 * 基于当前缓存会话列表执行原子更新并广播给所有订阅组件。
 * 注意：绝不能在 React setState(prev => ...) 的 updater 内部调用 saveChatSessions，
 * 否则订阅回调在 updater 执行期间同步触发 setState 会导致 updater 被重入执行两次。
 */
export function updateChatSessions(
  updater: (prev: AiChatSession[]) => AiChatSession[]
): AiChatSession[] {
  const prev = getCachedChatSessions()
  const next = dedupeSessions(updater(prev))
  saveChatSessions(next)
  return next
}

/**
 * 立刻把挂起的会话写盘（electron-store 异步）。
 * 窗口隐藏 / 退出时调用，保证「防抖窗口内改的最后一句」不会丢。
 */
export function flushChatSessions(): void {
  if (saveSessionsTimer) {
    clearTimeout(saveSessionsTimer)
    saveSessionsTimer = null
  }
  const sessions = pendingSessions
  if (!sessions) return
  pendingSessions = null
  cachedSessions = sessions
  if (window.electronAPI?.storeSet) {
    window.electronAPI.storeSet(AI_CHAT_SESSIONS_STORAGE_KEY, sessions).catch(() => {})
  }
}

/** 读取上次停留的会话 ID */
export async function loadActiveSessionId(): Promise<string | null> {
  try {
    if (window.electronAPI?.storeGet) {
      const stored = await window.electronAPI.storeGet(AI_CHAT_ACTIVE_ID_KEY)
      if (typeof stored === 'string') {
        cachedActiveId = stored
        purgeLegacyLocalKeys([AI_CHAT_ACTIVE_ID_KEY])
        return stored
      }
    }
    // store 空时一次性迁旧 localStorage（当时存的是裸字符串，不是 JSON）
    const legacy = peekLegacyLocalString(AI_CHAT_ACTIVE_ID_KEY)
    if (legacy) {
      cachedActiveId = legacy
      try {
        await window.electronAPI?.storeSet?.(AI_CHAT_ACTIVE_ID_KEY, legacy)
      } catch {
        /* ignore */
      }
      purgeLegacyLocalKeys([AI_CHAT_ACTIVE_ID_KEY])
      return legacy
    }
    purgeLegacyLocalKeys([AI_CHAT_ACTIVE_ID_KEY])
    return null
  } catch {
    return null
  }
}

/** 保存当前停留的会话 ID */
export async function saveActiveSessionId(id: string): Promise<void> {
  cachedActiveId = id
  activeIdListeners.forEach((fn) => fn(id))
  try {
    if (window.electronAPI?.storeSet) {
      await window.electronAPI.storeSet(AI_CHAT_ACTIVE_ID_KEY, id)
    }
  } catch {
    // ignore
  }
}

/** 将会话格式化为美观的 Markdown 文本 */
export function exportSessionAsMarkdown(session: AiChatSession): string {
  const preset = getPresetById(session.presetId)
  const lines: string[] = []
  lines.push(`# ${session.title}`)
  lines.push(`> **角色设定**：${preset.name} (${preset.roleTitle})`)
  lines.push(`> **导出时间**：${new Date().toLocaleString('zh-CN')}`)
  lines.push('')
  lines.push('---')
  lines.push('')

  session.messages.forEach((msg, idx) => {
    const isUser = msg.role === 'user'
    const roleLabel = isUser ? '**User**' : `**AI 助手** (${msg.model || 'Default'})`
    const timeStr = new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour12: false })

    lines.push(`### ${idx + 1}. ${roleLabel}  \`${timeStr}\``)
    lines.push('')

    if (msg.reasoningContent?.trim()) {
      lines.push('<details><summary>展开思考过程</summary>')
      lines.push('')
      lines.push(msg.reasoningContent.trim())
      lines.push('')
      lines.push('</details>')
      lines.push('')
    }

    lines.push(msg.content.trim())
    for (const image of msg.images || []) lines.push(`![${image.name.replace(/[\[\]]/g, '')}](${image.dataUrl})`)
    lines.push('')
    lines.push('---')
    lines.push('')
  })

  return lines.join('\n')
}

/** 将会话导出为 JSON 字符串 */
export function exportSessionAsJson(session: AiChatSession): string {
  return JSON.stringify(session, null, 2)
}

/** 前端通用文件下载触发器 */
export function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
