import type { GitCommit } from '../../../types/git'

/**
 * 提交图每条泳道使用的语义色彩变量。
 * 直接引用 glass.css 里的主题令牌，避免硬编码色值，同时保持深浅主题下都协调。
 */
export const LANE_COLORS = [
  'var(--cf-accent)',
  'var(--cf-jade)',
  'var(--cf-plum)',
  'var(--cf-ochre)',
  'var(--cf-danger)',
  'var(--cf-accent-light)',
] as const

export interface GraphConnection {
  fromLane: number
  toLane: number
  color: string
  /** 是否为提交自身连向父提交（决定曲线起点是节点中心还是行顶） */
  fromCommit: boolean
}

export interface GraphRowData {
  commit: GitCommit
  /** 当前提交所在泳道索引 */
  lane: number
  /** 当前提交自身泳道色 */
  color: string
  /** 从上一行直通到当前提交节点顶部的泳道列表 */
  incomingLanes: Array<{ lane: number; color: string }>
  /** 仅穿过本行（既不终止也不从当前提交发出）的直线泳道 */
  passthroughLanes: Array<{ lane: number; color: string }>
  /** 从当前提交节点发往下一行各父提交的连线 */
  parentConnections: GraphConnection[]
  /** 是否为多父提交（Merge commit） */
  isMerge: boolean
}

export interface ComputedGraph {
  rows: GraphRowData[]
  maxLanes: number
}

/**
 * 连续泳道分配算法：
 * 维护 activeLanes（每个槽位存「正在等待出现的提交哈希」，空槽为 null），
 * 保证同一条分支的提交尽可能停留在同一个纵向槽位，且行与行之间连线首尾严丝合缝。
 */
export function buildCommitGraph(commits: GitCommit[]): ComputedGraph {
  const activeLanes: Array<{ hash: string; colorIdx: number } | null> = []
  let nextColorIdx = 0
  let maxLanes = 1

  const pickFreeSlot = (): number => {
    const emptyIdx = activeLanes.findIndex((slot) => slot === null)
    if (emptyIdx >= 0) return emptyIdx
    activeLanes.push(null)
    return activeLanes.length - 1
  }

  const trimTrailingNulls = () => {
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop()
    }
  }

  const rows: GraphRowData[] = commits.map((commit) => {
    const commitHash = commit.hash.trim()
    const parentHashes = commit.parents.map((p) => p.trim()).filter(Boolean)
    // 记录进入本行顶部时所有活跃泳道
    const entering = activeLanes.map((slot, idx) => (slot ? { lane: idx, hash: slot.hash, colorIdx: slot.colorIdx } : null))

    // 找到所有正在等待当前提交哈希的泳道
    const matchingSlots: number[] = []
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (activeLanes[i]?.hash === commitHash) matchingSlots.push(i)
    }

    let lane: number
    let colorIdx: number
    if (matchingSlots.length > 0) {
      lane = matchingSlots[0]
      colorIdx = activeLanes[lane]!.colorIdx
    } else {
      lane = pickFreeSlot()
      colorIdx = nextColorIdx
      nextColorIdx = (nextColorIdx + 1) % LANE_COLORS.length
    }

    const incomingLanes: Array<{ lane: number; color: string }> = []
    const passthroughLanes: Array<{ lane: number; color: string }> = []

    for (const item of entering) {
      if (!item) continue
      const color = LANE_COLORS[item.colorIdx % LANE_COLORS.length]
      if (item.hash === commitHash) {
        incomingLanes.push({ lane: item.lane, color })
      } else {
        passthroughLanes.push({ lane: item.lane, color })
      }
    }

    // 释放所有汇入当前提交的槽位
    for (const idx of matchingSlots) {
      activeLanes[idx] = null
    }

    // 为父提交分配出口槽位
    const parentConnections: GraphConnection[] = []
    parentHashes.forEach((parentHash, parentIdx) => {
      // 如果已有泳道正在等待该父提交，直接汇合过去
      const existingIdx = activeLanes.findIndex((slot) => slot?.hash === parentHash)
      if (existingIdx >= 0) {
        parentConnections.push({
          fromLane: lane,
          toLane: existingIdx,
          color: LANE_COLORS[activeLanes[existingIdx]!.colorIdx % LANE_COLORS.length],
          fromCommit: true,
        })
        return
      }

      if (parentIdx === 0) {
        // 第一父提交优先继承当前提交的泳道与颜色
        activeLanes[lane] = { hash: parentHash, colorIdx }
        parentConnections.push({
          fromLane: lane,
          toLane: lane,
          color: LANE_COLORS[colorIdx % LANE_COLORS.length],
          fromCommit: true,
        })
      } else {
        // 合并父提交分配新槽位与新颜色
        const branchSlot = pickFreeSlot()
        const branchColorIdx = nextColorIdx
        nextColorIdx = (nextColorIdx + 1) % LANE_COLORS.length
        activeLanes[branchSlot] = { hash: parentHash, colorIdx: branchColorIdx }
        parentConnections.push({
          fromLane: lane,
          toLane: branchSlot,
          color: LANE_COLORS[branchColorIdx % LANE_COLORS.length],
          fromCommit: true,
        })
      }
    })

    // 清理尾部空槽前记录最大列宽
    const usedLen = Math.max(
      lane + 1,
      activeLanes.length,
      ...incomingLanes.map((l) => l.lane + 1),
      ...passthroughLanes.map((l) => l.lane + 1),
      ...parentConnections.map((c) => Math.max(c.fromLane, c.toLane) + 1),
    )
    if (usedLen > maxLanes) maxLanes = usedLen
    trimTrailingNulls()

    return {
      commit,
      lane,
      color: LANE_COLORS[colorIdx % LANE_COLORS.length],
      incomingLanes,
      passthroughLanes,
      parentConnections,
      isMerge: commit.parents.length > 1,
    }
  })

  return { rows, maxLanes: Math.max(1, Math.min(maxLanes, 12)) }
}

