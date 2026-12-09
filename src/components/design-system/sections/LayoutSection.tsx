/*
 * 设计系统展示页 · 容器与布局分组。
 *
 * 布局件天生「撑满父容器」，直接铺在展示页里会把下面的卡片挤到很远处，
 * 所以凡是满高组件（工具外壳、分栏、可拖拽、滚动区）都关进一个固定高度的框里演示；
 * 框内就是它们在真实工具页里的使用形态，只是被裁成了一小块。
 */
import { useState } from 'react'
import { ChevronRight, FileText, Inbox, Layers, Palette, Sparkles, Wrench } from 'lucide-react'
import {
  Button,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  SplitPane,
  StatTile,
  ToolActionBar,
  ToolBadge,
  ToolCard,
  ToolCardFooter,
  ToolCardHeader,
  ToolShell,
} from '@/components/ui'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/shadcn/collapsible'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/shadcn/accordion'
import { ScrollArea } from '@/components/ui/shadcn/scroll-area'
import { Separator } from '@/components/ui/shadcn/separator'
import { cn } from '@/lib/utils'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'
import { DS_COMPONENTS } from '../registry'

/** 按 key 取登记条目；写错 key 时构建期就报错，而不是渲染一张空卡 */
function item(key: string) {
  const found = DS_COMPONENTS.find((c) => c.key === key)
  if (!found) throw new Error(`registry 中缺少布局条目：${key}`)
  return found
}

/* 满高件统一套这层框：固定高度 + 裁切，演示区不会因为组件撑满而无限变高 */
const FRAME = 'h-44 w-full overflow-hidden rounded-lg border border-line-soft bg-sheet'

/* 一个占位面板，只是为了让分栏两边有可见的块，不代表真实业务 */
function PaneBox({ label, className }: { label: string; className?: string }) {
  return (
    <div
      className={cn(
        'flex h-full min-h-0 items-center justify-center rounded-md border border-line-soft bg-wash text-xs text-ink-muted',
        className,
      )}
    >
      {label}
    </div>
  )
}

