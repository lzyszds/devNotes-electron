/*
 * 设计系统展示页 · 操作分组。
 *
 * 负责「发起动作」的控件：按钮、切换、复制、菜单、工具栏组合。
 *
 * 这一组的条目散落在 registry 的 action 和 layout 两个分组里：
 * ToolTag 语义上是布局件（行内标签），但它在本组里和按钮一起出现才有参照，
 * 所以卡片按 key 直接取，不按 group 过滤 —— 一张卡归哪组看的是读者在哪找它。
 *
 * 菜单类条目（DropdownMenu / ContextMenu）在 registry 里登记在浮层分组，
 * 由浮层分组负责；这里只演示工具栏这种「把现有原语拼在一起」的组合，不另造 Toolbar。
 */
import { useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  Bold,
  Copy,
  Download,
  Italic,
  Plus,
  RefreshCw,
  Underline,
} from 'lucide-react'
import {
  Button,
  CopyButton,
  CopyButtonPrimary,
  Segmented,
  ToolTag,
  iconButtonClass,
  type SegmentOption,
  type TagTone,
} from '@/components/ui'
import { Toggle } from '@/components/ui/shadcn/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/shadcn/toggle-group'
import { DS_COMPONENTS } from '../registry'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'

/** 按 key 取登记条目；写错 key 时直接抛错，让构建期就暴露，而不是渲染一张空卡 */
function item(key: string) {
  const found = DS_COMPONENTS.find((c) => c.key === key)
  if (!found) throw new Error(`registry 中缺少操作条目：${key}`)
  return found
}

const VARIANTS = ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link'] as const
const SIZES = ['xs', 'sm', 'default', 'lg', 'icon', 'icon-sm'] as const

/* 尺寸行用图标表达 icon 档，文字档用短词；和上面变体矩阵合起来每个尺寸至少出现一次 */
const SIZE_LABEL: Record<(typeof SIZES)[number], string> = {
  xs: 'xs',
  sm: 'sm',
  default: 'default',
  lg: 'lg',
  icon: 'icon',
  'icon-sm': 'icon-sm',
}

/* 默认档在 TagTone 里叫 slate，指的是「中性灰」这层暖灰底，并不使用 slate-* 类名 */
const TAG_TONES: { tone: TagTone; label: string }[] = [
  { tone: 'slate', label: '中性' },
  { tone: 'brand', label: '品牌' },
  { tone: 'emerald', label: '成功' },
  { tone: 'amber', label: '提醒' },
]

const ALIGN_OPTIONS: readonly SegmentOption<'left' | 'center' | 'right'>[] = [
  { value: 'left', label: '左', icon: AlignLeft },
  { value: 'center', label: '中', icon: AlignCenter },
  { value: 'right', label: '右', icon: AlignRight },
]

