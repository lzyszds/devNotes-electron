/*
 * 设计系统工作台（DesignSystemLab）：全站批准复用组件的活样板间。
 *
 * 2026-12 全新重做：
 * - 从「长页折叠文字清单」升级为「可搜索、按分组瞬切、Bento 活卡片直出」的组件工作台；
 * - 顶栏直接复用组件库自身的 ToolbarSearch 与 SpringSegmented（以身作则）；
 * - 支持「按分类单页聚焦」与「全部 / 关键词全局搜索」两种浏览模式，找组件零摩擦。
 */
import { lazy, Suspense, useMemo, useState, type ComponentType } from 'react'
import { LayoutGrid } from 'lucide-react'
import { SpringSegmented, ToolbarSearch } from '@/components/ui'
import { UnifiedStageShell } from '@/components/ui/unified'
import { useUiPrefsStore } from '@/store/uiPrefsStore'
import type { AppThemeId } from '@/utils/appTheme'
import { cn } from '@/lib/utils'
import { DS_COMPONENTS, DS_GROUPS, type DsGroupId } from './registry'
import { DsStudioContext } from './ShowcaseItem'
import FoundationsSection from './sections/FoundationsSection'
import FormSection from './sections/FormSection'
import ActionSection from './sections/ActionSection'
import OverlaySection from './sections/OverlaySection'
import LayoutSection from './sections/LayoutSection'
import FeedbackSection from './sections/FeedbackSection'
import DataSection from './sections/DataSection'
import TiangongSection from './sections/TiangongSection'

const LazyTactileSection = lazy(() => import('./sections/TactileSection'))

const SECTION_BY_GROUP: Record<DsGroupId, ComponentType> = {
  foundations: FoundationsSection,
  tiangong: TiangongSection,
  tactile: LazyTactileSection,
  action: ActionSection,
  form: FormSection,
  overlay: OverlaySection,
  layout: LayoutSection,
  feedback: FeedbackSection,
  data: DataSection,
}

type FilterTab = 'all' | DsGroupId

export default function DesignSystemLab() {
  const [activeTab, setActiveTab] = useState<FilterTab>('tactile')
  const [query, setQuery] = useState('')
  const [density, setDensity] = useState<'comfortable' | 'compact'>('comfortable')
  const appTheme = useUiPrefsStore((st) => st.appTheme)
  const setAppTheme = useUiPrefsStore((st) => st.setAppTheme)

  const trimmedQuery = query.trim()

  // 有搜索词时跨全部分组检索；无搜索词时只渲染选中的分组（或全部）
  const visibleGroups = useMemo(() => {
    if (trimmedQuery || activeTab === 'all') return DS_GROUPS
    return DS_GROUPS.filter((g) => g.id === activeTab)
  }, [activeTab, trimmedQuery])

  const studioState = useMemo(
    () => ({ query, compact: density === 'compact' }),
    [query, density],
  )

  return (
    <DsStudioContext.Provider value={studioState}>
      <UnifiedStageShell showGrid intensity="subtle" className="h-full min-h-0 w-full">
        {/* 顶部悬浮毛玻璃工作栏：标题 + 搜索 + 密度切换 + 分类胶囊 */}
        <header className="sticky top-0 z-20 flex flex-col gap-3 border-b border-glass-line bg-glass-strong px-5 py-3.5 backdrop-blur-[22px] backdrop-saturate-[1.4]">
          <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h1 className="text-[15px] font-semibold tracking-tight text-ink">组件工作台</h1>
              <span className="inline-flex h-5 items-center rounded-full border border-cobalt-line bg-cobalt-wash px-2 font-mono text-[10px] font-semibold text-cobalt-deep">
                Tactile · {DS_COMPONENTS.length} 件
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <ToolbarSearch
                value={query}
                onChange={setQuery}
                placeholder="搜索组件名、用途、变体…"
                ariaLabel="搜索标准组件"
                className="w-56 sm:w-64"
              />
              <SpringSegmented<AppThemeId>
                ariaLabel="四主题实时预览"
                size="sm"
                value={appTheme}
                onChange={setAppTheme}
                options={[
                  { value: 'tiangong-jade', label: '玉宇云白' },
                  { value: 'tiangong-night', label: '九霄玄墨' },
                  { value: 'glass', label: '毛玻璃' },
                  { value: 'macaron', label: '马卡龙' },
                ]}
              />
              <SpringSegmented
                ariaLabel="展示密度"
                size="sm"
                value={density}
                onChange={setDensity}
                options={[
                  { value: 'comfortable', label: '标准' },
                  { value: 'compact', label: '紧凑' },
                ]}
              />
            </div>
          </div>

          {/* 分类筛选胶囊条 */}
          <nav
            aria-label="组件分类"
            className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              onClick={() => {
                setActiveTab('all')
                setQuery('')
              }}
              aria-current={!trimmedQuery && activeTab === 'all' ? 'true' : undefined}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-[background-color,border-color,color,box-shadow] duration-150 ease-[var(--ease)]',
                !trimmedQuery && activeTab === 'all'
                  ? 'border-cobalt bg-cobalt text-white shadow-[0_4px_12px_-4px_color-mix(in_srgb,var(--cf-accent)_55%,transparent)]'
                  : 'border-line bg-sheet/80 text-ink-muted hover:border-line-strong hover:bg-sheet hover:text-ink',
              )}
            >
              <LayoutGrid size={12} />
              全部
            </button>

            {DS_GROUPS.map((group) => {
              const Icon = group.icon
              const isActive = !trimmedQuery && activeTab === group.id
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(group.id)
                    setQuery('')
                  }}
                  aria-current={isActive ? 'true' : undefined}
                  title={group.hint}
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-[background-color,border-color,color,box-shadow] duration-150 ease-[var(--ease)]',
                    isActive
                      ? 'border-cobalt bg-cobalt text-white shadow-[0_4px_12px_-4px_color-mix(in_srgb,var(--cf-accent)_55%,transparent)]'
                      : 'border-line bg-sheet/80 text-ink-muted hover:border-line-strong hover:bg-sheet hover:text-ink',
                  )}
                >
                  <Icon size={12} />
                  {group.label}
                </button>
              )
            })}
          </nav>
        </header>

        {/* 主画布区：Bento 卡片流 */}
        <div className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-12 pt-5">
          <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-9">
            {visibleGroups.map((group) => {
              const Section = SECTION_BY_GROUP[group.id]
              return (
                <Suspense
                  key={group.id}
                  fallback={
                    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                      <div className="h-44 animate-pulse rounded-[20px] bg-wash" />
                      <div className="h-44 animate-pulse rounded-[20px] bg-wash" />
                    </div>
                  }
                >
                  <Section />
                </Suspense>
              )
            })}
            <FooterNote />
          </div>
        </div>
      </UnifiedStageShell>
    </DsStudioContext.Provider>
  )
}

function FooterNote() {
  return (
    <footer className="flex flex-col gap-1 border-t border-line-soft pt-4 text-xs leading-relaxed text-faint">
      <p>
        已登记 {DS_COMPONENTS.length} 个标准条目，统一从 @/components/ui 导入。缺组件时先扩充组件库并登记 registry，再在业务页使用。
      </p>
      <p>
        门禁拦截：原生下拉框、window.confirm / window.alert、散乱 Tailwind 色阶（slate / zinc / sky / gray / blue）、硬编码主色、深层导入 shadcn/* 与废弃 tool-* 拼接类。
      </p>
    </footer>
  )
}
