import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import type { GitRepositoryInfo, GitStatusEntry } from '../../../types/git'
import {
  Button,
  Input,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Textarea,
  ToolEmpty,
} from '../../ui'
import { UnifiedDiffSections } from './GitCommitDetailView'
import { parseUnifiedDiff, splitFilePath, statusMeta, type ParsedDiffSection } from './gitGraphUtils'

interface GitWorkspaceViewProps {
  repo: GitRepositoryInfo
  staged: GitStatusEntry[]
  unstaged: GitStatusEntry[]
  busy: boolean
  aiBusy: boolean
  commitMessage: string
  onCommitMessageChange: (value: string) => void
  onCommit: () => void
  onGenerateCommitMessage: () => void
  onRun: (args: string[], operation: string) => Promise<boolean>
  onReadStagedDiff: (repoPath: string) => Promise<string>
}

interface SelectedFileState {
  path: string
  area: 'staged' | 'unstaged'
}

function sectionStats(sections: ParsedDiffSection[]) {
  let additions = 0
  let deletions = 0
  for (const section of sections) {
    for (const line of section.lines) {
      if (line.kind === 'add') additions += 1
      else if (line.kind === 'del') deletions += 1
    }
  }
  return { additions, deletions }
}

/**
 * 工作区（Changes）分栏视图：
 * 左侧为紧凑文件变更侧栏 + 底部内嵌提交框；右侧为实时着色 Diff 画布。
 * 替代旧版「两张文件卡片 + 右侧孤立浮空提交卡」的失衡布局。
 */
