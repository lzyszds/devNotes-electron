/*
 * 设计系统展示页 · 质感控件分组。
 *
 * 这一组是代理页 / 局域网互传页里「手感」最好的那批控件，已经从业务页面收编到
 * @/components/ui，页面里跑的就是卡片里这一份（不是复刻）。每张卡给的是活组件：
 * 状态胶囊点一下会切状态、开关能拨、卡片能选、拖拽遮罩能点按钮切四拍。
 *
 * 延迟 / 策略卡用的是本地假数据（LatencyState 与代理 store 的形状一致），
 * 不接主进程，也不会因为展示页被打开就去测速。
 */
import { useEffect, useState } from 'react'
import { Activity, AlignLeft, BarChart3, Bold, Code, FileText, Globe, Italic, LayoutGrid, Link2, Monitor, RotateCcw, Smartphone, Sparkles, Tablet, Waypoints } from 'lucide-react'
import appLogo from '@/assets/logo.png'
import {
  AnimatedBreadcrumb,
  BellAlertButton,
  Button,
  CharRing,
  CopyMorphButton,
  CountryFlag,
  DragDropOverlay,
  DualRangeSlider,
  ExpandablePanel,
  FileTransferCard,
  FilterChips,
  FloatingDock,
  FloatingInput,
  FloatingPasswordInput,
  FluidCombobox,
  HoldDestructButton,
  InertiaWheel,
  InlineConfirm,
  InlineEdit,
  IntentHoverCard,
  LatencyChip,
  LiquidTabPill,
  MorphSubmitButton,
  OdometerStepper,
  PasteField,
  RegionBadge,
  RollingValue,
  SegmentedProgress,
  SharedToolbarTooltip,
  SkeletonCrossfade,
  SpringCardDeck,
  SpringSegmented,
  StackedCardPocket,
  StarRating,
  StatusShimmerPill,
  Switch,
  TactileOtpInput,
  TactileSwitch,
  TagInput,
  TagLabel,
  ToolbarSearch,
  UndoToast,
  stripEmoji,
  type DragDropPhase,
  type LatencyState,
} from '@/components/ui'
import { DS_COMPONENTS, type DsComponent } from '../registry'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'

const byKey = (key: string) => DS_COMPONENTS.find((item) => item.key === key) as DsComponent

const ITEMS = {
  shimmer: byKey('status-shimmer-pill'),
  power: byKey('tactile-switch'),
  seg: byKey('spring-segmented'),
  liquidTab: byKey('liquid-tab-pill'),
  search: byKey('toolbar-search'),
  paste: byKey('paste-field'),
  latency: byKey('latency-chip'),
  roll: byKey('rolling-value'),
  drop: byKey('drag-drop-overlay'),
  tag: byKey('tag-label'),
  inlineConfirm: byKey('inline-confirm'),
  floatingDock: byKey('floating-dock'),
  expandablePanel: byKey('expandable-panel'),
  morphSubmit: byKey('morph-submit-button'),
  undoToast: byKey('undo-toast'),
  copyMorph: byKey('copy-morph-button'),
  holdDestruct: byKey('hold-destruct-button'),
  odometerStepper: byKey('odometer-stepper'),
  inlineEdit: byKey('inline-edit'),
  filterChips: byKey('filter-chips'),
  segmentedProgress: byKey('segmented-progress'),
  charRing: byKey('char-ring'),
  animatedBreadcrumb: byKey('animated-breadcrumb'),
  tagInput: byKey('tag-input'),
  tactileOtp: byKey('tactile-otp-input'),
  starRating: byKey('star-rating'),
  bellAlert: byKey('bell-alert-button'),
  skeletonCrossfade: byKey('skeleton-crossfade'),
  intentHoverCard: byKey('intent-hover-card'),
  inertiaWheel: byKey('inertia-wheel'),
  dualRangeSlider: byKey('dual-range-slider'),
  fluidCombobox: byKey('fluid-combobox'),
  fileTransferCard: byKey('file-transfer-card'),
  sharedToolbarTooltip: byKey('shared-toolbar-tooltip'),
  floatingInput: byKey('floating-input'),
  floatingPasswordInput: byKey('floating-password-input'),
  stackedCardDeck: byKey('stacked-card-deck'),
}

