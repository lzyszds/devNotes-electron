import { platform } from '../../../platform'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react'
import {
  Archive,
  ArchiveRestore,
  BookmarkPlus,
  BookmarkMinus,
  Copy,
  Download,
  FileText,
  FolderClosed,
  FolderOpen,
  Inbox,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react'
import { useNotes } from '../../../context/NotesContext'
import { useToast } from '../../ui/Toast'
import { useContextMenu } from '../../ui/ContextMenu'
import { confirmAction } from '../../ui/ConfirmDialog'
import {
  WorkspaceSidebar,
  WorkspaceTreePanel,
  WorkspaceListPanel,
  WorkspaceSearchInput,
  WorkspaceNewButton,
} from '../../layout/WorkspaceSidebar'
import type { NoteItem } from '../../../utils/notesStore'

/** 侧栏时间戳：今天给时分，昨天给「昨天」，今年给月日，更早给年月日 */
function formatNoteTime(timestamp: number | string): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (isToday) {
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  if (isYesterday) return '昨天'

  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

/** 列表第二行的轻量摘要：剥掉 Markdown 标记只留正文 */
function getNotePreviewSnippet(content: string): string {
  if (!content) return '暂无内容'
  const clean = content
    .replace(/^[#>-]+\s+/gm, '')
    .replace(/[*_`~]/g, '')
    .trim()
  return clean.slice(0, 50) || '暂无内容'
}

/** 摘要全局缓存，避免每次切换笔记时对所有几十篇笔记全文重复执行密集正则 */
const snippetCache = new Map<string, string>()
function getCachedNoteSnippet(id: string, content: string, updatedAt?: number): string {
  const key = `${id}:${updatedAt || 0}`
  const cached = snippetCache.get(key)
  if (cached !== undefined) return cached
  const res = getNotePreviewSnippet(content)
  if (snippetCache.size > 500) snippetCache.clear()
  snippetCache.set(key, res)
  return res
}

interface NoteCardItemProps {
  note: NoteItem
  isActive: boolean
  inTrash: boolean
  isDragging: boolean
  isRenaming: boolean
  renameDraft: string
  renameInputRef: React.RefObject<HTMLInputElement | null>
  onSelect: (id: string) => void
  onContextMenu: (e: ReactMouseEvent, note: NoteItem) => void
  onDragStart: (e: ReactDragEvent, note: NoteItem) => void
  onDragEnd: () => void
  onStartRename: (id: string, title: string) => void
  onRenameChange: (val: string) => void
  onRenameCommit: () => void
  onRenameCancel: () => void
}

/** 独立 Memo 卡片组件：切笔记时仅旧活跃卡片和新活跃卡片重绘，其余数十个卡片零 diff 零计算 */
const NoteCardItem = memo(function NoteCardItem({
  note,
  isActive,
  inTrash,
  isDragging,
  isRenaming,
  renameDraft,
  renameInputRef,
  onSelect,
  onContextMenu,
  onDragStart,
  onDragEnd,
  onStartRename,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
}: NoteCardItemProps) {
  const snippet = getCachedNoteSnippet(note.id, note.content, note.updatedAt)
  const timeStr = formatNoteTime(inTrash ? note.deletedAt || note.updatedAt : note.updatedAt)

  return (
    <div
      draggable={!inTrash}
      onDragStart={(e) => onDragStart(e, note)}
      onDragEnd={onDragEnd}
      onClick={() => (inTrash ? undefined : onSelect(note.id))}
      onContextMenu={(e) => onContextMenu(e, note)}
      className={`group relative px-2.5 py-2 rounded-[10px] transition-all ${
        inTrash ? 'cursor-default' : 'cursor-pointer'
      } ${isDragging ? 'opacity-30' : ''} ${
        isActive
          ? 'bg-white shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.7)]'
          : 'bg-transparent hover:bg-white/60 text-[var(--cf-ink)]'
      }`}
    >
      {/* 第一行：标题 + 右侧时间/星标 */}
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <div className="min-w-0 flex-1">
          {isRenaming ? (
            <input
              ref={renameInputRef}
              value={renameDraft}
              maxLength={80}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => onRenameChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  onRenameCommit()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  onRenameCancel()
                }
              }}
              onBlur={onRenameCommit}
              className="w-full h-5 px-1.5 text-xs bg-white text-[var(--cf-ink)] rounded-full outline-none shadow-[0_0_0_1px_var(--cf-accent)]"
            />
          ) : (
            <h4
              onDoubleClick={(e) => {
                e.stopPropagation()
                if (!inTrash) onStartRename(note.id, note.title)
              }}
              className={`truncate text-xs ${
                isActive ? 'font-semibold text-[var(--cf-ink)]' : 'font-normal text-[var(--cf-ink-2)]'
              }`}
            >
              {note.title || '未命名笔记'}
            </h4>
          )}
        </div>

        {/* 右侧微型时间与标星 */}
        <div className="flex items-center gap-1 shrink-0 text-[10px] font-mono text-[var(--cf-faint)]">
          <span>{timeStr}</span>
          {note.bookmarked && !inTrash && (
            <Star className="w-2.5 h-2.5 text-amber-500 fill-amber-500 shrink-0" />
          )}
        </div>
      </div>

      {/* 第二行：正文摘要单行平滑展示 */}
      <p className="text-[11px] line-clamp-1 leading-relaxed mt-0.5 text-[var(--cf-muted)]">
        {snippet}
      </p>
    </div>
  )
})

interface NotesSidebarProps {
  onAfterSelect?: () => void
  onCollapse?: () => void
  isFolderTreeOpen?: boolean
  onToggleFolderTree?: () => void
}

const ALL_TAB = '__all__'

export default function NotesSidebar({
  onAfterSelect,
  onCollapse: _onCollapse,
  isFolderTreeOpen: externalFolderTreeOpen,
  onToggleFolderTree: _externalToggleFolderTree,
}: NotesSidebarProps) {
  const [internalTreeOpen] = useState(false)
  const isFolderTreeOpen = externalFolderTreeOpen !== undefined ? externalFolderTreeOpen : internalTreeOpen
  const {
    notes,
    activeNote,
    filteredNotes,
    trashed,
    keyword,
    setKeyword,
    scope,
    setScope,
    folders,
    handleCreate,
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleToggleBookmark,
    handleMoveToFolder,
    handleSelect,
    handleRename,
    handleDelete,
    handlePurge,
    handleRestore,
    handleEmptyTrash,
    handleExport,
  } = useNotes()

  const { showToast } = useToast()
  const { openContextMenu } = useContextMenu()

  const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [folderDraft, setFolderDraft] = useState('')
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null)
  const [dropFolderId, setDropFolderId] = useState<string | null>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  /*
   * 搜索框本地状态与防抖：
   *
   * keyword（全局）和 localKeyword（输入框显示値）分开。
   * 用户打字时只更新 localKeyword，200ms 停止打字后才把値写入全局
   * keyword 触发 filteredNotes 重算。
   * 这样避免每次 keystroke 对所有笔记正文做 toLowerCase+includes 全量扫描。
   */
  const [localKeyword, setLocalKeyword] = useState(keyword)
  useEffect(() => {
    const timer = setTimeout(() => setKeyword(localKeyword), 200)
    return () => clearTimeout(timer)
  }, [localKeyword, setKeyword])

  useEffect(() => {
    if (renamingNoteId) renameInputRef.current?.focus()
  }, [renamingNoteId])

  useEffect(() => {
    setRenamingNoteId(null)
    setRenamingFolderId(null)
  }, [scope])

  const selectNote = useCallback(
    (id: string) => {
      handleSelect(id)
      onAfterSelect?.()
    },
    [handleSelect, onAfterSelect]
  )

  const startRenameNote = useCallback((id: string, title: string) => {
    setRenamingNoteId(id)
    setRenameDraft(title)
  }, [])

  const handleRenameCancel = useCallback(() => {
    setRenamingNoteId(null)
  }, [])

  const commitRenameNote = useCallback(() => {
    const id = renamingNoteId
    const next = renameDraft.trim()
    setRenamingNoteId(null)
    if (id && next) handleRename(id, next)
  }, [renamingNoteId, renameDraft, handleRename])

  const startRenameFolder = (id: string, name: string) => {
    setRenamingFolderId(id)
    setFolderDraft(name)
  }

  const commitRenameFolder = () => {
    const id = renamingFolderId
    const next = folderDraft.trim()
    setRenamingFolderId(null)
    if (id && next) handleRenameFolder(id, next)
  }

  const copyNote = useCallback(async (text: string, okMessage: string) => {
    try {
      if (platform.clipboard.write) await platform.clipboard.write(text)
      else await navigator.clipboard.writeText(text)
      showToast(okMessage)
    } catch {
      showToast('复制失败')
    }
  }, [showToast])

  const purgeOne = useCallback(async (note: NoteItem) => {
    const ok = await confirmAction({
      title: '彻底删除文档',
      description: `彻底删除「${note.title || '未命名笔记'}」？此操作不可恢复。`,
      confirmText: '彻底删除',
      danger: true,
    })
    if (!ok) return
    handlePurge(note.id)
    showToast('已彻底删除')
  }, [handlePurge, showToast])

  const openNoteMenu = useCallback((e: ReactMouseEvent, note: NoteItem) => {
    const moveTargets = [
      ...(note.folderId
        ? [
          {
            id: 'note-move-out',
            label: '移出到未分类',
            icon: <Inbox className="w-3.5 h-3.5" />,
            onSelect: () => handleMoveToFolder(note.id, null),
          },
        ]
        : []),
      ...folders
        .filter((folder) => folder.id !== note.folderId)
        .map((folder) => ({
          id: `note-move-${folder.id}`,
          label: folder.name,
          icon: <FolderClosed className="w-3.5 h-3.5" />,
          onSelect: () => handleMoveToFolder(note.id, folder.id),
        })),
    ]

    openContextMenu(e, [
      {
        id: 'note-open',
        label: '打开文档',
        icon: <FolderOpen className="w-3.5 h-3.5" />,
        onSelect: () => selectNote(note.id),
      },
      {
        id: 'note-rename',
        label: '重命名',
        icon: <Pencil className="w-3.5 h-3.5" />,
        shortcut: '双击标题',
        onSelect: () => startRenameNote(note.id, note.title),
      },
      {
        id: 'note-bookmark',
        label: note.bookmarked ? '移除书签' : '加入书签',
        icon: note.bookmarked ? (
          <BookmarkMinus className="w-3.5 h-3.5" />
        ) : (
          <BookmarkPlus className="w-3.5 h-3.5" />
        ),
        onSelect: () => {
          handleToggleBookmark(note.id)
          showToast(note.bookmarked ? '已移除书签' : '已加入书签')
        },
      },
      ...(moveTargets.length > 0
        ? [
          {
            id: 'note-move-to',
            label: '移动到',
            icon: <FolderClosed className="w-3.5 h-3.5" />,
            children: moveTargets,
          },
        ]
        : []),
      { id: 'note-sep-1', separator: true },
      {
        id: 'note-copy-content',
        label: '复制正文',
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: !note.content,
        onSelect: () => void copyNote(note.content, '已复制正文'),
      },
      {
        id: 'note-copy-title',
        label: '复制标题',
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: !note.title,
        onSelect: () => void copyNote(note.title, '已复制标题'),
      },
      { id: 'note-sep-2', separator: true },
      {
        id: 'note-export',
        label: '导出 .md',
        icon: <Download className="w-3.5 h-3.5" />,
        onSelect: () => void handleExport(note),
      },
      {
        id: 'note-delete',
        label: '移入回收站',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => {
          handleDelete(note.id)
          showToast('已移入回收站')
        },
      },
    ])
  }, [folders, handleMoveToFolder, openContextMenu, selectNote, startRenameNote, handleToggleBookmark, showToast, copyNote, handleExport, handleDelete])

  const openTrashMenu = useCallback((e: ReactMouseEvent, note: NoteItem) => {
    openContextMenu(e, [
      {
        id: 'trash-restore',
        label: '还原',
        icon: <ArchiveRestore className="w-3.5 h-3.5" />,
        onSelect: () => {
          handleRestore(note.id)
          showToast('已还原到全部文档')
        },
      },
      {
        id: 'trash-copy-title',
        label: '复制标题',
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: !note.title,
        onSelect: () => void copyNote(note.title, '已复制标题'),
      },
      { id: 'trash-sep', separator: true },
      {
        id: 'trash-purge',
        label: '彻底删除',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => purgeOne(note),
      },
    ])
  }, [openContextMenu, handleRestore, showToast, copyNote, purgeOne])

  const emptyTrash = async () => {
    if (trashed.length === 0) return
    const ok = await confirmAction({
      title: '清空回收站',
      description: `彻底删除回收站中的 ${trashed.length} 篇文档？此操作不可恢复。`,
      confirmText: '清空回收站',
      danger: true,
    })
    if (!ok) return
    handleEmptyTrash()
    showToast('回收站已清空')
  }

  const dropFolderIdRef = useRef<string | null>(null)
  const dragHandledRef = useRef(false)

  const handleDragStart = useCallback((event: ReactDragEvent, note: NoteItem) => {
    dragHandledRef.current = false
    dropFolderIdRef.current = null
    setDraggingNoteId(note.id)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', note.id)
  }, [])

  const settleDrag = useCallback((rawFolderId: string | null) => {
    if (dragHandledRef.current) return
    const folderId = rawFolderId === ALL_TAB ? null : rawFolderId
    try {
      const noteId = draggingNoteId
      if (!noteId) return

      const note = notes.find((item) => item.id === noteId)
      if (!note) return
      if ((note.folderId ?? null) === folderId) return

      handleMoveToFolder(note.id, folderId)
      showToast(
        folderId
          ? `已将「${note.title || '未命名笔记'}」移入文件夹`
          : '已移出到未分类'
      )
    } finally {
      dragHandledRef.current = true
      dropFolderIdRef.current = null
      setDraggingNoteId(null)
      setDropFolderId(null)
    }
  }, [draggingNoteId, notes, handleMoveToFolder, showToast])

  const handleDragEnd = useCallback(() => {
    settleDrag(dropFolderIdRef.current)
  }, [settleDrag])

  const newFolder = () => {
    const id = handleCreateFolder()
    startRenameFolder(id, `新建文件夹 ${folders.length + 1}`)
    showToast('已新建文件夹')
  }

  // 统计各分类数目
  const bookmarkedCount = notes.filter((n) => n.bookmarked).length

  return (
    <WorkspaceSidebar>
      {/* ================= 第 2 栏：分类目录栏 (w-52 = 208px，按需展开) ================= */}
      <WorkspaceTreePanel
        open={isFolderTreeOpen}
        title="知识库"
        action={
          <WorkspaceNewButton
            onClick={newFolder}
            label="新建"
            title="新建分类文件夹"
          />
        }
      >
          {/* 1. 全部文档 */}
          {(() => {
            const isSelected = scope.type === 'all'
            return (
              <button
                type="button"
                onClick={() => setScope({ type: 'all' })}
                onDragOver={(e) => {
                  if (!draggingNoteId) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  dropFolderIdRef.current = ALL_TAB
                  setDropFolderId(ALL_TAB)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropFolderId(null)
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  settleDrag(null)
                }}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 transition-all text-xs font-medium cursor-pointer ${isSelected
                  ? 'bg-white text-[var(--cf-ink)] font-semibold rounded-full shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.7)]'
                  : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-ink)] hover:bg-white/55 rounded-full'
                  }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-[var(--cf-accent-wash)] text-[var(--cf-accent)]' : 'bg-[rgba(17,21,28,0.05)] text-[var(--cf-muted)]'}
                      }`}
                  >
                    全
                  </span>
                  <span className="truncate">全部文档</span>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full text-[var(--cf-faint)]">
                  {notes.length}
                </span>
              </button>
            )
          })()}

          {/* 2. 收藏文档 */}
          {(() => {
            const isSelected = scope.type === 'bookmarks'
            return (
              <button
                type="button"
                onClick={() => setScope({ type: 'bookmarks' })}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 transition-all text-xs font-medium cursor-pointer ${isSelected
                  ? 'bg-white text-[var(--cf-ink)] font-semibold rounded-full shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.7)]'
                  : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-ink)] hover:bg-white/55 rounded-full'
                  }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-[var(--cf-accent-wash)] text-[var(--cf-accent)]' : 'bg-[rgba(17,21,28,0.05)] text-[var(--cf-muted)]'}
                      }`}
                  >
                    星
                  </span>
                  <span className="truncate">收藏标星</span>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full text-[var(--cf-faint)]">
                  {bookmarkedCount}
                </span>
              </button>
            )
          })()}

          {/* 4. 自定义文件夹列表 */}
          <div className="pt-2 pb-1 px-1">
            <span className="text-[11px] font-semibold text-[var(--cf-muted)] tracking-[0.04em]">
              分类目录
            </span>
          </div>

          {folders.map((folder) => {
            const isSelected = scope.type === 'folder' && scope.folderId === folder.id
            const folderCount = notes.filter((n) => n.folderId === folder.id).length
            const initialBadge = folder.name.trim().slice(0, 1) || '目'

            return renamingFolderId === folder.id ? (
              <input
                key={folder.id}
                autoFocus
                value={folderDraft}
                maxLength={40}
                onChange={(e) => setFolderDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitRenameFolder()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setRenamingFolderId(null)
                  }
                }}
                onBlur={commitRenameFolder}
                className="w-full h-7 px-2.5 text-xs bg-white rounded-full outline-none text-[var(--cf-ink)] shadow-[0_0_0_1px_var(--cf-accent)]"
              />
            ) : (
              <button
                key={folder.id}
                type="button"
                onClick={() => setScope({ type: 'folder', folderId: folder.id })}
                onDoubleClick={() => startRenameFolder(folder.id, folder.name)}
                onDragOver={(e) => {
                  if (!draggingNoteId) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  dropFolderIdRef.current = folder.id
                  if (dropFolderId !== folder.id) setDropFolderId(folder.id)
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropFolderId(null)
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  settleDrag(folder.id)
                }}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    {
                      id: `folder-rename-${folder.id}`,
                      label: '重命名文件夹',
                      icon: <Pencil className="w-3.5 h-3.5" />,
                      onSelect: () => startRenameFolder(folder.id, folder.name),
                    },
                    {
                      id: `folder-delete-${folder.id}`,
                      label: '删除文件夹',
                      icon: <Trash2 className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: async () => {
                        const ok = await confirmAction({
                          title: '删除文件夹',
                          description: `删除文件夹「${folder.name}」？其中的文档会回到「未分类」，不会被删除。`,
                          confirmText: '删除文件夹',
                          danger: true,
                        })
                        if (!ok) return
                        handleDeleteFolder(folder.id)
                        showToast('文件夹已删除，文档已回到未分类')
                      },
                    },
                  ])
                }
                className={`w-full flex items-center justify-between px-2.5 py-1.5 transition-all text-xs font-medium cursor-pointer ${dropFolderId === folder.id
                  ? 'ring-1 ring-[var(--cf-accent)] bg-white text-[var(--cf-ink)] rounded-full'
                  : isSelected
                    ? 'bg-white text-[var(--cf-ink)] font-semibold rounded-full shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.7)]'
                    : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-ink)] hover:bg-white/55 rounded-full'
                  }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-[var(--cf-accent-wash)] text-[var(--cf-accent)]' : 'bg-[rgba(17,21,28,0.05)] text-[var(--cf-muted)]'}
                      }`}
                  >
                    {initialBadge}
                  </span>
                  <span className="truncate">{folder.name}</span>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full text-[var(--cf-faint)]">
                  {folderCount}
                </span>
              </button>
            )
          })}

          {/* 5. 回收站 */}
          {(() => {
            const isSelected = scope.type === 'trash'
            return (
              <div className="pt-3">
                <button
                  type="button"
                  onClick={() =>
                    setScope(scope.type === 'trash' ? { type: 'all' } : { type: 'trash' })
                  }
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 transition-all text-xs font-medium cursor-pointer ${isSelected
                    ? 'bg-white text-[var(--cf-ink)] font-semibold rounded-full shadow-[0_1px_2px_rgba(17,21,28,0.08),inset_0_0_0_1px_rgba(255,255,255,0.7)]'
                    : 'text-[var(--cf-ink-2)] hover:text-[var(--cf-ink)] hover:bg-white/55 rounded-full'
                    }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-[var(--cf-accent-wash)] text-[var(--cf-accent)]' : 'bg-[rgba(17,21,28,0.05)] text-[var(--cf-muted)]'}
                        }`}
                    >
                      垃
                    </span>
                    <span className="truncate">回收站</span>
                  </div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full text-[var(--cf-faint)]">
                    {trashed.length}
                  </span>
                </button>
              </div>
            )
          })()}
      </WorkspaceTreePanel>

      {/* ================= 第 3 栏：记录列表栏（自适应填满 ResizablePanel） ================= */}
      <WorkspaceListPanel
        header={
          <>
            <WorkspaceSearchInput
              value={localKeyword}
              onChange={setLocalKeyword}
              onClear={() => setKeyword('')}
              placeholder="搜索文档..."
            />
            {scope.type !== 'trash' && (
              <WorkspaceNewButton
                onClick={() => handleCreate(scope.type === 'folder' ? scope.folderId : null)}
                label="新增"
                title="新建文档 (⌘N)"
              />
            )}
          </>
        }
        onDragOver={(e) => {
          if (!draggingNoteId || scope.type !== 'all') return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
        }}
        onDrop={(e) => {
          e.preventDefault()
          settleDrag(null)
        }}
        footer={
          scope.type === 'trash' ? (
            <button
              type="button"
              onClick={() => void emptyTrash()}
              disabled={trashed.length === 0}
              className="w-full h-7 px-3 rounded-md text-xs font-medium text-[var(--cf-danger)] bg-[var(--cf-danger-wash)] hover:brightness-[0.97] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              清空回收站 ({trashed.length})
            </button>
          ) : undefined
        }
      >
          {filteredNotes.map((note) => {
            const isActive = note.id === activeNote?.id && scope.type !== 'trash'
            const inTrash = scope.type === 'trash'

            return (
              <NoteCardItem
                key={note.id}
                note={note}
                isActive={isActive}
                inTrash={inTrash}
                isDragging={draggingNoteId === note.id}
                isRenaming={renamingNoteId === note.id}
                renameDraft={renameDraft}
                renameInputRef={renameInputRef}
                onSelect={selectNote}
                onContextMenu={inTrash ? openTrashMenu : openNoteMenu}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onStartRename={startRenameNote}
                onRenameChange={setRenameDraft}
                onRenameCommit={commitRenameNote}
                onRenameCancel={handleRenameCancel}
              />
            )
          })}

          {filteredNotes.length === 0 && (
            <div className="h-48 flex flex-col items-center justify-center text-center px-4 text-xs text-[var(--cf-muted)]">
              {scope.type === 'trash' ? (
                <Archive className="w-8 h-8 text-[var(--cf-faint)] mb-2 stroke-[1.5]" />
              ) : scope.type === 'bookmarks' ? (
                <Star className="w-8 h-8 text-[var(--cf-faint)] mb-2 stroke-[1.5]" />
              ) : (
                <FileText className="w-8 h-8 text-[var(--cf-faint)] mb-2 stroke-[1.5]" />
              )}
              <p className="font-medium text-[var(--cf-ink)]">暂无相关文档</p>
              <p className="text-[11px] text-[var(--cf-muted)] mt-0.5">
                {keyword ? '尝试不同关键词' : '点击右上角「新增」开始编写'}
              </p>
            </div>
          )}
      </WorkspaceListPanel>
    </WorkspaceSidebar>
  )
}