export default function LayoutSection() {
  return (
    <DsSection
      id="layout"
      title="容器与布局"
      hint="卡片、工具外壳、分栏。满高组件都在固定高度的框里演示，避免撑满整页。"
    >
      <DsItem
        item={item('card')}
        body={() => (
          <DsRow label="Card + Header + Title + Content">
            <Card className="w-full max-w-xs border-line-soft bg-sheet shadow-none">
              <CardHeader className="p-3.5 pb-1.5">
                <CardTitle className="text-sm text-ink">最近同步</CardTitle>
              </CardHeader>
              <CardContent className="p-3.5 text-xs leading-relaxed text-ink-muted">
                通用信息卡片：标题加一段说明。结构性颜色由调用方用暖灰令牌补齐。
              </CardContent>
            </Card>
          </DsRow>
        )}
      />

      <DsItem
        item={item('tool-card')}
        stacked
        body={() => (
          <DsRow label="ToolCard + Header + Footer + ActionBar">
            <div className="flex w-full flex-col gap-2">
              <ToolCard fill={false} className="h-auto">
                <ToolCardHeader
                  title="输入"
                  icon={FileText}
                  meta="12 行"
                  actions={
                    <ToolBadge tone="emerald" dot>
                      就绪
                    </ToolBadge>
                  }
                />
                <div className="px-3.5 py-3 text-xs leading-relaxed text-ink-muted">
                  正文区由具体工具自己决定，快捷键与操作放在头部的 actions 里。
                </div>
                <ToolCardFooter>
                  <span className="font-mono text-xs text-faint">UTF-8</span>
                </ToolCardFooter>
              </ToolCard>
              <ToolActionBar info={<span>底部动作条承载整页的主操作</span>}>
                <Button variant="outline" size="sm">
                  复制
                </Button>
                <Button size="sm">运行</Button>
              </ToolActionBar>
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('stat-tile')}
        body={() => (
          <DsRow label="tone 只表达状态语义">
            <div className="flex flex-wrap gap-2">
              <StatTile label="总计" value="128" tone="neutral" />
              <StatTile label="成功" value="120" tone="emerald" />
              <StatTile label="失败" value="3" tone="rose" />
              <StatTile label="待处理" value="5" tone="amber" />
              <StatTile label="本月新增" value="12" tone="brand" />
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('tool-shell')}
        stacked
        body={() => (
          <>
            <DsRow label="ToolShell + ToolBadge（固定高度框内）" className="w-full">
              <div className={FRAME}>
                {/* 框外侧没有任何内容，所以关掉为窗口控制按钮预留的右侧空档 */}
                <ToolShell
                  icon={Wrench}
                  title="示例工具"
                  noActionsReserve
                  badge={
                    <ToolBadge tone="brand" dot>
                      运行中
                    </ToolBadge>
                  }
                  actions={
                    <Button variant="ghost" size="icon-sm" aria-label="工具操作">
                      <Sparkles size={13} />
                    </Button>
                  }
                >
                  <div className="text-xs leading-relaxed text-ink-muted">
                    工具页顶栏只剩一条紧凑细条：图标、标题、徽章与右端操作，说明文字不再渲染。
                  </div>
                </ToolShell>
              </div>
            </DsRow>
            <DsRow label="ToolBadge 色调">
              <ToolBadge tone="brand" dot>
                brand
              </ToolBadge>
              <ToolBadge tone="emerald" dot>
                emerald
              </ToolBadge>
              <ToolBadge tone="amber" dot>
                amber
              </ToolBadge>
              <ToolBadge tone="rose" dot>
                rose
              </ToolBadge>
            </DsRow>
          </>
        )}
      />

      <DsItem
        item={item('split-pane')}
        stacked
        body={() => (
          <DsRow label="左右拖拽分栏 · 双击分栏条复原 · 容器窄于约 544px 时自动改为上下堆叠" className="w-full">
            {/*
             * SplitPane 在容器窄于「两栏最小宽 + 间距」（约 544px）时会退化成上下堆叠、不出把手。
             * 演示框不设最小宽就永远走堆叠分支，看起来像组件根本没有分栏能力；
             * 所以给框一个最小宽度，让它在窄卡片里溢出（卡片本身已裁切），而不是被挤窄。
             */}
            <div className={cn(FRAME, 'min-w-[560px] p-2')}>
              <SplitPane
                storageKey="ds-showcase-split"
                paneLabels={['输入', '输出']}
                left={<PaneBox label="左栏" />}
                right={<PaneBox label="右栏" />}
              />
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('resizable')}
        stacked
        body={() => (
          <DsRow label="ResizableHandle line / gutter" className="w-full">
            <div className={cn(FRAME, 'flex divide-x divide-line-soft')}>
              <div className="min-w-0 flex-1">
                {/*
                 * autoSaveId 才是 react-resizable-panels 持久化比例的键；不传时它按子级顺序
                 * 自动生成键，和其它同样没传的页面撞号后两边会互相覆盖比例。
                 */}
                <ResizablePanelGroup
                  direction="horizontal"
                  id="ds-showcase-resizable"
                  autoSaveId="ds-showcase-resizable"
                >
                  <ResizablePanel id="ds-showcase-resizable-left" defaultSize={60} className="p-2">
                    <PaneBox label="line 把手" />
                  </ResizablePanel>
                  <ResizableHandle variant="line" />
                  <ResizablePanel id="ds-showcase-resizable-right" defaultSize={40} className="p-2">
                    <PaneBox label="40%" />
                  </ResizablePanel>
                </ResizablePanelGroup>
              </div>
              <div className="min-w-0 flex-1">
                <ResizablePanelGroup
                  direction="horizontal"
                  id="ds-showcase-resizable-gutter"
                  autoSaveId="ds-showcase-resizable-gutter"
                >
                  <ResizablePanel id="ds-showcase-resizable-gutter-left" defaultSize={50} className="p-2">
                    <PaneBox label="gutter 把手" />
                  </ResizablePanel>
                  <ResizableHandle variant="gutter" withHandle />
                  <ResizablePanel id="ds-showcase-resizable-gutter-right" defaultSize={50} className="p-2">
                    <PaneBox label="50%" />
                  </ResizablePanel>
                </ResizablePanelGroup>
              </div>
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('scroll-area')}
        body={() => (
          <DsRow label="短视口 + 长内容">
            <ScrollArea className="h-32 w-full max-w-xs rounded-md border border-line-soft bg-sheet">
              <ul className="flex flex-col p-2">
                {Array.from({ length: 12 }, (_, index) => (
                  <li key={index} className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-ink-2">
                    <FileText size={12} className="shrink-0 text-faint" />
                    条目 {index + 1}
                  </li>
                ))}
              </ul>
            </ScrollArea>
          </DsRow>
        )}
      />

      <DsItem
        item={item('separator')}
        body={() => (
          <DsRow label="horizontal / vertical">
            <div className="flex w-full max-w-sm flex-col gap-2 text-xs text-ink-2">
              <span>上方内容</span>
              <Separator className="bg-line" />
              <span>下方内容</span>
            </div>
            <div className="flex h-10 items-center gap-3 text-xs text-ink-2">
              <span>左侧</span>
              <Separator orientation="vertical" className="bg-line" />
              <span>右侧</span>
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('collapsible')}
        body={() => (
          <>
            <DsRow label="Collapsible：单块展开收起">
              <CollapsibleDemo />
            </DsRow>
            {/* 互斥的多组用同目录的 Accordion，不再单独登记一张卡 */}
            <DsRow label="Accordion：single 一次只展开一项" className="w-full">
              <Accordion type="single" collapsible defaultValue="q1" className="w-full max-w-lg">
                <AccordionItem value="q1" className="border-line-soft">
                  <AccordionTrigger className="py-2.5 text-xs hover:no-underline">怎么修改快捷键？</AccordionTrigger>
                  <AccordionContent className="pb-3 text-xs leading-relaxed text-ink-muted">
                    在设置的外观与快捷键分组里可以逐项修改，冲突时会提示。
                  </AccordionContent>
                </AccordionItem>
                <AccordionItem value="q2" className="border-line-soft">
                  <AccordionTrigger className="py-2.5 text-xs hover:no-underline">数据存在哪里？</AccordionTrigger>
                  <AccordionContent className="pb-3 text-xs leading-relaxed text-ink-muted">
                    优先使用本地存储，开启同步后才会上传到账号。
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </DsRow>
          </>
        )}
      />
    </DsSection>
  )
}

/** 受控的 Collapsible：让箭头与文案跟着开合状态走，演示区一眼能看出当前是展开还是收起 */
function CollapsibleDemo() {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="w-full max-w-sm rounded-md border border-line-soft bg-sheet"
    >
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-1.5 rounded-md px-3 py-2 text-left text-xs font-medium text-ink hover:bg-wash"
        >
          <ChevronRight size={12} className={cn('text-faint transition-transform', open && 'rotate-90')} />
          高级选项
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-1.5 border-t border-line-soft px-3 py-2 text-xs text-ink-muted">
          <span className="flex items-center gap-1.5">
            <Layers size={12} className="text-faint" />
            保留原始层级
          </span>
          <span className="flex items-center gap-1.5">
            <Palette size={12} className="text-faint" />
            导出时附带样式
          </span>
          <span className="flex items-center gap-1.5">
            <Inbox size={12} className="text-faint" />
            折叠时不占位
          </span>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
