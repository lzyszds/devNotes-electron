/*
 * 设计系统展示页 · 基础令牌（色彩、表面层级、同心圆角、物理动效曲线）。
 *
 * 彻底替换原来的「基础（待补）」占位：色板支持点击复制语义类名，
 * 同心圆角用嵌套实框直接展示数学对齐，动效曲线可点击触发实时对比。
 */
import { useState } from 'react'
import { Check, Play } from 'lucide-react'
import { Button } from '@/components/ui'
import { copyText } from '@/utils/clipboard'
import { cn } from '@/lib/utils'
import { DsSection } from '../ShowcaseItem'

interface Swatch {
  label: string
  token: string
  previewClass: string
  note: string
}

const COLOR_SWATCHES: Swatch[] = [
  { label: '靛蓝主色', token: 'bg-cobalt', previewClass: 'bg-cobalt', note: '--cf-accent' },
  { label: '靛蓝浅底', token: 'bg-cobalt-wash', previewClass: 'bg-cobalt-wash border border-cobalt-line', note: '--cf-accent-wash' },
  { label: '靛蓝深色', token: 'bg-cobalt-deep', previewClass: 'bg-cobalt-deep', note: '--cf-accent-deep' },
  { label: '冷白画布', token: 'bg-desk', previewClass: 'bg-desk border border-line', note: '--cf-desk' },
  { label: '纸白卡片', token: 'bg-sheet', previewClass: 'bg-sheet border border-line', note: '--cf-sheet' },
  { label: '凹陷洗色', token: 'bg-wash', previewClass: 'bg-wash border border-line', note: '--cf-wash' },
  { label: '墨黑正文', token: 'text-ink', previewClass: 'bg-ink', note: '--cf-ink' },
  { label: '次级墨色', token: 'text-ink-muted', previewClass: 'bg-ink-muted', note: '--cf-muted' },
  { label: '翡翠成功', token: 'bg-jade', previewClass: 'bg-jade', note: '--cf-jade' },
  { label: '朱红危险', token: 'bg-danger', previewClass: 'bg-danger', note: '--cf-danger' },
  { label: '琥珀提醒', token: 'bg-ochre', previewClass: 'bg-ochre', note: '--cf-ochre' },
  { label: '绛紫标签', token: 'bg-plum', previewClass: 'bg-plum', note: '--cf-plum' },
]

