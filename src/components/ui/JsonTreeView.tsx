import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Braces, Check, ChevronRight, Copy, RotateCcw } from 'lucide-react'
import { copyText } from '../../utils/clipboard'
import { cn } from '../../lib/utils'

/**
 * 树节点全局展开 / 折叠指令。
 * version 每次递增都会强制同步所有节点的展开态，同时保留用户随后单独点开某一支的能力。
 */
export interface JsonTreeExpandSignal {
  expanded: boolean
  version: number
}

export interface JsonTreeViewProps {
  /** 已解析的 JSON 数据（对象、数组或基础值） */
  data: unknown
  /** 搜索关键词：命中键名或值时高亮，并自动展开包含命中项的祖先节点 */
  searchQuery?: string
  /** 默认展开深度，默认 6 层，避免超大嵌套 JSON 首屏撑爆 DOM */
  defaultExpandDepth?: number
  /** 外部触发全部展开 / 全部折叠的信号 */
  expandSignal?: JsonTreeExpandSignal
  /** 是否自动递归将内嵌的 JSON 字符串解析为子树展示（默认 true，可在单个节点随时还原为原始字符串） */
  parseNestedJson?: boolean
  /** 追加容器类名 */
  className?: string
}

/** 尝试将字符串解析为嵌套的 JSON 对象或数组；非对象/数组返回 null */
export function tryParseNestedJson(value: unknown): unknown | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length < 2) return null
  const first = trimmed[0]
  const last = trimmed[trimmed.length - 1]
  if (!((first === '{' && last === '}') || (first === '[' && last === ']'))) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (parsed !== null && typeof parsed === 'object') return parsed
  } catch {
    // 普通字符串，忽略
  }
  return null
}

/** 递归将任意层级中的内嵌 JSON 字符串解包为真实对象/数组（带深度上限，防止异常深层嵌套） */
export function deepParseNestedJson(value: unknown, maxDepth = 12): unknown {
  if (maxDepth <= 0 || value === null || value === undefined) return value
  if (typeof value === 'string') {
    const parsed = tryParseNestedJson(value)
    return parsed !== null ? deepParseNestedJson(parsed, maxDepth - 1) : value
  }
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item) => deepParseNestedJson(item, maxDepth - 1))
  }
  const result: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    result[k] = deepParseNestedJson(v, maxDepth - 1)
  }
  return result
}

/** 统计整个 JSON 数据中递归包含多少个可解析的内嵌 JSON 字符串 */
export function countNestedJsonStrings(value: unknown, limit = 99, maxDepth = 12): number {
  let count = 0
  const walk = (node: unknown, depth: number) => {
    if (count >= limit || depth <= 0 || node === null || node === undefined) return
    if (typeof node === 'string') {
      const parsed = tryParseNestedJson(node)
      if (parsed !== null) {
        count += 1
        walk(parsed, depth - 1)
      }
      return
    }
    if (typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth - 1)
        if (count >= limit) return
      }
      return
    }
    for (const val of Object.values(node as Record<string, unknown>)) {
      walk(val, depth - 1)
      if (count >= limit) return
    }
  }
  walk(value, maxDepth)
  return count
}

/** 递归判断子树中是否包含匹配关键词的键名或值（包含内嵌 JSON 字符串内容） */
function subtreeMatches(value: unknown, queryLower: string, label?: string, depth = 12): boolean {
  if (!queryLower || depth <= 0) return false
  if (label !== undefined && label.toLowerCase().includes(queryLower)) return true
  if (value === null) return 'null'.includes(queryLower)
  if (typeof value !== 'object') {
    const str = String(value)
    if (str.toLowerCase().includes(queryLower)) return true
    if (typeof value === 'string') {
      const parsed = tryParseNestedJson(value)
      if (parsed !== null) return subtreeMatches(parsed, queryLower, undefined, depth - 1)
    }
    return false
  }
  if (Array.isArray(value)) {
    return value.some((item) => subtreeMatches(item, queryLower, undefined, depth - 1))
  }
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    subtreeMatches(v, queryLower, k, depth - 1),
  )
}

