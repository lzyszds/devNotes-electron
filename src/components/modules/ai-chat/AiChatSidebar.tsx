import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bot,
  Bug,
  Code2,
  FileText,
  Layers,
  Layout,
  Pencil,
  Pin,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react'
import { Segmented, type SegmentOption } from '../../ui/ToolKit'
import {
  WorkspaceSidebar,
  WorkspaceListPanel,
  WorkspaceSearchInput,
  WorkspaceNewButton,
} from '../../layout/WorkspaceSidebar'
import {
  AI_CHAT_PRESETS,
  getPresetById,
} from '../../../utils/aiChatPresets'
import {
  createNewSession,
  dispatchAiChatAction,
  getCachedActiveSessionId,
  getCachedChatSessions,
  loadActiveSessionId,
  loadChatSessions,
  saveActiveSessionId,
  saveChatSessions,
  subscribeActiveSessionId,
  subscribeChatSessions,
  type AiChatSession,
} from '../../../utils/aiChatStorage'

/** 角色预设与对应的高精度 SVG 图标映射 */
export function getPresetIcon(presetId: string, className = 'w-3.5 h-3.5') {
  switch (presetId) {
    case 'developer':
      return <Code2 className={className} />
    case 'architect':
      return <Layers className={className} />
    case 'frontend':
      return <Layout className={className} />
    case 'reviewer':
      return <ShieldCheck className={className} />
    case 'bug-fixer':
      return <Bug className={className} />
    case 'writer':
      return <FileText className={className} />
    case 'general':
    default:
      return <Bot className={className} />
  }
}

type SidebarTab = 'all' | 'presets' | 'starred'

const SIDEBAR_TAB_OPTIONS: readonly SegmentOption<SidebarTab>[] = [
  { value: 'all', label: '全部' },
  { value: 'presets', label: `助手 (${AI_CHAT_PRESETS.length})` },
  { value: 'starred', label: '收藏' },
]

interface SessionItemProps {
  session: AiChatSession
  isSelected: boolean
  isEditing: boolean
  editingTitle: string
  onSelect: (id: string) => void
  onTogglePin: (id: string, e: React.MouseEvent) => void
  onToggleStar: (id: string, e: React.MouseEvent) => void
  onStartRename: (session: AiChatSession, e: React.MouseEvent) => void
  onSaveRename: (id: string) => void
  onCancelRename: () => void
  onDelete: (id: string, e: React.MouseEvent) => void
  onTitleChange: (title: string) => void
}

