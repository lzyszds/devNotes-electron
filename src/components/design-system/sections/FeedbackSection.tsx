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
import { Badge } from '@/components/ui/shadcn/badge'
import { Progress } from '@/components/ui/shadcn/progress'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'
import { DS_COMPONENTS, type DsComponent } from '../registry'

/** 按 key 取登记条目；写错 key 时构建期就报错，而不是渲染一张空卡 */
function item(key: string) {
  const found = DS_COMPONENTS.find((c) => c.key === key)
  if (!found) throw new Error(`registry 中缺少反馈条目：${key}`)
  return found
}

export default function FeedbackSection() {
  return (
    <DsSection
      id="feedback"
      title="反馈"
      hint="通知、提示条、空态与进度：告诉用户发生了什么。会消失的消息用 Toast，常驻说明用 Alert / ToolNotice。"
    >
      <ToastDemo item={item('toast')} />
      <DsItem
        item={item('badge')}
        body={() => (
          <DsRow label="default / secondary / destructive / outline">
            <Badge>默认</Badge>
            <Badge variant="secondary">次要</Badge>
            <Badge variant="destructive">危险</Badge>
            <Badge variant="outline">描边</Badge>
          </DsRow>
        )}
      />

      <DsItem
        item={item('alert')}
        stacked
        body={() => (
          <>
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
          </>
        )}
      />

      <DsItem
        item={item('tool-notice')}
        stacked
        body={() => (
          <DsRow label="info / warn / error" className="w-full">
            <ToolNotice tone="info" icon={Info} className="w-full">
              工具页顶部提示：比 Alert 更紧凑一行。
            </ToolNotice>
            <ToolNotice tone="warn" icon={TriangleAlert} className="w-full">
              文件较大，处理可能需要几秒。
            </ToolNotice>
            <ToolNotice tone="error" icon={CircleAlert} className="w-full">
              解析失败：第 3 行缺少结束括号。
            </ToolNotice>
          </DsRow>
        )}
      />

      <DsItem
        item={item('tool-empty')}
        body={() => (
          <DsRow label="列表 / 结果区为空">
            <div className="w-full max-w-sm rounded-md border border-line-soft bg-sheet">
              <ToolEmpty icon={Info} title="还没有记录" hint="完成一次操作后，结果会出现在这里。" />
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('breathing-empty-state')}
        stacked
        body={() => (
          <DsRow label="整页级首次进入的空态" className="w-full">
            <div className="h-56 w-full overflow-hidden rounded-md border border-line-soft bg-sheet">
              <BreathingEmptyState
                title="这里还什么都没有"
                hint="新建一个条目，或者从左侧拖一个文件进来。"
                action={
                  <Button size="sm">
                    <Plus size={13} />
                    新建
                  </Button>
                }
              />
            </div>
          </DsRow>
        )}
      />

      <DsItem
        item={item('progress')}
        stacked
        body={() => (
          <DsRow label="value 0 - 100" className="w-full">
            {[15, 60, 100].map((value) => (
              <div key={value} className="flex w-full max-w-sm items-center gap-3">
                <Progress value={value} className="h-1.5 bg-wash-strong [&>div]:bg-ink" aria-label={`进度 ${value}%`} />
                <span className="w-10 shrink-0 text-right font-mono text-xs text-ink-muted tabular-nums">{value}%</span>
              </div>
            ))}
          </DsRow>
        )}
      />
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
function ToastDemo({ item }: { item: DsComponent }) {
  const { showToast, showRich } = useToast()
  return (
    <DsItem
      item={item}
      body={() => (
        <>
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
        </>
      )}
    />
  )
}
