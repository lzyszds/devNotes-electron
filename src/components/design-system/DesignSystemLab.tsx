/*
 * 设计系统展示页：全站批准复用组件的「活样板间」。
 *
 * 存在的理由：AI（和人）在缺一个控件时会顺手手搓一个，结果同一个抽屉三版、
 * 同一个徽章五种圆角。这一页让每类控件都能被直接看到效果与唯一导入路径，
 * 并在 registry 里登记成清单，让校验脚本能核对「有没有登记、有没有用禁用写法」。
 *
 * 布局照 motion-lab：整页住在外层画布里，内部自带滚动容器。
 * 注意滚动容器是这块 div 而不是 window —— 外层侧栏收起 / 展开时 window 本身
 * 不滚动，吸顶导航和 scrollIntoView 都必须以这个容器为参照系。
 */
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react'
import { cn } from '@/lib/utils'
import { DS_GROUPS, DS_COMPONENTS, type DsGroupId } from './registry'
import FoundationsSection from './sections/FoundationsSection'
import FormSection from './sections/FormSection'
import ActionSection from './sections/ActionSection'
import OverlaySection from './sections/OverlaySection'
import LayoutSection from './sections/LayoutSection'
import FeedbackSection from './sections/FeedbackSection'
import DataSection from './sections/DataSection'

/* 质感控件单独拆成懒加载 chunk：它引入 framer-motion（拖拽遮罩），
 * 静态 import 会把这份动画库塞进展示页主包；只有滚到这一组才值得付这份体积。 */
const LazyTactileSection = lazy(() => import('./sections/TactileSection'))

/** 按 DS_GROUPS 的顺序渲染，和吸顶导航同一份来源，增删分组只改 registry */
const SECTION_BY_GROUP: Record<DsGroupId, ComponentType> = {
  foundations: FoundationsSection,
  form: FormSection,
  action: ActionSection,
  overlay: OverlaySection,
  layout: LayoutSection,
  feedback: FeedbackSection,
  data: DataSection,
  tactile: LazyTactileSection,
}

export default function DesignSystemLab() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<DsGroupId>(DS_GROUPS[0].id)

  /*
   * 点击导航只滚这块内部容器，不用 scrollIntoView。
   * 导航条在滚动容器外面，scrollIntoView 会去找能滚动的祖先（整页画布），
   * 分组其实已经完整地待在这个 div 里，结果是点了没动。
   * offsetTop 相对的是最近的定位祖先，所以容器自己要 relative。
   */
  const goTo = (id: DsGroupId) => {
    const root = scrollRef.current
    const target = root?.querySelector<HTMLElement>(`#ds-${id}`)
    if (!root || !target) return
    setActive(id)
    root.scrollTo({ top: target.offsetTop, behavior: 'smooth' })
  }

  /* 手动滚动时高亮当前分组：取「标题已经滚过容器顶部」的最后一个 */
  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const onScroll = () => {
      const top = root.scrollTop + 8
      let current = DS_GROUPS[0].id
      for (const group of DS_GROUPS) {
        const el = root.querySelector<HTMLElement>(`#ds-${group.id}`)
        if (el && el.offsetTop <= top) current = group.id
      }
      setActive(current)
    }
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => root.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-sheet/60">
      {/* 一句话说明：这页是什么、规矩是什么。用窄屏也能读完的两行，不塞额外介绍 */}
      <div className="flex flex-col gap-1 px-3.5 pb-2.5 pt-3">
        <h1 className="text-sm font-semibold text-ink">设计系统</h1>
        <p className="max-w-[68ch] text-xs leading-relaxed text-ink-muted">
          本页是唯一标准组件清单。新增组件必须先登记 registry 并在对应分组渲染，校验脚本会据此核对。
        </p>
      </div>

      {/* 吸顶分组导航：横向可滚动，窄屏不挤成两行，也不让整页出现横向滚动条 */}
      <nav
        aria-label="设计系统分组"
        className="sticky top-0 z-10 -mx-px border-y border-line-soft bg-sheet/90 px-2 py-1.5 backdrop-blur-md"
      >
        <div className="flex flex-wrap items-center gap-1">
          {DS_GROUPS.map((group) => {
            const Icon = group.icon
            const isActive = active === group.id
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => goTo(group.id)}
                aria-current={isActive ? 'true' : undefined}
                title={group.hint}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
                  isActive ? 'bg-ink text-sheet' : 'text-ink-muted hover:bg-wash hover:text-ink',
                )}
              >
                <Icon size={12} />
                {group.label}
              </button>
            )
          })}
        </div>
      </nav>

      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3.5 pb-10 pt-4">
        <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-7">
          {DS_GROUPS.map((group) => {
            const Section = SECTION_BY_GROUP[group.id]
            /* 懒加载的分组先占住同高占位，避免切 chunk 时下方内容跳一下 */
            return (
              <Suspense key={group.id} fallback={<div className="h-24 animate-pulse rounded-lg bg-wash" />}>
                <Section />
              </Suspense>
            )
          })}
          <FooterNote />
        </div>
      </div>
    </div>
  )
}

/** 页脚：把禁用写法列成纯文字清单，作为最后的「别这么写」提醒 */
function FooterNote() {
  return (
    <footer className="flex flex-col gap-1 border-t border-line-soft pt-4 text-xs leading-relaxed text-faint">
      <p>已登记 {DS_COMPONENTS.length} 个组件条目。找不到你要的控件时，先在 @/components/ui 和 @/components/ui/shadcn 里找，再考虑新增并登记。</p>
      <p>禁用：原生下拉框与 window.confirm / window.alert、slate / zinc / sky / gray / blue 类名、硬编码十六进制色值、tool- 开头的旧拼接类。完整清单见 registry 的 DS_BANNED。</p>
    </footer>
  )
}