export default function TactileSection() {
  return (
    <DsSection
      id="tactile"
      title="质感控件"
      hint="弹簧、流光、悬浮毛玻璃、粒子微闪与零跳动展开的旗舰原子控件。"
    >
      <StackedCardDeckDemo item={ITEMS.stackedCardDeck} />
      <MorphSubmitDemo item={ITEMS.morphSubmit} />
      <CopyMorphDemo item={ITEMS.copyMorph} />
      <UndoToastDemo item={ITEMS.undoToast} />
      <HoldDestructDemo item={ITEMS.holdDestruct} />
      <InlineConfirmDemo item={ITEMS.inlineConfirm} />
      <OdometerStepperDemo item={ITEMS.odometerStepper} />
      <InlineEditDemo item={ITEMS.inlineEdit} />
      <FilterChipsDemo item={ITEMS.filterChips} />
      <SegmentedProgressDemo item={ITEMS.segmentedProgress} />
      <CharRingDemo item={ITEMS.charRing} />
      <AnimatedBreadcrumbDemo item={ITEMS.animatedBreadcrumb} />
      <TagInputDemo item={ITEMS.tagInput} />
      <TactileOtpDemo item={ITEMS.tactileOtp} />
      <StarRatingDemo item={ITEMS.starRating} />
      <BellAlertDemo item={ITEMS.bellAlert} />
      <SkeletonCrossfadeDemo item={ITEMS.skeletonCrossfade} />
      <IntentHoverCardDemo item={ITEMS.intentHoverCard} />
      <InertiaWheelDemo item={ITEMS.inertiaWheel} />
      <DualRangeSliderDemo item={ITEMS.dualRangeSlider} />
      <FluidComboboxDemo item={ITEMS.fluidCombobox} />
      <FileTransferCardDemo item={ITEMS.fileTransferCard} />
      <SharedToolbarTooltipDemo item={ITEMS.sharedToolbarTooltip} />
      <FloatingInputDemo item={ITEMS.floatingInput} />
      <FloatingPasswordInputDemo item={ITEMS.floatingPasswordInput} />
      <PowerDemo item={ITEMS.power} />
      <FloatingDockDemo item={ITEMS.floatingDock} />
      <SegmentedDemo item={ITEMS.seg} />
      <LiquidTabDemo item={ITEMS.liquidTab} />
      <ExpandablePanelDemo item={ITEMS.expandablePanel} />
      <ShimmerDemo item={ITEMS.shimmer} />
      <SearchDemo item={ITEMS.search} />
      <PasteDemo item={ITEMS.paste} />
      <LatencyDemo item={ITEMS.latency} />
      <RollDemo item={ITEMS.roll} />
      <DropDemo item={ITEMS.drop} />
      <TagDemo item={ITEMS.tag} />
    </DsSection>
  )
}

/** 状态胶囊：点一下在「运行 / 停止 / 启动中」之间切换，流光只在运行/启动时亮 */
function ShimmerDemo({ item }: { item: DsComponent }) {
  const [state, setState] = useState<'running' | 'stopped' | 'starting'>('running')
  const next = state === 'running' ? 'stopped' : 'running'
  const color = state === 'running' ? 'var(--cf-jade)' : state === 'starting' ? 'var(--cf-ochre)' : 'var(--cf-faint)'
  const text = state === 'running' ? '已连接 · 规则' : state === 'starting' ? '启动中' : '已停止'
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`点击切换；当前：${text}`}>
          <StatusShimmerPill
            text={text}
            color={color}
            busy={state !== 'stopped'}
            title={`点击切换到${next === 'running' ? '运行' : '停止'}`}
            onClick={() => setState(state === 'running' ? 'stopped' : 'running')}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => setState((s) => (s === 'stopped' ? 'starting' : s === 'starting' ? 'running' : 'stopped'))}
          >
            下一个状态
          </Button>
          <StatusShimmerPill text="只读状态" color="var(--cf-muted)" />
          <StatusShimmerPill text="不可用" color="var(--cf-faint)" disabled onClick={() => {}} />
        </DsRow>
      )}
    />
  )
}

function PowerDemo({ item }: { item: DsComponent }) {
  const [on, setOn] = useState(false)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="按住旋钮会横向拉长，松手弹回">
          <TactileSwitch checked={on} onChange={setOn} label="开启代理" title="开启代理" />
          <span className="text-xs text-ink-muted">{on ? '已开启' : '已关闭'}</span>
          <TactileSwitch checked onChange={() => {}} label="只读开启" disabled />
          <TactileSwitch checked={false} onChange={() => {}} label="只读关闭" disabled />
        </DsRow>
      )}
    />
  )
}