export default function GitWorkspaceView({
  repo,
  staged,
  unstaged,
  busy,
  aiBusy,
  commitMessage,
  onCommitMessageChange,
  onCommit,
  onGenerateCommitMessage,
  onRun,
  onReadStagedDiff,
}: GitWorkspaceViewProps) {
  const [filter, setFilter] = useState('')
  const [stagedOpen, setStagedOpen] = useState(true)
  const [unstagedOpen, setUnstagedOpen] = useState(true)
  const [selected, setSelected] = useState<SelectedFileState | null>(null)
  const [rawDiff, setRawDiff] = useState('')
  const [diffLoading, setDiffLoading] = useState(false)
  const [diffError, setDiffError] = useState('')

  const stagedKey = useMemo(() => staged.map((item) => `${item.index}:${item.path}`).join('|'), [staged])

  const loadStagedDiff = useCallback(async () => {
    if (!staged.length) {
      setRawDiff('')
      setDiffError('')
      return
    }
    setDiffLoading(true)
    setDiffError('')
    try {
      const text = await onReadStagedDiff(repo.path)
      setRawDiff(text)
    } catch (err) {
      setDiffError(err instanceof Error ? err.message : '读取已暂存 Diff 失败')
    } finally {
      setDiffLoading(false)
    }
  }, [onReadStagedDiff, repo.path, staged.length])

  useEffect(() => {
    void loadStagedDiff()
  }, [loadStagedDiff, stagedKey])

  // 若选中的文件已被提交或移出当前区域，自动回退为全部视图
  const effectiveSelected = useMemo(() => {
    if (!selected) return null
    if (selected.area === 'staged' && staged.some((item) => item.path === selected.path)) return selected
    if (selected.area === 'unstaged' && unstaged.some((item) => item.path === selected.path)) return selected
    return null
  }, [selected, staged, unstaged])

  const sections = useMemo(() => parseUnifiedDiff(rawDiff), [rawDiff])

  const visibleSections = useMemo(() => {
    if (!effectiveSelected) return sections
    if (effectiveSelected.area === 'unstaged') return []
    const exact = sections.filter((section) => section.filePath === effectiveSelected.path)
    return exact.length > 0 ? exact : []
  }, [effectiveSelected, sections])

  const totalStats = useMemo(() => sectionStats(visibleSections), [visibleSections])

  const query = filter.trim().toLowerCase()
  const filteredStaged = useMemo(
    () => (query ? staged.filter((item) => item.path.toLowerCase().includes(query)) : staged),
    [query, staged],
  )
  const filteredUnstaged = useMemo(
    () => (query ? unstaged.filter((item) => item.path.toLowerCase().includes(query)) : unstaged),
    [query, unstaged],
  )

  if (repo.status.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-sheet/65 p-10">
        <ToolEmpty icon={GitCommitHorizontal} title="工作区干净" hint="所有改动均已提交，没有待处理文件" />
      </div>
    )
  }

  return (
    <ResizablePanelGroup direction="horizontal" className="min-h-0 flex-1">
      {/* 左侧栏：文件列表 + 底部内嵌提交框 */}
      <ResizablePanel defaultSize={32} minSize={24} maxSize={50} className="flex min-h-0 flex-col bg-sheet/85">
        {/* 顶部栏 */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line-soft px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-[12px] font-semibold text-ink">变更文件</span>
            <span className="rounded-full bg-wash px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
              {repo.status.length}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {unstaged.length > 0 && (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void onRun(['add', '-A'], '全部暂存')}>
                <Plus size={12} />全部暂存
              </Button>
            )}
            {staged.length > 0 && (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void onRun(['restore', '--staged', '--', '.'], '全部撤销暂存')}>
                <Minus size={12} />全部取消
              </Button>
            )}
          </div>
        </div>

        {/* 文件较多时才出现搜索框，保持小改动列表清爽 */}
        {repo.status.length > 6 && (
          <div className="shrink-0 border-b border-line-soft px-2.5 py-2">
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <Input
                inputSize="xs"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="筛选变更文件"
                className="pl-7 pr-6"
                aria-label="筛选变更文件"
              />
              {filter && (
                <button
                  type="button"
                  onClick={() => setFilter('')}
                  aria-label="清空筛选"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 可折叠文件分组列表 */}
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          {/* 已暂存 */}
          <section>
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line-soft bg-sheet/95 px-2.5 py-1.5 backdrop-blur-sm">
              <button
                type="button"
                data-no-ripple
                onClick={() => setStagedOpen((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold text-jade"
              >
                {stagedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>已暂存</span>
                <span className="rounded-full bg-jade-wash px-1.5 font-mono text-[10px] tabular-nums text-jade">
                  {filteredStaged.length}
                </span>
              </button>
              {staged.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRun(['restore', '--staged', '--', '.'], '撤销全部暂存')}
                  className="rounded px-1.5 py-0.5 text-[10px] text-faint transition hover:bg-wash hover:text-ink disabled:opacity-40"
                >
                  取消全部
                </button>
              )}
            </div>
            {stagedOpen && (
              filteredStaged.length === 0 ? (
                <p className="px-3.5 py-3 text-[11px] text-faint">{query ? '无匹配文件' : '暂未暂存任何文件'}</p>
              ) : (
                <div className="divide-y divide-line-soft/50">
                  {filteredStaged.map((item) => {
                    const meta = statusMeta(item.index, ' ')
                    const { dir, name } = splitFilePath(item.path)
                    const isActive = effectiveSelected?.area === 'staged' && effectiveSelected.path === item.path
                    return (
                      <div
                        key={`staged-${item.path}`}
                        className={`group flex items-center gap-2 px-2.5 py-1.5 transition-colors ${
                          isActive ? 'bg-cobalt-wash/80' : 'hover:bg-wash/70'
                        }`}
                      >
                        <button
                          type="button"
                          data-no-ripple
                          onClick={() => setSelected({ path: item.path, area: 'staged' })}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] font-mono text-[9.5px] font-bold ${meta.toneClass}`}
                            title={meta.label}
                          >
                            {meta.short}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate font-mono text-[11.5px] leading-tight ${isActive ? 'font-semibold text-cobalt' : 'font-medium text-ink'}`} title={item.path}>
                              {name}
                            </span>
                            {dir && <span className="block truncate font-mono text-[10px] leading-tight text-faint">{dir}</span>}
                          </span>
                        </button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void onRun(['restore', '--staged', '--', item.path], '撤销暂存')}
                          aria-label={`撤销暂存 ${name}`}
                          title="撤销暂存"
                          className="shrink-0 opacity-70 group-hover:opacity-100"
                        >
                          <Minus size={12} />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )
            )}
          </section>

          {/* 未暂存 */}
          <section className="border-t border-line-soft">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line-soft bg-sheet/95 px-2.5 py-1.5 backdrop-blur-sm">
              <button
                type="button"
                data-no-ripple
                onClick={() => setUnstagedOpen((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold text-ink-2"
              >
                {unstagedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>未暂存</span>
                <span className="rounded-full bg-wash px-1.5 font-mono text-[10px] tabular-nums text-ink-muted">
                  {filteredUnstaged.length}
                </span>
              </button>
              {unstaged.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRun(['add', '-A'], '全部暂存')}
                  className="rounded px-1.5 py-0.5 text-[10px] text-faint transition hover:bg-wash hover:text-ink disabled:opacity-40"
                >
                  暂存全部
                </button>
              )}
            </div>
            {unstagedOpen && (
              filteredUnstaged.length === 0 ? (
                <p className="px-3.5 py-3 text-[11px] text-faint">{query ? '无匹配文件' : '没有未暂存的修改'}</p>
              ) : (
                <div className="divide-y divide-line-soft/50">
                  {filteredUnstaged.map((item) => {
                    const meta = statusMeta(item.index === '?' ? '?' : ' ', item.worktree)
                    const { dir, name } = splitFilePath(item.path)
                    const isActive = effectiveSelected?.area === 'unstaged' && effectiveSelected.path === item.path
                    return (
                      <div
                        key={`unstaged-${item.path}`}
                        className={`group flex items-center gap-2 px-2.5 py-1.5 transition-colors ${
                          isActive ? 'bg-cobalt-wash/80' : 'hover:bg-wash/70'
                        }`}
                      >
                        <button
                          type="button"
                          data-no-ripple
                          onClick={() => setSelected({ path: item.path, area: 'unstaged' })}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] font-mono text-[9.5px] font-bold ${meta.toneClass}`}
                            title={meta.label}
                          >
                            {meta.short}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate font-mono text-[11.5px] leading-tight ${isActive ? 'font-semibold text-cobalt' : 'font-medium text-ink'}`} title={item.path}>
                              {name}
                            </span>
                            {dir && <span className="block truncate font-mono text-[10px] leading-tight text-faint">{dir}</span>}
                          </span>
                        </button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void onRun(['add', '--', item.path], '暂存')}
                          aria-label={`暂存 ${name}`}
                          title="暂存"
                          className="shrink-0 opacity-70 group-hover:opacity-100"
                        >
                          <Plus size={12} />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )
            )}
          </section>
        </div>

        {/* 底部内嵌提交区：贴合左侧栏底边，不再孤立浮在右侧空白里 */}
        <div className="shrink-0 border-t border-line-soft bg-sheet/95 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-ink-2">
              <GitBranch size={12} className="shrink-0 text-cobalt" />
              <span className="truncate">{repo.branch}</span>
            </span>
            <Button
              size="xs"
              variant="ghost"
              disabled={aiBusy || busy || staged.length === 0}
              onClick={onGenerateCommitMessage}
              className="shrink-0 text-cobalt hover:bg-cobalt-wash hover:text-cobalt-deep"
            >
              {aiBusy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
              {aiBusy ? '生成中…' : 'AI 生成'}
            </Button>
          </div>
          <Textarea
            value={commitMessage}
            onChange={(event) => onCommitMessageChange(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                onCommit()
              }
            }}
            placeholder="输入提交说明（Cmd/Ctrl + Enter 提交）"
            className="min-h-[82px] max-h-[160px] resize-y bg-wash/40 text-[12px] focus:bg-sheet"
          />
          <Button
            size="sm"
            className="mt-2 w-full"
            disabled={!commitMessage.trim() || staged.length === 0 || busy}
            onClick={onCommit}
          >
            <GitCommitHorizontal size={13} />
            {staged.length > 0 ? `提交已暂存改动 (${staged.length})` : '请先暂存文件'}
          </Button>
        </div>
      </ResizablePanel>

      <ResizableHandle variant="line" />

      {/* 右侧主画布：实时已暂存 Diff 预览 */}
      <ResizablePanel defaultSize={68} minSize={40} className="flex min-h-0 flex-col bg-desk/35">
        <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line-soft bg-sheet/85 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {effectiveSelected ? (
              <>
                <FileCode2 size={13} className="shrink-0 text-cobalt" />
                <span className="min-w-0 truncate font-mono text-[12px]">
                  <span className="font-semibold text-ink">{splitFilePath(effectiveSelected.path).name}</span>
                  {splitFilePath(effectiveSelected.path).dir && (
                    <span className="ml-1.5 text-[11px] text-faint">{splitFilePath(effectiveSelected.path).dir}</span>
                  )}
                </span>
              </>
            ) : (
              <>
                <FileDiff size={13} className="shrink-0 text-cobalt" />
                <span className="text-[12px] font-semibold text-ink">已暂存改动预览</span>
                {sections.length > 0 && (
                  <span className="rounded-full bg-wash px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
                    {sections.length} 个文件
                  </span>
                )}
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {effectiveSelected?.area !== 'unstaged' && (totalStats.additions > 0 || totalStats.deletions > 0) && (
              <span className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                <span className="text-jade">+{totalStats.additions}</span>
                <span className="text-danger">-{totalStats.deletions}</span>
              </span>
            )}
            {effectiveSelected && (
              <Button size="xs" variant="ghost" onClick={() => setSelected(null)}>
                显示全部
              </Button>
            )}
            {staged.length > 0 && (
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={diffLoading}
                onClick={() => void loadStagedDiff()}
                aria-label="刷新 Diff"
                title="刷新 Diff"
              >
                <RefreshCw size={12} className={diffLoading ? 'animate-spin' : ''} />
              </Button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-3 [scrollbar-gutter:stable]">
          {effectiveSelected?.area === 'unstaged' ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-wash text-faint">
                <FileDiff size={20} />
              </div>
              <div>
                <p className="text-[13px] font-medium text-ink">此文件尚未暂存</p>
                <p className="mt-1 text-[11.5px] text-ink-muted">暂存后即可在此查看着色 Diff 预览</p>
              </div>
              <Button
                size="sm"
                disabled={busy}
                onClick={async () => {
                  const path = effectiveSelected.path
                  const ok = await onRun(['add', '--', path], '暂存')
                  if (ok) setSelected({ path, area: 'staged' })
                }}
              >
                <Plus size={13} />暂存并预览
              </Button>
            </div>
          ) : diffError ? (
            <div className="rounded-[11px] border border-danger/25 bg-danger-wash/70 px-3 py-2 text-[12px] text-danger">
              {diffError}
            </div>
          ) : diffLoading && sections.length === 0 ? (
            <div className="flex h-full min-h-[200px] items-center justify-center gap-2 text-[12px] text-ink-muted">
              <Loader2 size={14} className="animate-spin text-cobalt" />
              正在加载 Diff…
            </div>
          ) : staged.length === 0 ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-wash text-faint">
                <FileDiff size={20} />
              </div>
              <div>
                <p className="text-[13px] font-medium text-ink">暂存区为空</p>
                <p className="mt-1 text-[11.5px] text-ink-muted">在左侧点击 + 暂存文件后，这里会显示实时 Diff</p>
              </div>
              {unstaged.length > 0 && (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void onRun(['add', '-A'], '全部暂存')}>
                  <Plus size={13} />全部暂存 ({unstaged.length})
                </Button>
              )}
            </div>
          ) : (
            <UnifiedDiffSections
              sections={visibleSections}
              emptyText={effectiveSelected ? '未找到该文件的文本 Diff（可能是二进制文件或无内容变更）' : '没有可显示的已暂存 Diff'}
              showFileHeader={!effectiveSelected}
            />
          )}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