const SessionItem = React.memo(function SessionItem({
  session,
  isSelected,
  isEditing,
  editingTitle,
  onSelect,
  onTogglePin,
  onToggleStar,
  onStartRename,
  onSaveRename,
  onCancelRename,
  onDelete,
  onTitleChange,
}: SessionItemProps) {
  const lastMsg = session.messages[session.messages.length - 1]
  const preset = getPresetById(session.presetId)

  const previewText = useMemo(() => {
    if (!lastMsg?.content) return preset.description || '暂无内容'
    return lastMsg.content.slice(0, 50).replace(/\s+/g, ' ')
  }, [lastMsg?.content, preset.description])

  return (
    <div
      onClick={() => onSelect(session.id)}
      className={`group relative px-2.5 py-2 rounded-[10px] cursor-pointer transition-all ${
        isSelected
          ? 'bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05),0_1px_1px_rgba(0,0,0,0.02)] ring-1 ring-black/[0.08]'
          : 'bg-transparent hover:bg-black/[0.035] text-[var(--cf-ink)]'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        {isEditing ? (
          <input
            type="text"
            value={editingTitle}
            onChange={(e) => onTitleChange(e.target.value)}
            onBlur={() => onSaveRename(session.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSaveRename(session.id)
              if (e.key === 'Escape') onCancelRename()
            }}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            className="w-full h-5 px-1 text-xs bg-white text-[var(--cf-ink)] border border-[var(--cf-accent)] rounded outline-none mr-1"
          />
        ) : (
          <h4
            className={`text-xs truncate min-w-0 flex-1 ${
              isSelected ? 'font-semibold text-[var(--cf-ink)]' : 'font-normal text-[var(--cf-ink)]'
            }`}
          >
            {session.title}
          </h4>
        )}

        {/* 悬浮操作图标 */}
        <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={(e) => onTogglePin(session.id, e)}
            className="p-0.5 text-[var(--cf-muted)] hover:text-[var(--cf-ink)] cursor-pointer"
            title={session.pinned ? '取消置顶' : '置顶'}
          >
            <Pin size={11} className={session.pinned ? 'fill-[var(--cf-ink)] text-[var(--cf-ink)]' : ''} />
          </button>
          <button
            type="button"
            onClick={(e) => onToggleStar(session.id, e)}
            className="p-0.5 text-[var(--cf-muted)] hover:text-[var(--cf-ochre)] cursor-pointer"
            title={session.starred ? '取消收藏' : '收藏'}
          >
            <Star size={11} className={session.starred ? 'fill-[var(--cf-ochre)]/40 text-[var(--cf-ochre)]' : ''} />
          </button>
          <button
            type="button"
            onClick={(e) => onStartRename(session, e)}
            className="p-0.5 text-[var(--cf-muted)] hover:text-[var(--cf-ink)] cursor-pointer"
            title="重命名"
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            onClick={(e) => onDelete(session.id, e)}
            className="p-0.5 text-[var(--cf-muted)] hover:text-rose-600 cursor-pointer"
            title="删除"
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>

      <p className="text-[11px] text-[var(--cf-muted)] line-clamp-1 leading-relaxed mt-0.5">
        {previewText}
      </p>
    </div>
  )
})

const PinnedSessionItem = React.memo(function PinnedSessionItem({
  session,
  isSelected,
  onSelect,
  onTogglePin,
}: {
  session: AiChatSession
  isSelected: boolean
  onSelect: (id: string) => void
  onTogglePin: (id: string, e: React.MouseEvent) => void
}) {
  const lastMsg = session.messages[session.messages.length - 1]
  const preset = getPresetById(session.presetId)

  const previewText = useMemo(() => {
    if (!lastMsg?.content) return preset.description
    return lastMsg.content.slice(0, 50).replace(/\s+/g, ' ')
  }, [lastMsg?.content, preset.description])

  return (
    <div
      onClick={() => onSelect(session.id)}
      className={`group relative px-2.5 py-2 rounded-[10px] flex items-center gap-2.5 cursor-pointer transition-all ${
        isSelected
          ? 'bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05),0_1px_1px_rgba(0,0,0,0.02)] ring-1 ring-black/[0.08]'
          : 'bg-transparent hover:bg-black/[0.035] text-[var(--cf-ink)]'
      }`}
    >
      <div
        className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
          isSelected
            ? 'bg-[var(--cf-accent)] text-white'
            : 'bg-black/[0.04] text-[var(--cf-muted)] group-hover:text-[var(--cf-ink)]'
        }`}
      >
        {getPresetIcon(session.presetId, 'w-3.5 h-3.5')}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1.5">
          <h4
            className={`text-xs truncate ${
              isSelected ? 'font-semibold text-[var(--cf-ink)]' : 'font-normal text-[var(--cf-ink)]'
            }`}
          >
            {session.title}
          </h4>
          <button
            type="button"
            onClick={(e) => onTogglePin(session.id, e)}
            className="text-[var(--cf-muted)] hover:text-[var(--cf-ink)] cursor-pointer shrink-0"
            title="取消置顶"
          >
            <Pin size={11} className="fill-[var(--cf-muted)]" />
          </button>
        </div>
        <p className="text-[11px] text-[var(--cf-muted)] truncate mt-0.5">
          {previewText}
        </p>
      </div>
    </div>
  )
})

