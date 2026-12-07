import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MutableRefObject } from 'react'
import { usePresence } from '../../../hooks/usePresence'
import type { Editor } from '@milkdown/kit/core'
import { editorViewCtx } from '@milkdown/kit/core'
import { SlashProvider, slashFactory } from '@milkdown/kit/plugin/slash'
import { insert } from '@milkdown/kit/utils'
import {
  Blocks,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Table as TableIcon,
} from 'lucide-react'

/** 保留导出以兼容既有引用；实际驱动走 floatingBar('slash', ...) */
export const slash = slashFactory('fehelper-slash')

export interface SlashItem {
  id: string
  label: string
  hint: string
  keywords: string
  icon: typeof Blocks
  /** 要插入的 Markdown 片段 */
  snippet: string
}

const SLASH_ITEMS: SlashItem[] = [
  { id: 'h1', label: '标题 1', hint: '# ', keywords: 'h1 heading title bt biaoti yiji', icon: Heading1, snippet: '# ' },
  { id: 'h2', label: '标题 2', hint: '## ', keywords: 'h2 heading title bt biaoti erji', icon: Heading2, snippet: '## ' },
  { id: 'h3', label: '标题 3', hint: '### ', keywords: 'h3 heading title bt biaoti sanji', icon: Heading3, snippet: '### ' },
  { id: 'ul', label: '无序列表', hint: '- ', keywords: 'ul bullet list liebiao wuxu', icon: List, snippet: '- ' },
  { id: 'ol', label: '有序列表', hint: '1. ', keywords: 'ol ordered list liebiao youxu', icon: ListOrdered, snippet: '1. ' },
  { id: 'task', label: '任务清单', hint: '- [ ] ', keywords: 'task todo check checklist renwu qingdan daiban', icon: ListChecks, snippet: '- [ ] ' },
  { id: 'quote', label: '引用', hint: '> ', keywords: 'quote blockquote yinyong', icon: Quote, snippet: '> ' },
  { id: 'code', label: '代码块', hint: '```', keywords: 'code codeblock pre daima daimakuai', icon: Code2, snippet: '```\n\n```' },
  { id: 'table', label: '表格', hint: '| |', keywords: 'table grid biaoge', icon: TableIcon, snippet: '| 列 1 | 列 2 |\n| --- | --- |\n|  |  |' },
  { id: 'hr', label: '分割线', hint: '---', keywords: 'hr divider line fengexian', icon: Minus, snippet: '---' },
  { id: 'image', label: '图片', hint: '![]()', keywords: 'image img pic photo tupian', icon: ImageIcon, snippet: '![](https://)' },
]

/** 仅匹配行首或空白后的 `/关键词`，输入网址里的 `/` 不会误触发 */
const SLASH_TRIGGER_RE = /(?:^|\s)\/([a-zA-Z0-9\u4e00-\u9fa5_-]{0,20})$/

function extractSlashQuery(textBeforeCursor: string | undefined): string | null {
  if (!textBeforeCursor) return null
  const match = textBeforeCursor.match(SLASH_TRIGGER_RE)
  return match ? match[1] : null
}

function filterSlashItems(query: string): SlashItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return SLASH_ITEMS
  return SLASH_ITEMS.filter(
    (item) =>
      item.id.includes(q) ||
      item.label.toLowerCase().includes(q) ||
      item.keywords.includes(q) ||
      item.hint.toLowerCase().includes(q)
  )
}

export type SlashMenuProps = {
  editor: Editor | null
  /** 由编辑器组件持有，闭包进 floatingBar('slash', ...) 驱动插件 */
  providerRef?: MutableRefObject<SlashProvider | null>
  /** 插件就绪后把 provider 交出去 */
  onReady?: (provider: SlashProvider) => void
}

/**
 * 斜杠菜单（支持 `/关键词` 实时过滤）。
 *
 * 挂到 document.body 下并采用 fixed 策略，彻底避免被 .milkdown-scroll 的 overflow 裁掉；
 * 仅在行首或空白后敲 `/` 才唤出，输入网址（https://...）时保持安静。
 */
