export interface GitRef {
  name: string
  shortName: string
  commit: string
  remote: boolean
  current: boolean
}

export interface GitRemote {
  name: string
  fetchUrl: string
  pushUrl: string
}

export interface GitCommit {
  hash: string
  shortHash: string
  parents: string[]
  authorName: string
  authorEmail: string
  timestamp: number
  subject: string
  refs: string[]
}

export interface GitStatusEntry {
  path: string
  index: string
  worktree: string
  originalPath?: string
}

export interface GitConflictState {
  kind: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null
  files: string[]
}

export interface GitStash {
  index: number
  hash: string
  subject: string
  branch: string
  timestamp: number
}

export interface GitWorktree {
  path: string
  head: string
  branch: string
  detached: boolean
  bare: boolean
  locked?: string
  prunable?: string
}

export interface GitRepositoryInfo {
  path: string
  name: string
  gitVersion: string
  branch: string
  head: string
  isDetached: boolean
  ahead: number
  behind: number
  branches: GitRef[]
  tags: GitRef[]
  remotes: GitRemote[]
  stashes: GitStash[]
  worktrees: GitWorktree[]
  commits: GitCommit[]
  status: GitStatusEntry[]
  conflict: GitConflictState
}

export interface GitFileChange {
  path: string
  status: string
  additions: number
  deletions: number
  originalPath?: string
}

export interface GitCommitDetail {
  commit: GitCommit
  body: string
  files: GitFileChange[]
  diff: string
}

export interface GitCommandResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number | null
  canceled?: boolean
  error?: string
}

export interface GitProgressEvent {
  requestId: string
  operation: string
  phase: 'start' | 'output' | 'done'
  stream?: 'stdout' | 'stderr'
  text?: string
  result?: GitCommandResult
}

export interface GitOperationRequest {
  requestId: string
  repoPath?: string
  args: string[]
  operation: string
}

export interface GitCloneRequest {
  requestId: string
  url: string
  destination: string
  branch?: string
  depth?: number
}

export interface GitCachedRepository {
  path: string
  name: string
  lastOpenedAt: number
  lastBranch?: string
}

export interface GitWorkspacePrefs {
  repositories: GitCachedRepository[]
  activePath?: string
}

export interface GitApi {
  pickRepository: () => Promise<string | null>
  pickCloneDestination: () => Promise<string | null>
  inspectRepository: (repoPath: string) => Promise<GitRepositoryInfo>
  inspectCommit: (repoPath: string, hash: string) => Promise<GitCommitDetail>
  stagedDiff: (repoPath: string) => Promise<string>
  run: (request: GitOperationRequest) => Promise<GitCommandResult>
  clone: (request: GitCloneRequest) => Promise<GitCommandResult>
  cancel: (requestId: string) => Promise<boolean>
  onProgress: (callback: (event: GitProgressEvent) => void) => () => void
}