function SegmentedDemo({ item }: { item: DsComponent }) {
  const [springTab, setSpringTab] = useState<'summary' | 'detail' | 'history' | 'logs'>('summary')
  const [liquidTab, setLiquidTab] = useState<'summary' | 'detail' | 'history' | 'logs'>('summary')
  const [view, setView] = useState<'card' | 'row'>('card')
  const panelText: Record<'summary' | 'detail' | 'history' | 'logs', string> = {
    summary: '摘要：当前模块的实时状态与核心指标预览。',
    detail: '详情：完整配置参数与字段说明。',
    history: '历史：最近 20 次变更与执行记录。',
    logs: '日志：实时输出流与诊断信息。',
  }
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <div className="flex w-full flex-col gap-4">
          <DsRow label="1. 弹簧滑移（motion='spring'，默认）">
            <SpringSegmented
              ariaLabel="弹簧滑移演示"
              motion="spring"
              value={springTab}
              onChange={setSpringTab}
              options={[
                { value: 'summary', label: '摘要' },
                { value: 'detail', label: '详情' },
                { value: 'history', label: '历史' },
                { value: 'logs', label: '日志' },
              ]}
            />
            <SpringSegmented
              ariaLabel="带图标视图切换"
              motion="spring"
              value={view}
              onChange={setView}
              options={[
                { value: 'card', label: '卡片', icon: Waypoints },
                { value: 'row', label: '列表', icon: Globe },
              ]}
            />
          </DsRow>

          <DsRow label="2. 液态粘滞（motion='liquid'，跨项点击感受液滴拉长收束）" className="w-full">
            <div className="flex w-full flex-col gap-2.5">
              <div>
                <SpringSegmented
                  ariaLabel="液态粘滞演示"
                  motion="liquid"
                  value={liquidTab}
                  onChange={setLiquidTab}
                  options={[
                    { value: 'summary', label: '摘要' },
                    { value: 'detail', label: '详情' },
                    { value: 'history', label: '历史' },
                    { value: 'logs', label: '日志' },
                  ]}
                />
              </div>
              <div className="rounded-[12px] border border-line-soft bg-sheet/90 px-3.5 py-2.5 text-xs text-ink-2">
                {panelText[liquidTab]}
              </div>
            </div>
          </DsRow>
        </div>
      )}
    />
  )
}

function SearchDemo({ item }: { item: DsComponent }) {
  const [value, setValue] = useState('')
  const [activeOnly, setActiveOnly] = useState(false)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="标准搜索与右侧 extra（开关 / 计数）" className="w-full">
          <div className="flex w-full flex-col gap-2.5">
            <ToolbarSearch
              value={value}
              onChange={setValue}
              placeholder="搜索节点名、地区或服务器…"
              ariaLabel="搜索节点"
              className="w-full"
            />
            <ToolbarSearch
              value={value}
              onChange={setValue}
              placeholder="仅看活跃节点…"
              ariaLabel="仅看活跃"
              className="w-full"
              extra={
                <span className="inline-flex shrink-0 items-center gap-1.5 pl-1 text-[11px] text-ink-muted">
                  <span>仅看活跃</span>
                  <Switch checked={activeOnly} onChange={setActiveOnly} />
                </span>
              }
            />
          </div>
        </DsRow>
      )}
    />
  )
}

function PasteDemo({ item }: { item: DsComponent }) {
  const [single, setSingle] = useState('')
  const [multi, setMulti] = useState('')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点右端「粘贴」读取剪贴板" className="w-full">
          <div className="w-full max-w-lg">
            <PasteField
              value={single}
              onChange={setSingle}
              ariaLabel="订阅链接"
              placeholder="https://example.com/subscribe?token=..."
            />
          </div>
          <div className="w-full max-w-lg">
            <PasteField
              multiline
              rows={3}
              value={multi}
              onChange={setMulti}
              ariaLabel="配置文本"
              placeholder="粘贴分享链接或配置片段…"
            />
          </div>
        </DsRow>
      )}
    />
  )
}

function LatencyDemo({ item }: { item: DsComponent }) {
  const samples: Array<{ label: string; lat: LatencyState }> = [
    { label: '快', lat: { state: 'ok', ms: 45 } },
    { label: '中', lat: { state: 'ok', ms: 320 } },
    { label: '慢', lat: { state: 'ok', ms: 860 } },
    { label: '测试中', lat: { state: 'testing' } },
    { label: '超时', lat: { state: 'fail' } },
    { label: '未测', lat: undefined },
  ]
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="阈值：200ms 内为快，500ms 内为中，其余为慢">
          {samples.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <LatencyChip latency={s.lat} />
              {s.label}
            </span>
          ))}
        </DsRow>
      )}
    />
  )
}

function RollDemo({ item }: { item: DsComponent }) {
  const [n, setN] = useState(120)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="数值变大自下而上、变小自上而下">
          <Button variant="outline" size="sm" onClick={() => setN((v) => v + Math.round(Math.random() * 80 + 10))}>
            +增加
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setN((v) => Math.max(0, v - Math.round(Math.random() * 80 + 10)))}
          >
            -减少
          </Button>
          <span className="font-mono text-xs text-ink-muted">当前 {n}ms</span>
          <RollingValue text={`${n} ms`} align="left" className="text-sm font-semibold text-ink" />
        </DsRow>
      )}
    />
  )
}

