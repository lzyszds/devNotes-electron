/*
 * 设计系统展示页 · 浮层分组。
 *
 * 每个弹窗都「一颗按钮 + 弹窗本体」成对出现，且默认关闭：展示页是给人浏览的目录，
 * 一进来就叠一层遮罩会把整页内容挡住，也没法继续往下读。
 * 弹窗的焦点圈闭、Esc、还原焦点都交给底层原语，这里不再手写守卫。
 * 注意 AppDialog 是在 Dialog 之上另建了一套外壳（自带遮罩、关闭键与关闭提示），
 * 它演示出来的开合表现归 AppDialog 管，不是裸 Radix 原语的默认行为。
 */
import { useState } from 'react'
import { Copy, Pencil, Trash2 } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  ConfirmDialog,
  FormDialog,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea,
  confirmAction,
} from '@/components/ui'
import AppDialog from '@/components/ui/AppDialog'
import Tooltip from '@/components/ui/Tooltip'
import { useContextMenu, type ContextMenuItem } from '@/components/ui/ContextMenu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import { Separator } from '@/components/ui/shadcn/separator'
import { cn } from '@/lib/utils'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'
import { getDsComponent } from '../registry'

/* 注册表里没登记就渲染空卡片，报错会打断整页 —— 宁可少一张也不白屏 */
const ITEMS = {
  popover: getDsComponent('popover')!,
  tooltip: getDsComponent('tooltip')!,
  dropdownMenu: getDsComponent('dropdown-menu')!,
  contextMenu: getDsComponent('context-menu')!,
  dialog: getDsComponent('dialog')!,
  alertDialog: getDsComponent('alert-dialog')!,
  confirmDialog: getDsComponent('confirm-dialog')!,
  formDialog: getDsComponent('form-dialog')!,
  appDialog: getDsComponent('app-dialog')!,
}

export default function OverlaySection() {
  return (
    <DsSection
      id="overlay"
      title="浮层"
      hint="弹窗、气泡、提示：临时覆盖在页面之上。展示页里全部默认关闭，点按钮才会出现。"
    >
      <PopoverDemo item={ITEMS.popover} />
      <TooltipDemo item={ITEMS.tooltip} />
      <DropdownMenuDemo item={ITEMS.dropdownMenu} />
      <ContextMenuDemo item={ITEMS.contextMenu} />
      <DialogDemo item={ITEMS.dialog} />
      <AlertDialogDemo item={ITEMS.alertDialog} />
      <ConfirmDialogDemo item={ITEMS.confirmDialog} />
      <FormDialogDemo item={ITEMS.formDialog} />
      <AppDialogDemo item={ITEMS.appDialog} />
    </DsSection>
  )
}

/* ------------------------------------------------------------------ */
/* 气泡：Popover / Tooltip                                             */
/* ------------------------------------------------------------------ */

function PopoverDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="点击触发">
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm">
                筛选条件
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64">
              <div className="flex flex-col gap-2">
                <p className="text-xs font-semibold text-ink">按状态筛选</p>
                <p className="text-xs leading-relaxed text-ink-muted">
                  浮层里可以放筛选、开关之类的轻量设置，点外部或按 Esc 关闭。
                </p>
                <Separator className="bg-line-soft" />
                <p className="font-mono text-xs text-faint">共 24 条记录</p>
              </div>
            </PopoverContent>
          </Popover>
        </DsRow>
      )}
    />
  )
}

function TooltipDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const places = [
    { placement: 'top', label: '上方' },
    { placement: 'bottom', label: '下方' },
    { placement: 'left', label: '左侧' },
    { placement: 'right', label: '右侧' },
  ] as const
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="placement：悬停或聚焦查看">
          {places.map((place) => (
            <Tooltip key={place.placement} content={`出现在${place.label}`} placement={place.placement}>
              <Button variant="outline" size="sm">
                {place.label}
              </Button>
            </Tooltip>
          ))}
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* 菜单：点击触发的下拉菜单，以及跟随指针的右键菜单                        */
/* ------------------------------------------------------------------ */

/*
 * 下拉菜单挂在按钮上，位置由原语自己算；右键菜单跟的是指针坐标，
 * 全应用只有 App 根部挂的那一个 ContextMenuProvider，这里直接用它，
 * 不再套第二层，否则两套菜单会抢同一个右键事件。
 */
function DropdownMenuDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const [last, setLast] = useState('未选择')
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`点击触发，最近选择：${last}`}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                打开菜单
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>记录操作</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setLast('复制')}>
                <Copy className="size-3.5" /> 复制
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setLast('重命名')}>
                <Pencil className="size-3.5" /> 重命名
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setLast('删除')}>
                <Trash2 className="size-3.5" /> 删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </DsRow>
      )}
    />
  )
}

function ContextMenuDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const { openContextMenu } = useContextMenu()
  const [last, setLast] = useState('未触发')
  const items: ContextMenuItem[] = [
    { id: 'copy', label: '复制', icon: <Copy className="size-3.5" />, onSelect: () => setLast('复制') },
    { id: 'rename', label: '重命名', icon: <Pencil className="size-3.5" />, onSelect: () => setLast('重命名') },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: '删除',
      icon: <Trash2 className="size-3.5" />,
      danger: true,
      onSelect: () => setLast('删除'),
    },
  ]
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label={`右键触发，最近选择：${last}`}>
          <Button
            variant="outline"
            size="sm"
            onContextMenu={(event) => {
              event.preventDefault()
              openContextMenu(event, items)
            }}
          >
            在此右键
          </Button>
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* 弹窗一族                                                            */
/* ------------------------------------------------------------------ */

function DialogDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const [open, setOpen] = useState(false)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="标准弹窗">
          <Button size="sm" onClick={() => setOpen(true)}>
            打开 Dialog
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="bg-sheet">
              <DialogHeader>
                <DialogTitle className="text-sm font-semibold text-ink">重命名工作区</DialogTitle>
                <DialogDescription className="text-xs text-ink-muted">
                  需要用户停下来完成一件事时用标准弹窗；右上角关闭与 Esc 由原语自带。
                </DialogDescription>
              </DialogHeader>
              <Input defaultValue="我的工作区" aria-label="工作区名称" />
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                  取消
                </Button>
                <Button size="sm" onClick={() => setOpen(false)}>
                  保存
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </DsRow>
      )}
    />
  )
}

function AlertDialogDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const [open, setOpen] = useState(false)
  const [lastAction, setLastAction] = useState<string | null>(null)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="危险操作确认">
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            打开 AlertDialog
          </Button>
          {lastAction && <span className="text-xs text-ink-muted">上一次选择：{lastAction}</span>}
          <AlertDialog open={open} onOpenChange={setOpen}>
            <AlertDialogContent className="bg-sheet">
              <AlertDialogHeader>
                <AlertDialogTitle className="text-sm font-semibold text-ink">删除这条笔记？</AlertDialogTitle>
                <AlertDialogDescription className="text-xs leading-relaxed text-ink-muted">
                  删除后无法恢复。必须让用户明确确认的不可逆操作才用 AlertDialog。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="mt-0" onClick={() => setLastAction('已取消')}>
                  取消
                </AlertDialogCancel>
                <AlertDialogAction
                  className={cn('bg-danger text-white hover:bg-danger/90')}
                  onClick={() => setLastAction('已确认删除')}
                >
                  删除
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </DsRow>
      )}
    />
  )
}

function ConfirmDialogDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const [open, setOpen] = useState(false)
  const [declarativeResult, setDeclarativeResult] = useState<boolean | null>(null)
  const [commandResult, setCommandResult] = useState<boolean | null>(null)

  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <>
          <DsRow label="声明式 <ConfirmDialog>">
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              打开 ConfirmDialog
            </Button>
            <ResultPill value={declarativeResult} />
            <ConfirmDialog
              open={open}
              onOpenChange={setOpen}
              title="清空最近记录？"
              description="声明式用法：开合状态由调用方自己持有，适合页面里固定的一处确认。"
              confirmText="清空"
              danger
              onConfirm={() => setDeclarativeResult(true)}
            />
          </DsRow>
          <DsRow label="命令式 confirmAction()：Promise 解析出 boolean">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void confirmAction({
                  title: '覆盖已有文件？',
                  description: '命令式用法：不需要自己维护 open 状态，直接 await 结果。',
                  confirmText: '覆盖',
                }).then(setCommandResult)
              }}
            >
              触发 confirmAction
            </Button>
            <ResultPill value={commandResult} />
          </DsRow>
        </>
      )}
    />
  )
}

/** 把 Promise / 回调解析出的 boolean 显示出来，让「取消也是结果」这一半也能被看到 */
function ResultPill({ value }: { value: boolean | null }) {
  if (value === null) return <span className="text-xs text-faint">尚未操作</span>
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium',
        value ? 'bg-jade-wash text-jade' : 'bg-wash-strong text-ink-muted',
      )}
    >
      返回 {String(value)}
    </span>
  )
}

function FormDialogDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const [open, setOpen] = useState(false)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="表单弹窗">
          <Button size="sm" onClick={() => setOpen(true)}>
            打开 FormDialog
          </Button>
          <FormDialog
            open={open}
            onOpenChange={setOpen}
            title="新建任务"
            description="「新建 / 编辑」类浮层统一走这里，正文只写字段。"
            footer={
              <Button size="sm" onClick={() => setOpen(false)}>
                创建
              </Button>
            }
          >
            <div className="mt-3 flex flex-col gap-2">
              <Input placeholder="任务名称" aria-label="任务名称" />
              <Textarea placeholder="补充说明（可选）" rows={3} aria-label="补充说明" />
            </div>
          </FormDialog>
        </DsRow>
      )}
    />
  )
}

function AppDialogDemo({ item }: { item: NonNullable<ReturnType<typeof getDsComponent>> }) {
  const [open, setOpen] = useState(false)
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="工具页浮层卡片">
          <Button size="sm" onClick={() => setOpen(true)}>
            打开 AppDialog
          </Button>
          <AppDialog
            open={open}
            onClose={() => setOpen(false)}
            title="设置"
            subtitle="固定顶栏 + 滚动正文 + 统一底栏"
            width={480}
            height={420}
            footerStatus="本地保存"
            footerActions={
              <Button size="sm" onClick={() => setOpen(false)}>
                完成
              </Button>
            }
          >
            <div className="px-5 py-4 text-xs leading-relaxed text-ink-muted md:px-7">
              适合需要精细控制开合的整块面板：标题、正文、底栏各归其位，正文自行滚动。
            </div>
          </AppDialog>
        </DsRow>
      )}
    />
  )
}
