/*
 * 设计系统展示页 · 表单分组。
 *
 * 负责「接收用户填写」的控件：输入、选择、开关、分段、标签页、滑杆、日期时间。
 * 条目元数据全部从 registry 取（DS_COMPONENTS 是唯一清单），这里只负责活演示。
 *
 * 为什么演示要带状态：读者看到的是「组件在真实交互中的样子」而不是一张截图。
 * Input 的「已填值」、Select 的当前值、Switch 的开合都落在本文件的 useState 里，
 * 随点随变 —— 同一个人也会照着这张卡去抄 props，控件写死的话抄出来的就是坏代码。
 */
import { useId, useState } from 'react'
import { CalendarDays, FileText, Type } from 'lucide-react'
import {
  Checkbox,
  Input,
  Select,
  Switch,
  Textarea,
  Segmented,
  type SegmentOption,
  type SelectOption,
} from '@/components/ui'
import { Label } from '@/components/ui/shadcn/label'
import { Slider } from '@/components/ui/shadcn/slider'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs'
import { DatePicker, TimePicker } from '@/components/ui/DatePicker'
import { DS_COMPONENTS } from '../registry'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'

/** 按 key 取登记条目；写错 key 时直接抛错，让构建期就暴露，而不是渲染一张空卡 */
function item(key: string) {
  const found = DS_COMPONENTS.find((c) => c.key === key)
  if (!found) throw new Error(`registry 中缺少表单条目：${key}`)
  return found
}

const SINGLE_SELECT_OPTIONS = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] as const

/* 分组选项用 children 挂组：Select 封装会把 children 渲染成带标题的分组块 */
const GROUPED_OPTIONS: SelectOption[] = [
  {
    value: 'preset',
    label: '预设',
    children: [
      { value: 'balanced', label: '均衡' },
      { value: 'fast', label: '极速' },
      { value: 'quality', label: '高质量' },
    ],
  },
  {
    value: 'custom',
    label: '自定义',
    children: [
      { value: 'manual', label: '手动配置' },
      /* 禁用项演示「选项本身不可选」，与整个控件禁用是两回事 */
      { value: 'enterprise', label: '企业版（未授权）', disabled: true },
    ],
  },
]

const VIEW_OPTIONS: readonly SegmentOption<'text' | 'file' | 'link'>[] = [
  { value: 'text', label: '文本', icon: Type },
  { value: 'file', label: '文件', icon: FileText },
  { value: 'link', label: '链接' },
]

