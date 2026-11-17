/*
 * AI 在线会话工作台（AiChatTool）
 *
 * 融合 devNotes 极简桌面工作台与现代化 AI 研发助手 UI 设计：
 * 1. 布局架构：左侧会话检索与分类列表 (w-[268px]) + 中间主交互画布 (flex-1)；
 * 2. 全局自动知识库联动：全文档自动智能关联，无需手动逐篇添加绑定；
 * 3. 严格遵循纯 SVG Icon 设计体系，全面剔除所有 Emoji 图标；
 * 4. 极客暗色代码块：自适应语言标识、一键复制代码、一键插入到当前笔记；
 * 5. 深度思考 (CoT) 可视化：耗时统计、动态收折、思考过程与正文严密隔离；
 * 6. 极致性能保障：React.memo 消息隔离、剔除 highlightAuto 全量正则扫描、60FPS RAF 渲染节流缓冲。
 */

import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Bot,
  Bug,
  ChevronDown,
  Code2,
  Download,
  FileDown,
  FileText,
  Layers,
  Layout,
  Pencil,
  Pin,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import Tooltip from '../../ui/Tooltip'
import { useToast } from '../../ui/Toast'
import { useNotes } from '../../../context/NotesContext'
import {
  getCachedAiChannel,
  isAiChannelConfigured,
  loadAiChannel,
  subscribeAiChannel,
  type AiChannelConfig,
} from '../../../utils/aiChannel'
import {
  AI_CHAT_PRESETS,
  getPresetById,
  type AiChatPreset,
} from '../../../utils/aiChatPresets'
import {
  createNewSession,
  downloadFile,
  exportSessionAsJson,
  exportSessionAsMarkdown,
  getCachedActiveSessionId,
  getCachedChatSessions,
  loadActiveSessionId,
  flushChatSessions,
  loadChatSessions,
  saveActiveSessionId,
  saveChatSessions,
  type AiChatMessage,
  type AiChatSession,
} from '../../../utils/aiChatStorage'
import { chatWithAppTools, type AiToolCallRecord } from '../../../utils/aiAppTools'
import { openAppSettings } from '../../../utils/settingsBus'
import OutlineCapsule from '../../tools/markdown/OutlineCapsule'
import type { OutlineItem } from '../../../utils/milkdownOutline'
import { findActiveHeadingIndex, flashElement, readPercentOf } from '../../../utils/readingBookmark'
import { ChatThreadView, ComposerNotice } from './ChatThreadView'
import {
  ThinkingToggle,
  WebSearchToggle,
} from './ChatComposerExtras'
import { AppToolsPicker } from './AppToolsPicker'
import { RefNotesPicker } from './RefNotesPicker'
import { ModelPicker } from './ModelPicker'
import { useUiPrefsStore } from '../../../store/uiPrefsStore'
import type { ChatComposerApi } from './AiChatRuntimeShell'

/**
 * 单次挂载消息窗口大小。
 *
 * 切换会话时 React 必须在「一次同步提交」里卸载旧会话整棵消息 DOM、再挂载新会话
 * 整棵消息 DOM —— 这是切换瞬间主线程被堵死几百 ms 的根源。只渲染末尾一个窗口，
 * 「加载更早」按钮按此步长向上增量补载，让每次切换/进入永远是轻量提交。
 */
const MESSAGE_WINDOW_STEP = 40

/**
 * 右侧问答目录的条目：就是笔记大纲的 OutlineItem（OutlineCapsule 吃这个形状），
 * 只是「跳转目标」从文档坐标 pos 换成消息 id —— 对话里的锚点是消息，不是标题节点。
 */
type ChatOutlineItem = OutlineItem & { msgId: string }

/** 角色预设与对应的高精度 SVG 图标映射 */
function getPresetIcon(presetId: string, className = 'w-4 h-4') {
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

/**
 * 侧边栏普通会话卡片（React.memo 缓存）：
 * 切换会话时仅旧会话与新会话触发重绘，其他几十个会话完全跳过 diff。
 * 预览文本严格截取前 50 字，杜绝向 truncate 容器传递几万字导致的 DOM 布局重测卡死。
 */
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
      /*
       * 选中态用 ring（box-shadow）而不是 border：此前只有选中项才有 1px 描边，
       * 点选/取消的瞬间内容区四边各被挤 1px，标题和预览会先抖一下再落位。
       * ring 画在盒子外面，不参与布局，视觉上仍是同一圈淡描边。
       */
      className={`group relative p-2.5 rounded-xl cursor-pointer transition-all ${
        isSelected
          ? 'bg-white ring-1 ring-zinc-200/90 shadow-sm'
          : 'hover:bg-zinc-200/40'
      }`}
    >
      <div className="flex items-center justify-between">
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
            className="text-xs font-medium text-zinc-900 bg-white border border-zinc-900 rounded px-1 outline-none w-full mr-2"
          />
        ) : (
          <h4
            className={`text-xs truncate ${
              isSelected ? 'font-bold text-zinc-900' : 'font-medium text-zinc-800'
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
            className="p-0.5 text-zinc-400 hover:text-zinc-800 cursor-pointer"
            title={session.pinned ? '取消置顶' : '置顶'}
          >
            <Pin size={11} className={session.pinned ? 'fill-zinc-800' : ''} />
          </button>
          <button
            type="button"
            onClick={(e) => onToggleStar(session.id, e)}
            className="p-0.5 text-zinc-400 hover:text-amber-500 cursor-pointer"
            title={session.starred ? '取消收藏' : '收藏'}
          >
            <Star size={11} className={session.starred ? 'fill-amber-400 text-amber-500' : ''} />
          </button>
          <button
            type="button"
            onClick={(e) => onStartRename(session, e)}
            className="p-0.5 text-zinc-400 hover:text-zinc-800 cursor-pointer"
            title="重命名"
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            onClick={(e) => onDelete(session.id, e)}
            className="p-0.5 text-zinc-400 hover:text-rose-600 cursor-pointer"
            title="删除"
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>

      <p className="text-[11px] text-zinc-400 truncate mt-1">
        {previewText}
      </p>
    </div>
  )
})

/**
 * 侧边栏置顶会话卡片（React.memo 缓存）
 */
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
      // 选中态用 ring 而不是 border，避免选中切换时内容被 1px 描边挤压跳动（同 SessionItem）
      className={`group relative p-2.5 rounded-2xl flex items-center gap-2.5 cursor-pointer transition-all ${
        isSelected
          ? 'bg-white ring-1 ring-zinc-200/90 shadow-sm'
          : 'hover:bg-zinc-200/40'
      }`}
    >
      <div
        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
          isSelected
            ? 'bg-zinc-900 text-white'
            : 'bg-zinc-200/70 text-zinc-700'
        }`}
      >
        {getPresetIcon(session.presetId, 'w-4 h-4')}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-zinc-900 truncate">
            {session.title}
          </h4>
          <button
            type="button"
            onClick={(e) => onTogglePin(session.id, e)}
            className="text-zinc-400 hover:text-zinc-800 cursor-pointer"
            title="取消置顶"
          >
            <Pin size={11} className="fill-zinc-400" />
          </button>
        </div>
        <p className="text-[11px] text-zinc-500 truncate mt-0.5">
          {previewText}
        </p>
      </div>
    </div>
  )
})

