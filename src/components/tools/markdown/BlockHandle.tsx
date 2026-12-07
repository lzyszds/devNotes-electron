import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { Editor } from '@milkdown/kit/core'
import { editorViewCtx } from '@milkdown/kit/core'
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { Bookmark, GripVertical, Plus, Trash2 } from 'lucide-react'
import { FloatingBarShell } from './FloatingBar'

export type BlockHandleProps = {
  editor: Editor | null
  /**
   * 在当前悬停的块上记一条书签。
   *
   * 传出去的是那一块的 DOM 元素，由宿主换算成「章节 + 节内偏移」——
   * 不传就不显示这颗按钮。
   */
  onBookmarkBlock?: (block: HTMLElement) => void
}

/**
 * 手柄横向落在正文左侧留白里的位置（从 .milkdown-content 左边缘算起）。
 * 正文 padding-left 为 48px，取 12px 可刚好落在留白通道中央、不压正文。
 */
const HANDLE_LEFT = 12

type BlockRange = { from: number; to: number }

/** 根据鼠标纵坐标命中 .milkdown-content 下的顶层块 DOM 与 ProseMirror 范围 */
function findHoveredBlock(
  view: EditorView,
  clientY: number
): { dom: HTMLElement; range: BlockRange } | null {
  const children = Array.from(view.dom.children)
  let hitEl: HTMLElement | null = null
  let bestDist = Infinity

  for (const child of children) {
    if (!(child instanceof HTMLElement)) continue
    const rect = child.getBoundingClientRect()
    if (rect.height === 0 && rect.width === 0) continue
    if (clientY >= rect.top && clientY <= rect.bottom) {
      hitEl = child
      break
    }
    const dist = clientY < rect.top ? rect.top - clientY : clientY - rect.bottom
    if (dist <= 10 && dist < bestDist) {
      bestDist = dist
      hitEl = child
    }
  }

  if (!hitEl) return null

  let matched: BlockRange | null = null
  view.state.doc.forEach((node, offset) => {
    if (matched) return
    if (view.nodeDOM(offset) === hitEl) {
      matched = { from: offset, to: offset + node.nodeSize }
    }
  })

  return matched ? { dom: hitEl, range: matched } : null
}

/** 拖拽落点：插到哪个顶层块的哪一侧，以及指示线该画在哪 */
type DropTarget = {
  pos: number
  lineTop: number
  lineLeft: number
  lineWidth: number
}

function resolveDropTarget(view: EditorView, clientX: number, clientY: number): DropTarget | null {
  const coords = view.posAtCoords({ left: clientX, top: clientY })
  // 鼠标拖到编辑区外，posAtCoords 返回 null —— 当作取消
  if (!coords) return null

  const $pos = view.state.doc.resolve(coords.pos)
  if ($pos.depth < 1) return null
  const start = $pos.before(1)
  const node = view.state.doc.nodeAt(start)
  const dom = view.nodeDOM(start)
  if (!node || !(dom instanceof HTMLElement)) return null

  const blockRect = dom.getBoundingClientRect()
  const after = clientY > blockRect.top + blockRect.height / 2

  const contentRect = view.dom.getBoundingClientRect()
  const style = window.getComputedStyle(view.dom)
  const paddingLeft = parseFloat(style.paddingLeft) || 0
  const paddingRight = parseFloat(style.paddingRight) || 0

  return {
    pos: after ? start + node.nodeSize : start,
    lineTop: after ? blockRect.bottom : blockRect.top,
    lineLeft: contentRect.left + paddingLeft,
    lineWidth: contentRect.width - paddingLeft - paddingRight,
  }
}

/** 把整块搬到 pos 处。pos 落在原范围内（含前后边界）视为没挪动 */
function moveBlock(view: EditorView, source: BlockRange, pos: number) {
  if (pos >= source.from && pos <= source.to) return

  const slice = view.state.doc.slice(source.from, source.to)
  const tr = view.state.tr.delete(source.from, source.to)
  const insertAt = tr.mapping.map(pos)
  tr.insert(insertAt, slice.content)
  tr.setSelection(NodeSelection.create(tr.doc, insertAt))
  view.dispatch(tr)
  view.focus()
}

/**
 * 块操作手柄（鼠标悬停驱动）。
 *
 * 之前是绑定「键盘光标所在行」，打字换行时左侧始终有一条浮条上下乱蹦，非常分散注意力。
 * 改成跟随鼠标悬停行，并在键盘输入或滚屏时立即隐退：
 * 专心敲字时画布完全安静，需要拖拽、插入或记书签时把鼠标移过来即刻浮现。
 */