function DropDemo({ item }: { item: DsComponent }) {
  const phases: DragDropPhase[] = ['armed', 'sending', 'done', 'failed']
  const [phase, setPhase] = useState<DragDropPhase>('armed')
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <>
          <DsRow label={`当前：${phase}。真实拖拽时由 DragDropPhase 驱动，这里用按钮切`}>
            {phases.map((p) => (
              <Button key={p} variant={p === phase ? 'default' : 'outline'} size="sm" onClick={() => setPhase(p)}>
                {p}
              </Button>
            ))}
          </DsRow>
          <div className="relative h-56 w-full overflow-hidden rounded-2xl border border-line-soft bg-wash">
            {/* 外层 .px-* 视觉件在这里不参与，只让遮罩铺满这个示意框 */}
            <DragDropOverlay absolute={false} phase={phase} count={3} className="inset-0" />
          </div>
        </>
      )}
    />
  )
}

function TagDemo({ item }: { item: DsComponent }) {
  const raw = '🇭🇰 高级 专线 香港 01'
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`原始 tag：${raw}`}>
          <span className="inline-flex items-center gap-1.5 text-xs text-ink">
            <CountryFlag code="HK" />
            <TagLabel tag={raw} />
          </span>
          <RegionBadge code="JP" />
          <RegionBadge code="US" />
          <span className="font-mono text-xs text-ink-muted">stripEmoji → {stripEmoji(raw)}</span>
        </DsRow>
      )}
    />
  )
}

function InlineConfirmDemo({ item }: { item: DsComponent }) {
  const [count, setCount] = useState(0)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击展开确认药丸，4 秒不操作自动收起">
          <InlineConfirm label="清空缓存" confirmLabel="确认清空" onConfirm={() => setCount((n) => n + 1)} />
          <span className="text-xs text-ink-muted">已确认次数：{count}</span>
        </DsRow>
      )}
    />
  )
}

function FloatingDockDemo({ item }: { item: DsComponent }) {
  const [mode, setMode] = useState<'rule' | 'global'>('rule')
  const [on, setOn] = useState(true)
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <DsRow label="底部悬浮毛玻璃控制坞（这里用 inline 形态预览）" className="w-full">
          <div className="flex w-full items-center justify-center rounded-[16px] border border-line-soft bg-desk/80 px-4 py-6">
            <FloatingDock placement="inline">
              <TactileSwitch checked={on} onChange={setOn} label="主开关" />
              <SpringSegmented
                ariaLabel="控制坞模式"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'rule', label: '规则模式' },
                  { value: 'global', label: '全局模式' },
                ]}
              />
              <Button size="sm" variant="default">保存改动</Button>
            </FloatingDock>
          </div>
        </DsRow>
      )}
    />
  )
}

function ExpandablePanelDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      body={() => (
        <div className="w-full">
          <ExpandablePanel title="高级网络参数" meta="DNS · 分流 · 代理端口" defaultOpen>
            使用 CSS Grid 0fr 到 1fr 的零跳动展开过渡，替代硬切显示隐藏。适合设置页分组、日志详情和渐进披露面板。
          </ExpandablePanel>
        </div>
      )}
    />
  )
}

function MorphSubmitDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击体验：胶囊 -> 圆形加载 -> 翡翠绿勾号">
          <MorphSubmitButton idleLabel="保存更改" doneLabel="已保存" />
          <MorphSubmitButton idleLabel="发布版本" doneLabel="已发布" />
        </DsRow>
      )}
    />
  )
}

function CopyMorphDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击复制并迸发 6 颗翡翠微闪粒子">
          <CopyMorphButton value="bun add motion" />
          <CopyMorphButton value="https://devnotes.local/share/42" label="复制分享链接" mono={false} />
        </DsRow>
      )}
    />
  )
}

function UndoToastDemo({ item }: { item: DsComponent }) {
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState('尚未触发')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`点击归档后把鼠标移到提示条上可暂停倒计时（${log}）`}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setOpen(false)
              window.requestAnimationFrame(() => {
                setOpen(true)
                setLog('已归档，倒计时中')
              })
            }}
          >
            归档任务
          </Button>
          <UndoToast
            open={open}
            message="已归档（悬停暂停）"
            onUndo={() => setLog('已撤销归档')}
            onClose={() => setOpen(false)}
          />
        </DsRow>
      )}
    />
  )
}

function HoldDestructDemo({ item }: { item: DsComponent }) {
  const [count, setCount] = useState(0)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="按住不放完成充能，提前松手自动回弹">
          <HoldDestructButton onConfirm={() => setCount((n) => n + 1)} />
          <span className="text-xs text-ink-muted">已触发：{count} 次</span>
        </DsRow>
      )}
    />
  )
}

function OdometerStepperDemo({ item }: { item: DsComponent }) {
  const [val, setVal] = useState(2)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="范围 0–9，点到边界会轻微水平抖动">
          <OdometerStepper value={val} onChange={setVal} min={0} max={9} />
          <span className="font-mono text-xs text-ink-muted">当前：{val}</span>
        </DsRow>
      )}
    />
  )
}