export default function AiChatTool() {
  const { showToast } = useToast()
  const { insertText, activeNote, notes } = useNotes()

  // 1. AI 渠道与模型配置
  const [aiConfig, setAiConfig] = useState<AiChannelConfig>(() => getCachedAiChannel())
  useEffect(() => {
    loadAiChannel().then(setAiConfig)
    return subscribeAiChannel(setAiConfig)
  }, [])
  const isConfigured = isAiChannelConfigured(aiConfig)

  // 2. 会话列表与当前活跃会话（同步从本地缓存即刻初始化，消除初次进入页面的异步延迟与白屏闪烁）
  const [sessions, setSessions] = useState<AiChatSession[]>(() => getCachedChatSessions())
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const cachedId = getCachedActiveSessionId()
    const initialList = getCachedChatSessions()
    if (cachedId && initialList.some((s) => s.id === cachedId)) {
      return cachedId
    }
    return initialList[0]?.id || ''
  })
  const [sidebarTab, setSidebarTab] = useState<'all' | 'presets' | 'starred'>('all')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')

  // 3. 用户输入与流式响应状态
  const [inputText, setInputText] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  /*
   * isStreaming 的 ref 副本：给「一次生成期间不该重建」的回调用（消息操作栏、
   * 渲染列表）。用 state 做依赖的话，生成开始/结束各让整批历史消息重渲一次，
   * 长会话里这就是一次可感知的停顿。
   */
  const isStreamingRef = useRef(false)
  useEffect(() => {
    isStreamingRef.current = isStreaming
  }, [isStreaming])
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [streamingContent, setStreamingContent] = useState('')
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  // 正在生成的那条助手消息 id：流式期间它以「半截消息」的形式挂在消息流末尾，
  // 落库后同一个 id 换成完整消息，渲染组件不换、滚动位置不跳。
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null)

  // 4. 交互开关（深度思考、联网检索；应用工具勾选见 uiPrefsStore）
  const [enableThinking, setEnableThinking] = useState(true)
  const [enableWebSearch, setEnableWebSearch] = useState(false)
  const enabledAiAppTools = useUiPrefsStore((s) => s.enabledAiAppTools)
  /** 流式过程中已执行完的工具调用（落库前挂在半截助手消息上） */
  const [streamingToolCalls, setStreamingToolCalls] = useState<AiToolCallRecord[]>([])

  // 性能优化：历史消息只挂尾部一个窗口，更早的历史按 MESSAGE_WINDOW_STEP 增量补载。
  // 一次性全员挂载会让切换会话的同步 commit 大到把主线程堵死几百 ms。
  const [visibleMessageCount, setVisibleMessageCount] = useState(MESSAGE_WINDOW_STEP)

  // 右侧问答目录（复用笔记 OutlineCapsule 的设计）：展开开关 + 当前读到第几问 + 已读百分比
  const [isChatOutlineOpen, setIsChatOutlineOpen] = useState(false)
  const [chatOutlineActive, setChatOutlineActive] = useState(-1)
  const [chatReadPercent, setChatReadPercent] = useState(0)
  const chatOutlineRafRef = useRef(0)

  // 用 ref 侧记当前活跃会话 ID：handleSelectSession / handleDeleteSession 不再依赖
  // activeSessionId 这个 state。该依赖一变回调 identity 就变，侧栏几十个
  // SessionItem 的 React.memo 会被整批击穿重绘，是切换路径上的一笔无效开销。
  const activeSessionIdRef = useRef(activeSessionId)
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
  }, [activeSessionId])

  // 切换活跃会话时重置窗口：保证每次切换后的首次提交永远是「尾部一个窗口」。
  // （同时兜底覆盖异步恢复 activeId 等非用户点击路径的会话变更）
  useEffect(() => {
    setVisibleMessageCount(MESSAGE_WINDOW_STEP)
  }, [activeSessionId])

  /*
   * 会话落盘是 300ms 防抖的（见 saveChatSessions），窗口隐藏 / 关闭时
   * 防抖窗口内最后一句还在内存里 —— 这里补一次同步 flush。
   */
  useEffect(() => {
    const flush = () => flushChatSessions()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush()
    })
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [])

  // 5. 显式引用知识库文章状态与弹窗控制（不再全自动静默关联，改由用户按需选配）
  const [selectedRefNoteIds, setSelectedRefNoteIds] = useState<string[]>([])
  const [isRefModalOpen, setIsRefModalOpen] = useState(false)
  const [pickerSearch, setPickerSearch] = useState('')
  const refModalContainerRef = useRef<HTMLDivElement>(null!)

  // 消息滚动容器（就是 assistant-ui 的 Viewport）与流式渲染缓冲
  const chatContainerRef = useRef<HTMLDivElement>(null!)
  // 输入台的命令式句柄：快捷标签插入、发送失败回填草稿都走它
  const composerApiRef = useRef<ChatComposerApi | null>(null)
  const handleComposerReady = useCallback((api: ChatComposerApi) => {
    composerApiRef.current = api
  }, [])
  const pendingContentRef = useRef('')
  const pendingReasoningRef = useRef('')
  const rafPendingRef = useRef(false)
  const isNearBottomRef = useRef(true)

  // 点击外部或按下 ESC 键自动关闭引用弹窗
  useEffect(() => {
    if (!isRefModalOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (
        refModalContainerRef.current &&
        !refModalContainerRef.current.contains(e.target as Node)
      ) {
        setIsRefModalOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsRefModalOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isRefModalOpen])

  // 活跃未删除文档列表
  const activeNotesList = useMemo(() => {
    return notes.filter((n) => !n.deletedAt)
  }, [notes])

  // 当前已选中的引用笔记对象
  const selectedRefNotes = useMemo(() => {
    if (selectedRefNoteIds.length === 0) return []
    return activeNotesList.filter((n) => selectedRefNoteIds.includes(n.id))
  }, [activeNotesList, selectedRefNoteIds])

  // 引用选择弹窗中的筛选笔记列表（截取前 40 篇以保障海量笔记下的流畅渲染）
  const filteredPickerNotes = useMemo(() => {
    const kw = pickerSearch.trim().toLowerCase()
    if (!kw) return activeNotesList.slice(0, 40)
    return activeNotesList
      .filter((n) => {
        const titleMatch = (n.title || '').toLowerCase().includes(kw)
        const contentMatch = (n.content || '').toLowerCase().includes(kw)
        return titleMatch || contentMatch
      })
      .slice(0, 40)
  }, [activeNotesList, pickerSearch])

  // 引用笔记的选择与移除操作
  const handleToggleRefNote = useCallback((noteId: string) => {
    setSelectedRefNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId],
    )
  }, [])

  const handleClearRefNotes = useCallback(() => {
    setSelectedRefNoteIds([])
  }, [])

  // 后台与持久化存储静默同步（仅在发现差异时更新，避免无意义的二次渲染）
  useEffect(() => {
    let isMounted = true
    Promise.all([loadChatSessions(), loadActiveSessionId()]).then(([loadedSessions, savedActiveId]) => {
      if (!isMounted) return
      setSessions((prev) => {
        if (
          prev.length === loadedSessions.length &&
          prev[0]?.id === loadedSessions[0]?.id &&
          prev[0]?.updatedAt === loadedSessions[0]?.updatedAt
        ) {
          return prev
        }
        return loadedSessions
      })
      /*
       * 上次打开的会话优先于「首屏猜出来的那个」。
       *
       * 首屏同步缓存现在由 preload 预读（正常情况已经对上了，prev 就是它），
       * 但预读可能落空：老版本升级、bulk 分文件还没读完、或者上一个进程没来得及
       * flush。那种情况下 prev 会停在默认空会话上，这里用落盘的 ID 纠正过来。
       * 不做「用户已经点过别的会话」的判断 —— 这个 effect 与用户第一次点击之间
       * 差着一次异步 IPC，等它回来时用户不可能已经交互过。
       */
      if (savedActiveId && loadedSessions.some((s) => s.id === savedActiveId)) {
        setActiveSessionId((prev) =>
          loadedSessions.some((s) => s.id === prev) ? prev : savedActiveId,
        )
      }
    })
    return () => {
      isMounted = false
    }
  }, [])

  // 当前选中的会话实体
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || sessions[0] || null
  }, [sessions, activeSessionId])

  /*
   * 并发优先级拆分（切换会话流畅度的核心）：
   *
   * 侧栏高亮 / 标题 / 输入区都是轻量 UI，必须跟着 activeSessionId 同步立即提交，
   * 点哪立刻亮哪；而整份历史消息列表是重量级渲染，改走 useDeferredValue 延后一拍、
   * 由 React 并发切片渲染，期间输入框与点击始终可响应。
   *
   * 原方案把两者一起包在 startTransition 里 —— transition 会把同一次更新里
   * 「所有消费方」整体延迟提交，结果是点击高亮也要等几百条消息渲染完才出现，
   * 正是切会话「等几百 ms 才有反应」的体感来源。
   */
  const deferredActiveSessionId = useDeferredValue(activeSessionId)
  const deferredSession = useMemo(() => {
    return sessions.find((s) => s.id === deferredActiveSessionId) || activeSession
  }, [sessions, deferredActiveSessionId, activeSession])

  // 当前会话的角色预设
  const activePreset: AiChatPreset = useMemo(() => {
    return getPresetById(activeSession?.presetId || 'general')
  }, [activeSession?.presetId])

  // 持久化更新所有会话
  const updateAndSaveSessions = useCallback((updater: (prev: AiChatSession[]) => AiChatSession[]) => {
    setSessions((prev) => {
      const next = updater(prev)
      saveChatSessions(next)
      return next
    })
  }, [])

  // 切换活跃会话。轻量 UI（侧栏高亮/标题/输入区）用普通 setState 立即提交，点击即刻反馈；
  // 重量级的消息列表经 useDeferredValue 延后渲染（见 deferredSession 处注释）。
  const handleSelectSession = useCallback(
    (id: string) => {
      if (isStreaming) {
        showToast('请先等待当前 AI 回答完毕或点击停止', 'default')
        return
      }
      // ref 侧记最新值：即使快速连点，比较的也始终是最新会话 ID
      if (id === activeSessionIdRef.current) return
      activeSessionIdRef.current = id
      setActiveSessionId(id)
      setVisibleMessageCount(MESSAGE_WINDOW_STEP)
      saveActiveSessionId(id)
    },
    [isStreaming, showToast],
  )

  // 新建会话
  const handleCreateSession = useCallback((presetId = 'general') => {
    if (isStreaming) {
      showToast('正在生成中，请稍后再新建会话', 'default')
      return
    }
    const preset = getPresetById(presetId)
    const newSession = createNewSession(presetId, `${preset.name}对话`)
    updateAndSaveSessions((prev) => [newSession, ...prev])
    activeSessionIdRef.current = newSession.id
    setActiveSessionId(newSession.id)
    setVisibleMessageCount(MESSAGE_WINDOW_STEP)
    saveActiveSessionId(newSession.id)
    // 输入台随新会话重挂载，等它落位再把光标放进去
    setTimeout(() => {
      composerApiRef.current?.focus()
    }, 80)
  }, [isStreaming, updateAndSaveSessions, showToast])

  // 切换当前会话的角色预设
  const handleChangePreset = useCallback((presetId: string) => {
    if (!activeSession) return
    const preset = getPresetById(presetId)
    updateAndSaveSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
            ...s,
            presetId,
            customSystemPrompt: preset.systemPrompt,
            updatedAt: Date.now(),
          }
          : s,
      ),
    )
    showToast(`已切换角色为「${preset.name}」`, 'default')
  }, [activeSession, updateAndSaveSessions, showToast])

  // 置顶 / 取消置顶会话
  const handleTogglePin = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    updateAndSaveSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, pinned: !s.pinned } : s)),
    )
  }, [updateAndSaveSessions])

  // 收藏 / 取消收藏会话
  const handleToggleStar = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    updateAndSaveSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, starred: !s.starred } : s)),
    )
  }, [updateAndSaveSessions])

  // 重命名会话
  const handleStartRename = useCallback((session: AiChatSession, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingSessionId(session.id)
    setEditingTitle(session.title)
  }, [])

  const handleSaveRename = useCallback((sessionId: string) => {
    const trimmed = editingTitle.trim()
    if (trimmed) {
      updateAndSaveSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed, updatedAt: Date.now() } : s)),
      )
    }
    setEditingSessionId(null)
  }, [editingTitle, updateAndSaveSessions])

  const handleCancelRename = useCallback(() => {
    setEditingSessionId(null)
  }, [])

  const handleTitleChange = useCallback((val: string) => {
    setEditingTitle(val)
  }, [])

  // 删除单场会话。读取「当前会话」走 ref 而非 state 依赖，避免击穿侧栏整排 memo；
  // 切换目标会话同样走普通 setState 立即提交（消息列表由 deferred 延后渲染）。
  const handleDeleteSession = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setSessions((currentSessions) => {
      if (currentSessions.length <= 1) {
        const fresh = createNewSession('general', '日常全能问答')
        saveChatSessions([fresh])
        activeSessionIdRef.current = fresh.id
        setActiveSessionId(fresh.id)
        setVisibleMessageCount(MESSAGE_WINDOW_STEP)
        saveActiveSessionId(fresh.id)
        return [fresh]
      }
      const nextSessions = currentSessions.filter((s) => s.id !== sessionId)
      saveChatSessions(nextSessions)
      if (activeSessionIdRef.current === sessionId) {
        const nextActive = nextSessions[0].id
        activeSessionIdRef.current = nextActive
        setActiveSessionId(nextActive)
        setVisibleMessageCount(MESSAGE_WINDOW_STEP)
        saveActiveSessionId(nextActive)
      }
      return nextSessions
    })
  }, [])

  // 清空当前会话的消息记录
  const handleClearCurrentMessages = useCallback(() => {
    if (!activeSession || activeSession.messages.length === 0) return
    updateAndSaveSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? { ...s, messages: [], updatedAt: Date.now() } : s)),
    )
    showToast('已清空当前会话的上下文记录', 'default')
  }, [activeSession, updateAndSaveSessions, showToast])

  // 滚动到底部（延迟一帧等浏览器布局完成，杜绝强制同步布局测量 Forced Synchronous Layout）
  const scrollToBottom = useCallback((_smooth = false) => {
    requestAnimationFrame(() => {
      if (chatContainerRef.current) {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
      }
    })
  }, [])

  // 依赖 deferredActiveSessionId：等延后的新会话消息列表真正提交后再滚到底，
  // 否则会在还挂着旧列表时提前滚动，新列表提交后位置又归零。
  useEffect(() => {
    scrollToBottom(false)
    isNearBottomRef.current = true
  }, [deferredActiveSessionId, scrollToBottom])

  /*
   * 插入到当前 Markdown 笔记。
   *
   * 笔记标题走 ref 读：原来把它列在依赖里，笔记标题一变（或切文档）这个回调
   * 就换 identity，进而让整批历史消息的 memo 全部失效重渲。提示文案里的标题
   * 不需要「实时准确到字」，用最新值即可。
   */
  const activeNoteTitleRef = useRef(activeNote?.title)
  useEffect(() => {
    activeNoteTitleRef.current = activeNote?.title
  }, [activeNote?.title])

  const handleInsertToNote = useCallback(
    (content: string) => {
      if (!insertText) {
        showToast('当前没有打开可用的 Markdown 编辑器', 'error')
        return
      }
      insertText(`\n\n> **AI 会话引用**：\n\n${content}\n\n`)
      showToast(`已插入到笔记「${activeNoteTitleRef.current || '当前文档'}」`, 'default')
    },
    [insertText, showToast],
  )

  // 发送消息
  const handleSendMessage = useCallback(
    async (textToSend?: string) => {
      const content = (textToSend ?? inputText).trim()
      if (!content || isStreaming) return

      if (!isConfigured) {
        showToast('请先配置 AI 渠道（Base URL 及 API Key）', 'error')
        return
      }

      if (!activeSession) return

      setInputText('')
      // 1. 构建显式引用的文档上下文与用户消息的小药丸标签
      const contextPills: { icon?: string; label: string }[] = []
      let refContext = ''

      if (selectedRefNotes.length > 0) {
        selectedRefNotes.forEach((n, idx) => {
          contextPills.push({ label: `《${n.title || '未命名文档'}》` })
          refContext += `\n【参考引用文档 ${idx + 1}：《${n.title || '未命名文档'}》】:\n${(n.content || '').slice(0, 4000)}\n`
        })
      }

      // 发送后清空本次已选引用（避免后续提问无意识带上旧文章上下文）
      setSelectedRefNoteIds([])

      // 2. 构建 User 消息
      const userMsg: AiChatMessage = {
        id: `msg_${Date.now()}_u`,
        role: 'user',
        content,
        createdAt: Date.now(),
        contextPills: contextPills.length > 0 ? contextPills : undefined,
      }

      // 自动更新会话标题（若仍是默认标题则提取前 18 个字符）
      const isDefaultTitle =
        activeSession.title === '新对话' ||
        activeSession.title.endsWith('对话') ||
        activeSession.messages.length === 0
      const nextTitle = isDefaultTitle
        ? content.slice(0, 18).replace(/\n/g, ' ')
        : activeSession.title

      const nextMessages = [...activeSession.messages, userMsg]

      updateAndSaveSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                title: nextTitle,
                messages: nextMessages,
                updatedAt: Date.now(),
              }
            : s,
        ),
      )

      // 3. 准备流式请求
      setIsStreaming(true)
      setStreamingReasoning('')
      setStreamingContent('')
      setStreamingToolCalls([])
      setFirstTokenMs(null)

      const currentAssistantMsgId = `msg_${Date.now()}_a`
      setStreamingMessageId(currentAssistantMsgId)

      const abortController = new AbortController()
      abortControllerRef.current = abortController

      let fullSystemPrompt = activeSession.customSystemPrompt || activePreset.systemPrompt
      if (refContext) {
        fullSystemPrompt += `\n\n【用户指定的知识库参考文档】：\n${refContext}\n请务必优先基于用户引用的上述文档内容进行精准分析、回答与代码生成。`
      }

      if (enableThinking) {
        fullSystemPrompt +=
          '\n\n【推理指令】：请充分利用深层逻辑思考（Reasoning），分步骤严密分析用户的问题与代码，再输出最终严谨结论。'
      }

      const requestMessages = [
        { role: 'system' as const, content: fullSystemPrompt },
        ...nextMessages.slice(-12).map((m) => ({
          role: m.role as 'user' | 'assistant' | 'system',
          content: m.content,
        })),
      ]

      const startedTime = Date.now()

      try {
        const result = await chatWithAppTools({
          messages: requestMessages,
          config: aiConfig,
          temperature: activeSession.temperature ?? 0.7,
          signal: abortController.signal,
          enabledToolNames: enabledAiAppTools,
          onToolRecord: (records) => {
            setStreamingToolCalls(records)
            if (isNearBottomRef.current && chatContainerRef.current) {
              chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
            }
          },
          onDelta: (_delta, full) => {
            pendingContentRef.current = full
            if (!rafPendingRef.current) {
              rafPendingRef.current = true
              requestAnimationFrame(() => {
                setStreamingContent(pendingContentRef.current)
                rafPendingRef.current = false
                if (isNearBottomRef.current && chatContainerRef.current) {
                  chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
                }
              })
            }
          },
          onReasoningDelta: (_delta, full) => {
            pendingReasoningRef.current = full
            if (!rafPendingRef.current) {
              rafPendingRef.current = true
              requestAnimationFrame(() => {
                setStreamingReasoning(pendingReasoningRef.current)
                rafPendingRef.current = false
                if (isNearBottomRef.current && chatContainerRef.current) {
                  chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
                }
              })
            }
          },
          onFirstToken: (ms) => {
            setFirstTokenMs(ms)
          },
        })

        if (result.toolsDegraded) {
          showToast('当前模型不支持工具调用，已降级为普通对话', 'default')
        }

        const aborted =
          abortController.signal.aborted || result.error === '对话已中止'
        const content =
          result.text ||
          result.reasoning ||
          (!aborted && result.error ? `请求失败：${result.error}` : '')

        /*
         * 用户点停止且尚无任何正文/工具结果时，不落空助手气泡；
         * 有半截内容则照常保存，方便接着看。
         */
        if (content || result.toolCalls.length) {
          const assistantMsg: AiChatMessage = {
            id: currentAssistantMsgId,
            role: 'assistant',
            content,
            reasoningContent: result.reasoning || undefined,
            toolCalls: result.toolCalls.length ? result.toolCalls : undefined,
            createdAt: Date.now(),
            model: aiConfig.model,
            elapsedMs: result.elapsedMs || Date.now() - startedTime,
            firstTokenMs: firstTokenMs || undefined,
          }

          updateAndSaveSessions((prev) =>
            prev.map((s) =>
              s.id === activeSession.id
                ? {
                    ...s,
                    messages: [...s.messages, assistantMsg],
                    updatedAt: Date.now(),
                  }
                : s,
            ),
          )
        }
      } catch (err: any) {
        showToast(err?.message || '生成失败', 'error')
        // 文本和引用都还回去：失败往往是因为网络 / 配置，让用户改完直接重发
        composerApiRef.current?.setText(content)
        setSelectedRefNoteIds(selectedRefNotes.map((n) => n.id))
      } finally {
        setIsStreaming(false)
        setStreamingMessageId(null)
        setStreamingReasoning('')
        setStreamingContent('')
        setStreamingToolCalls([])
        pendingContentRef.current = ''
        pendingReasoningRef.current = ''
        rafPendingRef.current = false
        abortControllerRef.current = null
        if (isNearBottomRef.current && chatContainerRef.current) {
          chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight
        }
      }
    },
    [
      inputText,
      isStreaming,
      isConfigured,
      activeSession,
      selectedRefNotes,
      updateAndSaveSessions,
      activePreset.systemPrompt,
      enableThinking,
      enabledAiAppTools,
      aiConfig,
      firstTokenMs,
      showToast,
    ],
  )

  // 停止生成：先 abort 网络/工具循环，再立刻退出 running，按钮马上切回发送
  const handleStopGeneration = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    setIsStreaming(false)
    setStreamingMessageId(null)
    setStreamingReasoning('')
    setStreamingContent('')
    setStreamingToolCalls([])
    pendingContentRef.current = ''
    pendingReasoningRef.current = ''
    rafPendingRef.current = false
  }, [])

  // 重新生成：从某条助手回复开始重来（目标既可能是消息 id，也可能是它的 parentId）
  const handleRegenerate = useCallback(
    (targetMsgId: string) => {
      if (isStreamingRef.current || !activeSession) return
      const msgIndex = activeSession.messages.findIndex((m) => m.id === targetMsgId)
      if (msgIndex === -1) return

      let userPrompt = ''
      for (let i = msgIndex; i >= 0; i--) {
        if (activeSession.messages[i].role === 'user') {
          userPrompt = activeSession.messages[i].content
          break
        }
      }

      if (!userPrompt) return

      const trimmedMessages = activeSession.messages.slice(0, msgIndex)
      updateAndSaveSessions((prev) =>
        prev.map((s) => (s.id === activeSession.id ? { ...s, messages: trimmedMessages } : s)),
      )

      handleSendMessage(userPrompt)
    },
    // isStreaming 用 ref 读，不再作为依赖：否则生成开始/结束都会重建这个回调
    [activeSession, updateAndSaveSessions, handleSendMessage],
  )

  /*
   * assistant-ui 的 reload 回调给的是「被重生成那条助手消息的 parentId」，
   * 即它前面那条用户消息的 id。这里往上找到紧随其后的助手回复再转给 handleRegenerate，
   * 保证 trim 的落点和消息上那颗「重新生成」按钮完全一致。
   */
  const handleReloadByParentId = useCallback(
    (parentId: string | null) => {
      if (!parentId || !activeSession) return
      const parentIndex = activeSession.messages.findIndex((m) => m.id === parentId)
      if (parentIndex === -1) return
      const reply = activeSession.messages[parentIndex + 1]
      if (reply?.role === 'assistant') {
        handleRegenerate(reply.id)
      } else {
        // 还没有回复（上次请求失败）：直接拿 parent 里的正文重发
        handleRegenerate(parentId)
      }
    },
    [activeSession, handleRegenerate],
  )

  // 编辑用户消息：截掉该提问及其之后的所有消息，再用新文本重发
  const handleEditUserMessage = useCallback(
    (userMessageId: string, content: string) => {
      if (isStreamingRef.current || !activeSession) return
      const index = activeSession.messages.findIndex((m) => m.id === userMessageId)
      if (index === -1) return
      const trimmedMessages = activeSession.messages.slice(0, index)
      updateAndSaveSessions((prev) =>
        prev.map((s) => (s.id === activeSession.id ? { ...s, messages: trimmedMessages } : s)),
      )
      handleSendMessage(content)
    },
    [activeSession, updateAndSaveSessions, handleSendMessage],
  )

  // 删除单条消息
  const handleDeleteMessage = useCallback(
    (msgId: string) => {
      if (isStreamingRef.current || !activeSessionId) return
      updateAndSaveSessions((prev) =>
        prev.map((s) =>
          s.id === activeSessionId
            ? {
                ...s,
                messages: s.messages.filter((m) => m.id !== msgId),
              }
            : s,
        ),
      )
    },
    [activeSessionId, updateAndSaveSessions],
  )

  /*
   * 从任意消息定位「本轮用户提问」的下标与正文。
   * 点在用户气泡上就用它自己；点在助手回复上就往前找最近一条 user。
   * 找不到就返回 null，上层按钮直接吃掉。
   */
  const findTurnUser = useCallback(
    (messageId: string): { index: number; content: string } | null => {
      if (!activeSession) return null
      const index = activeSession.messages.findIndex((m) => m.id === messageId)
      if (index === -1) return null
      for (let i = index; i >= 0; i--) {
        const msg = activeSession.messages[i]
        if (msg.role === 'user') return { index: i, content: msg.content }
      }
      return null
    },
    [activeSession],
  )

  /** 回撤：砍掉本轮提问及之后全部内容，提问塞回输入框（不自动重发） */
  const handleUndoTurn = useCallback(
    (messageId: string) => {
      if (isStreamingRef.current || !activeSession) {
        showToast('请先等待当前回答结束', 'default')
        return
      }
      const turn = findTurnUser(messageId)
      if (!turn) return
      const trimmed = activeSession.messages.slice(0, turn.index)
      updateAndSaveSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? { ...s, messages: trimmed, updatedAt: Date.now() }
            : s,
        ),
      )
      composerApiRef.current?.setText(turn.content)
      setTimeout(() => composerApiRef.current?.focus(), 40)
      showToast('已回撤本轮问答', 'default')
    },
    [activeSession, findTurnUser, updateAndSaveSessions, showToast],
  )

  /**
   * 重新编辑：与回撤一样截断并回填输入框。
   * 单独留一个入口是为了动作栏文案语义清楚（「改完再发」），行为保持一致。
   */
  const handleReeditPrompt = useCallback(
    (messageId: string) => {
      if (isStreamingRef.current || !activeSession) {
        showToast('请先等待当前回答结束', 'default')
        return
      }
      const turn = findTurnUser(messageId)
      if (!turn) return
      const trimmed = activeSession.messages.slice(0, turn.index)
      updateAndSaveSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? { ...s, messages: trimmed, updatedAt: Date.now() }
            : s,
        ),
      )
      composerApiRef.current?.setText(turn.content)
      setTimeout(() => composerApiRef.current?.focus(), 40)
    },
    [activeSession, findTurnUser, updateAndSaveSessions, showToast],
  )

  /** 从此消息开新会话：复制到该消息为止的上下文，切过去继续聊 */
  const handleForkFromMessage = useCallback(
    (messageId: string) => {
      if (isStreamingRef.current || !activeSession) {
        showToast('请先等待当前回答结束', 'default')
        return
      }
      const index = activeSession.messages.findIndex((m) => m.id === messageId)
      if (index === -1) return

      // 点在用户提问上时，若紧跟着助手回复，一并带上，新会话才是「完整到这一轮」
      let end = index + 1
      if (
        activeSession.messages[index]?.role === 'user' &&
        activeSession.messages[index + 1]?.role === 'assistant'
      ) {
        end = index + 2
      }

      const now = Date.now()
      const sliced = activeSession.messages.slice(0, end).map((m) => ({
        ...m,
        id: `msg_${now}_${Math.random().toString(36).slice(2, 8)}_${m.role === 'user' ? 'u' : 'a'}`,
        images: m.images ? m.images.map((img) => ({ ...img })) : undefined,
        contextPills: m.contextPills ? m.contextPills.map((p) => ({ ...p })) : undefined,
      }))
      const seedTitle =
        sliced.find((m) => m.role === 'user')?.content.slice(0, 18).replace(/\n/g, ' ') ||
        `${activeSession.title || '智聊'} · 分支`

      const forked: AiChatSession = {
        ...createNewSession(activeSession.presetId, seedTitle),
        messages: sliced,
        customSystemPrompt: activeSession.customSystemPrompt,
        temperature: activeSession.temperature,
        historyLimit: activeSession.historyLimit,
        attachedNoteIds: activeSession.attachedNoteIds
          ? [...activeSession.attachedNoteIds]
          : undefined,
        updatedAt: now,
      }

      updateAndSaveSessions((prev) => [forked, ...prev])
      activeSessionIdRef.current = forked.id
      setActiveSessionId(forked.id)
      setVisibleMessageCount(MESSAGE_WINDOW_STEP)
      saveActiveSessionId(forked.id)
      showToast('已从此消息创建新会话', 'default')
    },
    [activeSession, updateAndSaveSessions, showToast],
  )

  // 导出整场会话
  const handleExportMarkdown = useCallback(() => {
    if (!activeSession) return
    const md = exportSessionAsMarkdown(activeSession)
    downloadFile(md, `${activeSession.title || '智聊'}.md`, 'text/markdown;charset=utf-8')
    showToast('已导出 Markdown 文档', 'default')
  }, [activeSession, showToast])

  const handleExportJson = useCallback(() => {
    if (!activeSession) return
    const json = exportSessionAsJson(activeSession)
    downloadFile(json, `${activeSession.title || '智聊'}.json`, 'application/json;charset=utf-8')
    showToast('已导出 JSON 结构化数据', 'default')
  }, [activeSession, showToast])

  // 目录与滚动同步：命中判定与已读进度直接复用笔记那套工具
  // （findActiveHeadingIndex 的 140px 参考线 / readPercentOf），两个场景高亮口径一致
  const syncChatOutline = useCallback(() => {
    const el = chatContainerRef.current
    if (!el) return
    setChatReadPercent(readPercentOf(el))
    setChatOutlineActive(
      findActiveHeadingIndex(el, Array.from(el.querySelectorAll<HTMLElement>('[data-chat-user-id]'))),
    )
  }, [])

  // 滚动是高频事件，rAF 合帧：一帧最多量一次布局
  const scheduleChatOutlineSync = useCallback(() => {
    if (chatOutlineRafRef.current) return
    chatOutlineRafRef.current = requestAnimationFrame(() => {
      chatOutlineRafRef.current = 0
      syncChatOutline()
    })
  }, [syncChatOutline])

  // 视口在空会话和有消息之间会重新挂载，直接绑定滚动事件才能始终同步目录。
  const handleChatScroll = useCallback((el: HTMLDivElement) => {
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    isNearBottomRef.current = nearBottom
    scheduleChatOutlineSync()
  }, [scheduleChatOutlineSync])

  // 尾部窗口之外被隐藏的更早消息条数（供顶部「加载更早」按钮展示）
  const earlierHiddenCount = deferredSession
    ? Math.max(0, deferredSession.messages.length - visibleMessageCount)
    : 0

  // 增量补载更早的历史消息。新内容全部插在滚动容器顶部，直接放开会让视口内容
  // 整体「跳走」；挂载前记下 scrollHeight，提交后的下一帧把总增量补回 scrollTop。
  const handleLoadEarlier = useCallback(() => {
    const prevHeight = chatContainerRef.current?.scrollHeight ?? 0
    setVisibleMessageCount((prev) => prev + MESSAGE_WINDOW_STEP)
    requestAnimationFrame(() => {
      const el = chatContainerRef.current
      if (el && el.scrollHeight > prevHeight) {
        el.scrollTop = el.scrollTop + (el.scrollHeight - prevHeight)
      }
    })
  }, [])

  /*
   * 交给 assistant-ui 的落库消息：只挂 MESSAGE_WINDOW_STEP 尾部窗口。
   * 渲染源用 deferredSession（延后一拍），用户在侧栏连续点选时不会阻塞在渲染上。
   */
  const windowMessages = useMemo(
    () => (deferredSession ? deferredSession.messages.slice(-visibleMessageCount) : []),
    [deferredSession, visibleMessageCount],
  )

  /*
   * 流式中的半截回复。
   *
   * 它是 runtime 里的一条真实消息（status running），正文 / 思考过程跟着 SSE 增量走；
   * 落库后同一个 id 换成完整消息，流式与历史共用同一套 Markdown 渲染。
   * useMemo 稳住对象身份，避免每一帧输入框重渲都让 runtime 重算这张表。
   */
  const streamingMessage = useMemo<AiChatMessage | null>(() => {
    if (!isStreaming || !streamingMessageId) return null
    return {
      id: streamingMessageId,
      role: 'assistant',
      content: streamingContent,
      reasoningContent: streamingReasoning || undefined,
      toolCalls: streamingToolCalls.length ? streamingToolCalls : undefined,
      createdAt: Date.now(),
      model: aiConfig.model,
    }
  }, [
    isStreaming,
    streamingMessageId,
    streamingContent,
    streamingReasoning,
    streamingToolCalls,
    aiConfig.model,
  ])

  /*
   * 右侧问答目录的条目：以「我的提问」当章节——一问一答的对话里，用户消息天生就是脉络，
   * 这和笔记目录拿标题当节点是同一个思路（目录设计直接复用笔记的 OutlineCapsule）。
   * 只收当前挂载窗口里的消息：更早的历史还没渲染出 DOM，点了无处可落；
   * 「加载更早」把窗口撑大后，目录会随之补上前面几条。
   * 提问只截前 80 字：行内有 truncate 兜底，这里限制的是 Tooltip 的长度。
   */
  const chatOutlineItems = useMemo<ChatOutlineItem[]>(() => {
    if (!deferredSession) return []
    return deferredSession.messages.slice(-visibleMessageCount).reduce<ChatOutlineItem[]>((acc, msg) => {
      if (msg.role !== 'user') return acc
      const text = msg.content.replace(/\s+/g, ' ').trim()
      acc.push({
        // pos 在笔记目录里是文档坐标，这里只是拿来生成唯一的 key（第几个提问）
        text: text.slice(0, 80) || '（空提问）',
        level: 1,
        pos: acc.length,
        msgId: msg.id,
      })
      return acc
    }, [])
  }, [deferredSession, visibleMessageCount])

  // 点目录跳到对应那一条提问——与笔记同一套落点反馈：smooth 滚动 + fe-outline-flash 闪烁
  const handleChatOutlinePick = useCallback(
    (index: number) => {
      const target = chatOutlineItems[index]
      if (!target) return
      const el = chatContainerRef.current?.querySelector<HTMLElement>(
        `[data-chat-user-id="${target.msgId}"]`,
      )
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      flashElement(el)
    },
    [chatOutlineItems],
  )

  // 目录卡片与迷你胶囊上的「置顶」
  const handleChatOutlineScrollTop = useCallback(() => {
    chatContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  /*
   * 切会话 / 窗口补载 / 新消息落库后都要重算一次，否则高亮会停在旧会话遗留的下标上
   * （依赖里没有 deferredSession 本身：会话只要内容一动 chatOutlineItems 就换了新数组，
   * 跟着触发即可）。rAF 兜一帧，等这一轮 DOM 提交完再量——和 scrollToBottom 等布局是同一个原因。
   */
  useEffect(() => {
    scheduleChatOutlineSync()
    return () => {
      if (chatOutlineRafRef.current) {
        cancelAnimationFrame(chatOutlineRafRef.current)
        chatOutlineRafRef.current = 0
      }
    }
  }, [scheduleChatOutlineSync, chatOutlineItems, deferredActiveSessionId])

  // 过滤后的会话列表（置顶/普通已经在这里分好，避免在渲染体里再 filter 两遍）
  const filteredSessions = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase()
    let list = sessions
    if (sidebarTab === 'starred') {
      list = list.filter((s) => s.starred)
    }
    if (kw) list = list.filter((s) => s.title.toLowerCase().includes(kw))
    return list
  }, [sessions, searchKeyword, sidebarTab])

  // 置顶会话与普通会话拆分
  const pinnedSessions = useMemo(() => {
    return filteredSessions.filter((s) => s.pinned)
  }, [filteredSessions])

  const recentSessions = useMemo(() => {
    return filteredSessions.filter((s) => !s.pinned)
  }, [filteredSessions])

  const isEmptySession = !activeSession || (activeSession.messages.length === 0 && !isStreaming)

  return (
    <div className="flex h-full w-full overflow-hidden bg-white select-none">
      {/* ================= 1. 左侧栏：AI 会话列表与置顶助手 (w-[268px]) ================= */}
      <section className="w-[268px] bg-zinc-50/70 border-r border-zinc-200/70 flex flex-col shrink-0">
        {/* 顶部搜索 + 新建会话按钮 */}
        <div className="p-3 flex items-center gap-2">
          <div className="flex-1 bg-zinc-200/60 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-xs text-zinc-500">
            <Search size={13} className="text-zinc-400 shrink-0" />
            <input
              type="text"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="搜索会话..."
              className="bg-transparent outline-none w-full text-zinc-800 placeholder-zinc-400 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => handleCreateSession(activePreset.id)}
            className="bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium px-3 py-1.5 rounded-xl shadow-sm flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
          >
            <Plus size={13} />
            <span>新对话</span>
          </button>
        </div>

        {/* 分类胶囊切换 */}
        <div className="px-3 pb-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSidebarTab('all')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${sidebarTab === 'all'
              ? 'bg-zinc-900 text-white'
              : 'text-zinc-500 hover:bg-zinc-200/60'
              }`}
          >
            全部会话
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('presets')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${sidebarTab === 'presets'
              ? 'bg-zinc-900 text-white'
              : 'text-zinc-500 hover:bg-zinc-200/60'
              }`}
          >
            预设助手 ({AI_CHAT_PRESETS.length})
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('starred')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${sidebarTab === 'starred'
              ? 'bg-zinc-900 text-white'
              : 'text-zinc-500 hover:bg-zinc-200/60'
              }`}
          >
            收藏
          </button>
        </div>

        {/* 会话列表滚动区 */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-2.5 py-1 space-y-4">
          {sidebarTab === 'presets' ? (
            /* 预设专家助手卡片列表（纯 SVG 图标展示） */
            <div className="space-y-1.5">
              <div className="px-2 pb-1 text-[11px] font-medium text-zinc-400">
                点击切换当前角色或开启专属对话
              </div>
              {AI_CHAT_PRESETS.map((preset) => {
                const isCurrent = activePreset.id === preset.id
                return (
                  <div
                    key={preset.id}
                    onClick={() => {
                      handleChangePreset(preset.id)
                    }}
                    // 选中态用 ring 而不是 border，避免选中切换时内容被 1px 描边挤压跳动（同 SessionItem）
                    className={`p-2.5 rounded-2xl flex items-center gap-2.5 cursor-pointer transition-all ${isCurrent
                      ? 'bg-white ring-1 ring-zinc-200/90 shadow-sm'
                      : 'hover:bg-zinc-200/40'
                      }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${isCurrent
                        ? 'bg-zinc-900 text-white'
                        : 'bg-zinc-200/70 text-zinc-700'
                        }`}
                    >
                      {getPresetIcon(preset.id, 'w-4 h-4')}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-zinc-900 truncate">
                          {preset.name}
                        </h4>
                        <span className="text-[10px] text-zinc-400 shrink-0">
                          {preset.roleTitle.slice(0, 6)}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                        {preset.description}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            /* 会话模式：置顶工作流 + 最近会话 */
            <>
              {/* 分组 1：置顶工作流 (PINNED) */}
              {pinnedSessions.length > 0 && (
                <div>
                  <div className="px-2 pb-1.5 text-[11px] font-medium text-zinc-400 flex items-center justify-between">
                    <span>置顶工作流</span>
                    <span className="text-[10px]">PINNED</span>
                  </div>
                  <div className="space-y-1.5">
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
                </div>
              )}

              {/* 分组 2：所有对话列表 */}
              <div>
                <div className="px-2 pb-1.5 text-[11px] font-medium text-zinc-400 flex items-center justify-between">
                  <span>最近会话</span>
                  <span className="text-[10px]">{filteredSessions.length} 条</span>
                </div>
                <div className="space-y-1">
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
                      onTitleChange={handleTitleChange}
                    />
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 底部信息条 */}
        <div className="p-3 border-t border-zinc-200/70 flex items-center justify-between text-[11px] text-zinc-400">
          <span>共 {sessions.length} 场对话</span>
          <button
            type="button"
            onClick={handleClearCurrentMessages}
            className="hover:text-rose-600 transition-colors cursor-pointer"
          >
            清空当前会话
          </button>
        </div>
      </section>

      {/* ================= 2. 核心主区：AI 会话交互区 (flex-1 满宽) ================= */}
      <main className="flex-1 flex flex-col bg-white overflow-hidden relative min-w-0">

        {/*
         * 除空白新对话外都挂 40px 细顶栏（与其它工具页同一口径）：
         * 标题 + 模型胶囊 + 导出 / 清空。模型胶囊本身仍是「点开设置」的入口，
         * 真正的选模型在输入台的文字微按钮里。
         */}
        {!isEmptySession && (
          <div className="h-10 border-b border-zinc-100 px-4 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <h2 className="text-[13px] font-semibold text-zinc-900 truncate max-w-[280px]">
                {activeSession?.title || '未命名对话'}
              </h2>

              <Tooltip placement="bottom" content="点击打开渠道与模型设置">
                <button
                  type="button"
                  onClick={() => openAppSettings('general')}
                  className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] text-zinc-500 cursor-pointer transition-colors hover:bg-zinc-100 hover:text-zinc-800"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0b4757]" />
                  <span className="truncate max-w-[160px] font-mono">
                    {aiConfig.model || '未选择模型'}
                  </span>
                  <ChevronDown size={11} className="text-zinc-400" />
                </button>
              </Tooltip>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleExportMarkdown}
                className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-800"
                title="导出为 Markdown 文档"
              >
                <FileDown size={12} />
                <span>导出 MD</span>
              </button>

              <button
                type="button"
                onClick={handleExportJson}
                className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-800"
                title="导出为 JSON 结构化数据"
              >
                <Download size={12} />
                <span>JSON</span>
              </button>

              <button
                type="button"
                onClick={handleClearCurrentMessages}
                className="cursor-pointer rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
                title="清空当前上下文"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        )}

        {/* 消息流 + 输入台：滚动、自动贴底、Enter 发送全交给 assistant-ui 的 Thread */}
        <div className="relative flex-1 min-h-0 flex">
          <ChatThreadView
            className="flex-1 min-w-0"
            viewportRef={chatContainerRef}
            onViewportScroll={handleChatScroll}
            messages={windowMessages}
            streamingMessage={streamingMessage}
            hasEarlier={earlierHiddenCount > 0}
            onLoadEarlier={handleLoadEarlier}
            onSend={(text) => handleSendMessage(text)}
            onCancel={handleStopGeneration}
            onReload={handleReloadByParentId}
            onEditMessage={handleEditUserMessage}
            onDeleteMessage={handleDeleteMessage}
            onUndoTurn={handleUndoTurn}
            onReeditPrompt={handleReeditPrompt}
            onForkFromMessage={handleForkFromMessage}
            onInsertCode={(code) => handleInsertToNote(`\`\`\`\n${code}\n\`\`\`\n`)}
            onComposerReady={handleComposerReady}
            emptyState={
              isEmptySession ? (
                <div className="flex h-full flex-col items-center justify-center px-6 pb-8 text-center">
                  <div className="flex size-10 items-center justify-center rounded-full border border-zinc-200/80 text-zinc-400">
                    <Sparkles size={16} />
                  </div>
                  <h3 className="mt-4 text-[15px] font-medium text-zinc-700">
                    {activePreset.name}
                  </h3>
                  <p className="mt-1.5 max-w-md text-[12.5px] leading-6 text-zinc-400">
                    {activePreset.description}
                  </p>
                  {activePreset.starterPrompts.length > 0 ? (
                    <div className="mt-5 flex max-w-lg flex-wrap justify-center gap-2">
                      {activePreset.starterPrompts.slice(0, 4).map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => {
                            composerApiRef.current?.setText(prompt)
                            composerApiRef.current?.focus()
                          }}
                          className="cursor-pointer rounded-full border border-zinc-200/80 px-3 py-1.5 text-[12px] text-zinc-500 transition-colors hover:border-zinc-300 hover:bg-white hover:text-zinc-800"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null
            }
            placeholder={
              selectedRefNotes.length > 0
                ? `输入问题，将参考已引用的 ${selectedRefNotes.length} 篇文档进行专业解答…`
                : undefined
            }
            topNotice={
              !isConfigured ? (
                <ComposerNotice>
                  尚未配置 AI 渠道，请先在
                  <button
                    type="button"
                    onClick={() => openAppSettings('general')}
                    className="cursor-pointer font-medium text-amber-700 underline underline-offset-2 hover:text-amber-900"
                  >
                    设置
                  </button>
                  里填写 Base URL 与 API Key。
                </ComposerNotice>
              ) : null
            }
            composerTools={
              <>
                <ModelPicker />
                <RefNotesPicker
                  activeNote={activeNote ?? null}
                  candidates={filteredPickerNotes}
                  selectedIds={selectedRefNoteIds}
                  search={pickerSearch}
                  open={isRefModalOpen}
                  containerRef={refModalContainerRef}
                  onToggleOpen={() => setIsRefModalOpen((v) => !v)}
                  onSearchChange={setPickerSearch}
                  onToggle={handleToggleRefNote}
                  onClear={handleClearRefNotes}
                  onClose={() => setIsRefModalOpen(false)}
                />
                <ThinkingToggle
                  active={enableThinking}
                  onClick={() => setEnableThinking((v) => !v)}
                />
                <AppToolsPicker />
                <WebSearchToggle
                  active={enableWebSearch}
                  onClick={() => {
                    setEnableWebSearch((v) => !v)
                    showToast(
                      enableWebSearch ? '已关闭联网检索' : '已开启联网检索',
                      'default',
                    )
                  }}
                />
              </>
            }
          />

          {/* 右侧悬浮问答目录：仅在有提问内容时显示 */}
          {chatOutlineItems.length > 0 && (
            <OutlineCapsule
              items={chatOutlineItems}
              activeIndex={chatOutlineActive}
              readPercent={chatReadPercent}
              expanded={isChatOutlineOpen}
              onExpandedChange={setIsChatOutlineOpen}
              onPick={handleChatOutlinePick}
              onScrollTop={handleChatOutlineScrollTop}
            />
          )}
        </div>
      </main>
    </div>
  )
}
