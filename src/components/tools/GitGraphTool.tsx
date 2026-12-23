import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  Download,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Server,
  Tag,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { platform } from '../../platform'
import type { GitCommit, GitCommitDetail, GitOperationRequest, GitRepositoryInfo } from '../../types/git'
import { useGitWorkspaceStore } from '../../store/gitWorkspaceStore'
import {
  Button,
  CopyButton,
  InlineConfirm,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  SpringSegmented,
  ToolBadge,
  ToolEmpty,
  ToolNotice,
  ToolShell,
  VirtualList,
  confirmAction,
} from '../ui'
import GitCommitDetailView from './git/GitCommitDetailView'
import GitWorkspaceView from './git/GitWorkspaceView'
import { chatCompletion, loadAiChannel } from '../../utils/aiChannel'
import {
  authorInitial,
  buildCommitGraph,
  formatFullDate,
  formatRelativeTime,
  parseCommitRefs,
  type GraphRowData,
} from './git/gitGraphUtils'

type GitPanel = 'history' | 'changes' | 'branches' | 'worktrees' | 'stashes' | 'remotes'

const ROW_HEIGHT = 44
const LANE_WIDTH = 14
const GRAPH_PAD = 12

/* ------------------------------------------------------------------ */
/* 连续泳道 SVG 提交图单元格                                           */
/* ------------------------------------------------------------------ */