function InlineEditDemo({ item }: { item: DsComponent }) {
  const [title, setTitle] = useState('devNotes 2.0')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击文字原地编辑，Enter 保存 / Esc 取消">
          <InlineEdit value={title} onChange={setTitle} />
        </DsRow>
      )}
    />
  )
}

function FilterChipsDemo({ item }: { item: DsComponent }) {
  const [selected, setSelected] = useState<string[]>(['react', 'motion'])
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="多选切换，勾选图标弹簧展开">
          <FilterChips
            value={selected}
            onChange={setSelected}
            options={[
              { value: 'react', label: 'React' },
              { value: 'electron', label: 'Electron' },
              { value: 'tailwind', label: 'Tailwind' },
              { value: 'motion', label: 'Motion' },
            ]}
          />
        </DsRow>
      )}
    />
  )
}

const STEP_LABELS = ['准备依赖', '编译资源', '打包校验', '全部完成']

function SegmentedProgressDemo({ item }: { item: DsComponent }) {
  const [step, setStep] = useState(2)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击分段或按钮推进阶段" className="w-full">
          <div className="flex w-full max-w-xs flex-col gap-2.5">
            <SegmentedProgress
              total={4}
              current={step}
              label={`步骤 ${step}/4 · ${STEP_LABELS[step - 1]}`}
              onStepClick={setStep}
            />
            <div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => setStep((s) => (s >= 4 ? 1 : s + 1))}
              >
                推进下一阶段
              </Button>
            </div>
          </div>
        </DsRow>
      )}
    />
  )
}

function CharRingDemo({ item }: { item: DsComponent }) {
  const [text, setText] = useState('冷白毛玻璃')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="上限 16 字，进度环与余数嵌在框内右端；打满继续按键触发抖动" className="w-full">
          <CharRing
            value={text}
            onChange={(e) => setText(e.target.value)}
            max={16}
            placeholder="最多输入 16 字…"
          />
        </DsRow>
      )}
    />
  )
}

const CRUMB_POOL = [
  { id: 'root', label: '工作区' },
  { id: 'design', label: '组件库' },
  { id: 'tactile', label: '质感控件' },
  { id: 'detail', label: '参数面板' },
]

function AnimatedBreadcrumbDemo({ item }: { item: DsComponent }) {
  const [depth, setDepth] = useState(3)
  const items = CRUMB_POOL.slice(0, depth)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点上级回退，点按钮进入下一级" className="w-full">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <AnimatedBreadcrumb items={items} onSelect={(idx) => setDepth(idx + 1)} />
            <Button
              variant="outline"
              size="xs"
              disabled={depth >= CRUMB_POOL.length}
              onClick={() => setDepth((d) => Math.min(CRUMB_POOL.length, d + 1))}
            >
              进入下级
            </Button>
          </div>
        </DsRow>
      )}
    />
  )
}

function TagInputDemo({ item }: { item: DsComponent }) {
  const [tags, setTags] = useState(['Tactile', 'Glass'])
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="回车或逗号添加，退格或点 × 删除" className="w-full">
          <TagInput value={tags} onChange={setTags} className="max-w-md" />
        </DsRow>
      )}
    />
  )
}

function TactileOtpDemo({ item }: { item: DsComponent }) {
  const [code, setCode] = useState('482')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`支持输入弹跳、粘贴与退格回跳（当前：${code || '空'}）`}>
          <TactileOtpInput length={6} value={code} onChange={setCode} />
        </DsRow>
      )}
    />
  )
}

function StarRatingDemo({ item }: { item: DsComponent }) {
  const [score, setScore] = useState(4)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="悬停预览弹簧微倾，点击打分">
          <StarRating value={score} onChange={setScore} />
        </DsRow>
      )}
    />
  )
}

function BellAlertDemo({ item }: { item: DsComponent }) {
  const [count, setCount] = useState(3)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="来新消息时钟摆摇铃，点铃铛或已读清空角标">
          <BellAlertButton count={count} onClick={() => setCount(0)} />
          <Button variant="outline" size="xs" onClick={() => setCount((c) => c + 1)}>
            + 来新消息
          </Button>
          <Button variant="ghost" size="xs" onClick={() => setCount(0)}>
            全部已读
          </Button>
        </DsRow>
      )}
    />
  )
}