export default function BlockHandle({
  editor,
  onBookmarkBlock,
}: BlockHandleProps) {
  const [dropLine, setDropLine] = useState<Omit<DropTarget, 'pos'> | null>(null)
  const dropPosRef = useRef<number | null>(null)
  const hoveredRangeRef = useRef<BlockRange | null>(null)
  const isDraggingRef = useRef(false)

  // 宿主元素由自己创建、不参与 React 树渲染，避免 Portal 搬到 body 后触发同胞节点 insertBefore 异常
  const [host] = useState(() => {
    const el = document.createElement('div')
    el.className = 'fehelper-block-handle'
    return el
  })

  useEffect(() => {
    document.body.appendChild(host)
    return () => {
      host.remove()
    }
  }, [host])

  useEffect(() => {
    if (!editor) {
      host.dataset.show = 'false'
      hoveredRangeRef.current = null
      return
    }

    let frame = 0
    let lastClientX = 0
    let lastClientY = 0
    let lastTarget: EventTarget | null = null
    let view: EditorView
    let scrollEl: HTMLElement | null = null

    try {
      view = editor.action((ctx) => ctx.get(editorViewCtx))
      scrollEl = view.dom.closest<HTMLElement>('.milkdown-scroll')
    } catch {
      return
    }

    const hide = () => {
      if (isDraggingRef.current) return
      hoveredRangeRef.current = null
      host.dataset.show = 'false'
    }

    const evaluate = () => {
      frame = 0
      if (isDraggingRef.current) return
      if (!view.editable) {
        hide()
        return
      }
      // 鼠标移到手柄本身上时保持显示
      if (lastTarget instanceof Node && host.contains(lastTarget)) return

      const viewRect = view.dom.getBoundingClientRect()
      const scrollRect = scrollEl?.getBoundingClientRect() ?? viewRect

      const inVertical = lastClientY >= scrollRect.top + 4 && lastClientY <= scrollRect.bottom - 4
      const inHorizontal = lastClientX >= viewRect.left - 12 && lastClientX <= viewRect.right
      if (!inVertical || !inHorizontal) {
        hide()
        return
      }

      const hit = findHoveredBlock(view, lastClientY)
      if (!hit) {
        hide()
        return
      }

      const blockRect = hit.dom.getBoundingClientRect()
      if (blockRect.bottom < scrollRect.top + 4 || blockRect.top > scrollRect.bottom - 4) {
        hide()
        return
      }

      const handleHeight = host.offsetHeight || 104
      const minTop = scrollRect.top + 6
      const maxTop = Math.max(minTop, scrollRect.bottom - handleHeight - 6)
      const top = Math.min(Math.max(blockRect.top, minTop), maxTop)
      const left = Math.max(scrollRect.left + 4, viewRect.left + HANDLE_LEFT)

      hoveredRangeRef.current = hit.range
      host.style.left = `${left}px`
      host.style.top = `${top}px`
      host.dataset.show = 'true'
    }

    const onMouseMove = (event: MouseEvent) => {
      lastClientX = event.clientX
      lastClientY = event.clientY
      lastTarget = event.target
      if (!frame) {
        frame = requestAnimationFrame(evaluate)
      }
    }

    const onKeyDown = () => {
      hide()
    }

    const onScroll = () => {
      hide()
    }

    const onMouseLeave = () => {
      if (!isDraggingRef.current) hide()
    }

    document.addEventListener('mousemove', onMouseMove, { passive: true })
    view.dom.addEventListener('keydown', onKeyDown)
    scrollEl?.addEventListener('scroll', onScroll, { passive: true })
    scrollEl?.addEventListener('mouseleave', onMouseLeave)

    return () => {
      if (frame) cancelAnimationFrame(frame)
      document.removeEventListener('mousemove', onMouseMove)
      view.dom.removeEventListener('keydown', onKeyDown)
      scrollEl?.removeEventListener('scroll', onScroll)
      scrollEl?.removeEventListener('mouseleave', onMouseLeave)
      host.dataset.show = 'false'
    }
  }, [editor, host])

  /** 读取当前还有效的目标块范围 */
  const resolveValidRange = useCallback((view: EditorView): BlockRange | null => {
    const source = hoveredRangeRef.current
    if (!source) return null
    if (source.from < 0 || source.to > view.state.doc.content.size) return null
    const node = view.state.doc.nodeAt(source.from)
    if (!node) return null
    return { from: source.from, to: source.from + node.nodeSize }
  }, [])

  /** 目标块之后插入一个空段落，并把光标放进去 */
  const insertBelow = useCallback(() => {
    if (!editor) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const source = resolveValidRange(view)
      const paragraph = view.state.schema.nodes.paragraph
      if (!source || !paragraph) return
      const tr = view.state.tr.insert(source.to, paragraph.create())
      tr.setSelection(TextSelection.near(tr.doc.resolve(source.to + 1)))
      view.dispatch(tr)
      view.focus()
      host.dataset.show = 'false'
    })
  }, [editor, host, resolveValidRange])

  /** 在当前悬停块上记一条书签 */
  const bookmarkBlock = useCallback(() => {
    if (!editor || !onBookmarkBlock) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const source = resolveValidRange(view)
      if (!source) return
      const dom = view.nodeDOM(source.from)
      if (dom instanceof HTMLElement) onBookmarkBlock(dom)
    })
  }, [editor, onBookmarkBlock, resolveValidRange])

  /** 删除整块 */
  const deleteBlock = useCallback(() => {
    if (!editor) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const source = resolveValidRange(view)
      if (!source) return

      const tr =
        view.state.doc.childCount === 1
          ? view.state.tr.replaceWith(source.from, source.to, view.state.schema.nodes.paragraph.create())
          : view.state.tr.delete(source.from, source.to)

      const anchor = Math.min(source.from, tr.doc.content.size)
      tr.setSelection(TextSelection.near(tr.doc.resolve(anchor)))
      view.dispatch(tr)
      view.focus()
      hoveredRangeRef.current = null
      host.dataset.show = 'false'
    })
  }, [editor, host, resolveValidRange])

  /** 按下把手开始拖动 */
  const startDrag = useCallback(
    (event: ReactMouseEvent) => {
      event.preventDefault()
      if (!editor) return

      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        const source = resolveValidRange(view)
        if (!source) return

        isDraggingRef.current = true
        dropPosRef.current = null

        const onMove = (moveEvent: MouseEvent) => {
          const target = resolveDropTarget(view, moveEvent.clientX, moveEvent.clientY)
          if (!target) {
            dropPosRef.current = null
            setDropLine(null)
            return
          }
          dropPosRef.current = target.pos
          setDropLine({ lineTop: target.lineTop, lineLeft: target.lineLeft, lineWidth: target.lineWidth })
        }

        const stop = () => {
          isDraggingRef.current = false
          document.removeEventListener('mousemove', onMove)
          document.removeEventListener('mouseup', onUp)
          window.removeEventListener('blur', onCancel)
          setDropLine(null)
          host.dataset.show = 'false'
        }

        const onUp = () => {
          stop()
          const pos = dropPosRef.current
          dropPosRef.current = null
          if (pos != null) moveBlock(view, source, pos)
        }

        const onCancel = () => {
          stop()
          dropPosRef.current = null
        }

        document.addEventListener('mousemove', onMove)
        document.addEventListener('mouseup', onUp)
        window.addEventListener('blur', onCancel)
      })
    },
    [editor, host, resolveValidRange]
  )

  return (
    <>
      {createPortal(
        <FloatingBarShell className="flex-col !p-0.5 !gap-0.5 opacity-75 hover:opacity-100 transition-opacity duration-150">
          <button
            type="button"
            onMouseDown={startDrag}
            title="按住拖动以移动该块"
            className="cursor-grab rounded p-0.5 text-faint transition-colors hover:bg-wash hover:text-ink-muted active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={insertBelow}
            title="在下方插入段落"
            className="rounded p-0.5 text-faint transition-colors hover:bg-wash hover:text-ink-muted"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          {onBookmarkBlock && (
            <button
              type="button"
              onClick={bookmarkBlock}
              title="在这一段记书签"
              className="rounded p-0.5 text-faint transition-colors hover:bg-cobalt/10 hover:text-cobalt"
            >
              <Bookmark className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={deleteBlock}
            title="删除该块"
            className="rounded p-0.5 text-faint transition-colors hover:bg-rose-50 hover:text-danger"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </FloatingBarShell>,
        host
      )}

      {dropLine &&
        createPortal(
          <div
            style={{
              top: dropLine.lineTop,
              left: dropLine.lineLeft,
              width: dropLine.lineWidth,
            }}
            className="pointer-events-none fixed z-[95] h-0.5 -translate-y-1/2 rounded-full bg-cobalt shadow-[0_0_8px_rgba(33,131,151,0.5)]"
          >
            <span className="absolute -left-1 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-cobalt" />
          </div>,
          document.body
        )}
    </>
  )
}