/** 高亮文本中的匹配片段 */
function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>
  const lower = text.toLowerCase()
  const qLower = query.toLowerCase()
  const parts: React.ReactNode[] = []
  let cursor = 0
  let idx = lower.indexOf(qLower, cursor)
  let keyIdx = 0

  while (idx !== -1) {
    if (idx > cursor) {
      parts.push(text.slice(cursor, idx))
    }
    parts.push(
      <mark
        key={keyIdx++}
        className="rounded-[4px] bg-ochre-wash px-0.5 text-ochre font-semibold"
      >
        {text.slice(idx, idx + query.length)}
      </mark>,
    )
    cursor = idx + query.length
    idx = lower.indexOf(qLower, cursor)
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }
  return <>{parts}</>
}

/** 行尾悬浮复制按钮：避免为每个节点常驻 Tooltip，保持大 JSON 渲染轻快 */
function NodeCopyButton({ value, path }: { value: unknown; path: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    [],
  )

  const handleCopy = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation()
      const text =
        typeof value === 'string'
          ? value
          : JSON.stringify(value, null, 2)
      const ok = await copyText(text)
      if (!ok) return
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      setCopied(true)
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1200)
    },
    [value],
  )

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      title={copied ? '已复制' : path ? `复制 ${path}` : '复制节点值'}
      aria-label={copied ? '已复制' : '复制节点值'}
      className={cn(
        'ml-1.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border border-transparent transition-all cursor-pointer',
        copied
          ? 'opacity-100 bg-jade-wash text-jade border-jade/20'
          : 'opacity-0 group-hover/row:opacity-100 text-faint hover:bg-wash-strong hover:text-ink',
      )}
    >
      {copied ? <Check size={11} strokeWidth={2.5} /> : <Copy size={11} />}
    </button>
  )
}

interface TreeNodeProps {
  label?: string
  indexLabel?: number
  value: unknown
  path: string
  depth: number
  isLast: boolean
  defaultExpandDepth: number
  expandSignal?: JsonTreeExpandSignal
  parseNestedJson: boolean
  searchQuery: string
}