/** 格式化为相对时间（用于列表扫描），悬停时再显示完整时间戳 */
export function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return '未知时间'
  const diffSec = Math.floor((Date.now() - timestamp) / 1000)
  if (diffSec < 60) return '刚刚'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay === 1) return '昨天'
  if (diffDay < 30) return `${diffDay} 天前`
  const date = new Date(timestamp)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const nowYear = new Date().getFullYear()
  return date.getFullYear() === nowYear ? `${month}-${day}` : `${date.getFullYear()}-${month}-${day}`
}

export function formatFullDate(timestamp: number): string {
  if (!timestamp) return '未知时间'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp))
}

/** 拆分文件路径为目录与文件名，让长路径里的核心文件名一眼可见 */
export function splitFilePath(filePath: string): { dir: string; name: string } {
  const slashIdx = filePath.lastIndexOf('/')
  if (slashIdx < 0) return { dir: '', name: filePath }
  return { dir: filePath.slice(0, slashIdx + 1), name: filePath.slice(slashIdx + 1) }
}

export interface ParsedRef {
  raw: string
  label: string
  kind: 'head' | 'branch' | 'remote' | 'tag'
}

export function parseCommitRefs(refs: string[]): ParsedRef[] {
  const result: ParsedRef[] = []
  for (const rawItem of refs) {
    const raw = rawItem.trim()
    if (!raw) continue
    if (raw === 'HEAD') {
      result.push({ raw, label: 'HEAD', kind: 'head' })
    } else if (raw.startsWith('HEAD -> ')) {
      result.push({ raw, label: raw.slice('HEAD -> '.length), kind: 'head' })
    } else if (raw.startsWith('tag: ')) {
      result.push({ raw, label: raw.slice('tag: '.length), kind: 'tag' })
    } else if (raw.includes('/')) {
      result.push({ raw, label: raw, kind: 'remote' })
    } else {
      result.push({ raw, label: raw, kind: 'branch' })
    }
  }
  return result
}

export function statusMeta(index: string, worktree: string): { label: string; short: string; toneClass: string } {
  const value = `${index}${worktree}`
  if (value.includes('U')) return { label: '冲突', short: 'U', toneClass: 'bg-danger-wash text-danger' }
  if (value.includes('?')) return { label: '未跟踪', short: '?', toneClass: 'bg-jade-wash text-jade' }
  if (value.includes('A')) return { label: '新增', short: 'A', toneClass: 'bg-jade-wash text-jade' }
  if (value.includes('D')) return { label: '删除', short: 'D', toneClass: 'bg-danger-wash text-danger' }
  if (value.includes('R')) return { label: '重命名', short: 'R', toneClass: 'bg-plum-wash text-plum' }
  return { label: '修改', short: 'M', toneClass: 'bg-cobalt-wash text-cobalt' }
}

export function authorInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}

export type DiffLineKind = 'file' | 'meta' | 'hunk' | 'add' | 'del' | 'context'

export interface ParsedDiffLine {
  kind: DiffLineKind
  text: string
  oldNum?: number
  newNum?: number
}

export interface ParsedDiffSection {
  filePath: string
  lines: ParsedDiffLine[]
}

/** 把 unified diff 解析为按文件分组、带行号与语义类型的结构 */
export function parseUnifiedDiff(diff: string): ParsedDiffSection[] {
  if (!diff.trim()) return []
  const sections: ParsedDiffSection[] = []
  let current: ParsedDiffSection | null = null
  let oldLine = 0
  let newLine = 0

  for (const rawLine of diff.split('\n')) {
    if (rawLine.startsWith('diff --git ')) {
      const match = rawLine.match(/^diff --git a\/(.+?) b\/(.+)$/)
      current = { filePath: match ? match[2] : rawLine.slice(11), lines: [] }
      sections.push(current)
      continue
    }

    if (!current) {
      current = { filePath: '变更内容', lines: [] }
      sections.push(current)
    }

    if (rawLine.startsWith('@@ ')) {
      const match = rawLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
      oldLine = match ? Number(match[1]) : 0
      newLine = match ? Number(match[2]) : 0
      current.lines.push({ kind: 'hunk', text: rawLine })
    } else if (rawLine.startsWith('index ') || rawLine.startsWith('--- ') || rawLine.startsWith('+++ ') || rawLine.startsWith('new file ') || rawLine.startsWith('deleted file ') || rawLine.startsWith('similarity ') || rawLine.startsWith('rename ')) {
      current.lines.push({ kind: 'meta', text: rawLine })
    } else if (rawLine.startsWith('+')) {
      current.lines.push({ kind: 'add', text: rawLine.slice(1), newNum: newLine })
      newLine += 1
    } else if (rawLine.startsWith('-')) {
      current.lines.push({ kind: 'del', text: rawLine.slice(1), oldNum: oldLine })
      oldLine += 1
    } else if (rawLine.startsWith('\\')) {
      current.lines.push({ kind: 'meta', text: rawLine })
    } else {
      current.lines.push({
        kind: 'context',
        text: rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine,
        oldNum: oldLine > 0 ? oldLine : undefined,
        newNum: newLine > 0 ? newLine : undefined,
      })
      if (oldLine > 0) oldLine += 1
      if (newLine > 0) newLine += 1
    }
  }

  return sections
}
