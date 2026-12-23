import { dialog, type BrowserWindow, type WebContents } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import * as path from 'node:path'
import * as fs from 'node:fs'
import type {
  GitCloneRequest,
  GitCommandResult,
  GitCommit,
  GitCommitDetail,
  GitFileChange,
  GitOperationRequest,
  GitProgressEvent,
  GitRef,
  GitRemote,
  GitRepositoryInfo,
  GitStash,
  GitWorktree,
  GitStatusEntry,
} from '../src/types/git'

const execFileAsync = promisify(execFile)
const MAX_LOG_COUNT = 240
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const activeProcesses = new Map<string, ChildProcess>()

async function runGit(repoPath: string, args: string[], maxBuffer = MAX_OUTPUT_BYTES): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repoPath, ...args], {
    encoding: 'utf8',
    maxBuffer,
    windowsHide: true,
  })
  return stdout
}

function requirePath(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('仓库路径不能为空')
  return path.resolve(value)
}

function parseRefs(raw: string): GitRef[] {
  return raw
    .split('\0')
    .map((line) => line.replace(/^\r?\n/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const [rawName = '', rawShortName = '', rawCommit = ''] = line.split('\t')
      const name = rawName.trim()
      const shortName = rawShortName.trim()
      return {
        name,
        shortName,
        commit: rawCommit.trim(),
        remote: name.startsWith('refs/remotes/') || shortName.startsWith('origin/'),
        current: false,
      }
    })
}

function parseCommits(raw: string): GitCommit[] {
  return raw.split('\0').map((record) => record.replace(/^\r?\n/, '')).filter(Boolean).map((record) => {
    const [rawHash = '', rawParents = '', authorName = '', authorEmail = '', timestamp = '0', subject = '', refs = ''] = record.split('\x1f')
    const hash = rawHash.trim()
    const parents = rawParents.trim()
    return {
      hash,
      shortHash: hash.slice(0, 8),
      parents: parents ? parents.split(/\s+/).filter(Boolean) : [],
      authorName,
      authorEmail,
      timestamp: Number(timestamp) * 1000,
      subject,
      refs: refs ? refs.split(',').map((item) => item.trim()).filter(Boolean) : [],
    }
  })
}

function parseStatus(raw: string): GitStatusEntry[] {
  const entries = raw.split('\0').filter(Boolean)
  const result: GitStatusEntry[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    const status = { index: entry[0] ?? ' ', worktree: entry[1] ?? ' ' }
    const filePath = entry.slice(3)
    if (status.index === 'R' || status.worktree === 'R' || status.index === 'C' || status.worktree === 'C') {
      result.push({ ...status, path: entries[index + 1] ?? filePath, originalPath: filePath })
      index += 1
    } else {
      result.push({ ...status, path: filePath })
    }
  }
  return result
}

function parseNumstat(raw: string): Map<string, { additions: number; deletions: number }> {
  const result = new Map<string, { additions: number; deletions: number }>()
  for (const line of raw.split('\n')) {
    const [additions, deletions, filePath] = line.split('\t')
    if (!filePath) continue
    result.set(filePath, { additions: additions === '-' ? 0 : Number(additions) || 0, deletions: deletions === '-' ? 0 : Number(deletions) || 0 })
  }
  return result
}

function parseRemotes(raw: string): GitRemote[] {
  const remotes = new Map<string, GitRemote>()
  for (const line of raw.split('\n').filter(Boolean)) {
    const match = line.match(/^(\S+)\s+(.+)\s+\((fetch|push)\)$/)
    if (!match) continue
    const [, name, url, kind] = match
    const remote = remotes.get(name) ?? { name, fetchUrl: '', pushUrl: '' }
    if (kind === 'fetch') remote.fetchUrl = url
    if (kind === 'push') remote.pushUrl = url
    remotes.set(name, remote)
  }
  return [...remotes.values()]
}

function parseStashes(raw: string): GitStash[] {
  return raw.split('\0').map((line) => line.replace(/^\r?\n/, '')).filter(Boolean).map((line, index) => {
    const [hash = '', subject = '', branch = '', timestamp = '0'] = line.split('\x1f')
    return { index, hash: hash.trim(), subject, branch, timestamp: Number(timestamp) * 1000 }
  })
}

