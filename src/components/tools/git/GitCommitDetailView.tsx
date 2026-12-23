import { useMemo, useState } from 'react'
import { FileCode2, FileDiff, GitCommitHorizontal, X } from 'lucide-react'
import type { GitCommitDetail } from '../../../types/git'
import { Button, CopyButton } from '../../ui'
import { formatFullDate, parseUnifiedDiff, splitFilePath } from './gitGraphUtils'

import type { ParsedDiffSection } from './gitGraphUtils'

interface UnifiedDiffSectionsProps {
  sections: ParsedDiffSection[]
  emptyText?: string
  showFileHeader?: boolean
}

/**
 * 可复用的着色 Unified Diff 渲染器（供提交详情与工作区预览共用，仅限 Git 模块）。
 */
export function UnifiedDiffSections({
  sections,
  emptyText = '没有可显示的 diff 内容',
  showFileHeader = true,
}: UnifiedDiffSectionsProps) {
  if (sections.length === 0) {
    return <div className="flex h-full min-h-[160px] items-center justify-center text-[12px] text-faint">{emptyText}</div>
  }

  return (
    <div className="flex flex-col gap-3">
      {sections.map((section, sectionIdx) => {
        const { dir, name } = splitFilePath(section.filePath)
        return (
          <div key={`${section.filePath}-${sectionIdx}`} className="overflow-hidden rounded-[11px] border border-line bg-sheet">
            {showFileHeader && (
              <div className="flex items-center gap-2 border-b border-line-soft bg-wash/70 px-3 py-1.5">
                <FileCode2 size={12} className="shrink-0 text-cobalt" />
                <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={section.filePath}>
                  <span className="font-semibold text-ink">{name}</span>
                  {dir && <span className="ml-1 text-faint">{dir}</span>}
                </span>
              </div>
            )}
            <div className="overflow-x-auto font-mono text-[11px] leading-[1.55]">
              {section.lines.map((line, lineIdx) => {
                if (line.kind === 'meta') return null
                if (line.kind === 'hunk') {
                  return (
                    <div key={lineIdx} className="bg-cobalt-wash/70 px-3 py-0.5 text-[10.5px] text-cobalt">
                      {line.text}
                    </div>
                  )
                }
                const rowBg =
                  line.kind === 'add'
                    ? 'bg-jade-wash/70'
                    : line.kind === 'del'
                      ? 'bg-danger-wash/70'
                      : ''
                const signColor =
                  line.kind === 'add'
                    ? 'text-jade font-semibold'
                    : line.kind === 'del'
                      ? 'text-danger font-semibold'
                      : 'text-faint/40'
                const textColor =
                  line.kind === 'add'
                    ? 'text-ink'
                    : line.kind === 'del'
                      ? 'text-ink-2'
                      : 'text-ink-muted'
                const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
                return (
                  <div key={lineIdx} className={`flex min-w-max ${rowBg}`}>
                    <span className="w-9 shrink-0 select-none px-1.5 text-right text-[10px] tabular-nums text-faint/70">
                      {line.oldNum ?? ''}
                    </span>
                    <span className="w-9 shrink-0 select-none border-r border-line-soft px-1.5 text-right text-[10px] tabular-nums text-faint/70">
                      {line.newNum ?? ''}
                    </span>
                    <span className={`w-5 shrink-0 select-none text-center ${signColor}`}>{sign}</span>
                    <span className={`whitespace-pre pr-4 ${textColor}`}>{line.text || ' '}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

interface GitCommitDetailViewProps {
  detail: GitCommitDetail
  onClose: () => void
  onSelectParent?: (hash: string) => void
}

/**
 * 提交详情与着色 Unified Diff 面板（仅服务 GitGraphTool）。
 * 替代旧版浮层黑底无着色 pre：点击文件可单独聚焦查看该文件 diff，行号与增删色阶直接走语义令牌。
 */
export default function GitCommitDetailView({ detail, onClose, onSelectParent }: GitCommitDetailViewProps) {
  const [activeFile, setActiveFile] = useState<string | null>(null)
  const sections = useMemo(() => parseUnifiedDiff(detail.diff), [detail.diff])

  const totals = useMemo(() => {
    let additions = 0
    let deletions = 0
    for (const file of detail.files) {
      additions += file.additions
      deletions += file.deletions
    }
    return { additions, deletions }
  }, [detail.files])

  const visibleSections = useMemo(() => {
    if (!activeFile) return sections
    const filtered = sections.filter((section) => section.filePath === activeFile)
    return filtered.length > 0 ? filtered : sections
  }, [activeFile, sections])

  // 切换提交时若旧选中文件不在当前提交里，自动回到全部视图
  const effectiveActiveFile = activeFile && detail.files.some((f) => f.path === activeFile) ? activeFile : null

  return (
    <div className="flex h-full min-h-0 flex-col bg-sheet/95" aria-label="提交详情">
      {/* 提交元信息头部 */}
      <div className="shrink-0 border-b border-line-soft px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-[14px] font-semibold leading-snug text-ink">
              {detail.commit.subject || '无提交说明'}
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-ink-muted">
              <span className="font-medium text-ink-2">{detail.commit.authorName || '未知作者'}</span>
              {detail.commit.authorEmail && <span className="hidden truncate text-faint sm:inline">{detail.commit.authorEmail}</span>}
              <span className="tabular-nums text-faint">{formatFullDate(detail.commit.timestamp)}</span>
            </div>
          </div>
          <Button size="icon-xs" variant="ghost" onClick={onClose} aria-label="关闭提交详情">
            <X size={14} />
          </Button>
        </div>

        {/* 哈希、复制与父提交跳转 */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-[7px] bg-wash px-2 py-0.5 font-mono text-[10.5px] font-medium text-ink-2">
            <GitCommitHorizontal size={11} className="text-cobalt" />
            {detail.commit.shortHash}
          </span>
          <CopyButton value={detail.commit.hash} size={12} label="复制完整哈希" className="h-6 w-6" />
          {detail.commit.parents.length > 0 && (
            <div className="ml-1 flex flex-wrap items-center gap-1 text-[10.5px] text-faint">
              <span>父提交</span>
              {detail.commit.parents.map((parentHash) => (
                <button
                  key={parentHash}
                  type="button"
                  onClick={() => onSelectParent?.(parentHash)}
                  className="rounded-[6px] border border-line-soft bg-sheet px-1.5 py-0.5 font-mono text-[10px] text-cobalt transition-colors hover:border-cobalt-line hover:bg-cobalt-wash"
                >
                  {parentHash.slice(0, 8)}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 正文说明（若与标题不同） */}
        {detail.body && detail.body.trim() !== detail.commit.subject.trim() && (
          <p className="mt-2.5 max-h-24 overflow-y-auto whitespace-pre-wrap rounded-[9px] border border-line-soft bg-wash/50 px-3 py-2 text-[11.5px] leading-relaxed text-ink-2">
            {detail.body.replace(detail.commit.subject, '').trim()}
          </p>
        )}
      </div>

      {/* 变更文件列表与统计 */}
      <div className="shrink-0 border-b border-line-soft bg-wash/35 px-4 py-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-ink-2">
            <FileDiff size={12} className="text-cobalt" />
            <span>变更文件</span>
            <span className="rounded-full bg-sheet px-1.5 py-0.5 font-mono text-[10px] text-ink-muted tabular-nums">
              {detail.files.length}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums">
            <span className="text-jade">+{totals.additions}</span>
            <span className="text-danger">-{totals.deletions}</span>
            {effectiveActiveFile && (
              <Button size="xs" variant="ghost" onClick={() => setActiveFile(null)}>
                显示全部
              </Button>
            )}
          </div>
        </div>
        {detail.files.length > 0 && (
          <div className="flex max-h-[120px] flex-col gap-0.5 overflow-y-auto pr-1">
            {detail.files.map((file) => {
              const { dir, name } = splitFilePath(file.path)
              const isActive = effectiveActiveFile === file.path
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setActiveFile(isActive ? null : file.path)}
                  className={`flex items-center gap-2 rounded-[7px] px-2 py-1 text-left transition-colors ${
                    isActive ? 'bg-cobalt-wash text-cobalt' : 'hover:bg-sheet/80'
                  }`}
                >
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] bg-cobalt-wash font-mono text-[9.5px] font-semibold text-cobalt">
                    {file.status}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={file.path}>
                    <span className={`font-medium ${isActive ? 'text-cobalt' : 'text-ink'}`}>{name}</span>
                    {dir && <span className="ml-1.5 text-[10px] text-faint">{dir}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
                    {file.additions > 0 && <span className="text-jade">+{file.additions}</span>}
                    {file.deletions > 0 && <span className="text-danger">-{file.deletions}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* 着色 Unified Diff 内容区 */}
      <div className="min-h-0 flex-1 overflow-auto bg-desk/35 p-3 [scrollbar-gutter:stable]">
        <UnifiedDiffSections sections={visibleSections} />
      </div>
    </div>
  )
}
