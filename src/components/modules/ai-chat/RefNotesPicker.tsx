import { useEffect, useMemo, useRef, type FC, type RefObject } from 'react'
import { Check, FileText, Search, X } from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../../ui/shadcn/popover'
import { Button } from '../../ui/shadcn/button'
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
  containerRef?: RefObject<HTMLDivElement>
  onToggleOpen: () => void
  onSearchChange: (value: string) => void
  onToggle: (noteId: string) => void
  onClear: () => void
  onClose: () => void
}

/**
 * 「引用文档」文字按钮 + 选中弹层（底层基于 shadcn Popover 原语）。
 */
export const RefNotesPicker: FC<RefNotesPickerProps> = ({
  activeNote,
  candidates,
  selectedIds,
  search,
  open,
  onToggleOpen,
  onSearchChange,
  onToggle,
  onClear,
  onClose,
}) => {
  const searchRef = useRef<HTMLInputElement>(null)

  // 弹层一开就把光标放进搜索框：这里最常见的动作就是搜一篇文档
  useEffect(() => {
    if (open) {
      const t = setTimeout(() => searchRef.current?.focus(), 20)
      return () => clearTimeout(t)
    }
  }, [open])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next !== open) {
          if (next) onToggleOpen()
          else onClose()
        }
      }}
    >
      <PopoverTrigger asChild>
        <ComposerTextButton
          active={selectedIds.length > 0 || open}
          title="选择引用的知识库文章"
        >
          <FileText size={12} />
          <span>
            {selectedIds.length > 0 ? `已引用 (${selectedIds.length})` : '引用文档'}
          </span>
        </ComposerTextButton>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="flex w-80 flex-col overflow-hidden p-0 sm:w-96"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--cf-line)] bg-[var(--cf-glass-fill)] px-3.5 py-2">
          <span className="text-xs font-semibold text-[var(--cf-ink)]">
            引用知识库文章
            {selectedIds.length > 0 ? (
              <span className="ml-1.5 text-[11px] font-mono font-normal text-[var(--cf-muted)]">
                已选 {selectedIds.length}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1 text-[var(--cf-muted)] transition-colors hover:bg-[var(--cf-wash)] hover:text-[var(--cf-ink)]"
            aria-label="关闭"
          >
            <X size={13} />
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-[var(--cf-line)] px-3 py-2">
          <Search size={12} className="shrink-0 text-[var(--cf-faint)]" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索文章标题或关键词…"
            className="w-full bg-transparent text-xs text-[var(--cf-ink)] outline-none placeholder:text-[var(--cf-faint)]"
          />
          {search ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="cursor-pointer text-[var(--cf-faint)] transition-colors hover:text-[var(--cf-ink)]"
              aria-label="清空搜索"
            >
              <X size={12} />
            </button>
          ) : null}
        </div>

        <div className="no-scrollbar max-h-64 min-h-24 flex-1 overflow-y-auto p-1.5">
          {/* 当前正在编辑的笔记置顶，省得每次都要搜一遍自己 */}
          {activeNote && !activeNote.deletedAt && !search ? (
            <div className="mb-1 border-b border-[var(--cf-line)] pb-1.5">
              <div className="px-1.5 pb-1 text-[10px] font-semibold tracking-wider text-[var(--cf-muted)] uppercase">
                当前正在编辑
              </div>
              <NoteRow
                note={activeNote}
                selected={selectedIds.includes(activeNote.id)}
                onToggle={onToggle}
              />
            </div>
          ) : null}

          {candidates.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--cf-muted)]">未找到匹配的文章</div>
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

        <div className="flex shrink-0 items-center justify-between border-t border-[var(--cf-line)] bg-[var(--cf-glass-fill)] px-3 py-1.5">
          <button
            type="button"
            onClick={onClear}
            disabled={selectedIds.length === 0}
            className="cursor-pointer text-[11px] text-[var(--cf-muted)] transition-colors hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-30"
          >
            清空
          </button>
          <Button size="xs" onClick={onClose}>
            完成
          </Button>
        </div>
      </PopoverContent>
    </Popover>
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
        selected ? 'bg-[var(--cf-wash)]' : 'hover:bg-[var(--cf-wash)]/60'
      }`}
    >
      <span
        className={`mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded border ${
          selected ? 'border-[var(--cf-accent)] bg-[var(--cf-accent)] text-white' : 'border-[var(--cf-line-strong)] bg-white'
        }`}
      >
        {selected ? <Check size={9} strokeWidth={3} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-xs ${
            selected ? 'font-semibold text-[var(--cf-ink)]' : 'text-[var(--cf-ink)]'
          }`}
        >
          {note.title || '无标题文档'}
        </span>
        {preview ? (
          <span className="mt-0.5 block truncate text-[11px] text-[var(--cf-muted)]">{preview}</span>
        ) : null}
      </span>
    </button>
  )
}