function parseWorktrees(raw: string): GitWorktree[] {
  const result: GitWorktree[] = []
  let current: Partial<GitWorktree> | null = null
  const flush = () => {
    if (current?.path) result.push({ path: current.path, head: current.head ?? '', branch: current.branch ?? '', detached: Boolean(current.detached), bare: Boolean(current.bare), ...(current.locked ? { locked: current.locked } : {}), ...(current.prunable ? { prunable: current.prunable } : {}) })
    current = null
  }
  for (const line of raw.split('\n')) {
    if (!line.trim()) { flush(); continue }
    const [key, ...rest] = line.split(' ')
    const value = rest.join(' ').trim()
    if (key === 'worktree') { flush(); current = { path: value } }
    else if (!current) continue
    else if (key === 'HEAD') current.head = value
    else if (key === 'branch') current.branch = value.replace(/^refs\/heads\//, '')
    else if (key === 'detached') current.detached = true
    else if (key === 'bare') current.bare = true
    else if (key === 'locked') current.locked = value
    else if (key === 'prunable') current.prunable = value
  }
  flush()
  return result
}

function detectConflict(repoPath: string, status: GitStatusEntry[]): GitRepositoryInfo['conflict'] {
  const gitDir = path.join(repoPath, '.git')
  if (fs.existsSync(path.join(gitDir, 'rebase-merge')) || fs.existsSync(path.join(gitDir, 'rebase-apply'))) {
    return { kind: 'rebase', files: status.filter((item) => item.index === 'U' || item.worktree === 'U').map((item) => item.path) }
  }
  if (fs.existsSync(path.join(gitDir, 'MERGE_HEAD'))) {
    return { kind: 'merge', files: status.filter((item) => item.index === 'U' || item.worktree === 'U').map((item) => item.path) }
  }
  if (fs.existsSync(path.join(gitDir, 'CHERRY_PICK_HEAD'))) return { kind: 'cherry-pick', files: status.filter((item) => item.index === 'U' || item.worktree === 'U').map((item) => item.path) }
  if (fs.existsSync(path.join(gitDir, 'REVERT_HEAD'))) return { kind: 'revert', files: status.filter((item) => item.index === 'U' || item.worktree === 'U').map((item) => item.path) }
  return { kind: null, files: [] }
}

export async function inspectRepository(inputPath: unknown): Promise<GitRepositoryInfo> {
  const repoPath = requirePath(inputPath)
  const [topLevel, branchRaw, refsRaw, logRaw, statusRaw, versionRaw, remoteRaw, stashRaw, worktreeRaw] = await Promise.all([
    runGit(repoPath, ['rev-parse', '--show-toplevel']),
    runGit(repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => ''),
    runGit(repoPath, ['for-each-ref', '--format=%(refname)%09%(refname:short)%09%(objectname)%00', 'refs/heads', 'refs/remotes', 'refs/tags']),
    runGit(repoPath, ['log', `-n${MAX_LOG_COUNT}`, '--date-order', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D%x00']),
    runGit(repoPath, ['status', '--porcelain=v1', '-z']),
    execFileAsync('git', ['--version'], { encoding: 'utf8', maxBuffer: 1024 }).then(({ stdout }) => stdout.trim()),
    runGit(repoPath, ['remote', '-v']),
    runGit(repoPath, ['stash', 'list', '--format=%H%x1f%s%x1f%(refname:short)%x1f%at%x00']).catch(() => ''),
    runGit(repoPath, ['worktree', 'list', '--porcelain']).catch(() => ''),
  ])
  const root = topLevel.trim()
  const branch = branchRaw.trim()
  const commits = parseCommits(logRaw)
  const refs = parseRefs(refsRaw)
  const status = parseStatus(statusRaw)
  let ahead = 0
  let behind = 0
  if (branch) {
    const counts = await runGit(root, ['rev-list', '--left-right', '--count', `@{upstream}...HEAD`]).catch(() => '')
    const [behindRaw, aheadRaw] = counts.trim().split(/\s+/).map(Number)
    behind = Number.isFinite(behindRaw) ? behindRaw : 0
    ahead = Number.isFinite(aheadRaw) ? aheadRaw : 0
  }
  return {
    path: root,
    name: path.basename(root) || root,
    gitVersion: versionRaw,
    branch: branch || '分离 HEAD',
    head: commits[0]?.hash ?? '',
    isDetached: !branch,
    ahead,
    behind,
    branches: refs.filter((ref) => ref.name.startsWith('refs/heads/') || ref.name.startsWith('refs/remotes/')),
    tags: refs.filter((ref) => ref.name.startsWith('refs/tags/')),
    remotes: parseRemotes(remoteRaw),
    stashes: parseStashes(stashRaw),
    worktrees: parseWorktrees(worktreeRaw),
    commits,
    status,
    conflict: detectConflict(root, status),
  }
}

export async function chooseRepository(window?: BrowserWindow | null): Promise<string | null> {
  const result = await dialog.showOpenDialog(window ?? undefined, { title: '选择 Git 仓库', properties: ['openDirectory', 'createDirectory'] })
  return result.canceled ? null : result.filePaths[0] ?? null
}

export async function chooseCloneDestination(window?: BrowserWindow | null): Promise<string | null> {
  const result = await dialog.showOpenDialog(window ?? undefined, { title: '选择 Clone 目标目录', properties: ['openDirectory', 'createDirectory'] })
  return result.canceled ? null : result.filePaths[0] ?? null
}

export async function readStagedDiff(repoPath: unknown): Promise<string> {
  const root = requirePath(repoPath)
  return runGit(root, ['diff', '--cached', '--no-ext-diff', '--unified=3'])
}

export async function inspectCommit(repoPath: unknown, hash: unknown): Promise<GitCommitDetail> {
  const root = requirePath(repoPath)
  if (typeof hash !== 'string' || !/^[0-9a-f]{7,64}$/i.test(hash)) throw new Error('无效的提交 ID')
  const [record, numstat, diff] = await Promise.all([
    runGit(root, ['show', '-s', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D%x1f%B%x00', hash]),
    runGit(root, ['show', '--format=', '--numstat', hash]),
    runGit(root, ['show', '--format=', '--no-ext-diff', '--unified=3', hash]),
  ])
  const fields = record.split('\0')[0].split('\x1f')
  const commit: GitCommit = { hash: fields[0] || hash, shortHash: (fields[0] || hash).slice(0, 8), parents: fields[1] ? fields[1].split(' ') : [], authorName: fields[2] || '', authorEmail: fields[3] || '', timestamp: Number(fields[4]) * 1000, subject: fields[5] || '', refs: fields[6] ? fields[6].split(',').filter(Boolean) : [] }
  const stats = parseNumstat(numstat)
  const files: GitFileChange[] = [...stats.entries()].map(([filePath, stat]) => ({ path: filePath, status: 'M', ...stat }))
  return { commit, body: fields[7]?.trim() || '', files, diff }
}

function commandResult(stdout: string, stderr: string, exitCode: number | null, error?: string): GitCommandResult {
  return { ok: exitCode === 0, stdout, stderr, exitCode, ...(error ? { error } : {}) }
}

export function runGitOperation(
  sender: WebContents,
  request: GitOperationRequest,
): Promise<GitCommandResult> {
  const repoPath = requirePath(request.repoPath)
  const allowed = new Set(['fetch', 'pull', 'push', 'add', 'restore', 'commit', 'switch', 'checkout', 'branch', 'merge', 'rebase', 'stash', 'tag', 'remote', 'worktree'])
  const [command] = request.args
  if (!allowed.has(command)) throw new Error('不支持的 Git 操作')
  return spawnGit(sender, request.requestId, request.operation, ['-C', repoPath, ...request.args])
}

export function runGitClone(sender: WebContents, request: GitCloneRequest): Promise<GitCommandResult> {
  if (!request.url.trim() || !request.destination.trim()) throw new Error('Clone 地址和目标目录不能为空')
  const args = ['clone']
  if (request.branch) args.push('--branch', request.branch)
  if (request.depth && Number.isInteger(request.depth) && request.depth > 0) args.push('--depth', String(request.depth))
  args.push(request.url, request.destination)
  return spawnGit(sender, request.requestId, 'clone', args)
}

function spawnGit(sender: WebContents, requestId: string, operation: string, args: string[]): Promise<GitCommandResult> {
  if (activeProcesses.has(requestId)) throw new Error('该 Git 操作已在执行')
  const child = spawn('git', args, { windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })
  activeProcesses.set(requestId, child)
  let stdout = ''
  let stderr = ''
  const send = (event: GitProgressEvent) => { if (!sender.isDestroyed()) sender.send('git:progress', event) }
  send({ requestId, operation, phase: 'start' })
  child.stdout?.on('data', (chunk: Buffer) => { const text = chunk.toString(); stdout += text; send({ requestId, operation, phase: 'output', stream: 'stdout', text }) })
  child.stderr?.on('data', (chunk: Buffer) => { const text = chunk.toString(); stderr += text; send({ requestId, operation, phase: 'output', stream: 'stderr', text }) })
  return new Promise((resolve) => {
    child.once('error', (error) => {
      activeProcesses.delete(requestId)
      const result = commandResult(stdout, stderr, null, error.message)
      send({ requestId, operation, phase: 'done', result })
      resolve(result)
    })
    child.once('close', (code, signal) => {
      activeProcesses.delete(requestId)
      const result = commandResult(stdout, stderr, code, signal ? `进程被信号 ${signal} 终止` : undefined)
      send({ requestId, operation, phase: 'done', result })
      resolve(result)
    })
    sender.once('destroyed', () => cancelGitOperation(requestId))
  })
}

export function cancelGitOperation(requestId: string): boolean {
  const child = activeProcesses.get(requestId)
  if (!child) return false
  activeProcesses.delete(requestId)
  child.kill()
  return true
}