export default function SlashMenu({ editor, providerRef: externalProviderRef, onReady }: SlashMenuProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { mounted, state } = usePresence(open, 130)
  const [activeIndex, setActiveIndex] = useState(0)

  const filteredItems = useMemo(() => filterSlashItems(query), [query])

  const [host] = useState(() => {
    const el = document.createElement('div')
    el.className = 'fehelper-floating-bar pointer-events-none'
    return el
  })
  const internalProviderRef = useRef<SlashProvider | null>(null)
  const activeIndexRef = useRef(0)
  const queryRef = useRef('')
  const filteredRef = useRef<SlashItem[]>(SLASH_ITEMS)

  useEffect(() => {
    activeIndexRef.current = activeIndex
  }, [activeIndex])

  useEffect(() => {
    queryRef.current = query
  }, [query])

  useEffect(() => {
    filteredRef.current = filteredItems
    setActiveIndex((prev) => (filteredItems.length === 0 ? 0 : Math.min(prev, filteredItems.length - 1)))
  }, [filteredItems])

  /** 选中某项：精确删掉 `/${query}`，再插入片段 */
  const choose = useCallback(
    (item: SlashItem | undefined) => {
      if (!editor || !item) return
      try {
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx)
          const textBefore = internalProviderRef.current?.getContent(view) ?? ''
          const matchedQuery = extractSlashQuery(textBefore) ?? queryRef.current
          const { from } = view.state.selection
          const start = Math.max(0, from - matchedQuery.length - 1)
          view.dispatch(view.state.tr.delete(start, from))
        })
        editor.action(insert(item.snippet))
        editor.action((ctx) => ctx.get(editorViewCtx).focus())
      } catch (error) {
        console.error('[SlashMenu] 插入失败:', error)
      }
      internalProviderRef.current?.hide()
      setOpen(false)
      setQuery('')
    },
    [editor]
  )

  useEffect(() => {
    if (!editor) return

    let scrollBounds: DOMRect | null = null

    const provider = new SlashProvider({
      content: host,
      root: document.body,
      debounce: 30,
      offset: 8,
      floatingUIOptions: { strategy: 'fixed' },
      middleware: [
        {
          name: 'fehelper-slash-clamp',
          fn: ({ x, y, rects }) => {
            const margin = 8
            const minTop = scrollBounds ? Math.max(margin, scrollBounds.top + 6) : margin
            const maxBottom = scrollBounds
              ? Math.min(window.innerHeight - margin, scrollBounds.bottom - 6)
              : window.innerHeight - margin
            const minLeft = scrollBounds ? Math.max(margin, scrollBounds.left + 8) : margin
            const maxRight = scrollBounds
              ? Math.min(window.innerWidth - margin, scrollBounds.right - 8)
              : window.innerWidth - margin

            let nextX = x
            let nextY = y
            if (rects.floating.height > 0) {
              if (y + rects.floating.height > maxBottom) nextY -= y + rects.floating.height - maxBottom
              if (nextY < minTop) nextY = minTop
            }
            if (rects.floating.width > 0) {
              if (x + rects.floating.width > maxRight) nextX -= x + rects.floating.width - maxRight
              if (nextX < minLeft) nextX = minLeft
            }
            return nextX === x && nextY === y ? {} : { x: nextX, y: nextY }
          },
        },
      ],
      shouldShow: (view) => {
        const textBefore = provider.getContent(view)
        const nextQuery = extractSlashQuery(textBefore)
        if (nextQuery === null) return false

        const matches = filterSlashItems(nextQuery)
        if (matches.length === 0) return false

        const scrollEl = view.dom.closest('.milkdown-scroll')
        scrollBounds = scrollEl ? scrollEl.getBoundingClientRect() : null

        if (nextQuery !== queryRef.current) {
          queryRef.current = nextQuery
          setQuery(nextQuery)
          setActiveIndex(0)
        }
        return true
      },
    })

    provider.onShow = () => {
      setOpen(true)
    }
    provider.onHide = () => {
      setOpen(false)
      queryRef.current = ''
      setQuery('')
    }

    internalProviderRef.current = provider
    if (externalProviderRef) externalProviderRef.current = provider
    onReady?.(provider)

    return () => {
      provider.destroy()
      internalProviderRef.current = null
      if (externalProviderRef) externalProviderRef.current = null
      host.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, host])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      const items = filteredRef.current
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        if (items.length > 0) setActiveIndex((prev) => (prev + 1) % items.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        if (items.length > 0) setActiveIndex((prev) => (prev - 1 + items.length) % items.length)
      } else if (event.key === 'Enter') {
        if (items.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        choose(items[activeIndexRef.current] ?? items[0])
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        internalProviderRef.current?.hide()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, choose])

  return (
    <>
      {mounted &&
        filteredItems.length > 0 &&
        createPortal(
          <div
            data-state={state}
            className="fe-pop pointer-events-auto w-56 overflow-hidden rounded-xl border border-line/80 bg-white py-1 shadow-lg"
            onMouseDown={(event) => event.preventDefault()}
          >
            {query && (
              <div className="border-b border-line-soft px-2.5 py-1 font-mono text-[10px] text-faint">
                / {query}
              </div>
            )}
            {filteredItems.map((item, index) => {
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => choose(item)}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                    index === activeIndex
                      ? 'bg-cobalt-wash text-cobalt'
                      : 'text-ink-muted'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 flex-shrink-0" />
                  <span className="flex-1 truncate">{item.label}</span>
                  <span className="flex-shrink-0 font-mono text-[10px] text-faint">
                    {item.hint}
                  </span>
                </button>
              )
            })}
          </div>,
          host
        )}
    </>
  )
}
