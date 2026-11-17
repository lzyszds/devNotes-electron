import { useEffect, useMemo, useRef, type FC, type RefObject } from 'react'
import { Check, FileText, Search, X } from 'lucide-react'
import { ComposerTextButton } from './ChatThreadView'

/** 弹层只用到笔记的这几个字段，不往 NotesContext 的完整类型上绑 */
interface PickerNote {
  id: string
  title?: string
  content?: string
  deletedAt?: number | null
}

export interface RefNotesPickerProps {
  /** 当前正在编辑的笔记（弹层里置顶成快捷入口） */
  activeNote: PickerNote | null
  candidates: PickerNote[]
  selectedIds: string[]
  search: string
  open: boolean
  containerRef: RefObject<HTMLDivElement>
  onToggleOpen: () => void
  onSearchChange: (value: string) => void
  onToggle: (noteId: string) => void
  onClear: () => void
  onClose: () => void
}

/**
 * 「引用文档」文字按钮 + 选中弹层。
 *
 * 弹层从输入台上沿向上展开（bottom-full），所以它必须待在 Composer 的 DOM 里，
 * 而不是被 portal 到 body —— 输入台会被它的阴影和边框裁剪，位置反而不对。
 */
export const RefNotesPicker: FC<RefNotesPickerProps> = ({
  activeNote,
  candidates,
  selectedIds,
  search,
  open,
  containerRef,
  onToggleOpen,
  onSearchChange,
  onToggle,
  onClear,
  onClose,
}) => {
  const searchRef = useRef<HTMLInputElement>(null)

  // 弹层一开就把光标放进搜索框：这里最常见的动作就是搜一篇文档
  useEffect(() => {
    if (open) searchRef.current?.focus()
  }, [open])

  return (
    <div className="relative" ref={containerRef}>
      <ComposerTextButton
        active={selectedIds.length > 0 || open}
        onClick={onToggleOpen}
        title="选择引用的知识库文章"
      >
        <FileText size={12} />
        <span>
          {selectedIds.length > 0 ? `已引用 (${selectedIds.length})` : '引用文档'}
        </span>
      </ComposerTextButton>

      {open ? (
        <div className="absolute bottom-full left-0 z-50 mb-2 flex w-80 flex-col overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-xl sm:w-96">
          <div className="flex shrink-0 items-center justify-between border-b border-zinc-100 px-3.5 py-2">
            <span className="text-xs font-medium text-zinc-700">
              引用知识库文章
              {selectedIds.length > 0 ? (
                <span className="ml-1.5 text-[11px] font-normal text-zinc-400">
                  已选 {selectedIds.length}
                </span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
              aria-label="关闭"
            >
              <X size={13} />
            </button>
          </div>

          <div className="flex items-center gap-2 border-b border-zinc-100 px-3 py-2">
            <Search size={12} className="shrink-0 text-zinc-400" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索文章标题或关键词…"
              className="w-full bg-transparent text-xs text-zinc-800 outline-none placeholder:text-zinc-400"
            />
            {search ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="cursor-pointer text-zinc-400 transition-colors hover:text-zinc-700"
                aria-label="清空搜索"
              >
                <X size={12} />
              </button>
            ) : null}
          </div>

          <div className="no-scrollbar max-h-64 min-h-24 flex-1 overflow-y-auto p-1.5">
            {/* 当前正在编辑的笔记置顶，省得每次都要搜一遍自己 */}
            {activeNote && !activeNote.deletedAt && !search ? (
              <div className="mb-1 border-b border-zinc-100 pb-1.5">
                <div className="px-1.5 pb-1 text-[10px] text-zinc-400">当前正在编辑</div>
                <NoteRow
                  note={activeNote}
                  selected={selectedIds.includes(activeNote.id)}
                  onToggle={onToggle}
                />
              </div>
            ) : null}

            {candidates.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-400">未找到匹配的文章</div>
            ) : (
              candidates.map((note) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  selected={selectedIds.includes(note.id)}
                  onToggle={onToggle}
                />
              ))
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-zinc-100 px-3 py-2">
            <button
              type="button"
              onClick={onClear}
              disabled={selectedIds.length === 0}
              className="cursor-pointer text-[11px] text-zinc-500 transition-colors hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
            >
              清空
            </button>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-md bg-zinc-900 px-2.5 py-1 text-[11px] text-white transition-colors hover:bg-zinc-800"
            >
              完成
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** 弹层里的一篇候选文档 */
const NoteRow: FC<{
  note: PickerNote
  selected: boolean
  onToggle: (id: string) => void
}> = ({ note, selected, onToggle }) => {
  const preview = useMemo(
    () => (note.content ? note.content.slice(0, 56).replace(/\s+/g, ' ') : ''),
    [note.content],
  )
  return (
    <button
      type="button"
      onClick={() => onToggle(note.id)}
      className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
        selected ? 'bg-[#0b4757]/[0.06]' : 'hover:bg-zinc-100/80'
      }`}
    >
      <span
        className={`mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded border ${
          selected ? 'border-[#0b4757] bg-[#0b4757] text-white' : 'border-zinc-300 bg-white'
        }`}
      >
        {selected ? <Check size={9} strokeWidth={3} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[12px] ${selected ? 'text-zinc-900' : 'text-zinc-800'}`}>
          {note.title || '无标题文档'}
        </span>
        {preview ? (
          <span className="mt-0.5 block truncate text-[11px] text-zinc-400">{preview}</span>
        ) : null}
      </span>
    </button>
  )
}