export default function FoundationsSection() {
  const [copiedToken, setCopiedToken] = useState<string | null>(null)
  const [motionSide, setMotionSide] = useState<'left' | 'right'>('left')

  const copyToken = (token: string) => {
    void copyText(token).then((ok) => {
      if (!ok) return
      setCopiedToken(token)
      window.setTimeout(() => setCopiedToken((cur) => (cur === token ? null : cur)), 1400)
    })
  }

  return (
    <DsSection id="foundations" title="基础令牌">
      {/* 1. 语义色板 */}
      <article className="flex flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/95 shadow-tile xl:col-span-2">
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-2.5">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-ink">语义色彩令牌</h3>
            <span className="rounded-full bg-cobalt-wash px-2 py-0.5 font-mono text-[10px] font-semibold text-cobalt">
              点击色块复制类名
            </span>
          </div>
          <span className="font-mono text-[11px] text-faint">src/glass.css · --cf-*</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 bg-desk/50 p-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {COLOR_SWATCHES.map((s) => {
            const isCopied = copiedToken === s.token
            return (
              <button
                key={s.token}
                type="button"
                onClick={() => copyToken(s.token)}
                className="group flex flex-col overflow-hidden rounded-[14px] border border-line bg-sheet p-1.5 text-left shadow-[0_1px_2px_rgba(17,21,28,.04)] transition-all duration-150 hover:-translate-y-0.5 hover:border-line-strong active:scale-[0.98]"
              >
                <div className={cn('relative h-11 w-full rounded-[10px]', s.previewClass)}>
                  {isCopied && (
                    <span className="absolute inset-0 flex items-center justify-center rounded-[10px] bg-ink/55 text-white">
                      <Check size={14} />
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-col px-0.5">
                  <span className="text-[11px] font-semibold text-ink">{s.label}</span>
                  <span className="truncate font-mono text-[10px] text-ink-muted">
                    {isCopied ? '已复制' : s.token}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </article>

      {/* 2. 表面材质与层级 */}
      <article className="flex flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/95 shadow-tile">
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-2.5">
          <h3 className="text-[13px] font-semibold text-ink">表面材质与光影层级</h3>
          <span className="font-mono text-[11px] text-faint">shadow-well / tile / lift</span>
        </div>
        <div className="grid grid-cols-2 gap-3 bg-[radial-gradient(rgba(17,21,28,0.045)_1px,transparent_1px)] [background-size:16px_16px] bg-desk/60 p-4">
          <div className="flex flex-col justify-between gap-3 rounded-[14px] bg-wash p-3 shadow-well">
            <span className="text-xs font-semibold text-ink">凹陷槽 Well</span>
            <span className="font-mono text-[10px] text-ink-muted">bg-wash shadow-well</span>
          </div>
          <div className="flex flex-col justify-between gap-3 rounded-[14px] border border-line bg-sheet p-3 shadow-tile">
            <span className="text-xs font-semibold text-ink">浮起卡片 Sheet</span>
            <span className="font-mono text-[10px] text-ink-muted">bg-sheet shadow-tile</span>
          </div>
          <div className="col-span-2 flex items-center justify-between rounded-full px-4 py-2.5 tactile-dock">
            <span className="text-xs font-semibold text-ink">悬浮毛玻璃层 Floating Glass</span>
            <span className="font-mono text-[10px] text-cobalt">仅用于浮层与控制坞</span>
          </div>
        </div>
      </article>

      {/* 3. 同心圆角几何 */}
      <article className="flex flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/95 shadow-tile">
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-2.5">
          <h3 className="text-[13px] font-semibold text-ink">同心圆角几何</h3>
          <span className="font-mono text-[11px] text-faint">20 → 11 → 9 → 999</span>
        </div>
        <div className="flex flex-1 items-center justify-center bg-desk/55 p-4">
          <div className="w-full rounded-[20px] border border-line-strong bg-sheet p-3 shadow-tile">
            <div className="mb-2 flex items-center justify-between text-[10px] font-mono text-ink-muted">
              <span>外层卡片</span>
              <span>20px</span>
            </div>
            <div className="rounded-[11px] border border-line bg-wash/80 p-2.5 shadow-well">
              <div className="mb-2 flex items-center justify-between text-[10px] font-mono text-ink-muted">
                <span>内层区域</span>
                <span>11px</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 items-center rounded-[9px] bg-cobalt px-3 text-xs font-semibold text-white">
                  按钮 9px
                </span>
                <span className="inline-flex h-7 items-center rounded-full border border-cobalt-line bg-cobalt-wash px-3 text-[11px] font-semibold text-cobalt">
                  胶囊 999px
                </span>
              </div>
            </div>
          </div>
        </div>
      </article>

      {/* 4. 物理动效曲线对比 */}
      <article className="flex flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/95 shadow-tile xl:col-span-2">
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-2.5">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-ink">物理动效曲线试验台</h3>
            <span className="font-mono text-[10px] text-ink-muted">--ease · --spring · --flow</span>
          </div>
          <Button
            size="xs"
            variant="outline"
            onClick={() => setMotionSide((s) => (s === 'left' ? 'right' : 'left'))}
          >
            <Play size={11} />
            触发对比
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3 bg-desk/50 p-4 md:grid-cols-3">
          {[
            { name: '--ease', desc: '顺滑到位（面板/颜色）', curve: 'var(--ease)' },
            { name: '--spring', desc: '轻微过冲回弹（滑块/开关）', curve: 'var(--spring)' },
            { name: '--flow', desc: '流式归位（FLIP 列表重排）', curve: 'var(--flow)' },
          ].map((track) => (
            <div
              key={track.name}
              className="flex flex-col gap-2 rounded-[14px] border border-line bg-sheet p-3"
            >
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-xs font-semibold text-ink">{track.name}</span>
                <span className="text-[11px] text-ink-muted">{track.desc}</span>
              </div>
              <div className="relative h-8 rounded-full bg-wash p-1 shadow-well">
                <div
                  className="h-6 w-12 rounded-full bg-cobalt shadow-[0_2px_8px_-2px_rgba(59,91,217,0.55)]"
                  style={{
                    transform: motionSide === 'right' ? 'translateX(calc(100% + 44px))' : 'translateX(0px)',
                    transition: `transform 480ms ${track.curve}`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </article>
    </DsSection>
  )
}