export default function ActionSection() {
  const [bold, setBold] = useState(true)
  const [marks, setMarks] = useState<string[]>(['bold'])
  const [align, setAlign] = useState<'left' | 'center' | 'right'>('left')

  return (
    <DsSection
      id="action"
      title="操作"
      hint="发起动作的控件。一屏原则上只有一个主按钮；同一个动作用一种控件表达，不要按钮、链接、图标混着来。"
    >
      <DsItem
        item={item('button')}
        stacked
        body={() => (
          <>
            <DsRow label="variant">
              {VARIANTS.map((variant) => (
                <Button key={variant} variant={variant}>
                  {variant}
                </Button>
              ))}
            </DsRow>
            <DsRow label="size">
              {SIZES.map((size) =>
                size.startsWith('icon') ? (
                  <Button
                    key={size}
                    size={size}
                    variant="outline"
                    aria-label={SIZE_LABEL[size]}
                    title={SIZE_LABEL[size]}
                  >
                    <Plus />
                  </Button>
                ) : (
                  <Button key={size} size={size} variant="outline">
                    {SIZE_LABEL[size]}
                  </Button>
                ),
              )}
            </DsRow>
            <DsRow label="组合（图标 + 文案）/ disabled">
              <Button>
                <Download />
                导出
              </Button>
              <Button variant="outline">
                <RefreshCw />
                重新生成
              </Button>
              <Button disabled>禁用</Button>
            </DsRow>
          </>
        )}
      />

      <DsItem
        item={item('toggle')}
        body={() => (
          <DsRow label="variant default / outline · size sm / lg">
            <Toggle pressed={bold} onPressedChange={setBold} aria-label="加粗">
              <Bold />
            </Toggle>
            <Toggle variant="outline" aria-label="斜体">
              <Italic />
            </Toggle>
            <Toggle variant="outline" size="sm" aria-label="下划线">
              <Underline />
            </Toggle>
            <Toggle variant="outline" size="lg" aria-label="复制">
              <Copy />
            </Toggle>
          </DsRow>
        )}
      />

      <DsItem
        item={item('toggle-group')}
        body={() => (
          <DsRow label="multiple / outline">
            <ToggleGroup type="multiple" value={marks} onValueChange={setMarks} aria-label="文字格式">
              <ToggleGroupItem value="bold" aria-label="加粗">
                <Bold />
              </ToggleGroupItem>
              <ToggleGroupItem value="italic" aria-label="斜体">
                <Italic />
              </ToggleGroupItem>
              <ToggleGroupItem value="underline" aria-label="下划线">
                <Underline />
              </ToggleGroupItem>
            </ToggleGroup>
            {/* 对齐是互斥的：单选组用 type="single"，读者照着抄才不会把左中右同时按下 */}
            <ToggleGroup type="single" variant="outline" aria-label="对齐" defaultValue="left">
              <ToggleGroupItem value="left" aria-label="左对齐">
                <AlignLeft />
              </ToggleGroupItem>
              <ToggleGroupItem value="center" aria-label="居中">
                <AlignCenter />
              </ToggleGroupItem>
              <ToggleGroupItem value="right" aria-label="右对齐">
                <AlignRight />
              </ToggleGroupItem>
            </ToggleGroup>
          </DsRow>
        )}
      />

      <DsItem
        item={item('copy-button')}
        body={() => (
          <DsRow label="CopyButton / CopyButtonPrimary">
            <CopyButton value="npm run build" />
            <CopyButtonPrimary value="npm run build" label="复制命令" />
            <CopyButtonPrimary value="" label="空内容回执" />
          </DsRow>
        )}
      />

      <DsItem
        item={item('tool-tag')}
        body={() => (
          <>
            <DsRow label="四种 tone">
              {TAG_TONES.map(({ tone, label }) => (
                <ToolTag key={tone} tone={tone}>
                  {label}
                </ToolTag>
              ))}
            </DsRow>
            <DsRow label="行内组合">
              <span className="inline-flex items-center gap-1.5 text-xs text-ink">
                香港 01
                <ToolTag tone="brand">低延迟</ToolTag>
                <ToolTag tone="emerald">在线</ToolTag>
              </span>
            </DsRow>
          </>
        )}
      />

      {/* 工具栏不是新组件：Segmented 管互斥切换，iconButtonClass 管零散图标按钮，拼在一起就是工具页顶部的样子 */}
      <DsItem
        item={item('button-presets')}
        stacked
        body={() => (
          <DsRow label="工具页工具栏组合（Segmented + iconButtonClass）">
            <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-line-soft bg-sheet px-2 py-1.5">
              <Button variant="ghost" size="icon" aria-label="后退">
                <ArrowLeft />
              </Button>
              <Button variant="ghost" size="icon" aria-label="前进">
                <ArrowRight />
              </Button>
              <Segmented value={align} options={ALIGN_OPTIONS} onChange={setAlign} />
              <span className="mx-1 h-4 w-px bg-line" />
              <button type="button" className={iconButtonClass('brand')} aria-label="刷新">
                <RefreshCw size={14} />
              </button>
              <button type="button" className={iconButtonClass('neutral')} aria-label="新建">
                <Plus size={14} />
              </button>
              <button type="button" className={iconButtonClass('danger')} aria-label="清空">
                <span className="text-xs font-semibold">清</span>
              </button>
              {/* 状态回显靠 ml-auto 推到右端、主动作紧跟其后，窄屏换行时它们仍作为一组靠右 */}
              {/* 图标按钮已覆盖 neutral / brand / danger 三种 tone；emerald 只在「已复制」回执里由 CopyButton 自己切换 */}
              <span className="ml-auto text-xs text-ink-muted">
                对齐：{align} · 格式：{marks.join(' / ') || '无'} · 加粗：{bold ? '开' : '关'}
              </span>
              <Button size="sm">
                <Download />
                导出
              </Button>
            </div>
          </DsRow>
        )}
      />
    </DsSection>
  )
}