/** 主视图日期默认取今天，打开演示就是「当前可用的值」而不是示例占位 */
function todayKey() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export default function FormSection() {
  /* ---------------- Input ---------------- */
  const [name, setName] = useState('')
  /* Label 用 useId 而不是写死 id：同一页若出现两份展示页，写死的 htmlFor 只认第一个输入框 */
  const labelDemoId = useId()

  /* ---------------- Select ---------------- */
  const [theme, setTheme] = useState<string>('system')
  const [sizeDemo, setSizeDemo] = useState<string>('sm')
  const [quality, setQuality] = useState<string>('balanced')

  /* ---------------- Checkbox ---------------- */
  const [remember, setRemember] = useState(true)
  /* 三态循环：点一下勾选 → 半选 → 未选，半选态在真实场景里（全选一组）很常见，不能点一下就没 */
  const [tri, setTri] = useState<boolean | 'indeterminate'>('indeterminate')

  /* ---------------- Switch ---------------- */
  const [autoSave, setAutoSave] = useState(true)
  const [telemetry, setTelemetry] = useState(false)

  /* ---------------- Segmented ---------------- */
  const [view, setView] = useState<'text' | 'file' | 'link'>('text')

  /* ---------------- Slider ---------------- */
  const [zoom, setZoom] = useState([100])
  const [range, setRange] = useState([20, 70])

  /* ---------------- Tabs ---------------- */
  const [tab, setTab] = useState('summary')

  /* ---------------- Date / Time ---------------- */
  const [date, setDate] = useState(todayKey)
  const [time, setTime] = useState('09:30')

  return (
    <DsSection
      id="form"
      title="表单"
      hint="接收用户填写的控件。受控组件一律由调用方持有 value/checked 并接住 onChange，组件内部不存值。"
    >
      <DsItem
        item={item('input')}
        stacked
        body={() => (
          <>
            <DsRow label="default / disabled / with value">
              <Input placeholder="默认态：输入工具名称" className="w-56" />
              <Input defaultValue="已填值：批量重命名" className="w-56" />
              <Input placeholder="禁用态" disabled className="w-56" />
            </DsRow>
            <DsRow label="controlled">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="输入后下方实时回显"
                className="w-56"
              />
              <span className="text-xs text-ink-muted">
                当前值：{name ? <span className="text-ink">{name}</span> : '（空）'}
              </span>
            </DsRow>
          </>
        )}
      />

      <DsItem
        item={item('textarea')}
        stacked
        body={() => (
          <DsRow label="default / disabled">
            <Textarea placeholder="多行文本：粘贴一段 JSON 或规则" className="min-h-20" />
            <Textarea defaultValue="禁用态的文本域，内容只读。" disabled className="min-h-20" />
          </DsRow>
        )}
      />

      <DsItem
        item={item('label')}
        stacked
        body={() => (
          <DsRow label="label + htmlFor">
            <div className="flex w-56 flex-col gap-1.5">
              <Label htmlFor={labelDemoId}>项目名称</Label>
              <Input id={labelDemoId} placeholder="标签与输入框用 htmlFor / id 关联" />
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('select')}
        stacked
        body={() => (
          <>
            <DsRow label="size md / sm / 禁用">
              <div className="flex w-52 flex-col gap-1">
                <span className="text-xs text-ink-muted">md</span>
                <Select size="md" value={theme} options={[...SINGLE_SELECT_OPTIONS]} onChange={setTheme} />
              </div>
              <div className="flex w-44 flex-col gap-1">
                <span className="text-xs text-ink-muted">sm</span>
                <Select size="sm" value={sizeDemo} options={[...SINGLE_SELECT_OPTIONS]} onChange={setSizeDemo} />
              </div>
              <div className="flex w-52 flex-col gap-1">
                <span className="text-xs text-ink-muted">disabled</span>
                {/* 禁用态只取真实存在的值：Select 遇到不在选项里的值会补一个可点的「孤儿项」，
                    演示里塞假值等于教读者怎么造出幽灵选项 */}
                <Select value="dark" options={[...SINGLE_SELECT_OPTIONS]} onChange={() => {}} disabled />
              </div>
            </DsRow>
            <DsRow label="分组选项（含单项禁用）">
              <div className="w-56">
                <Select value={quality} options={GROUPED_OPTIONS} onChange={setQuality} />
              </div>
              <span className="font-mono text-xs text-ink-muted">value: {quality}</span>
            </DsRow>
          </>
        )}
      />

      <DsItem
        item={item('checkbox')}
        stacked
        body={() => (
          <DsRow label="带标签与说明 / 独立方块">
            <Checkbox
              label="记住这次选择"
              description="下次打开同一工具时沿用当前参数。"
              checked={remember}
              onChange={setRemember}
            />
            <Checkbox aria-label="未勾选" />
            <Checkbox aria-label="已勾选" defaultChecked />
            <Checkbox aria-label="三态（勾选 / 半选 / 未选）" checked={tri} onCheckedChange={setTri} />
            <Checkbox aria-label="禁用" disabled />
          </DsRow>
        )}
      />

      <DsItem
        item={item('switch')}
        stacked
        body={() => (
          <>
            <DsRow label="带说明的即时设置">
              <Switch
                label="自动保存"
                description="编辑停止 1 秒后自动写入本地。"
                checked={autoSave}
                onChange={setAutoSave}
                className="w-64"
              />
              <Switch
                label="匿名使用统计"
                description="关闭后不再上报任何事件。"
                checked={telemetry}
                onChange={setTelemetry}
                className="w-64"
              />
            </DsRow>
            <DsRow label="disabled">
              <Switch label="已锁定" checked onChange={() => {}} disabled className="w-40" />
              <Switch label="关闭且锁定" checked={false} onChange={() => {}} disabled className="w-40" />
            </DsRow>
          </>
        )}
      />

      <DsItem
        item={item('segmented')}
        body={() => (
          <DsRow label="二到四选一">
            <Segmented value={view} options={VIEW_OPTIONS} onChange={setView} />
          </DsRow>
        )}
      />

      <DsItem
        item={item('tabs')}
        stacked
        body={() => (
          <DsRow label="默认">
            <Tabs value={tab} onValueChange={setTab} className="w-full">
              <TabsList>
                <TabsTrigger value="summary">摘要</TabsTrigger>
                <TabsTrigger value="detail">详情</TabsTrigger>
                <TabsTrigger value="history">历史</TabsTrigger>
              </TabsList>
              <TabsContent value="summary" className="text-xs text-ink-muted">
                摘要：当前工具的输出片段预览。
              </TabsContent>
              <TabsContent value="detail" className="text-xs text-ink-muted">
                详情：完整参数与输出内容。
              </TabsContent>
              <TabsContent value="history" className="text-xs text-ink-muted">
                历史：最近生成的记录列表。
              </TabsContent>
            </Tabs>
          </DsRow>
        )}
      />

      <DsItem
        item={item('slider')}
        body={() => (
          <DsRow label="单值 / 双值范围">
            <div className="flex w-56 items-center gap-3">
              <Slider value={zoom} onValueChange={setZoom} min={50} max={200} step={10} aria-label="缩放" />
              <span className="w-10 shrink-0 text-right font-mono text-xs text-ink-muted tabular-nums">{zoom[0]}%</span>
            </div>
            <div className="flex w-56 items-center gap-3">
              <Slider value={range} onValueChange={setRange} min={0} max={100} aria-label="取值区间" />
              <span className="w-14 shrink-0 text-right font-mono text-xs text-ink-muted tabular-nums">
                {range[0]}-{range[1]}
              </span>
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('date-picker')}
        stacked
        body={() => (
          <>
            <DsRow label="tone line">
              <div className="w-52">
                <DatePicker value={date} onChange={setDate} />
              </div>
              <div className="w-32">
                <TimePicker value={time} onChange={setTime} />
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-xs text-ink-muted">
                <CalendarDays size={12} />
                {date} {time}
              </span>
            </DsRow>
            <DsRow label="tone solid / disabled">
              <DatePicker value={date} onChange={setDate} tone="solid" className="w-52" />
              <TimePicker value={time} onChange={setTime} tone="solid" className="w-32" />
              <DatePicker value={date} onChange={() => {}} disabled className="w-52" />
            </DsRow>
          </>
        )}
      />
    </DsSection>
  )
}
