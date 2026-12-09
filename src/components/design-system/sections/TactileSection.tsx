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
import { useState } from 'react'
import { Globe, Waypoints } from 'lucide-react'
import {
  Button,
  CountryFlag,
  DragDropOverlay,
  LatencyChip,
  PasteField,
  PolicyGroupBadge,
  PolicyGroupCard,
  PolicyNodeCard,
  RegionBadge,
  RollingValue,
  SpringSegmented,
  StatusShimmerPill,
  TactileSwitch,
  TagLabel,
  ToolbarSearch,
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
  search: byKey('toolbar-search'),
  paste: byKey('paste-field'),
  group: byKey('policy-group-card'),
  node: byKey('policy-node-card'),
  latency: byKey('latency-chip'),
  roll: byKey('rolling-value'),
  drop: byKey('drag-drop-overlay'),
  tag: byKey('tag-label'),
}

export default function TactileSection() {
  return (
    <DsSection
      id="tactile"
      title="质感控件"
      hint="弹簧、流光、滚翻手感的控件。页面里用的就是这张卡片里的同一份，不要照样子重写一个。"
    >
      <ShimmerDemo item={ITEMS.shimmer} />
      <PowerDemo item={ITEMS.power} />
      <SegmentedDemo item={ITEMS.seg} />
      <SearchDemo item={ITEMS.search} />
      <PasteDemo item={ITEMS.paste} />
      <PolicyGroupDemo item={ITEMS.group} />
      <PolicyNodeDemo item={ITEMS.node} />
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
  const [tab, setTab] = useState<'sub' | 'manual'>('sub')
  const [view, setView] = useState<'card' | 'row'>('card')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击切换，滑块带弹簧过冲">
          <SpringSegmented
            ariaLabel="导入模式"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'sub', label: '订阅链接' },
              { value: 'manual', label: '配置文本' },
            ]}
          />
          <SpringSegmented
            ariaLabel="视图"
            value={view}
            onChange={setView}
            options={[
              { value: 'card', label: '卡片', icon: Waypoints },
              { value: 'row', label: '列表', icon: Globe },
            ]}
          />
        </DsRow>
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
        <DsRow label="右侧 extra 可塞开关、计数">
          <ToolbarSearch
            value={value}
            onChange={setValue}
            placeholder="搜索节点名、地区或服务器…"
            ariaLabel="搜索节点"
            className="max-w-md"
          />
          <ToolbarSearch
            value={value}
            onChange={setValue}
            placeholder="仅看活跃"
            ariaLabel="仅看活跃"
            className="max-w-[220px]"
            extra={<TactileSwitch checked={activeOnly} onChange={setActiveOnly} label="仅看活跃" />}
          />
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

const GROUP_SAMPLE = [
  {
    name: '节点选择',
    type: '手动选择',
    selection: '香港 01',
    latency: { state: 'ok', ms: 42 } as LatencyState,
    code: 'HK' as const,
  },
  {
    name: '自动测速',
    type: '自动测速',
    selection: '日本 03',
    latency: { state: 'ok', ms: 168 } as LatencyState,
    code: 'JP' as const,
  },
  { name: '流媒体', type: '故障转移', selection: '未选择', latency: { state: 'testing' } as LatencyState },
]

function PolicyGroupDemo({ item }: { item: DsComponent }) {
  const [active, setActive] = useState(0)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点一张切换选中；最后一张是无国旗、走图标" className="w-full">
          <div className="flex w-full flex-wrap gap-2.5">
            {GROUP_SAMPLE.map((g, i) => (
              <PolicyGroupCard
                key={g.name}
                name={g.name}
                typeLabel={g.type}
                selection={g.selection}
                latency={g.latency}
                regionCode={g.code}
                selected={i === active}
                onClick={() => setActive(i)}
              />
            ))}
            <PolicyGroupCard
              name="兜底"
              typeLabel="回退"
              selection="自动择优"
              latency={{ state: 'fail' }}
              icon={Waypoints}
              selected={active === 3}
              onClick={() => setActive(3)}
            />
          </div>
          <span className="flex items-center gap-1.5 text-xs text-ink-muted">
            <PolicyGroupBadge>AUTO</PolicyGroupBadge>
            组类型 / 自动择优标记
          </span>
        </DsRow>
      )}
    />
  )
}

const NODE_SAMPLE = [
  {
    name: '香港 01 · 专线',
    protocol: 'hysteria2',
    server: 'hk01.example.com',
    port: 443,
    latency: { state: 'ok', ms: 38 } as LatencyState,
    code: 'HK',
  },
  {
    name: '新加坡 02',
    protocol: 'trojan',
    server: 'sg02.example.com',
    port: 8443,
    latency: { state: 'ok', ms: 312 } as LatencyState,
    code: 'SG',
  },
  {
    name: '美国 05',
    protocol: 'ss',
    server: 'us05.example.com',
    port: 8388,
    latency: { state: 'fail' } as LatencyState,
    code: 'US',
  },
]

function PolicyNodeDemo({ item }: { item: DsComponent }) {
  const [active, setActive] = useState(0)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点卡片选中，点闪电测速（不会顺带选中）" className="w-full">
          <div className="grid w-full grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {NODE_SAMPLE.map((n, i) => (
              <PolicyNodeCard
                key={n.name}
                name={n.name}
                protocol={n.protocol}
                server={n.server}
                port={n.port}
                latency={n.latency}
                regionCode={n.code}
                selected={i === active}
                onClick={() => setActive(i)}
                onTest={() => {}}
              />
            ))}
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
