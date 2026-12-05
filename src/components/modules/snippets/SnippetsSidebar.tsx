import { useEffect, useMemo, useState } from 'react'
import { Star, Tags } from 'lucide-react'
import { ToolEmpty } from '../../ui'
import DevToolboxLoader from '../../ui/DevToolboxLoader'
import {
  WorkspaceSidebar,
  WorkspaceTreePanel,
  WorkspaceListPanel,
  WorkspaceSearchInput,
  WorkspaceNewButton,
} from '../../layout/WorkspaceSidebar'
import { useSnippets, filterSnippets, type Snippet } from './useSnippets'
import SnippetListContextMenu from './SnippetListContextMenu'

interface SnippetsSidebarProps {
  onAfterSelect?: () => void
  onCollapse?: () => void
  isFolderTreeOpen?: boolean
  onToggleFolderTree?: () => void
}

export default function SnippetsSidebar({
  onAfterSelect,
  isFolderTreeOpen: externalFolderTreeOpen,
}: SnippetsSidebarProps) {
  const { snippets, loaded, allTags } = useSnippets()
  const [keyword, setKeyword] = useState('')
  const [activeTag, setActiveTag] = useState('全部')

  const [internalTreeOpen] = useState(false)
  const isFolderTreeOpen =
    externalFolderTreeOpen !== undefined ? externalFolderTreeOpen : internalTreeOpen

  const filtered = useMemo(
    () => filterSnippets(snippets, keyword, activeTag),
    [snippets, keyword, activeTag],
  )

  return (
    <WorkspaceSidebar>
      {/* ================= 第 2 栏：标签分类栏 (w-52 = 208px，按需展开) ================= */}
      <WorkspaceTreePanel
        open={isFolderTreeOpen}
        title="代码片段"
        action={
          <WorkspaceNewButton
            onClick={() => {
              window.dispatchEvent(new CustomEvent('snippets:new'))
            }}
            label="新建"
            title="新建代码片段"
          />
        }
      >
        <div className="pb-1 px-1">
          <span className="text-[10px] font-semibold text-[var(--cf-muted)] tracking-wider uppercase">
            标签分类
          </span>
        </div>

        {allTags.map((tag) => {
          const isSelected = activeTag === tag
          const count =
            tag === '全部'
              ? snippets.length
              : snippets.filter((s) => s.tags.includes(tag)).length
          const initialBadge = tag.trim().slice(0, 1) || '标'

          return (
            <button
              key={tag}
              type="button"
              onClick={() => setActiveTag(tag)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 transition-all text-xs font-medium cursor-pointer ${isSelected
                ? 'bg-[var(--cf-line)] text-[var(--cf-ink)] font-bold rounded-[10px] shadow-2xs'
                : 'text-[var(--cf-muted)] hover:text-[var(--cf-ink)] hover:bg-[var(--cf-line)]/60 rounded-[10px]'
                }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${isSelected ? 'bg-[var(--cf-accent)] text-white' : 'bg-[var(--cf-line)] text-[var(--cf-ink)]'
                    }`}
                >
                  {initialBadge}
                </span>
                <span className="truncate">{tag}</span>
              </div>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full text-[var(--cf-muted)]">
                {count}
              </span>
            </button>
          )
        })}
      </WorkspaceTreePanel>

      {/* ================= 第 3 栏：片段记录列表栏（自适应填满 ResizablePanel） ================= */}
      <WorkspaceListPanel
        header={
          <>
            <WorkspaceSearchInput
              value={keyword}
              onChange={setKeyword}
              placeholder="搜标题、正文或标签…"
            />
            <WorkspaceNewButton
              onClick={() => {
                window.dispatchEvent(new CustomEvent('snippets:new'))
              }}
              label="新增"
              title="新增片段"
            />
          </>
        }
      >
        {!loaded ? (
          <div className="py-10 flex items-center justify-center">
            {/* 窄侧栏列表区：小号图形，不带文案（标题栏已有「片段库」） */}
            <DevToolboxLoader size={44} title="" subtitle="" />
          </div>
        ) : !filtered.length ? (
          <div className="h-48 flex flex-col items-center justify-center text-center px-4 text-xs text-[var(--cf-muted)]">
            <ToolEmpty
              icon={Tags}
              title={snippets.length ? '没有匹配的片段' : '还没有片段'}
              hint={
                snippets.length
                  ? '换个关键词，或切到「全部」标签'
                  : '点右上角「新增」收藏第一条命令'
              }
            />
          </div>
        ) : (
          filtered.map((item) => (
            <SnippetListRow
              key={item.id}
              item={item}
              onAfterSelect={onAfterSelect}
            />
          ))
        )}
      </WorkspaceListPanel>
    </WorkspaceSidebar>
  )
}

function SnippetListRow({
  item,
  onAfterSelect,
}: {
  item: Snippet
  onAfterSelect?: () => void
}) {
  const { toggleStar } = useSnippets()
  const [starred, setStarred] = useState(Boolean(item.starred))
  const selectedId = useSelectedSnippetId()
  const isActive = selectedId === item.id

  return (
    <SnippetListContextMenu
      item={item}
      onStar={() => {
        setStarred((prev) => !prev)
        void toggleStar(item.id)
      }}
    >
      <div
        onClick={() => {
          window.dispatchEvent(new CustomEvent('snippets:select', { detail: item.id }))
          onAfterSelect?.()
        }}
        className={`group relative px-2.5 py-2 rounded-[10px] transition-all cursor-pointer ${isActive
          ? 'bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05),0_1px_1px_rgba(0,0,0,0.02)] ring-1 ring-black/[0.08]'
          : 'bg-transparent hover:bg-black/[0.035] text-[var(--cf-ink)]'
          }`}
      >
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <span
            className={`text-xs truncate flex-1 min-w-0 ${isActive ? 'font-semibold text-[var(--cf-ink)]' : 'font-normal text-[var(--cf-ink)]'
              }`}
          >
            {item.title || '未命名片段'}
          </span>
          {starred && (
            <Star className="w-2.5 h-2.5 shrink-0 text-amber-500 fill-amber-500" />
          )}
        </div>

        <p className="font-mono text-[11px] truncate leading-relaxed text-[var(--cf-muted)] mt-0.5">
          {item.code.split('\n')[0] || '空代码片段'}
        </p>

        {item.tags.length > 0 && (
          <div className="flex gap-1 mt-1.5 flex-wrap">
            {item.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="text-[10px] px-1.5 py-0.5 rounded-[8px] bg-black/[0.04] text-[var(--cf-muted)]"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </SnippetListContextMenu>
  )
}

let selectedId: string | null = null
const listeners = new Set<(id: string | null) => void>()

export function getSelectedSnippetId(): string | null {
  return selectedId
}

export function setSelectedSnippetId(id: string | null): void {
  selectedId = id
  listeners.forEach((fn) => fn(selectedId))
  window.dispatchEvent(new CustomEvent('snippets:select', { detail: id }))
}

function useSelectedSnippetId() {
  const [id, setId] = useState<string | null>(selectedId)
  useEffect(() => {
    listeners.add(setId)
    return () => {
      listeners.delete(setId)
    }
  }, [])
  return id
}

if (typeof window !== 'undefined') {
  window.addEventListener('snippets:select', ((e: CustomEvent<string>) => {
    selectedId = e.detail
    listeners.forEach((fn) => fn(selectedId))
  }) as EventListener)
}
