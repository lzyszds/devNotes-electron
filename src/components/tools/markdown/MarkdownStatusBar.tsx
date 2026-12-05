import { Bookmark } from 'lucide-react'
import type { ReactNode } from 'react'
import type { SaveStatus } from '../../../context/NotesContext'
import type { DocStats } from '../../../utils/markdownStats'
import type { ReadingBookmark } from '../../../utils/notesStore'

export type MarkdownStatusBarProps = {
  stats: DocStats
  /** 当前内核名，如「双栏（Cherry）」/「即时渲染」 */
  engineLabel: string
  /** 当前视图模式，如「双栏」/「单栏内核」 */
  viewLabel: string
  saveStatus: SaveStatus
  saveMessage: string
  /** 有未保存修改时，点了立刻落盘。不传则只做状态展示 */
  onSave?: () => void
  /**
   * 要显示的那条书签：优先是「当前所在章节的那条」，不在任何书签章节里时
   * 退回「最近记的那条」。没有书签就传 undefined，整块不出现。
   */
  bookmark?: ReadingBookmark
  /** 书签是否还认得回正文；认不回时按钮变灰、只提示不跳 */
  bookmarkStale?: boolean
  onJumpBookmark?: () => void
  /**
   * 右端附加控件（缩放）。
   *
   * 缩放摆在这儿而不是编辑器工具栏：工具栏那一行横向已经排满了，
   * 再塞进去就要横向滚动才看得见。状态栏右侧本来空着，放这儿正好
   * ——VS Code 的缩放比例也是挂在状态栏上的。
   */
  extra?: ReactNode
}

const SAVE_TONE: Record<SaveStatus, { text: string; dot: string }> = {
  saving: { text: 'text-[var(--cf-ochre)] ', dot: 'bg-[var(--cf-ochre)] animate-ping' },
  error: { text: 'text-[var(--cf-danger)] ', dot: 'bg-[var(--cf-danger)]' },
  saved: { text: 'text-[var(--cf-jade)] ', dot: 'bg-[var(--cf-jade)]' },
  // 自动保存关着时的常态：改动只在内存里，提示一下该保存了
  unsaved: { text: 'text-[var(--cf-ochre)] ', dot: 'bg-[var(--cf-ochre)]' },
  idle: { text: 'text-[var(--cf-muted)] ', dot: 'bg-[var(--cf-faint)]' },
}

/**
 * 编辑器底部状态栏。
 *
 * 原先这部分是浮在编辑区右下角的胶囊 + hover 浮窗，会压住正文，
 * 而且和「返回顶部」挤在一起。改到底部固定一条，统计口径仍走 computeDocStats，
 * 与右键菜单的「当前文档信息」保持一致。
 */
export default function MarkdownStatusBar({
  stats,
  engineLabel,
  viewLabel,
  saveStatus,
  saveMessage,
  onSave,
  bookmark,
  bookmarkStale = false,
  onJumpBookmark,
  extra,
}: MarkdownStatusBarProps) {
  const tone = SAVE_TONE[saveStatus]
  // 有未保存修改时，这个指示器本身就是「保存」按钮 —— 自动保存关着的情况下，
  // 用户需要一个顺手可及的落盘入口，不必每次都想起 ⌘S
  const saveClickable = saveStatus === 'unsaved' && Boolean(onSave)

  return (
    <div className="relative z-40 flex h-9 flex-shrink-0 items-center justify-between gap-3 px-4 font-mono text-[11px] text-[var(--cf-muted)]">
      <div className="group relative flex min-w-0 items-center gap-2">
        {saveClickable ? (
          <button
            type="button"
            onClick={onSave}
            title="立刻保存到本机（⌘S）"
            className={`flex flex-shrink-0 items-center gap-1.5 rounded font-sans font-semibold underline-offset-2 outline-none transition-colors hover:underline focus-visible:underline ${tone.text}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
            {saveMessage}
          </button>
        ) : (
          <span className={`flex flex-shrink-0 items-center gap-1.5 font-sans font-semibold ${tone.text}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
            {saveMessage}
          </span>
        )}
        <span className="text-[var(--cf-faint)] ">·</span>
        <span className="truncate">
          {stats.totalWords.toLocaleString()} 字 · {stats.totalLines.toLocaleString()} 行 · 约{' '}
          {stats.readingTime} 分钟
        </span>

        {/* 悬停看明细。贴左端向上弹，不再占用编辑区右下角 */}
        <div className="absolute bottom-full left-0 mb-2 hidden flex-col gap-1.5 rounded-2xl border border-[var(--cf-line)] bg-white/95 p-3 shadow-[var(--cf-shadow-float)] backdrop-blur-xl group-hover:flex min-w-[176px]">
          <div className="mb-0.5 border-b border-[var(--cf-line-soft)] pb-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--cf-faint)] ">
            文档数据统计
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--cf-faint)]">中文字数</span>
            <span className="font-semibold text-[var(--cf-ink)] ">{stats.chineseChars}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--cf-faint)]">英文词数</span>
            <span className="font-semibold text-[var(--cf-ink)] ">{stats.englishWords}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--cf-faint)]">总字符数</span>
            <span className="font-semibold text-[var(--cf-ink)] ">{stats.totalChars}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--cf-faint)]">总行数</span>
            <span className="font-semibold text-[var(--cf-ink)] ">{stats.totalLines}</span>
          </div>
          <div className="mt-0.5 flex justify-between border-t border-[var(--cf-line-soft)] pt-1.5 text-[var(--cf-accent)]">
            <span>预估用时</span>
            <span>{stats.readingTime} 分钟阅读</span>
          </div>
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center gap-2 font-sans">
        {/* 阅读位置书签。点一下跳回去 —— 比在目录里找那条更快，尤其是目录长的时候 */}
        {bookmark && (
          <>
            <button
              type="button"
              disabled={bookmarkStale}
              onClick={onJumpBookmark}
              title={
                bookmarkStale
                  ? '原标题已被修改或删除，无法定位'
                  : `回到「${bookmark.heading}」${bookmark.note ? `：${bookmark.note}` : ''}`
              }
              className={`flex max-w-[16rem] items-center gap-1 rounded px-1 py-0.5 transition-colors ${bookmarkStale
                ? 'cursor-default text-[var(--cf-faint)] '
                : 'text-[var(--cf-accent)] hover:bg-[var(--cf-accent-wash)]'
                }`}
            >
              <Bookmark className={`h-3 w-3 flex-shrink-0 ${bookmarkStale ? '' : 'fill-current'}`} />
              <span className="truncate">
                {bookmarkStale ? '书签已失效' : bookmark.heading}
              </span>
              {!bookmarkStale && bookmark.percent > 0 && (
                <span className="flex-shrink-0 font-mono text-[var(--cf-faint)] ">
                  {bookmark.percent}%
                </span>
              )}
            </button>
            <span className="text-[var(--cf-faint)] ">·</span>
          </>
        )}
        <span className="text-[var(--cf-faint)] ">{engineLabel}</span>
        <span className="text-[var(--cf-faint)] ">·</span>
        <span className="text-[var(--cf-muted)] ">{viewLabel}</span>

        {extra && (
          <>
            <span className="text-[var(--cf-faint)] ">·</span>
            {extra}
          </>
        )}
      </div>
    </div>
  )
}