function SkeletonCrossfadeDemo({ item }: { item: DsComponent }) {
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setLoaded(true), 1000)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击卡片或按钮重播零偏移模糊交叉淡入">
          <SkeletonCrossfade loaded={loaded} onToggle={() => setLoaded((v) => !v)}>
            <img
              src={appLogo}
              alt="devNotes"
              className="h-9 w-9 shrink-0 rounded-full object-cover shadow-xs"
            />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-ink">devNotes Studio</div>
              <div className="text-[10.5px] text-ink-muted">点击切换加载态</div>
            </div>
          </SkeletonCrossfade>
          <Button variant="outline" size="xs" onClick={() => setLoaded((v) => !v)}>
            {loaded ? '重播骨架' : '立即完成'}
          </Button>
        </DsRow>
      )}
    />
  )
}

function IntentHoverCardDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="悬停 180ms 后触发预览浮卡，快速掠过不误触">
          <div className="flex w-full justify-center pt-24 pb-2">
            <IntentHoverCard
              trigger={
                <span className="inline-flex cursor-pointer items-center rounded-lg border border-line bg-sheet px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-line-strong">
                  @devNotes
                </span>
              }
            >
              <div className="flex items-center gap-2">
                <img
                  src={appLogo}
                  alt="devNotes"
                  className="h-7 w-7 shrink-0 rounded-lg object-cover shadow-xs"
                />
                <div>
                  <div className="text-xs font-semibold text-ink">devNotes</div>
                  <div className="text-[10px] text-ink-muted">Electron · React</div>
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
                悬停 180ms 防误触展开，支持端到端加密同步。
              </p>
            </IntentHoverCard>
          </div>
        </DsRow>
      )}
    />
  )
}

const WHEEL_FPS = ['30 fps', '60 fps', '90 fps', '120 fps', '144 fps', '240 fps', 'Auto']

function InertiaWheelDemo({ item }: { item: DsComponent }) {
  const [fps, setFps] = useState('120 fps')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`上下拖拽或滚轮滚动，松手弹簧吸附（当前：${fps}）`}>
          <InertiaWheel options={WHEEL_FPS} value={fps} onChange={setFps} />
        </DsRow>
      )}
    />
  )
}

function DualRangeSliderDemo({ item }: { item: DsComponent }) {
  const [range, setRange] = useState<[number, number]>([20, 75])
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="拖拽左右手柄弹出实时数值浮标">
          <DualRangeSlider
            min={0}
            max={100}
            minGap={10}
            value={range}
            onChange={setRange}
            formatLabel={(v) => `¥${v}`}
          />
        </DsRow>
      )}
    />
  )
}

const MODEL_OPTIONS = ['Claude Sonnet', 'DeepSeek V4', 'Gemini Pro', 'GPT-5']

function FluidComboboxDemo({ item }: { item: DsComponent }) {
  const [model, setModel] = useState('Claude Sonnet')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`聚焦展开模糊浮层并实时过滤（当前：${model}）`} className="pb-16">
          <FluidCombobox
            options={MODEL_OPTIONS}
            value={model}
            onChange={setModel}
            placeholder="选择或搜索模型…"
          />
        </DsRow>
      )}
    />
  )
}

function FileTransferCardDemo({ item }: { item: DsComponent }) {
  const [progress, setProgress] = useState(42)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (paused) return
    const timer = window.setInterval(() => {
      setProgress((p) => (p >= 100 ? 0 : p + 2))
    }, 240)
    return () => window.clearInterval(timer)
  }, [paused])

  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击右侧按钮可随时暂停或继续传输">
          <FileTransferCard
            fileName="devNotes-arm64.dmg"
            progress={progress}
            speedText={`${(16 + (progress % 5) * 0.7).toFixed(1)} MB/s`}
            paused={paused}
            onTogglePause={() => setPaused((v) => !v)}
          />
        </DsRow>
      )}
    />
  )
}

function SharedToolbarTooltipDemo({ item }: { item: DsComponent }) {
  const [activeFormats, setActiveFormats] = useState<string[]>(['bold'])
  const toggleFormat = (id: string) =>
    setActiveFormats((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const toolbarItems = [
    { id: 'bold', label: '加粗', shortcut: '⌘B', icon: <Bold size={15} />, active: activeFormats.includes('bold'), onClick: () => toggleFormat('bold') },
    { id: 'italic', label: '斜体', shortcut: '⌘I', icon: <Italic size={15} />, active: activeFormats.includes('italic'), onClick: () => toggleFormat('italic') },
    { id: 'code', label: '行内代码', shortcut: '⌘E', icon: <Code size={15} />, active: activeFormats.includes('code'), onClick: () => toggleFormat('code') },
    { id: 'link', label: '插入链接', shortcut: '⌘K', icon: <Link2 size={15} />, active: activeFormats.includes('link'), onClick: () => toggleFormat('link') },
    { id: 'align', label: '左对齐', icon: <AlignLeft size={15} />, active: activeFormats.includes('align'), onClick: () => toggleFormat('align') },
    { id: 'ai', label: 'AI 润色', shortcut: '⌘J', icon: <Sparkles size={15} />, onClick: () => toggleFormat('ai') },
  ]

  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="在按钮间横向滑动鼠标，观察单气泡弹簧跟随" className="pt-8">
          <SharedToolbarTooltip items={toolbarItems} ariaLabel="示例格式工具栏" />
        </DsRow>
      )}
    />
  )
}