export default function AiChatSidebar({
  onAfterSelect,
}: {
  /** 窄窗侧栏整屏铺开时，选完会话要让外层收起侧栏回到对话本身 */
  onAfterSelect?: () => void
} = {}) {
  const [sessions, setSessions] = useState<AiChatSession[]>(() => getCachedChatSessions())
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const cachedId = getCachedActiveSessionId()
    const initialList = getCachedChatSessions()
    if (cachedId && initialList.some((s) => s.id === cachedId)) {
      return cachedId
    }
    return initialList[0]?.id || ''
  })
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('all')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')

  useEffect(() => {
    const unsubSessions = subscribeChatSessions(setSessions)
    const unsubActive = subscribeActiveSessionId(setActiveSessionId)
    Promise.all([loadChatSessions(), loadActiveSessionId()]).then(([loaded, savedId]) => {
      setSessions(loaded)
      if (savedId && loaded.some((s) => s.id === savedId)) {
        setActiveSessionId(savedId)
      } else if (loaded[0]?.id) {
        setActiveSessionId((prev) => (loaded.some((s) => s.id === prev) ? prev : loaded[0].id))
      }
    })
    return () => {
      unsubSessions()
      unsubActive()
    }
  }, [])

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0] || null,
    [sessions, activeSessionId]
  )
  const activePreset = useMemo(
    () => getPresetById(activeSession?.presetId || 'general'),
    [activeSession?.presetId]
  )

  const handleSelectSession = useCallback((id: string) => {
    if (dispatchAiChatAction({ type: 'select', sessionId: id })) {
      onAfterSelect?.()
      return
    }
    setActiveSessionId(id)
    void saveActiveSessionId(id)
    onAfterSelect?.()
  }, [onAfterSelect])

  const handleCreateSession = useCallback(() => {
    if (dispatchAiChatAction({ type: 'create', presetId: activePreset.id })) return
    const preset = getPresetById(activePreset.id)
    const fresh = createNewSession(activePreset.id, `${preset.name}对话`)
    const next = [fresh, ...sessions]
    saveChatSessions(next)
    void saveActiveSessionId(fresh.id)
  }, [activePreset.id, sessions])

  const handleChangePreset = useCallback(
    (presetId: string) => {
      if (dispatchAiChatAction({ type: 'change-preset', presetId })) return
      if (!activeSession) return
      const preset = getPresetById(presetId)
      const next = sessions.map((s) =>
        s.id === activeSession.id
          ? { ...s, presetId, customSystemPrompt: preset.systemPrompt, updatedAt: Date.now() }
          : s
      )
      saveChatSessions(next)
    },
    [activeSession, sessions]
  )

  const handleTogglePin = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (dispatchAiChatAction({ type: 'toggle-pin', sessionId })) return
    saveChatSessions(
      getCachedChatSessions().map((s) => (s.id === sessionId ? { ...s, pinned: !s.pinned } : s))
    )
  }, [])

  const handleToggleStar = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (dispatchAiChatAction({ type: 'toggle-star', sessionId })) return
    saveChatSessions(
      getCachedChatSessions().map((s) => (s.id === sessionId ? { ...s, starred: !s.starred } : s))
    )
  }, [])

  const handleStartRename = useCallback((session: AiChatSession, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingSessionId(session.id)
    setEditingTitle(session.title)
  }, [])

  const handleSaveRename = useCallback(
    (sessionId: string) => {
      const trimmed = editingTitle.trim()
      if (trimmed) {
        if (!dispatchAiChatAction({ type: 'rename', sessionId, title: trimmed })) {
          saveChatSessions(
            getCachedChatSessions().map((s) =>
              s.id === sessionId ? { ...s, title: trimmed, updatedAt: Date.now() } : s
            )
          )
        }
      }
      setEditingSessionId(null)
    },
    [editingTitle]
  )

  const handleCancelRename = useCallback(() => {
    setEditingSessionId(null)
  }, [])

  const handleDeleteSession = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (dispatchAiChatAction({ type: 'delete', sessionId })) return
    const current = getCachedChatSessions()
    if (current.length <= 1) {
      const fresh = createNewSession('general', '日常全能问答')
      saveChatSessions([fresh])
      void saveActiveSessionId(fresh.id)
      return
    }
    const next = current.filter((s) => s.id !== sessionId)
    saveChatSessions(next)
    if (getCachedActiveSessionId() === sessionId) {
      void saveActiveSessionId(next[0].id)
    }
  }, [])

  const handleClearCurrent = useCallback(() => {
    if (dispatchAiChatAction({ type: 'clear-current' })) return
    if (!activeSession || activeSession.messages.length === 0) return
    saveChatSessions(
      getCachedChatSessions().map((s) =>
        s.id === activeSession.id ? { ...s, messages: [], updatedAt: Date.now() } : s
      )
    )
  }, [activeSession])

  const filteredSessions = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase()
    let list = sessions
    if (sidebarTab === 'starred') {
      list = list.filter((s) => s.starred)
    }
    if (kw) list = list.filter((s) => s.title.toLowerCase().includes(kw))
    return list
  }, [sessions, searchKeyword, sidebarTab])

  const pinnedSessions = useMemo(
    () => filteredSessions.filter((s) => s.pinned),
    [filteredSessions]
  )
  const recentSessions = useMemo(
    () => filteredSessions.filter((s) => !s.pinned),
    [filteredSessions]
  )

  return (
    <WorkspaceSidebar>
      <WorkspaceListPanel
        header={
          <>
            <WorkspaceSearchInput
              value={searchKeyword}
              onChange={setSearchKeyword}
              placeholder="搜索会话..."
            />
            <WorkspaceNewButton
              onClick={handleCreateSession}
              label="新对话"
              title="新建 AI 会话"
            />
          </>
        }
        footer={
          <>
            <span className="font-mono text-[10px] text-[var(--cf-muted)]">
              共 {sessions.length} 场对话
            </span>
            <button
              type="button"
              onClick={handleClearCurrent}
              disabled={!activeSession || activeSession.messages.length === 0}
              className="text-[11px] text-[var(--cf-muted)] hover:text-rose-600 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              清空当前会话
            </button>
          </>
        }
      >
        {/* 顶部分类分段器（统一 Segmented） */}
        <div className="px-1 pt-0.5 pb-1.5">
          <Segmented
            value={sidebarTab}
            options={SIDEBAR_TAB_OPTIONS}
            onChange={setSidebarTab}
            className="w-full justify-between [&_button]:flex-1"
          />
        </div>

        {sidebarTab === 'presets' ? (
          <div className="space-y-1">
            <div className="px-2 py-1 text-[10px] font-semibold text-[var(--cf-muted)] tracking-wider uppercase">
              点击切换当前会话角色
            </div>
            {AI_CHAT_PRESETS.map((preset) => {
              const isCurrent = activePreset.id === preset.id
              return (
                <div
                  key={preset.id}
                  onClick={() => handleChangePreset(preset.id)}
                  className={`group relative px-2.5 py-2 rounded-[10px] flex items-center gap-2.5 cursor-pointer transition-all ${
                    isCurrent
                      ? 'bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05),0_1px_1px_rgba(0,0,0,0.02)] ring-1 ring-black/[0.08]'
                      : 'bg-transparent hover:bg-black/[0.035] text-[var(--cf-ink)]'
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                      isCurrent
                        ? 'bg-[var(--cf-accent)] text-white'
                        : 'bg-black/[0.04] text-[var(--cf-muted)] group-hover:text-[var(--cf-ink)]'
                    }`}
                  >
                    {getPresetIcon(preset.id, 'w-3.5 h-3.5')}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <h4
                        className={`text-xs truncate ${
                          isCurrent
                            ? 'font-semibold text-[var(--cf-ink)]'
                            : 'font-normal text-[var(--cf-ink)]'
                        }`}
                      >
                        {preset.name}
                      </h4>
                      <span className="text-[10px] font-mono text-[var(--cf-faint)] shrink-0">
                        {preset.roleTitle.slice(0, 6)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--cf-muted)] line-clamp-1 mt-0.5">
                      {preset.description}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="space-y-3">
            {pinnedSessions.length > 0 && (
              <div className="space-y-1">
                <div className="px-2 py-0.5 text-[10px] font-semibold text-[var(--cf-muted)] tracking-wider uppercase flex items-center justify-between">
                  <span>置顶工作流</span>
                  <span className="font-mono text-[var(--cf-faint)]">{pinnedSessions.length}</span>
                </div>
                {pinnedSessions.map((session) => (
                  <PinnedSessionItem
                    key={session.id}
                    session={session}
                    isSelected={activeSessionId === session.id}
                    onSelect={handleSelectSession}
                    onTogglePin={handleTogglePin}
                  />
                ))}
              </div>
            )}

            <div className="space-y-1">
              <div className="px-2 py-0.5 text-[10px] font-semibold text-[var(--cf-muted)] tracking-wider uppercase flex items-center justify-between">
                <span>最近会话</span>
                <span className="font-mono text-[var(--cf-faint)]">{recentSessions.length}</span>
              </div>
              {recentSessions.map((session) => (
                <SessionItem
                  key={session.id}
                  session={session}
                  isSelected={activeSessionId === session.id}
                  isEditing={editingSessionId === session.id}
                  editingTitle={editingTitle}
                  onSelect={handleSelectSession}
                  onTogglePin={handleTogglePin}
                  onToggleStar={handleToggleStar}
                  onStartRename={handleStartRename}
                  onSaveRename={handleSaveRename}
                  onCancelRename={handleCancelRename}
                  onDelete={handleDeleteSession}
                  onTitleChange={setEditingTitle}
                />
              ))}
              {filteredSessions.length === 0 && (
                <p className="py-10 text-center text-xs text-[var(--cf-faint)]">
                  暂无匹配的会话记录
                </p>
              )}
            </div>
          </div>
        )}
      </WorkspaceListPanel>
    </WorkspaceSidebar>
  )
}