function GraphCell({
  row,
  maxLanes,
  isSelected,
}: {
  row: GraphRowData
  maxLanes: number
  isSelected: boolean
}) {
  const width = Math.max(28, maxLanes * LANE_WIDTH + GRAPH_PAD)
  const midY = ROW_HEIGHT / 2
  const laneX = (lane: number) => GRAPH_PAD / 2 + lane * LANE_WIDTH + LANE_WIDTH / 2
  const cx = laneX(row.lane)

  return (
    <svg
      width={width}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
      className="shrink-0 overflow-hidden"
      aria-hidden="true"
    >
      {/* 直通本行的其他分支泳道 */}
      {row.passthroughLanes.map((item) => {
        const x = laneX(item.lane)
        return (
          <line
            key={`pass-${item.lane}`}
            x1={x}
            y1={0}
            x2={x}
            y2={ROW_HEIGHT}
            stroke={item.color}
            strokeWidth={1.75}
            strokeOpacity={0.75}
          />
        )
      })}

      {/* 从上一行汇入当前节点的连线 */}
      {row.incomingLanes.map((item) => {
        const x = laneX(item.lane)
        if (item.lane === row.lane) {
          return (
            <line
              key={`in-${item.lane}`}
              x1={x}
              y1={0}
              x2={cx}
              y2={midY}
              stroke={item.color}
              strokeWidth={1.75}
              strokeOpacity={0.85}
            />
          )
        }
        return (
          <path
            key={`in-${item.lane}`}
            d={`M ${x} 0 C ${x} ${midY * 0.6}, ${cx} ${midY * 0.4}, ${cx} ${midY}`}
            fill="none"
            stroke={item.color}
            strokeWidth={1.75}
            strokeOpacity={0.8}
          />
        )
      })}

      {/* 从当前节点发往父提交的连线 */}
      {row.parentConnections.map((conn, idx) => {
        const tx = laneX(conn.toLane)
        if (conn.toLane === row.lane) {
          return (
            <line
              key={`out-${idx}`}
              x1={cx}
              y1={midY}
              x2={tx}
              y2={ROW_HEIGHT}
              stroke={conn.color}
              strokeWidth={1.75}
              strokeOpacity={0.85}
            />
          )
        }
        return (
          <path
            key={`out-${idx}`}
            d={`M ${cx} ${midY} C ${cx} ${midY + (ROW_HEIGHT - midY) * 0.55}, ${tx} ${midY + (ROW_HEIGHT - midY) * 0.35}, ${tx} ${ROW_HEIGHT}`}
            fill="none"
            stroke={conn.color}
            strokeWidth={1.75}
            strokeOpacity={0.8}
          />
        )
      })}

      {/* 提交节点圆点 */}
      {isSelected && (
        <circle cx={cx} cy={midY} r={7.5} fill={row.color} fillOpacity={0.18} />
      )}
      <circle
        cx={cx}
        cy={midY}
        r={row.isMerge ? 4.5 : 3.8}
        fill={row.isMerge ? 'var(--cf-sheet)' : row.color}
        stroke={row.color}
        strokeWidth={row.isMerge ? 2 : 1.5}
      />
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* 主组件                                                              */
/* ------------------------------------------------------------------ */

export default function GitGraphTool() {
  const api = platform.native
  const available = platform.kind === 'electron'
  const { repositories, activePath, load: loadPrefs, remember, remove: removeRecent } = useGitWorkspaceStore()

  const [repo, setRepo] = useState<GitRepositoryInfo | null>(null)
  const [repoPath, setRepoPath] = useState('')
  const [repoMenuOpen, setRepoMenuOpen] = useState(false)
  const [selectedHash, setSelectedHash] = useState<string>('')
  const [detail, setDetail] = useState<GitCommitDetail | null>(null)
  const [panel, setPanel] = useState<GitPanel>('history')
  const [filter, setFilter] = useState('')
  const [commitMessage, setCommitMessage] = useState('')
  const [branchName, setBranchName] = useState('')
  const [worktreePath, setWorktreePath] = useState('')
  const [worktreeBranch, setWorktreeBranch] = useState('')
  const [remoteName, setRemoteName] = useState('origin')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [stashMessage, setStashMessage] = useState('')
  const [tagName, setTagName] = useState('')
  const [cloneUrl, setCloneUrl] = useState('')
  const [cloneDestination, setCloneDestination] = useState('')
  const [showRemoteBranches, setShowRemoteBranches] = useState(false)
  const [busy, setBusy] = useState(false)
  const [operation, setOperation] = useState('')
  const [activeRequestId, setActiveRequestId] = useState('')
  const [output, setOutput] = useState('')
  const [outputExpanded, setOutputExpanded] = useState(false)
  const [error, setError] = useState('')
  const [aiBusy, setAiBusy] = useState(false)

  const loadRepository = useCallback(async (path: string) => {
    setBusy(true)
    setError('')
    try {
      const next = await api.gitInspectRepository(path)
      setRepo(next)
      setRepoPath(next.path)
      setSelectedHash('')
      setDetail(null)
      await remember({ path: next.path, name: next.name, lastOpenedAt: Date.now(), lastBranch: next.branch })
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取仓库失败')
    } finally {
      setBusy(false)
    }
  }, [api, remember])

  useEffect(() => { void loadPrefs() }, [loadPrefs])
  useEffect(() => {
    if (!api.onGitProgress) return
    return api.onGitProgress((event) => {
      if (event.phase === 'start') setOutput('')
      if (event.phase === 'output' && event.text) setOutput((current) => `${current}${event.text}`.slice(-12000))
      if (event.phase === 'done' && event.result?.stderr) {
        setOutput((current) => `${current}\n${event.result?.stderr}`.slice(-12000))
      }
    })
  }, [api])
  useEffect(() => {
    if (!repo && activePath) void loadRepository(activePath)
  }, [activePath, loadRepository, repo])

  const run = useCallback(async (args: string[], name: string, path = repoPath) => {
    if (!path) return false
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setBusy(true)
    setOperation(name)
    setActiveRequestId(requestId)
    setError('')
    setOutput('')
    const request: GitOperationRequest = { requestId, repoPath: path, args, operation: name }
    try {
      const result = await api.gitRun(request)
      const combined = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
      setOutput(combined)
      if (!result.ok) {
        const rawError = result.error || result.stderr || `${name}失败`
        setError(
          /validation failed|does not point back to/i.test(rawError)
            ? `${rawError}。这条工作树的元数据已损坏，请在“工作树”页面使用“修复并移除”，不要直接重复移除。`
            : rawError,
        )
        setOutputExpanded(Boolean(combined))
      } else {
        await loadRepository(path)
      }
      return result.ok
    } catch (err) {
      setError(err instanceof Error ? err.message : `${name}失败`)
      return false
    } finally {
      setBusy(false)
      setOperation('')
      setActiveRequestId('')
    }
  }, [api, loadRepository, repoPath])

  const pickRepository = async () => {
    setRepoMenuOpen(false)
    const path = await api.gitPickRepository()
    if (path) await loadRepository(path)
  }

  const selectCommit = useCallback(async (commit: GitCommit) => {
    setSelectedHash(commit.hash)
    setError('')
    try {
      setDetail(await api.gitInspectCommit(repoPath, commit.hash))
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取提交详情失败')
    }
  }, [api, repoPath])

  const selectCommitByHash = useCallback(async (hash: string) => {
    const match = repo?.commits.find((c) => c.hash === hash || c.hash.startsWith(hash))
    if (match) {
      setPanel('history')
      await selectCommit(match)
    } else if (repoPath) {
      setPanel('history')
      setSelectedHash(hash)
      try {
        setDetail(await api.gitInspectCommit(repoPath, hash))
      } catch (err) {
        setError(err instanceof Error ? err.message : '读取提交详情失败')
      }
    }
  }, [repo?.commits, repoPath, selectCommit])

  const cloneRepository = async () => {
    if (!cloneUrl.trim() || !cloneDestination.trim()) {
      setError('请填写 Clone 地址和目标目录')
      return
    }
    const requestId = `${Date.now()}-clone`
    setBusy(true)
    setOperation('Clone 仓库')
    setActiveRequestId(requestId)
    setError('')
    setOutput('')
    try {
      const result = await api.gitClone({ requestId, url: cloneUrl.trim(), destination: cloneDestination.trim() })
      const combined = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
      setOutput(combined)
      if (!result.ok) {
        setError(result.error || result.stderr || 'Clone 失败')
        setOutputExpanded(true)
      } else {
        await loadRepository(cloneDestination.trim())
        setCloneUrl('')
        setCloneDestination('')
        setPanel('history')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clone 失败')
    } finally {
      setBusy(false)
      setOperation('')
      setActiveRequestId('')
    }
  }

  const confirmRun = async (title: string, description: string, args: string[], name: string) => {
    if (await confirmAction({ title, description, confirmText: '继续', danger: true })) {
      await run(args, name)
    }
  }

  const handleCommit = async () => {
    if (!commitMessage.trim() || staged.length === 0 || busy) return
    if (await run(['commit', '-m', commitMessage.trim()], '提交')) {
      setCommitMessage('')
    }
  }

  const generateCommitMessage = async () => {
    if (!repoPath || staged.length === 0 || aiBusy || busy) return
    setAiBusy(true)
    setError('')
    try {
      const diff = await api.gitStagedDiff(repoPath)
      if (!diff.trim()) {
        setError('暂存区没有可供 AI 分析的 diff')
        return
      }
      const config = await loadAiChannel()
      if (diff.length > 200000) {
        setError('暂存 diff 过大，暂时无法让 AI 一次分析；请拆分后再生成')
        return
      }
      const result = await chatCompletion([
        {
          role: 'system',
          content: '你是 Git 提交说明助手。根据已暂存的 unified diff，生成一条简洁、准确的中文 Git commit message。只输出提交说明正文，不要 Markdown、引号、前缀或解释。优先使用“动词 + 改动对象”的格式，最多两行。',
        },
        { role: 'user', content: `请为以下已暂存改动生成提交说明：\\n\\n${diff}` },
      ], { temperature: 0.2, maxTokens: 160 }, config)
      if (!result.ok) {
        setError(result.error || 'AI 生成提交说明失败')
        return
      }
      setCommitMessage(result.text.trim().replace(/^```[a-z]*\\n?/i, '').replace(/```$/i, '').replace(/^['"]|['"]$/g, '').trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 生成提交说明失败')
    } finally {
      setAiBusy(false)
    }
  }

  const visibleCommits = useMemo(() => {
    const query = filter.trim().toLowerCase()
    const list = repo?.commits ?? []
    if (!query) return list
    return list.filter((commit) => `${commit.subject} ${commit.authorName} ${commit.hash} ${commit.refs.join(' ')}`.toLowerCase().includes(query))
  }, [filter, repo])

  const graph = useMemo(() => buildCommitGraph(visibleCommits), [visibleCommits])
  const staged = useMemo(() => repo?.status.filter((item) => item.index !== ' ' && item.index !== '?') ?? [], [repo?.status])
  const unstaged = useMemo(() => repo?.status.filter((item) => item.worktree !== ' ' || item.index === '?') ?? [], [repo?.status])
  const localBranches = useMemo(() => repo?.branches.filter((ref) => !ref.remote) ?? [], [repo?.branches])
  const remoteBranches = useMemo(() => repo?.branches.filter((ref) => ref.remote) ?? [], [repo?.branches])
  const primaryRemote = repo?.remotes[0]?.name
  const worktreeByBranch = useMemo(() => new Map(repo?.worktrees.filter((item) => item.branch).map((item) => [item.branch, item.path]) ?? []), [repo?.worktrees])

  if (!available) {
    return (
      <ToolShell icon={GitBranch} title="Git 工作台">
        <ToolNotice tone="info" icon={Terminal}>Git 工作台需要调用本机 Git，只支持 devNotes 桌面版。</ToolNotice>
      </ToolShell>
    )
  }

  const tabOptions = [
    { value: 'history' as const, label: '提交历史', icon: GitCommitHorizontal },
    {
      value: 'changes' as const,
      label: repo && repo.status.length > 0 ? `工作区 ${repo.status.length}` : '工作区',
      icon: FileDiff,
    },
    { value: 'branches' as const, label: '分支', icon: GitBranch },
    { value: 'worktrees' as const, label: '工作树', icon: GitBranch },
    { value: 'stashes' as const, label: '暂存与标签', icon: Archive },
    { value: 'remotes' as const, label: '远程', icon: Cloud },
  ]

  const headerActions = (
    <div className="flex items-center gap-1.5">
      {/* 仓库切换下拉浮层 */}
      <Popover open={repoMenuOpen} onOpenChange={setRepoMenuOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" className="max-w-[200px] gap-1.5">
            <FolderGit2 size={13} className="shrink-0 text-cobalt" />
            <span className="truncate">{repo?.name ?? '选择仓库'}</span>
            <ChevronDown size={12} className="shrink-0 text-faint" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[300px] p-1.5">
          <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-faint">
            最近仓库
          </div>
          {repositories.length === 0 ? (
            <p className="px-2 py-3 text-center text-[11.5px] text-ink-muted">暂无历史仓库</p>
          ) : (
            <div className="flex max-h-[240px] flex-col gap-0.5 overflow-y-auto">
              {repositories.map((item) => {
                const isCurrent = item.path === repoPath
                return (
                  <div
                    key={item.path}
                    className={`group flex items-center gap-2 rounded-[8px] px-2 py-1.5 transition-colors ${
                      isCurrent ? 'bg-cobalt-wash' : 'hover:bg-wash'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setRepoMenuOpen(false)
                        void loadRepository(item.path)
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-cobalt">
                        {isCurrent ? <Check size={13} /> : <FolderGit2 size={12} className="text-faint" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] font-semibold text-ink">{item.name}</span>
                          {item.lastBranch && (
                            <span className="shrink-0 rounded bg-wash-strong/80 px-1 py-0.2 font-mono text-[9.5px] text-ink-muted">
                              {item.lastBranch}
                            </span>
                          )}
                        </span>
                        <span className="block truncate font-mono text-[10px] text-faint">{item.path}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeRecent(item.path)}
                      aria-label={`移除记录 ${item.name}`}
                      className="rounded p-1 text-faint opacity-0 transition hover:bg-danger-wash hover:text-danger group-hover:opacity-100"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          <div className="mt-1.5 flex gap-1.5 border-t border-line-soft pt-1.5">
            <Button size="sm" variant="secondary" className="flex-1" onClick={() => void pickRepository()}>
              <FolderGit2 size={12} />打开本地
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="flex-1"
              onClick={() => {
                setRepoMenuOpen(false)
                setPanel('remotes')
              }}
            >
              <Download size={12} />Clone
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {/* 快捷远程同步操作 */}
      {repo && primaryRemote && (
        <>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(['fetch', primaryRemote, '--prune'], 'Fetch')}
            title={`Fetch ${primaryRemote}`}
          >
            <Cloud size={13} />
            <span className="hidden lg:inline">Fetch</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(['pull', '--ff-only', primaryRemote, repo.branch], 'Pull')}
            title={`Pull ${primaryRemote}/${repo.branch}`}
          >
            <Download size={13} />
            <span className="hidden lg:inline">Pull</span>
            {repo.behind > 0 && (
              <span className="rounded-full bg-ochre-wash px-1.5 font-mono text-[10px] font-semibold text-ochre tabular-nums">
                {repo.behind}
              </span>
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(['push', primaryRemote, repo.branch], 'Push')}
            title={`Push ${primaryRemote}/${repo.branch}`}
          >
            <Upload size={13} />
            <span className="hidden lg:inline">Push</span>
            {repo.ahead > 0 && (
              <span className="rounded-full bg-cobalt-wash px-1.5 font-mono text-[10px] font-semibold text-cobalt tabular-nums">
                {repo.ahead}
              </span>
            )}
          </Button>
        </>
      )}

      {repo && (
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => void loadRepository(repo.path)}
          disabled={busy}
          aria-label="刷新仓库"
          title="刷新"
        >
          <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />
        </Button>
      )}
    </div>
  )

  return (
    <ToolShell
      icon={GitBranch}
      title="Git 工作台"
      badge={repo ? <ToolBadge tone={repo.isDetached ? 'amber' : 'emerald'}>{repo.branch}</ToolBadge> : undefined}
      actions={headerActions}
      scroll={false}
      contentClassName="p-0"
    >
      <div className="relative flex h-full min-h-0 flex-col overflow-hidden">
        {/* 二级视图导航条 */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-sheet/65 px-4 py-2">
          <div className="min-w-0 overflow-x-auto scrollbar-hide">
            <SpringSegmented
              value={panel}
              options={tabOptions}
              onChange={setPanel}
              size="sm"
              motion="spring"
              ariaLabel="Git 视图切换"
            />
          </div>
          {repo && (
            <div className="hidden min-w-0 items-center gap-3 text-[11px] text-ink-muted md:flex">
              <span className="flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${repo.status.length === 0 ? 'bg-jade' : 'bg-ochre'}`} />
                <span>{repo.status.length === 0 ? '工作区干净' : `${repo.status.length} 项待处理`}</span>
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-faint">{repo.commits.length} commits</span>
              <span className="max-w-[240px] truncate font-mono text-[10px] text-faint" title={repoPath}>{repoPath}</span>
            </div>
          )}
        </div>

        {/* 冲突与错误提示条 */}
        {repo?.conflict.kind && (
          <div className="shrink-0 px-4 pt-2.5">
            <ToolNotice tone="warn" icon={AlertTriangle}>
              当前处于 {repo.conflict.kind} 状态，存在 {repo.conflict.files.length} 个冲突文件：{repo.conflict.files.slice(0, 3).join('、')}
              {repo.conflict.files.length > 3 ? ' 等' : ''}
            </ToolNotice>
          </div>
        )}
        {error && (
          <div className="shrink-0 px-4 pt-2.5">
            <div className="flex items-start justify-between gap-2 rounded-[11px] border border-danger/25 bg-danger-wash/75 px-3 py-2 text-[12px] text-danger">
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="关闭错误提示"
                className="shrink-0 rounded p-0.5 hover:bg-danger/10"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {/* 主内容区 */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-sheet/65">
          {/* 未打开仓库时的引导页（含最近仓库快捷卡片） */}
          {!repo && panel !== 'remotes' && (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
              <div className="w-full max-w-[560px] text-center">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-[14px] bg-cobalt-wash text-cobalt">
                  <FolderGit2 size={24} />
                </div>
                <h2 className="text-[16px] font-semibold text-ink">打开一个 Git 仓库</h2>
                <p className="mt-1.5 text-[12.5px] text-ink-muted">
                  浏览连续泳道提交图、查看着色 Diff、暂存提交改动与管理分支。
                </p>
                <div className="mt-5 flex items-center justify-center gap-2.5">
                  <Button size="default" onClick={() => void pickRepository()}>
                    <FolderGit2 size={14} />打开本地仓库
                  </Button>
                  <Button size="default" variant="outline" onClick={() => setPanel('remotes')}>
                    <Download size={14} />Clone 远程仓库
                  </Button>
                </div>

                {repositories.length > 0 && (
                  <div className="mt-8 text-left">
                    <div className="mb-2 px-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
                      最近打开
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {repositories.slice(0, 6).map((item) => (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => void loadRepository(item.path)}
                          className="group flex flex-col gap-1 rounded-[12px] border border-line bg-sheet/90 p-3 text-left transition hover:border-cobalt-line hover:bg-cobalt-wash/35"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12.5px] font-semibold text-ink group-hover:text-cobalt">
                              {item.name}
                            </span>
                            {item.lastBranch && (
                              <span className="shrink-0 rounded-[5px] bg-wash px-1.5 py-0.5 font-mono text-[9.5px] text-ink-muted">
                                {item.lastBranch}
                              </span>
                            )}
                          </div>
                          <span className="truncate font-mono text-[10px] text-faint">{item.path}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ============ 视图一：提交历史（连续泳道图 + 分栏详情） ============ */}
          {repo && panel === 'history' && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <ResizablePanelGroup direction="horizontal" className="min-h-0 flex-1">
                <ResizablePanel defaultSize={detail ? 56 : 100} minSize={36} className="flex min-h-0 flex-col bg-sheet/75">
                  {/* 搜索与统计栏 */}
                  <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 py-2">
                    <div className="relative flex-1 max-w-[340px]">
                      <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                      <Input
                        inputSize="sm"
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                        placeholder="筛选提交说明、作者、分支或哈希"
                        className="pl-7 pr-7"
                        aria-label="搜索提交"
                      />
                      {filter && (
                        <button
                          type="button"
                          onClick={() => setFilter('')}
                          aria-label="清空搜索"
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-faint">
                      {visibleCommits.length} / {repo.commits.length}
                    </span>
                  </div>

                  {/* 连续提交图列表：固定行高虚拟化，避免切换历史页一次挂载数百行 */}
                  {graph.rows.length === 0 ? (
                    <div className="flex min-h-0 flex-1 items-center justify-center p-8">
                      <ToolEmpty icon={GitCommitHorizontal} title="没有匹配的提交" hint="尝试换一个关键词或清空筛选条件" />
                    </div>
                  ) : (
                    <VirtualList
                      items={graph.rows}
                      rowHeight={ROW_HEIGHT}
                      getRowKey={(row) => row.commit.hash}
                      className="min-h-0 flex-1 [scrollbar-gutter:stable]"
                      renderRow={(row) => {
                        const isSelected = selectedHash === row.commit.hash
                        const parsedRefs = parseCommitRefs(row.commit.refs)
                        return (
                          <button
                            type="button"
                            data-no-ripple
                            onClick={() => void selectCommit(row.commit)}
                            aria-pressed={isSelected}
                            className={`group flex h-[44px] w-full items-center gap-2.5 border-b border-line-soft/60 px-3 text-left transition-colors ${isSelected ? 'bg-cobalt-wash/80' : 'hover:bg-wash/75'}`}
                          >
                            <GraphCell row={row} maxLanes={graph.maxLanes} isSelected={isSelected} />
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              {parsedRefs.length > 0 && <span className="flex shrink-0 items-center gap-1">{parsedRefs.slice(0, 3).map((ref) => {
                                const cls = ref.kind === 'head' ? 'bg-cobalt text-sheet' : ref.kind === 'branch' ? 'bg-jade-wash text-jade border border-jade/20' : ref.kind === 'tag' ? 'bg-ochre-wash text-ochre border border-ochre/20' : 'bg-wash-strong text-ink-muted'
                                return <span key={ref.raw} className={`inline-flex max-w-[120px] items-center gap-0.5 truncate rounded-[5px] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold leading-none ${cls}`} title={ref.raw}>{ref.kind === 'tag' && <Tag size={9} className="shrink-0" />}{ref.kind === 'branch' && <GitBranch size={9} className="shrink-0" />}<span className="truncate">{ref.label}</span></span>
                              })}</span>}
                              <span className={`min-w-0 flex-1 truncate text-[12.5px] ${isSelected ? 'font-semibold text-cobalt' : 'font-medium text-ink'}`} title={row.commit.subject}>{row.commit.subject || '无提交说明'}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2.5 text-[11px] text-ink-muted"><span className="hidden items-center gap-1.5 sm:inline-flex"><span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-wash-strong text-[9.5px] font-semibold text-ink-2" aria-hidden="true">{authorInitial(row.commit.authorName)}</span><span className="max-w-[92px] truncate">{row.commit.authorName || '未知'}</span></span><span className="hidden w-[62px] text-right text-[10.5px] tabular-nums text-faint lg:inline-block" title={formatFullDate(row.commit.timestamp)}>{formatRelativeTime(row.commit.timestamp)}</span><span className="w-[62px] text-right font-mono text-[10.5px] tabular-nums text-faint group-hover:text-ink-2">{row.commit.shortHash}</span></div>
                          </button>
                        )
                      }}
                    />
                  )}
                </ResizablePanel>

                {detail && (
                  <>
                    <ResizableHandle variant="line" />
                    <ResizablePanel defaultSize={44} minSize={28} className="min-h-0">
                      <GitCommitDetailView
                        detail={detail}
                        onClose={() => {
                          setDetail(null)
                          setSelectedHash('')
                        }}
                        onSelectParent={(hash) => void selectCommitByHash(hash)}
                      />
                    </ResizablePanel>
                  </>
                )}
              </ResizablePanelGroup>
            </div>
          )}

          {/* ============ 视图二：工作区改动与提交 ============ */}
          {repo && panel === 'changes' && (
            <GitWorkspaceView
              repo={repo}
              staged={staged}
              unstaged={unstaged}
              busy={busy}
              aiBusy={aiBusy}
              commitMessage={commitMessage}
              onCommitMessageChange={setCommitMessage}
              onCommit={() => void handleCommit()}
              onGenerateCommitMessage={() => void generateCommitMessage()}
              onRun={(args, opName) => run(args, opName)}
              onReadStagedDiff={(path) => api.gitStagedDiff(path)}
            />
          )}

          {/* ============ 视图三：分支管理 ============ */}
          {repo && panel === 'branches' && (
            <div className="min-h-0 flex-1 overflow-y-scroll p-4">
              <div className="mx-auto flex max-w-[820px] flex-col gap-4">
                {/* 新建分支条 */}
                <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-line bg-sheet/90 p-3">
                  <GitBranch size={14} className="shrink-0 text-cobalt" />
                  <Input
                    inputSize="sm"
                    value={branchName}
                    onChange={(event) => setBranchName(event.target.value)}
                    placeholder="输入新分支名称（例如 feature/login）"
                    className="min-w-[200px] flex-1"
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && branchName.trim()) {
                        void run(['switch', '-c', branchName.trim()], '创建并切换分支').then((ok) => {
                          if (ok) setBranchName('')
                        })
                      }
                    }}
                  />
                  <Button
                    size="sm"
                    disabled={!branchName.trim() || busy}
                    onClick={async () => {
                      if (await run(['switch', '-c', branchName.trim()], '创建并切换分支')) setBranchName('')
                    }}
                  >
                    <Plus size={13} />创建并切换
                  </Button>
                </div>

                {/* 本地分支 */}
                <section className="overflow-hidden rounded-[14px] border border-line bg-sheet/92">
                  <div className="flex items-center justify-between border-b border-line-soft bg-wash/60 px-4 py-2">
                    <span className="text-[11.5px] font-semibold text-ink-2">
                      本地分支 <span className="ml-1 font-mono text-[10.5px] text-faint tabular-nums">{localBranches.length}</span>
                    </span>
                  </div>
                  <div className="divide-y divide-line-soft">
                    {localBranches.map((ref) => {
                      const isCurrent = ref.shortName === repo.branch
                      const occupiedPath = worktreeByBranch.get(ref.shortName)
                      const occupiedElsewhere = Boolean(occupiedPath && !isCurrent)
                      return (
                        <div
                          key={ref.name}
                          className={`flex flex-wrap items-center gap-2.5 px-4 py-2.5 transition-colors ${
                            isCurrent ? 'bg-cobalt-wash/45' : 'hover:bg-wash/50'
                          }`}
                        >
                          <GitBranch size={14} className={isCurrent ? 'shrink-0 text-cobalt' : 'shrink-0 text-faint'} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-[12.5px] font-semibold text-ink">{ref.shortName}</span>
                              {isCurrent && <ToolBadge tone="emerald">当前</ToolBadge>}
                              {occupiedElsewhere && <ToolBadge tone="amber">工作树占用</ToolBadge>}
                            </div>
                            <span className="font-mono text-[10px] text-faint">{ref.commit.slice(0, 8)}</span>
                            {occupiedElsewhere && <span className="mt-0.5 block truncate font-mono text-[9.5px] text-ochre" title={occupiedPath}>占用：{occupiedPath}</span>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isCurrent && (
                              <>
                                <Button size="xs" variant="secondary" disabled={busy || occupiedElsewhere} title={occupiedElsewhere ? `该分支已被工作树占用：${occupiedPath}` : undefined} onClick={() => void run(['switch', ref.shortName], '切换分支')}>
                                  切换
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => void run(['merge', ref.shortName], `合并 ${ref.shortName}`)}
                                  title={`合并 ${ref.shortName} 到 ${repo.branch}`}
                                >
                                  <GitMerge size={12} />合并
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => void run(['rebase', ref.shortName], `变基到 ${ref.shortName}`)}
                                >
                                  变基
                                </Button>
                                <InlineConfirm
                                  size="xs"
                                  label="删除"
                                  confirmLabel="确认删除"
                                  disabled={busy || Boolean(occupiedPath)}
                                  onConfirm={() => void run(['branch', '-d', ref.shortName], '删除分支')}
                                />
                                <Button
                                  size="xs"
                                  variant="destructive"
                                  disabled={busy || Boolean(occupiedPath)}
                                  onClick={async () => {
                                    if (await confirmAction({
                                      title: '强制删除分支',
                                      description: `分支 ${ref.shortName} 可能包含未合并提交。强制删除只删除分支指针，不会删除提交对象，但之后不容易找回。确认继续？`,
                                      confirmText: '强制删除',
                                      danger: true,
                                    })) {
                                      await run(['branch', '-D', ref.shortName], '强制删除分支')
                                    }
                                  }}
                                >
                                  强删
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>

                {/* 远程分支（可折叠） */}
                {remoteBranches.length > 0 && (
                  <section className="overflow-hidden rounded-[14px] border border-line bg-sheet/85">
                    <button
                      type="button"
                      data-no-ripple
                      onClick={() => setShowRemoteBranches((v) => !v)}
                      className="flex w-full items-center justify-between bg-wash/45 px-4 py-2 text-left transition-colors hover:bg-wash/75"
                    >
                      <span className="flex items-center gap-2 text-[11.5px] font-semibold text-ink-2">
                        {showRemoteBranches ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>远程分支</span>
                        <span className="font-mono text-[10.5px] text-faint tabular-nums">{remoteBranches.length}</span>
                      </span>
                    </button>
                    {showRemoteBranches && (
                      <div className="divide-y divide-line-soft border-t border-line-soft">
                        {remoteBranches.map((ref) => (
                          <div key={ref.name} className="flex items-center gap-2.5 px-4 py-2">
                            <Cloud size={13} className="shrink-0 text-faint" />
                            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-muted">{ref.shortName}</span>
                            <span className="font-mono text-[10px] text-faint">{ref.commit.slice(0, 8)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}
              </div>
            </div>
          )}

          {/* ============ 视图四：Worktree 管理 ============ */}
          {repo && panel === 'worktrees' && (
            <div className="min-h-0 flex-1 overflow-y-scroll p-4">
              <div className="mx-auto flex max-w-[960px] flex-col gap-4">
                <section className="overflow-hidden rounded-[16px] border border-line bg-sheet/92">
                  <div className="flex items-center justify-between border-b border-line-soft bg-wash/55 px-4 py-2.5">
                    <span className="flex items-center gap-2 text-[12.5px] font-semibold text-ink"><GitBranch size={14} className="text-cobalt" />工作树列表</span>
                    <span className="font-mono text-[10.5px] text-faint tabular-nums">{repo.worktrees.length}</span>
                  </div>
                  <div className="divide-y divide-line-soft">
                    {repo.worktrees.map((worktree) => {
                      const isCurrent = worktree.path === repo.path
                      return (
                        <div key={worktree.path} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${isCurrent ? 'bg-cobalt-wash/45' : 'hover:bg-wash/45'}`}>
                          <GitBranch size={14} className={isCurrent ? 'text-cobalt' : 'text-faint'} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2"><span className="text-[12px] font-semibold text-ink">{worktree.branch || (worktree.detached ? '分离 HEAD' : '未命名工作树')}</span>{isCurrent && <ToolBadge tone="emerald">当前仓库</ToolBadge>}{worktree.bare && <ToolBadge tone="brand">裸仓库</ToolBadge>}</div>
                            <p className="mt-1 truncate font-mono text-[10px] text-ink-muted" title={worktree.path}>{worktree.path}</p>
                            {worktree.locked && <p className="mt-0.5 text-[10px] text-ochre">已锁定：{worktree.locked}</p>}
                            {worktree.prunable && <p className="mt-0.5 text-[10px] text-danger">可清理：{worktree.prunable}</p>}
                          </div>
                          {!isCurrent && (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <InlineConfirm size="xs" label="移除" confirmLabel="确认移除" onConfirm={() => void run(['worktree', 'remove', worktree.path], '移除工作树')} />
                              <InlineConfirm
                                size="xs"
                                label="修复并移除"
                                confirmLabel="确认修复并移除"
                                onConfirm={() => {
                                  void (async () => {
                                    const repaired = await run(['worktree', 'repair', worktree.path], '修复工作树')
                                    if (repaired) await run(['worktree', 'remove', worktree.path], '移除工作树')
                                  })()
                                }}
                              />
                              {worktree.prunable && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => void run(['worktree', 'prune', '--expire', 'now'], '清理失效工作树记录')}
                                >
                                  清理记录
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                    {repo.worktrees.length === 0 && <ToolEmpty icon={GitBranch} title="没有工作树" hint="Git 主工作树通常至少会显示一条记录" />}
                  </div>
                </section>
                <section className="rounded-[16px] border border-line bg-sheet/92 p-4">
                  <h3 className="text-[12.5px] font-semibold text-ink">创建工作树</h3>
                  <p className="mt-1 text-[11px] text-ink-muted">创建后可在不同目录同时打开另一个分支；Git 会阻止同一分支被重复 checkout。</p>
                  <div className="mt-3 flex flex-wrap gap-2"><Input inputSize="sm" value={worktreePath} onChange={(event) => setWorktreePath(event.target.value)} placeholder="工作树绝对路径" aria-label="工作树路径" className="min-w-[220px] flex-1" /><Input inputSize="sm" value={worktreeBranch} onChange={(event) => setWorktreeBranch(event.target.value)} placeholder="分支名" aria-label="工作树分支" className="min-w-[160px] flex-1" /><Button size="sm" disabled={!worktreePath.trim() || !worktreeBranch.trim() || busy} onClick={async () => { if (await run(['worktree', 'add', worktreePath.trim(), worktreeBranch.trim()], '创建工作树')) { setWorktreePath(''); setWorktreeBranch('') } }}>创建</Button></div>
                </section>
              </div>
            </div>
          )}

          {/* ============ 视图五：Stash 与 Tags ============ */}
          {repo && panel === 'stashes' && (
            <div className="min-h-0 flex-1 overflow-y-scroll p-4">
              <div className="mx-auto grid max-w-[960px] grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Stash 卡片 */}
                <section className="flex flex-col overflow-hidden rounded-[16px] border border-line bg-sheet/92">
                  <div className="border-b border-line-soft bg-wash/55 px-4 py-2.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                        <Archive size={14} className="text-cobalt" />
                        Stash 暂存区
                      </span>
                      <span className="font-mono text-[10.5px] text-faint tabular-nums">{repo.stashes.length}</span>
                    </div>
                  </div>
                  <div className="flex gap-2 border-b border-line-soft p-3">
                    <Input
                      inputSize="sm"
                      value={stashMessage}
                      onChange={(event) => setStashMessage(event.target.value)}
                      placeholder="输入暂存说明（可选）"
                      className="flex-1"
                    />
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        if (await run(['stash', 'push', '-u', '-m', stashMessage.trim() || 'devNotes stash'], '保存 Stash')) {
                          setStashMessage('')
                        }
                      }}
                    >
                      <Plus size={13} />暂存
                    </Button>
                  </div>
                  <div className="flex-1">
                    {repo.stashes.length === 0 ? (
                      <div className="p-8">
                        <ToolEmpty icon={Archive} title="还没有 Stash" hint="临时保存未完成的工作，切换分支更安心" />
                      </div>
                    ) : (
                      <div className="divide-y divide-line-soft">
                        {repo.stashes.map((stash) => (
                          <div key={stash.hash} className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-wash/45">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[12px] font-medium text-ink" title={stash.subject}>{stash.subject}</p>
                              <p className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-faint">
                                <span>stash@{`{${stash.index}}`}</span>
                                {stash.timestamp > 0 && <span>{formatRelativeTime(stash.timestamp)}</span>}
                              </p>
                            </div>
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => void run(['stash', 'pop', `stash@{${stash.index}}`], '恢复 Stash')}
                            >
                              恢复
                            </Button>
                            <InlineConfirm
                              size="xs"
                              label="删除"
                              confirmLabel="确认"
                              onConfirm={() => void run(['stash', 'drop', `stash@{${stash.index}}`], '删除 Stash')}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>

                {/* Tags 卡片 */}
                <section className="flex flex-col overflow-hidden rounded-[16px] border border-line bg-sheet/92">
                  <div className="border-b border-line-soft bg-wash/55 px-4 py-2.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                        <Tag size={14} className="text-ochre" />
                        标签（Tags）
                      </span>
                      <span className="font-mono text-[10.5px] text-faint tabular-nums">{repo.tags.length}</span>
                    </div>
                  </div>
                  <div className="flex gap-2 border-b border-line-soft p-3">
                    <Input
                      inputSize="sm"
                      value={tagName}
                      onChange={(event) => setTagName(event.target.value)}
                      placeholder="例如 v1.0.0"
                      className="flex-1"
                    />
                    <Button
                      size="sm"
                      disabled={!tagName.trim() || busy}
                      onClick={async () => {
                        if (await run(['tag', tagName.trim()], '创建 Tag')) setTagName('')
                      }}
                    >
                      <Plus size={13} />创建
                    </Button>
                  </div>
                  <div className="max-h-[420px] flex-1 overflow-y-auto">
                    {repo.tags.length === 0 ? (
                      <div className="p-8">
                        <ToolEmpty icon={Tag} title="还没有标签" hint="为当前 HEAD 提交打上版本标记" />
                      </div>
                    ) : (
                      <div className="divide-y divide-line-soft">
                        {repo.tags.map((tag) => (
                          <div key={tag.name} className="flex items-center gap-2.5 px-4 py-2 hover:bg-wash/45">
                            <Tag size={12} className="shrink-0 text-ochre" />
                            <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-medium text-ink">
                              {tag.shortName}
                            </span>
                            <button
                              type="button"
                              onClick={() => void selectCommitByHash(tag.commit)}
                              className="rounded-[5px] bg-wash px-1.5 py-0.5 font-mono text-[10px] text-cobalt hover:bg-cobalt-wash"
                            >
                              {tag.commit.slice(0, 8)}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* ============ 视图五：远程仓库与 Clone ============ */}
          {panel === 'remotes' && (
            <div className="min-h-0 flex-1 overflow-y-scroll p-4">
              <div className="mx-auto grid max-w-[960px] grid-cols-1 gap-4 lg:grid-cols-2">
                {/* 当前远程仓库 */}
                {repo && (
                  <section className="flex flex-col overflow-hidden rounded-[16px] border border-line bg-sheet/92">
                    <div className="border-b border-line-soft bg-wash/55 px-4 py-2.5">
                      <span className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                        <Server size={14} className="text-cobalt" />
                        远程仓库
                      </span>
                    </div>
                    <div className="flex-1 divide-y divide-line-soft">
                      {repo.remotes.length === 0 ? (
                        <p className="px-4 py-6 text-center text-[12px] text-faint">还没有配置远程仓库</p>
                      ) : (
                        repo.remotes.map((remote) => (
                          <div key={remote.name} className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="mr-auto text-[12.5px] font-semibold text-ink">{remote.name}</span>
                              <Button size="xs" variant="secondary" disabled={busy} onClick={() => void run(['fetch', remote.name, '--prune'], 'Fetch')}>
                                Fetch
                              </Button>
                              <Button size="xs" variant="secondary" disabled={busy} onClick={() => void run(['pull', '--ff-only', remote.name, repo.branch], 'Pull')}>
                                <Download size={11} />Pull
                              </Button>
                              <Button size="xs" variant="secondary" disabled={busy} onClick={() => void run(['push', remote.name, repo.branch], 'Push')}>
                                <Upload size={11} />Push
                              </Button>
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => void confirmRun('删除远程', `确认删除远程 ${remote.name}？`, ['remote', 'remove', remote.name], '删除远程')}
                                aria-label={`删除远程 ${remote.name}`}
                              >
                                <Trash2 size={12} />
                              </Button>
                            </div>
                            <div className="mt-1.5 flex items-center gap-1.5 rounded-[7px] bg-wash/70 px-2 py-1">
                              <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-ink-muted" title={remote.fetchUrl}>
                                {remote.fetchUrl}
                              </span>
                              <CopyButton value={remote.fetchUrl} size={11} label="复制远程地址" className="h-5 w-5" />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                    <div className="border-t border-line-soft bg-wash/30 p-3">
                      <p className="mb-2 text-[11px] font-medium text-ink-muted">添加新远程</p>
                      <div className="flex gap-2">
                        <Input
                          inputSize="sm"
                          value={remoteName}
                          onChange={(event) => setRemoteName(event.target.value)}
                          placeholder="名称"
                          className="w-[88px] shrink-0"
                          aria-label="远程名"
                        />
                        <Input
                          inputSize="sm"
                          value={remoteUrl}
                          onChange={(event) => setRemoteUrl(event.target.value)}
                          placeholder="https://... 或 git@..."
                          className="min-w-0 flex-1"
                          aria-label="远程地址"
                        />
                        <Button
                          size="sm"
                          disabled={!remoteName.trim() || !remoteUrl.trim() || busy}
                          onClick={async () => {
                            if (await run(['remote', 'add', remoteName.trim(), remoteUrl.trim()], '添加远程')) {
                              setRemoteUrl('')
                            }
                          }}
                        >
                          <Plus size={13} />添加
                        </Button>
                      </div>
                    </div>
                  </section>
                )}

                {/* Clone 仓库卡片 */}
                <section className={`overflow-hidden rounded-[16px] border border-line bg-sheet/92 ${repo ? '' : 'lg:col-span-2 lg:mx-auto lg:w-full lg:max-w-[560px]'}`}>
                  <div className="border-b border-line-soft bg-wash/55 px-4 py-2.5">
                    <span className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                      <Download size={14} className="text-cobalt" />
                      Clone 远程仓库
                    </span>
                  </div>
                  <div className="flex flex-col gap-3 p-4">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-ink-muted">仓库地址</label>
                      <Input
                        inputSize="sm"
                        value={cloneUrl}
                        onChange={(event) => setCloneUrl(event.target.value)}
                        placeholder="https://github.com/user/repo.git 或 git@..."
                        aria-label="Clone 地址"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-ink-muted">目标目录</label>
                      <div className="flex gap-2">
                        <Input
                          inputSize="sm"
                          value={cloneDestination}
                          onChange={(event) => setCloneDestination(event.target.value)}
                          placeholder="选择本地保存路径"
                          className="min-w-0 flex-1"
                          aria-label="目标目录"
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const selectedPath = await api.gitPickCloneDestination()
                            if (selectedPath) setCloneDestination(selectedPath)
                          }}
                        >
                          浏览
                        </Button>
                      </div>
                    </div>
                    <Button
                      size="default"
                      className="mt-1"
                      disabled={busy || !cloneUrl.trim() || !cloneDestination.trim()}
                      onClick={() => void cloneRepository()}
                    >
                      <Download size={14} />开始 Clone
                    </Button>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* 进行中浮层提示（支持取消） */}
          {busy && operation && (
            <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-line bg-sheet/95 px-3.5 py-1.5 text-[12px] font-medium text-cobalt shadow-lift backdrop-blur-md">
              <Loader2 size={13} className="animate-spin" />
              <span>{operation}…</span>
              {activeRequestId && api.gitCancel && (
                <button
                  type="button"
                  onClick={() => void api.gitCancel(activeRequestId)}
                  className="rounded-full px-1.5 py-0.5 text-[10.5px] text-ink-muted hover:bg-wash hover:text-danger"
                >
                  取消
                </button>
              )}
            </div>
          )}
        </div>

        {/* 可折叠命令行输出条（仅在有输出时出现） */}
        {output && (
          <div className="shrink-0 border-t border-line-soft bg-sheet/90">
            <div className="flex items-center justify-between gap-2 px-3.5 py-1.5">
              <button
                type="button"
                data-no-ripple
                onClick={() => setOutputExpanded((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left text-[11px] font-medium text-ink-muted hover:text-ink"
              >
                <Terminal size={12} className="shrink-0 text-cobalt" />
                <span className="shrink-0">Git 输出</span>
                {!outputExpanded && (
                  <span className="truncate font-mono text-[10.5px] text-faint">
                    {output.split('\n').filter(Boolean).slice(-1)[0] ?? ''}
                  </span>
                )}
                {outputExpanded ? <ChevronDown size={12} className="shrink-0" /> : <ChevronUp size={12} className="shrink-0" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOutput('')
                  setOutputExpanded(false)
                }}
                aria-label="清空输出"
                className="rounded p-0.5 text-faint hover:bg-wash hover:text-ink"
              >
                <X size={12} />
              </button>
            </div>
            {outputExpanded && (
              <pre className="max-h-36 overflow-auto border-t border-line-soft bg-desk/55 px-3.5 py-2 font-mono text-[10.5px] leading-relaxed text-ink-muted">
                {output}
              </pre>
            )}
          </div>
        )}
      </div>
    </ToolShell>
  )
}