function FloatingInputDemo({ item }: { item: DsComponent }) {
  const [text, setText] = useState('https://api.openai.com/v1')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="聚焦或清空文字观察标签弹簧上浮，空值聚焦后淡入占位示例">
          <div className="w-full max-w-[300px]">
            <FloatingInput
              mono
              label="Base URL"
              placeholder="https://api.example.com/v1"
              value={text}
              onChange={setText}
            />
          </div>
        </DsRow>
      )}
    />
  )
}

function FloatingPasswordInputDemo({ item }: { item: DsComponent }) {
  const [pwd, setPwd] = useState('sk-live-8f2a9c4e')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="聚焦或清空文字观察标签上浮，点击右侧眼睛切换 SVG 斜线显隐">
          <div className="w-full max-w-[300px]">
            <FloatingPasswordInput
              label="API 访问密钥"
              value={pwd}
              onChange={setPwd}
              autoComplete="off"
            />
          </div>
        </DsRow>
      )}
    />
  )
}

/** 液态药丸 Tab：切换时滑块先横向拉伸再回弹；带图标与两行 hint 两种用法 */
function LiquidTabDemo({ item }: { item: DsComponent }) {
  const [view, setView] = useState<'overview' | 'policies' | 'activity' | 'rules'>('policies')
  const [withHint, setWithHint] = useState<'hk' | 'sg' | 'jp'>('sg')
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <div className="flex w-full flex-col gap-4">
          <DsRow label="带图标（代理页同款）" className="w-full">
            <LiquidTabPill
              ariaLabel="液态药丸演示"
              value={view}
              onChange={setView}
              options={[
                { value: 'overview', label: '概览', icon: BarChart3 },
                { value: 'policies', label: '策略组', icon: Waypoints },
                { value: 'activity', label: '活动连接', icon: Activity },
                { value: 'rules', label: '规则', icon: FileText },
              ]}
            />
          </DsRow>
          <DsRow label="带 hint 小字（翻译语言栏同款：主文案 + 副文案）" className="w-full">
            <LiquidTabPill
              ariaLabel="带 hint 液态药丸演示"
              value={withHint}
              onChange={setWithHint}
              options={[
                { value: 'hk', label: '香港', hint: '12 ms' },
                { value: 'sg', label: '新加坡', hint: '28 ms' },
                { value: 'jp', label: '日本', hint: '45 ms' },
              ]}
            />
          </DsRow>
        </div>
      )}
    />
  )
}

interface DemoDevice {
  id: string
  name: string
  kind: 'desktop' | 'phone' | 'tablet'
  ip: string
  online: boolean
  lastSeen?: string
  count: number
}

const INITIAL_DEMO_DEVICES: DemoDevice[] = [
  { id: 'd1', name: 'Windows 电脑', kind: 'desktop', ip: '192.168.110.12', online: true, count: 4 },
  { id: 'd2', name: 'iPhone 16 Pro', kind: 'phone', ip: '192.168.110.21', online: true, count: 2 },
  { id: 'd3', name: 'Pixel 10', kind: 'phone', ip: '192.168.110.12', online: false, lastSeen: '12 分钟前', count: 3 },
  { id: 'd4', name: '小米 14', kind: 'phone', ip: '192.168.110.3', online: false, lastSeen: '1 小时前', count: 7 },
  { id: 'd5', name: 'iPad Air', kind: 'tablet', ip: '192.168.110.18', online: false, lastSeen: '3 小时前', count: 1 },
  { id: 'd6', name: 'MacBook Air', kind: 'desktop', ip: '192.168.110.9', online: false, lastSeen: '昨天', count: 5 },
  { id: 'd7', name: '23127PN0CC', kind: 'phone', ip: '192.168.110.3', online: false, lastSeen: '2 天前', count: 1 },
]

