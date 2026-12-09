/*
 * 设计系统展示页 · 反馈分组。
 *
 * Toast 直接复用应用根部挂着的 ToastProvider（页面里再套一层会多出一个浮层视口，
 * 两条通知各飘各的），所以这里只取 useToast() 发消息。
 * 其余反馈件都是静态渲染，各自展示全部色调 / 变体。
 */
import { CircleAlert, Info, TriangleAlert, Plus } from 'lucide-react'
import { BreathingEmptyState, Button, ToolEmpty, ToolNotice } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/shadcn/accordion'
import { Badge } from '@/components/ui/shadcn/badge'
import { Progress } from '@/components/ui/shadcn/progress'
import { DsRow, DsSection, ShowcaseItem } from '../ShowcaseItem'
import { getDsComponent } from '../registry'

export default function FeedbackSection() {
  const toast = getDsComponent('toast')!
  const badge = getDsComponent('badge')!
  const alert = getDsComponent('alert')!
  const toolNotice = getDsComponent('tool-notice')!
  const toolEmpty = getDsComponent('tool-empty')!
  const breathing = getDsComponent('breathing-empty-state')!
  const progress = getDsComponent('progress')!
  const accordion = getDsComponent('accordion')!

  return (
    <DsSection id="feedback" title="反馈" hint="通知、提示条、空态与进度：告诉用户发生了什么。会消失的消息用 Toast，常驻说明用 Alert / ToolNotice。">
      <ToastDemo item={toast} />
      <ShowcaseItem item={badge}>
        <DsRow label="default / secondary / destructive / outline">
          <Badge>默认</Badge>
          <Badge variant="secondary">次要</Badge>
          <Badge variant="destructive">危险</Badge>
          <Badge variant="outline">描边</Badge>
        </DsRow>
      </ShowcaseItem>

      <ShowcaseItem item={alert} stacked>
        <DsRow label="default" className="w-full">
          <Alert className="border-line-soft bg-sheet">
            <Info />
            <AlertTitle>同步已完成</AlertTitle>
            <AlertDescription className="text-xs text-ink-muted">
              页面内常驻的说明块；用户看过之后仍需留在页面上的信息放这里。
            </AlertDescription>
          </Alert>
        </DsRow>
        <DsRow label="destructive" className="w-full">
          <Alert variant="destructive" className="border-danger/30 bg-danger-wash">
            <CircleAlert />
            <AlertTitle>连接已断开</AlertTitle>
            <AlertDescription className="text-xs text-ink-muted">
              表单出错、风险说明这类需要一直看得见的内容。
            </AlertDescription>
          </Alert>
        </DsRow>
      </ShowcaseItem>

      <ShowcaseItem item={toolNotice} stacked>
        {/* 三条提示各自整行铺满，所以走 stacked：默认横排会让它们并排挤成半宽 */}
        <DsRow label="info / warn / error" className="w-full">
          <ToolNotice tone="info" icon={Info} className="w-full">工具页顶部提示：比 Alert 更紧凑一行。</ToolNotice>
          <ToolNotice tone="warn" icon={TriangleAlert} className="w-full">文件较大，处理可能需要几秒。</ToolNotice>
          <ToolNotice tone="error" icon={CircleAlert} className="w-full">解析失败：第 3 行缺少结束括号。</ToolNotice>
        </DsRow>
      </ShowcaseItem>

      <ShowcaseItem item={toolEmpty}>
        <DsRow label="列表 / 结果区为空">
          <div className="w-full max-w-sm rounded-md border border-line-soft bg-sheet">
            <ToolEmpty icon={Info} title="还没有记录" hint="完成一次操作后，结果会出现在这里。" />
          </div>
        </DsRow>
      </ShowcaseItem>

      <ShowcaseItem item={breathing} stacked>
        <DsRow label="整页级首次进入的空态" className="w-full">
          <div className="h-56 w-full overflow-hidden rounded-md border border-line-soft bg-sheet">
            <BreathingEmptyState
              title="这里还什么都没有"
              hint="新建一个条目，或者从左侧拖一个文件进来。"
              action={<Button size="sm"><Plus size={13} />新建</Button>}
            />
          </div>
        </DsRow>
      </ShowcaseItem>

      <ShowcaseItem item={progress} stacked>
        <DsRow label="value 0 - 100" className="w-full">
          {[15, 60, 100].map((value) => (
            <div key={value} className="flex w-full max-w-sm items-center gap-3">
              <Progress value={value} className="h-1.5 bg-wash-strong [&>div]:bg-ink" aria-label={`进度 ${value}%`} />
              <span className="w-10 shrink-0 text-right font-mono text-xs text-ink-muted tabular-nums">{value}%</span>
            </div>
          ))}
        </DsRow>
      </ShowcaseItem>

      <ShowcaseItem item={accordion} stacked>
        <DsRow label="single：一次只展开一项" className="w-full">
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
        <DsRow label="multiple：可同时展开" className="w-full">
          <Accordion type="multiple" defaultValue={['m1']} className="w-full max-w-lg">
            <AccordionItem value="m1" className="border-line-soft">
              <AccordionTrigger className="py-2.5 text-xs hover:no-underline">第一组</AccordionTrigger>
              <AccordionContent className="pb-3 text-xs text-ink-muted">可以和第二组同时展开。</AccordionContent>
            </AccordionItem>
            <AccordionItem value="m2" className="border-line-soft">
              <AccordionTrigger className="py-2.5 text-xs hover:no-underline">第二组</AccordionTrigger>
              <AccordionContent className="pb-3 text-xs text-ink-muted">互斥场景请改用 single。</AccordionContent>
            </AccordionItem>
          </Accordion>
        </DsRow>
      </ShowcaseItem>
    </DsSection>
  )
}

const TOAST_TONES = [
  { tone: 'default', label: 'default', text: '这是一条默认通知' },
  { tone: 'success', label: 'success', text: '已保存到本地' },
  { tone: 'error', label: 'error', text: '导出失败：磁盘空间不足' },
  { tone: 'warning', label: 'warning', text: '有 2 处链接可能失效' },
  { tone: 'info', label: 'info', text: '后台正在重建索引' },
] as const

/** Toast 落在右下角、和展示页相隔较远，所以按钮旁的说明写清楚「看右下角」 */
function ToastDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const { showToast, showRich } = useToast()
  return (
    <ShowcaseItem item={item}>
      <DsRow label="showToast 五种色调（出现在右下角）">
        {TOAST_TONES.map((entry) => (
          <Button key={entry.tone} variant="outline" size="sm" onClick={() => showToast(entry.text, entry.tone)}>
            {entry.label}
          </Button>
        ))}
      </DsRow>
      <DsRow label="showRich：带详情，可展开复制">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            showRich({
              type: 'ok',
              title: '导入完成',
              preview: '共 36 条记录',
              detail: '成功 34 条，跳过重复 2 条。展开后可以复制完整结果。',
            })
          }
        >
          富文本通知
        </Button>
      </DsRow>
    </ShowcaseItem>
  )
}
