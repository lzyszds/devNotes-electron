/*
 * 移动端剪贴板历史页面（mobile-clipboard）。
 *
 * 桌面端的剪贴板历史是 Electron 独立 non-activating 小窗（?clipboard=1），
 * 依赖主进程全局监听与模拟 ⌘V；移动端没有主进程钩子，因此提供独立的页面级剪贴板工具：
 * - 通过 platform.clipboard 读写系统剪贴板（Capacitor Clipboard 插件 / Web fallback）；
 * - 切回前台或点击「读取剪贴板」自动收录新内容去重入库（platform.store 持久化，最多 200 条）；
 * - 支持搜索、手动新增、一键复制、单条删除与清空。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ClipboardList, ClipboardPaste, Plus, Trash2 } from 'lucide-react'
import { platform } from '../../platform'
import {
  BreathingEmptyState,
  Button,
  CopyButton,
  InlineConfirm,
  Input,
  Textarea,
  ToolBadge,
  ToolCard,
  ToolShell,
  ToolTag,
} from '../ui'
import { useToast } from '../ui/Toast'

const STORAGE_KEY = 'mobile-clipboard-history'
const MAX_ITEMS = 200

interface MobileClipItem {
  id: string
  text: string
  at: number
}

function formatRelativeTime(ts: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export default function MobileClipboardTool() {
  const { showToast } = useToast()
  const [items, setItems] = useState<MobileClipItem[]>([])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const persist = useCallback(async (next: MobileClipItem[]) => {
    setItems(next)
    await platform.store.set(STORAGE_KEY, next)
  }, [])

  const upsertText = useCallback(
    async (raw: string, silent = false) => {
      const text = raw.trim()
      if (!text) return false
      let inserted = false
      setItems((prev) => {
        if (prev[0]?.text === text) return prev
        inserted = true
        const filtered = prev.filter((it) => it.text !== text)
        const next: MobileClipItem[] = [
          { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, at: Date.now() },
          ...filtered,
        ].slice(0, MAX_ITEMS)
        void platform.store.set(STORAGE_KEY, next)
        return next
      })
      if (!silent) {
        showToast(inserted ? '已收录到剪贴板历史' : '最新一条已是相同内容', 'success')
      }
      return inserted
    },
    [showToast],
  )

  const pullSystemClipboard = useCallback(
    async (silent = false) => {
      try {
        const text = await platform.clipboard.read()
        if (!text?.trim()) {
          if (!silent) showToast('当前系统剪贴板为空', 'info')
          return
        }
        await upsertText(text, silent)
      } catch {
        if (!silent) showToast('无法读取系统剪贴板，请确认已授权剪贴板权限', 'error')
      }
    },
    [showToast, upsertText],
  )

  useEffect(() => {
    let alive = true
    void platform.store.get<MobileClipItem[]>(STORAGE_KEY).then((saved) => {
      if (!alive) return
      if (Array.isArray(saved)) setItems(saved)
      setLoaded(true)
      // 加载完历史后静默读取一次系统剪贴板，把刚复制的内容顺手收进来
      void pullSystemClipboard(true)
    })
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void pullSystemClipboard(true)
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [pullSystemClipboard])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => item.text.toLowerCase().includes(q))
  }, [items, query])

  const handleAddDraft = async () => {
    if (!draft.trim()) return
    await upsertText(draft, false)
    setDraft('')
    setAdding(false)
  }

  const handleDelete = async (id: string) => {
    const next = items.filter((it) => it.id !== id)
    await persist(next)
  }

  const handleClearAll = async () => {
    await persist([])
    showToast('已清空剪贴板历史', 'info')
  }

  return (
    <ToolShell
      icon={ClipboardList}
      title="剪贴板"
      badge={<ToolBadge tone="brand">{items.length} 条</ToolBadge>}
      actions={
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={() => void pullSystemClipboard(false)}>
            <ClipboardPaste className="h-3.5 w-3.5" />
            读取剪贴板
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setAdding((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            新增
          </Button>
        </div>
      }
    >
      <div className="flex h-full flex-col gap-3 p-3 sm:p-4">
        {/* 搜索栏 + 清空 */}
        <div className="flex items-center gap-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索剪贴板历史…"
            className="flex-1"
          />
          {items.length > 0 && (
            <InlineConfirm
              label="清空"
              confirmLabel="确认清空"
              onConfirm={() => void handleClearAll()}
            />
          )}
        </div>

        {/* 手动新增片段 */}
        {adding && (
          <ToolCard fill={false}>
            <div className="flex flex-col gap-2 p-3">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="输入要保存的常用文本、验证码、链接或命令…"
                rows={3}
              />
              <div className="flex justify-end gap-2">
                <Button size="xs" variant="outline" onClick={() => setAdding(false)}>
                  取消
                </Button>
                <Button size="xs" onClick={() => void handleAddDraft()} disabled={!draft.trim()}>
                  保存
                </Button>
              </div>
            </div>
          </ToolCard>
        )}

        {/* 历史列表 */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loaded && filtered.length === 0 ? (
            <div className="py-12">
              <BreathingEmptyState
                icon={ClipboardList}
                title={query ? '没有匹配的剪贴板记录' : '暂无剪贴板历史'}
                hint={
                  query
                    ? '换个关键词试试'
                    : '复制内容后切回应用，或点右上角「读取剪贴板」收录到历史列表。'
                }
              />
            </div>
          ) : (
            <div className="flex flex-col gap-2 pb-4">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-[14px] border border-line-soft bg-sheet/92 p-3"
                >
                  <div className="whitespace-pre-wrap break-all text-xs leading-relaxed text-ink line-clamp-4">
                    {item.text}
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-2">
                    <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                      <span>{formatRelativeTime(item.at)}</span>
                      <ToolTag tone="slate">{item.text.length} 字</ToolTag>
                    </div>
                    <div className="flex items-center gap-1">
                      <CopyButton value={item.text} toast="已复制到系统剪贴板" />
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-danger hover:text-danger"
                        onClick={() => void handleDelete(item.id)}
                        aria-label="删除记录"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </ToolShell>
  )
}