/** 磁吸卡匣 + 立体叠牌收纳舱：局域网互传左侧设备列表同款 */
function StackedCardDeckDemo({ item }: { item: DsComponent }) {
  const [devices, setDevices] = useState<DemoDevice[]>(INITIAL_DEMO_DEVICES)
  const [selectedId, setSelectedId] = useState<string>('all')
  const [offlineOpen, setOfflineOpen] = useState(false)

  const onlineDevices = devices.filter((d) => d.online)
  const offlineDevices = devices.filter((d) => !d.online)
  const totalCount = devices.reduce((sum, d) => sum + d.count, 0)
  const previewNames = (() => {
    const names = offlineDevices.slice(0, 2).map((d) => d.name)
    return offlineDevices.length > 2 ? `${names.join('、')} 等` : names.join('、')
  })()

  const renderDeviceRow = (dev: DemoDevice) => {
    const Icon = dev.kind === 'desktop' ? Monitor : dev.kind === 'tablet' ? Tablet : Smartphone
    const active = selectedId === dev.id
    return (
      <button
        type="button"
        onClick={() => setSelectedId(active ? 'all' : dev.id)}
        className={`flex w-full items-center gap-2 rounded-[12px] border px-2 py-1.5 text-left transition-all duration-150 ${
          active
            ? 'border-cobalt-line bg-sheet shadow-tile'
            : dev.online
              ? 'border-line-soft bg-sheet/85 hover:border-line hover:bg-sheet hover:shadow-tile'
              : 'border-transparent bg-wash/45 hover:border-line-soft hover:bg-sheet/85'
        }`}
      >
        <span
          className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] transition-colors ${
            active
              ? 'bg-cobalt-wash text-cobalt'
              : dev.online
                ? 'bg-jade-wash/80 text-jade'
                : 'bg-wash text-ink-muted'
          }`}
        >
          <Icon size={13} />
          {dev.online && (
            <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-jade opacity-55" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-jade ring-[1.5px] ring-sheet" />
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium text-ink">{dev.name}</p>
          <p className="truncate font-mono text-[10px] text-ink-muted">
            {dev.online ? dev.ip : `${dev.lastSeen ?? ''} · ${dev.ip}`}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
            active ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-muted'
          }`}
        >
          {dev.count}
        </span>
      </button>
    )
  }

  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <div className="flex w-full flex-col gap-3">
          <DsRow label="点击底部立体叠牌展开，在卡片区滑动滚轮或点圆点弹簧翻页；支持行内二次确认清理">
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setDevices(INITIAL_DEMO_DEVICES)
                setSelectedId('all')
                setOfflineOpen(false)
              }}
            >
              <RotateCcw size={11.5} />
              <span>重置示例</span>
            </Button>
            <span className="text-xs text-ink-muted">
              当前筛选：{selectedId === 'all' ? '全部设备' : devices.find((d) => d.id === selectedId)?.name ?? '全部设备'}
            </span>
          </DsRow>

          <div className="w-full max-w-[276px] rounded-[18px] border border-line bg-sheet/95 p-3 shadow-float">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-ink-muted">已接入设备</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-jade-wash px-1.5 py-0.5 font-mono text-[10px] font-semibold text-jade">
                  <span className="h-1.5 w-1.5 rounded-full bg-jade" />
                  {onlineDevices.length} 在线
                </span>
              </div>

              <button
                type="button"
                onClick={() => setSelectedId('all')}
                className={`flex w-full items-center gap-2 rounded-[12px] border px-2 py-1.5 text-left transition-all duration-150 ${
                  selectedId === 'all'
                    ? 'border-cobalt-line bg-sheet shadow-tile'
                    : 'border-line-soft bg-sheet/65 hover:border-line hover:bg-sheet'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] ${
                    selectedId === 'all' ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-muted'
                  }`}
                >
                  <LayoutGrid size={13} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-medium text-ink">全部设备</p>
                  <p className="truncate font-mono text-[10px] text-ink-muted">{onlineDevices.length} 台在线</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                    selectedId === 'all' ? 'bg-cobalt-wash text-cobalt' : 'bg-wash text-ink-muted'
                  }`}
                >
                  {totalCount}
                </span>
              </button>

              {onlineDevices.length > 0 && (
                <SpringCardDeck
                  items={onlineDevices}
                  pageSize={3}
                  keyExtractor={(d) => d.id}
                  renderItem={renderDeviceRow}
                />
              )}

              {offlineDevices.length > 0 && (
                <StackedCardPocket
                  title="离线历史"
                  count={offlineDevices.length}
                  preview={previewNames}
                  open={offlineOpen}
                  onOpenChange={setOfflineOpen}
                  action={
                    <InlineConfirm
                      size="sm"
                      label="清理"
                      confirmLabel="确认清理"
                      confirmedLabel="已清理"
                      icon={null}
                      onConfirm={() => {
                        setDevices((prev) => prev.filter((d) => d.online))
                        setSelectedId((prev) =>
                          offlineDevices.some((d) => d.id === prev) ? 'all' : prev,
                        )
                        setOfflineOpen(false)
                      }}
                      className="shrink-0 !rounded-[8px] !shadow-none"
                    />
                  }
                >
                  <SpringCardDeck
                    items={offlineDevices}
                    pageSize={3}
                    keyExtractor={(d) => d.id}
                    renderItem={renderDeviceRow}
                  />
                </StackedCardPocket>
              )}
            </div>
          </div>
        </div>
      )}
    />
  )
}