const TreeNode = React.memo(function TreeNode({
  label,
  indexLabel,
  value,
  path,
  depth,
  isLast,
  defaultExpandDepth,
  expandSignal,
  parseNestedJson,
  searchQuery,
}: TreeNodeProps) {
  const queryLower = searchQuery.trim().toLowerCase()
  const isObject = value !== null && typeof value === 'object'
  const isArray = Array.isArray(value)
  const nestedJson = useMemo(
    () => (typeof value === 'string' ? tryParseNestedJson(value) : null),
    [value],
  )
  const [nestedExpanded, setNestedExpanded] = useState(parseNestedJson)

  // 同步外部「解析内嵌 JSON」总开关，同时保留用户对单个字段手动切换的自由
  useEffect(() => {
    setNestedExpanded(parseNestedJson)
  }, [parseNestedJson])

  const entries = useMemo(() => {
    if (!isObject) return []
    if (isArray) return value as unknown[]
    return Object.entries(value as Record<string, unknown>)
  }, [isObject, isArray, value])

  const count = entries.length
  const isEmpty = isObject && count === 0

  const [isExpanded, setIsExpanded] = useState(() => depth < defaultExpandDepth)
  // 记录挂载时已有的指令版本号，只响应挂载之后新触发的「全部展开 / 全部折叠」，避免弹窗重开时被旧指令闪退收起
  const lastSignalVersionRef = useRef(expandSignal?.version ?? 0)

  // 响应外部「全部展开 / 全部折叠」指令（全部折叠时保留根节点展开，方便直接浏览顶层键）
  useEffect(() => {
    if (!expandSignal || expandSignal.version === lastSignalVersionRef.current) return
    lastSignalVersionRef.current = expandSignal.version
    setIsExpanded(expandSignal.expanded ? true : depth === 0)
  }, [expandSignal, depth])

  // 搜索时自动展开包含匹配后代的节点，方便直接定位结果
  const hasDescendantMatch = useMemo(() => {
    if (!queryLower || !isObject || isEmpty) return false
    return subtreeMatches(value, queryLower)
  }, [queryLower, isObject, isEmpty, value])

  useEffect(() => {
    if (hasDescendantMatch) {
      setIsExpanded(true)
    }
  }, [hasDescendantMatch])

  const renderKeyPrefix = () => {
    if (label !== undefined) {
      return (
        <span className="mr-1.5 shrink-0">
          <span className="text-faint">"</span>
          <span className="font-semibold text-ink">
            <HighlightText text={label} query={searchQuery} />
          </span>
          <span className="text-faint">"</span>
          <span className="text-ink-muted">:</span>
        </span>
      )
    }
    if (indexLabel !== undefined) {
      return (
        <span className="mr-1.5 inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-[5px] bg-wash px-1 text-[10px] font-medium tabular-nums text-faint">
          {indexLabel}
        </span>
      )
    }
    return null
  }

  // 叶子节点：基础值渲染（若字符串本身是合法 JSON，支持原地解析为子树）
  if (!isObject) {
    if (nestedJson !== null && nestedExpanded) {
      return (
        <div className="flex flex-col">
          <div
            className="group/row flex items-center rounded-[6px] px-1.5 py-[2.5px] transition-colors hover:bg-wash/80"
            title={path || undefined}
          >
            <span className="mr-1 inline-block h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
              {renderKeyPrefix()}
              <span className="inline-flex items-center gap-1 rounded-full border border-cobalt/20 bg-cobalt-wash px-2 py-px text-[10.5px] font-medium text-cobalt">
                <Braces size={10} />
                <span>已解析 JSON 字符串</span>
              </span>
              <button
                type="button"
                onClick={() => setNestedExpanded(false)}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-sheet px-2 py-px text-[10.5px] font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink cursor-pointer"
              >
                <RotateCcw size={10} />
                <span>还原字符串</span>
              </button>
            </div>
            <NodeCopyButton value={nestedJson} path={path} />
          </div>
          <div className="ml-[13px] my-1 rounded-[10px] border border-cobalt/15 bg-cobalt-wash/25 px-2.5 py-2">
            <TreeNode
              value={nestedJson}
              path={path}
              depth={depth + 1}
              isLast={true}
              defaultExpandDepth={defaultExpandDepth}
              expandSignal={expandSignal}
              parseNestedJson={parseNestedJson}
              searchQuery={searchQuery}
            />
          </div>
        </div>
      )
    }

    let rendered: React.ReactNode = null
    if (value === null) {
      rendered = (
        <span className="font-medium italic text-danger">
          <HighlightText text="null" query={searchQuery} />
        </span>
      )
    } else if (typeof value === 'string') {
      rendered = (
        <span className="break-all text-jade">
          <span className="opacity-65">"</span>
          <HighlightText text={value} query={searchQuery} />
          <span className="opacity-65">"</span>
        </span>
      )
    } else if (typeof value === 'number') {
      rendered = (
        <span className="font-medium tabular-nums text-cobalt">
          <HighlightText text={String(value)} query={searchQuery} />
        </span>
      )
    } else if (typeof value === 'boolean') {
      rendered = (
        <span className="font-medium text-ochre">
          <HighlightText text={String(value)} query={searchQuery} />
        </span>
      )
    } else {
      rendered = <span className="text-ink-muted">{String(value)}</span>
    }

    return (
      <div
        className="group/row flex items-start rounded-[6px] px-1.5 py-[2.5px] transition-colors hover:bg-wash/80"
        title={path || undefined}
      >
        {/* 对齐容器节点左侧的展开箭头占位，让同级键名严格垂直对齐 */}
        <span className="mr-1 mt-[3px] inline-block h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1 flex flex-wrap items-baseline">
          {renderKeyPrefix()}
          {nestedJson !== null && (
            <button
              type="button"
              onClick={() => setNestedExpanded(true)}
              className="mr-1.5 mb-0.5 inline-flex items-center gap-1 rounded-full border border-cobalt/25 bg-cobalt-wash px-2 py-px text-[10.5px] font-medium text-cobalt transition-colors hover:bg-cobalt hover:text-white cursor-pointer"
              title="将这段 JSON 字符串解析为可折叠树形视图"
            >
              <Braces size={10} />
              <span>解析为树</span>
            </button>
          )}
          <span className="min-w-0 break-words">
            {rendered}
            {!isLast && <span className="text-faint">,</span>}
          </span>
        </div>
        <NodeCopyButton value={value} path={path} />
      </div>
    )
  }

  // 空对象 / 空数组：单行紧凑展示
  if (isEmpty) {
    return (
      <div
        className="group/row flex items-center rounded-[6px] px-1.5 py-[2.5px] transition-colors hover:bg-wash/80"
        title={path || undefined}
      >
        <span className="mr-1 inline-block h-4 w-4 shrink-0" />
        <div className="flex items-baseline">
          {renderKeyPrefix()}
          <span className="font-medium text-ink-muted">{isArray ? '[]' : '{}'}</span>
          {!isLast && <span className="text-faint">,</span>}
        </div>
        <NodeCopyButton value={value} path={path} />
      </div>
    )
  }

  const countLabel = isArray ? `${count} 项` : `${count} 键`

  return (
    <div className="flex flex-col">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setIsExpanded((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setIsExpanded((prev) => !prev)
          }
        }}
        title={path || undefined}
        className="group/row flex items-center rounded-[6px] px-1.5 py-[2.5px] cursor-pointer transition-colors hover:bg-wash/90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cobalt/40"
      >
        <span className="mr-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-faint transition-colors group-hover/row:text-ink">
          <ChevronRight
            size={13}
            className={cn(
              'transition-transform duration-150 ease-out',
              isExpanded && 'rotate-90',
            )}
          />
        </span>

        <div className="min-w-0 flex-1 flex items-center flex-wrap gap-y-0.5">
          {renderKeyPrefix()}
          <span className="font-semibold text-ink-muted">
            {isArray ? '[' : '{'}
          </span>
          {!isExpanded ? (
            <>
              <span className="mx-1.5 inline-flex items-center rounded-full border border-line bg-wash px-1.5 py-px text-[10px] font-medium tabular-nums text-ink-muted">
                {countLabel}
              </span>
              <span className="font-semibold text-ink-muted">
                {isArray ? ']' : '}'}
              </span>
              {!isLast && <span className="text-faint">,</span>}
            </>
          ) : (
            <span className="ml-2 text-[10.5px] font-normal tabular-nums text-faint/80">
              {countLabel}
            </span>
          )}
        </div>

        <NodeCopyButton value={value} path={path} />
      </div>

      {isExpanded && (
        <div className="ml-[13px] border-l border-line pl-3.5 transition-colors hover:border-line-strong">
          {isArray
            ? (entries as unknown[]).map((item, i) => (
                <TreeNode
                  key={i}
                  indexLabel={i}
                  value={item}
                  path={path ? `${path}[${i}]` : `[${i}]`}
                  depth={depth + 1}
                  isLast={i === count - 1}
                  defaultExpandDepth={defaultExpandDepth}
                  expandSignal={expandSignal}
                  parseNestedJson={parseNestedJson}
                  searchQuery={searchQuery}
                />
              ))
            : (entries as [string, unknown][]).map(([key, val], i) => (
                <TreeNode
                  key={key}
                  label={key}
                  value={val}
                  path={path ? `${path}.${key}` : key}
                  depth={depth + 1}
                  isLast={i === count - 1}
                  defaultExpandDepth={defaultExpandDepth}
                  expandSignal={expandSignal}
                  parseNestedJson={parseNestedJson}
                  searchQuery={searchQuery}
                />
              ))}
        </div>
      )}

      {isExpanded && (
        <div className="flex items-center px-1.5 py-[1.5px]">
          <span className="mr-1 inline-block h-4 w-4 shrink-0" />
          <span className="font-semibold text-ink-muted">
            {isArray ? ']' : '}'}
            {!isLast && <span className="font-normal text-faint">,</span>}
          </span>
        </div>
      )}
    </div>
  )
})

/**
 * 通用 JSON 树形视图：带层级引导线、语义配色、折叠计数胶囊、搜索高亮与节点悬停复制。
 * 供 JSON 格式化工具与 PreviewModal 预览弹窗共用，保证工具内与放大窗口视觉一致。
 */
export default function JsonTreeView({
  data,
  searchQuery = '',
  defaultExpandDepth = 6,
  expandSignal,
  parseNestedJson = true,
  className,
}: JsonTreeViewProps) {
  return (
    <div
      className={cn(
        'font-mono text-[12.5px] leading-[1.65] select-text',
        className,
      )}
    >
      <TreeNode
        value={data}
        path=""
        depth={0}
        isLast={true}
        defaultExpandDepth={defaultExpandDepth}
        expandSignal={expandSignal}
        parseNestedJson={parseNestedJson}
        searchQuery={searchQuery}
      />
    </div>
  )
}
