/*
 * 设计系统的唯一组件清单（single source of truth）。
 *
 * 为什么要有这份文件：AI 和人都喜欢「缺个按钮就手写一个 <button className=…>」，
 * 结果是同一个抽屉做了三版、同一个徽章五种圆角。这里把全站批准复用的组件
 * 登记成一份可被程序读取的目录：
 *  - ShowcaseItem 按 key 取条目，渲染名称 / 唯一导入路径 / 变体；
 *  - 校验脚本拿 DS_COMPONENTS[].source 去核对文件存在、拿 DS_BANNED 去扫禁用写法；
 *  - 新增组件必须先在这里登记，否则展示页看不到它、校验也会提醒。
 *
 * 所以 key / name / source 必须是真值：改组件文件名或导出名时，这里要跟着改。
 * importPath 写成「能直接 import 到该名字的入口 · 导出名」。
 * shadcn/index.ts 只再导出一部分原语，没进桶的就写到具体文件，避免照着抄出解析失败的 import。
 */
import type { LucideIcon } from 'lucide-react'
import { Projector } from 'lucide-react'

/** 展示页的分组；与 sections/ 下七个分组文件一一对应 */
export type DsGroupId = 'foundations' | 'form' | 'action' | 'overlay' | 'layout' | 'feedback' | 'data' | 'tactile'

export interface DsComponent {
  /** 稳定 slug（kebab），供展示页查找与校验脚本引用，改了就等于换组件 */
  key: string
  /** 实际导出的名字，多个导出同卡展示时用 / 分隔 */
  name: string
  group: DsGroupId
  /** 唯一导入路径：`@/components/ui  ·  Button` 这种「入口 · 导出名」写法 */
  importPath: string
  /** 一句话说清「什么时候用它」，代替代码片段 */
  summary: string
  /** 变体 / 尺寸名，展示成文字小标签 */
  variants?: string[]
  /** 同用途里的唯一首选；收起态的右侧标签用它，也提示读者「默认就用这个」 */
  firstChoice?: string
  /** 仓库相对路径，校验脚本据此核对文件是否存在 */
  source: string
}

export const DS_GROUPS: {
  id: DsGroupId
  label: string
  hint: string
  icon: LucideIcon
}[] = [
  { id: 'foundations', label: '基础', hint: '色彩令牌、字号、圆角、阴影：结构性样式只能取这些令牌', icon: Projector },
  { id: 'form', label: '表单', hint: '输入、选择、开关一类接收用户填写的控件', icon: Projector },
  { id: 'action', label: '操作', hint: '按钮、切换、复制这类发起动作的控件', icon: Projector },
  { id: 'overlay', label: '浮层', hint: '弹窗、菜单、气泡、提示：临时覆盖在页面之上', icon: Projector },
  { id: 'layout', label: '容器与布局', hint: '卡片、工具外壳、分栏、表格骨架', icon: Projector },
  { id: 'feedback', label: '反馈', hint: '通知、状态、空态、确认：告诉用户发生了什么', icon: Projector },
  { id: 'data', label: '数据展示', hint: '数字、图表、历史与记录类展示件', icon: Projector },
  { id: 'tactile', label: '质感控件', hint: '代理页与工具页里那些有弹簧、流光、滚翻手感的控件：状态胶囊、电源开关、策略卡、拖拽遮罩', icon: Projector },
]

/* ------------------------------------------------------------------ */
/* 组件目录                                                            */
/* ------------------------------------------------------------------ */

export const DS_COMPONENTS: DsComponent[] = [
  /* ---------------- 基础：伪条目，本身不是组件但同样必须走令牌 ---------------- */
  {
    key: 'color-tokens',
    name: '色彩令牌',
    group: 'foundations',
    importPath: 'src/index.css  ·  @theme inline 里的 --color-* 令牌',
    summary: '所有颜色只准取暖灰令牌类名；slate / zinc / sky / gray / blue 与硬编码十六进制一律禁止。',
    variants: ['bg-wash', 'bg-wash-strong', 'bg-sheet', 'border-line', 'border-line-soft', 'text-ink', 'text-ink-2', 'text-ink-muted', 'text-faint', 'cobalt', 'jade', 'danger', 'ochre', 'plum'],
    source: 'src/index.css',
  },
  {
    key: 'radius-and-typography',
    name: '圆角与字号',
    group: 'foundations',
    importPath: 'Tailwind 工具类  ·  rounded-lg / rounded-md / rounded-sm  ·  text-xs / text-sm / font-mono',
    summary: '圆角只用三档，等宽场景用 font-mono；字号走 text-xs / text-sm，不手写碎值。',
    variants: ['rounded-lg', 'rounded-md', 'rounded-sm', 'text-xs', 'text-sm', 'font-mono'],
    source: 'tailwind.config.js',
  },

  /* ---------------- 表单 ---------------- */
  {
    key: 'input',
    name: 'Input',
    group: 'form',
    importPath: '@/components/ui  ·  Input',
    summary: '单行文本输入。任何需要填文字的地方都用它，不要原生 <input className> 自拼边框。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/input.tsx',
    firstChoice: 'default',
  },
  {
    key: 'textarea',
    name: 'Textarea',
    group: 'form',
    importPath: '@/components/ui  ·  Textarea',
    summary: '多行文本输入，用于备注、片段、规则等长文本。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/textarea.tsx',
    firstChoice: 'default',
  },
  {
    key: 'label',
    name: 'Label',
    group: 'form',
    importPath: '@/components/ui/shadcn/label  ·  Label',
    summary: '表单字段名。必须与控件 htmlFor 关联，不要用裸 <span> 当标签。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/label.tsx',
    firstChoice: 'default',
  },
  {
    key: 'select',
    name: 'Select',
    group: 'form',
    importPath: '@/components/ui  ·  Select（应用封装）',
    summary: '下拉选择的应用封装。禁止新增原生下拉框；低层组合件在 @/components/ui/shadcn 下。',
    variants: ['默认', '带 placeholder'],
    source: 'src/components/ui/Select.tsx',
    firstChoice: 'md',
  },
  {
    key: 'checkbox',
    name: 'Checkbox',
    group: 'form',
    importPath: '@/components/ui  ·  Checkbox（应用封装）',
    summary: '多选项勾选。带文字说明时整行可点，不要只做小方块。',
    variants: ['默认', '已勾选', '半选', '禁用'],
    source: 'src/components/ui/Checkbox.tsx',
    firstChoice: '带说明',
  },
  {
    key: 'switch',
    name: 'Switch',
    group: 'form',
    importPath: '@/components/ui  ·  Switch（应用封装）',
    summary: '「开 / 关」即时生效的布尔设置，这是首选。需要点保存才生效的用 Checkbox；要实体大开关（启停代理这类）才用质感组的 TactileSwitch。',
    variants: ['默认', '开启', '禁用'],
    source: 'src/components/ui/Switch.tsx',
    firstChoice: '带说明',
  },
  {
    key: 'segmented',
    name: 'Segmented',
    group: 'form',
    importPath: '@/components/ui  ·  Segmented',
    summary: '二到四选一的紧凑切换（「文本 / 文件」、工具栏视图切换），这是首选。要弹跳感的是质感组的 SpringSegmented，只在导入弹窗、代理顶栏这类专属场景用。',
    variants: ['默认'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: '按钮型',
  },
  {
    key: 'tabs',
    name: 'Tabs',
    group: 'form',
    importPath: '@/components/ui/shadcn/tabs  ·  Tabs / TabsList / TabsTrigger / TabsContent',
    summary: '在同一块内容区内切换若干视图，切换不离开当前页。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/tabs.tsx',
    firstChoice: '默认',
  },
  {
    key: 'slider',
    name: 'Slider',
    group: 'form',
    importPath: '@/components/ui/shadcn/slider  ·  Slider',
    summary: '连续数值调节（音量、透明度、缩放），带明确范围时使用。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/slider.tsx',
    firstChoice: '单值',
  },
  {
    key: 'date-picker',
    name: 'DatePicker / TimePicker',
    group: 'form',
    importPath: '@/components/ui/DatePicker  ·  DatePicker / TimePicker',
    summary: '选日期或时间的弹出面板。tone 与所在输入框保持一致：表单内 line、筛选条 solid。',
    variants: ['tone: line', 'tone: solid', 'disabled'],
    source: 'src/components/ui/DatePicker.tsx',
    firstChoice: 'DatePicker',
  },

  /* ---------------- 操作 ---------------- */
  {
    key: 'button',
    name: 'Button',
    group: 'action',
    importPath: '@/components/ui  ·  Button / buttonVariants',
    summary: '全站唯一的按钮标准。一屏原则上只有一个主按钮；链式场景可用 buttonVariants 给 <a> 套样子。',
    variants: ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link', 'xs', 'sm', 'lg', 'icon', 'icon-sm'],
    source: 'src/components/ui/shadcn/button.tsx',
    firstChoice: 'default',
  },
  {
    key: 'toggle',
    name: 'Toggle',
    group: 'action',
    importPath: '@/components/ui/shadcn/toggle  ·  Toggle / toggleVariants',
    summary: '工具栏上的单个图标开关。要成组多选时用同目录的 ToggleGroup，不要在这一颗上自己拼选中态。',
    variants: ['default', 'outline', 'size: default', 'size: sm', 'size: lg'],
    source: 'src/components/ui/shadcn/toggle.tsx',
    firstChoice: 'default',
  },
  {
    key: 'toggle-group',
    name: 'ToggleGroup / ToggleGroupItem',
    group: 'action',
    importPath: '@/components/ui/shadcn/toggle-group  ·  ToggleGroup / ToggleGroupItem',
    summary: '成组的图标开关，用于工具栏里可同时选中多项的操作（加粗、对齐）。',
    variants: ['default', 'outline'],
    source: 'src/components/ui/shadcn/toggle-group.tsx',
    firstChoice: '多选',
  },
  {
    key: 'copy-button',
    name: 'CopyButton / CopyButtonPrimary / CopyImageButton',
    group: 'action',
    importPath: '@/components/ui  ·  CopyButton / CopyButtonPrimary / CopyImageButton',
    summary: '带「已复制」回执的复制按钮，不要自己在 onClick 里写 navigator.clipboard。',
    variants: ['CopyButton', 'CopyButtonPrimary', 'CopyImageButton'],
    source: 'src/components/ui/CopyButton.tsx',
    firstChoice: 'CopyButton',
  },
  {
    key: 'button-presets',
    name: 'BTN / buttonClass / iconButtonClass / pillClass',
    group: 'action',
    importPath: '@/components/ui  ·  BTN / BTN_ACTIVE / buttonClass / iconButtonClass / pillClass',
    summary: '工具页内复用按钮外观的类名常量；只在拿不到 Button 组件时（如第三方渲染的节点）使用。',
    variants: ['BTN.primary', 'BTN.secondary', 'BTN.ghost', 'BTN.danger', 'iconButtonClass'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: 'BTN',
  },

  /* ---------------- 浮层 ---------------- */
  {
    key: 'popover',
    name: 'Popover',
    group: 'overlay',
    importPath: '@/components/ui  ·  Popover / PopoverTrigger / PopoverContent',
    summary: '点一下展开的轻量浮层，放筛选、设置面板等不需要抢焦点的内容。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/popover.tsx',
    firstChoice: '默认',
  },
  {
    key: 'tooltip',
    name: 'Tooltip',
    group: 'overlay',
    importPath: '@/components/ui/Tooltip  ·  Tooltip',
    summary: '悬停 / 聚焦后出现的短说明。这是应用封装，不要和 shadcn/tooltip 里的 Radix Tooltip 根组件混用。',
    variants: ['placement: top', 'placement: bottom', 'placement: left', 'placement: right'],
    source: 'src/components/ui/Tooltip.tsx',
    firstChoice: 'top',
  },
  {
    key: 'dropdown-menu',
    name: 'DropdownMenu',
    group: 'overlay',
    importPath: '@/components/ui/shadcn  ·  DropdownMenu / DropdownMenuTrigger / DropdownMenuContent / DropdownMenuItem',
    summary: '点击触发的操作菜单（更多操作、视图切换）。禁止手写绝对定位菜单。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/dropdown-menu.tsx',
    firstChoice: '默认',
  },
  {
    key: 'context-menu',
    name: 'ContextMenu / ContextMenuProvider / useContextMenu',
    group: 'overlay',
    importPath: '@/components/ui/ContextMenu  ·  ContextMenuProvider / useContextMenu',
    summary: '右键菜单的应用封装，文件里没有名为 ContextMenu 的组件。Provider 挂在应用根部，菜单项走 useContextMenu。',
    variants: ['默认'],
    source: 'src/components/ui/ContextMenu.tsx',
    firstChoice: '默认',
  },
  {
    key: 'dialog',
    name: 'Dialog',
    group: 'overlay',
    importPath: '@/components/ui/shadcn  ·  Dialog / DialogContent / DialogHeader / DialogFooter / DialogTitle / DialogDescription',
    summary: '需要用户专注完成一件事的标准弹窗。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/dialog.tsx',
    firstChoice: '默认',
  },
  {
    key: 'alert-dialog',
    name: 'AlertDialog',
    group: 'overlay',
    importPath: '@/components/ui  ·  AlertDialog / AlertDialogContent / AlertDialogAction / AlertDialogCancel',
    summary: '必须让用户明确确认的危险或不可逆操作（删除、覆盖）。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/alert-dialog.tsx',
    firstChoice: '默认',
  },
  {
    key: 'confirm-dialog',
    name: 'ConfirmDialog / confirmAction / ConfirmDialogHost',
    group: 'overlay',
    importPath: '@/components/ui  ·  ConfirmDialog / confirmAction / ConfirmDialogHost',
    summary: '确认框的统一入口。禁止 window.confirm；命令式调用 confirmAction 即可。',
    variants: ['声明式 <ConfirmDialog>', '命令式 confirmAction()'],
    source: 'src/components/ui/ConfirmDialog.tsx',
    firstChoice: 'confirmAction',
  },
  {
    key: 'form-dialog',
    name: 'FormDialog',
    group: 'overlay',
    importPath: '@/components/ui  ·  FormDialog',
    summary: '带表单字段与提交校验的弹窗，替代每个页面手搓的「新建 / 编辑」框。',
    variants: ['默认'],
    source: 'src/components/ui/FormDialog.tsx',
    firstChoice: '默认',
  },
  {
    key: 'app-dialog',
    name: 'AppDialog',
    group: 'overlay',
    importPath: '@/components/ui/AppDialog  ·  AppDialog（具名导出，另有默认导出）',
    summary: '工具页专用的浮层卡片，自带关闭提示与开合守卫；需要精细控制开合时使用。',
    variants: ['默认'],
    source: 'src/components/ui/AppDialog.tsx',
    firstChoice: '默认',
  },

  /* ---------------- 容器与布局 ---------------- */
  {
    key: 'card',
    name: 'Card',
    group: 'layout',
    importPath: '@/components/ui/shadcn/card  ·  Card / CardHeader / CardTitle / CardDescription / CardContent / CardFooter',
    summary: '通用信息卡片（shadcn 原语 + 暖灰 token）。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/card.tsx',
    firstChoice: '默认',
  },
  {
    key: 'tool-card',
    name: 'ToolCard / ToolCardHeader / ToolCardFooter / ToolActionBar',
    group: 'layout',
    importPath: '@/components/ui  ·  ToolCard / ToolCardHeader / ToolCardFooter / ToolActionBar',
    summary: '工具页的标准卡片骨架：输入卡与输出卡并排，头尾带操作栏。',
    variants: ['ToolCard', 'ToolCardHeader', 'ToolCardFooter', 'ToolActionBar'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: '默认',
  },
  {
    key: 'stat-tile',
    name: 'StatTile',
    group: 'layout',
    importPath: '@/components/ui  ·  StatTile',
    summary: '单个数字指标卡片，tone 只表达状态语义而不是装饰。',
    variants: ['neutral', 'emerald', 'rose', 'amber', 'brand'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: '默认',
  },
  {
    key: 'tool-tag',
    name: 'ToolTag',
    group: 'layout',
    importPath: '@/components/ui  ·  ToolTag',
    summary: '行内小标签（分类、地区、引擎），tone 控制语义色。',
    variants: ['slate', 'brand', 'emerald', 'amber'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: 'brand',
  },
  {
    key: 'tool-shell',
    name: 'ToolShell / ToolBadge / ToolShellHeaderSlot',
    group: 'layout',
    importPath: '@/components/ui  ·  ToolShell / ToolBadge / ToolShellHeaderSlot',
    summary: '工具页外壳：40px 紧凑顶栏（状态点 + 图标 + 标题 + 徽章 + actions）加内容区。',
    variants: ['iconTone: brand', 'iconTone: muted', 'ToolBadge brand', 'ToolBadge emerald', 'ToolBadge amber', 'ToolBadge rose'],
    source: 'src/components/ui/ToolShell.tsx',
    firstChoice: '默认',
  },
  {
    key: 'split-pane',
    name: 'SplitPane',
    group: 'layout',
    importPath: '@/components/ui  ·  SplitPane',
    summary: '左右两栏可拖拽的原生分栏，比 Radix 版更轻，工具页内分屏首选。',
    variants: ['默认'],
    source: 'src/components/ui/SplitPane.tsx',
    firstChoice: '默认',
  },
  {
    key: 'resizable',
    name: 'ResizablePanelGroup / ResizablePanel / ResizableHandle',
    group: 'layout',
    importPath: '@/components/ui  ·  ResizablePanelGroup / ResizablePanel / ResizableHandle / ImperativePanelHandle',
    summary: '多栏布局与侧栏骨架；variant 选 line（侧栏边）或 gutter（卡片间距）。',
    variants: ['ResizableHandle line', 'ResizableHandle gutter', 'withHandle'],
    source: 'src/components/ui/shadcn/resizable.tsx',
    firstChoice: '默认',
  },
  {
    key: 'scroll-area',
    name: 'ScrollArea / ScrollBar',
    group: 'layout',
    importPath: '@/components/ui/shadcn/scroll-area  ·  ScrollArea / ScrollBar',
    summary: '自带细滚动条的可滚动容器，浮层与列表里统一用它。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/scroll-area.tsx',
    firstChoice: '默认',
  },
  {
    key: 'separator',
    name: 'Separator',
    group: 'layout',
    importPath: '@/components/ui/shadcn/separator  ·  Separator',
    summary: '内容之间的细分隔线；列表行之间的间距优先用留白而不是横线。',
    variants: ['horizontal', 'vertical'],
    source: 'src/components/ui/shadcn/separator.tsx',
    firstChoice: 'horizontal',
  },
  {
    key: 'collapsible',
    name: 'Collapsible / Accordion',
    group: 'layout',
    importPath: '@/components/ui/shadcn/collapsible  ·  Collapsible（展开收起）；互斥多组用 @/components/ui/shadcn/accordion 的 Accordion',
    summary: '内容的展开收起。单块用 Collapsible；一组互斥展开（设置分组、帮助问答）用 Accordion。',
    variants: ['Collapsible', 'Accordion'],
    firstChoice: 'Collapsible',
    source: 'src/components/ui/shadcn/collapsible.tsx',
  },

  /* ---------------- 反馈 ---------------- */
  {
    key: 'toast',
    name: 'useToast / ToastProvider',
    group: 'feedback',
    importPath: '@/components/ui/Toast  ·  useToast / ToastProvider',
    summary: '操作结果的底部居中灵动岛通知（成功、失败带详情），不要自己写定时消失的提示条。',
    variants: ['default', 'success', 'error', 'warning', 'info'],
    source: 'src/components/ui/Toast.tsx',
    firstChoice: 'showToast',
  },
  {
    key: 'badge',
    name: 'Badge',
    group: 'feedback',
    importPath: '@/components/ui/shadcn/badge  ·  Badge / badgeVariants',
    summary: '状态徽标。结构性标签用 ToolTag，表示状态的短词才用 Badge。',
    variants: ['default', 'secondary', 'destructive', 'outline'],
    source: 'src/components/ui/shadcn/badge.tsx',
    firstChoice: 'default',
  },
  {
    key: 'alert',
    name: 'Alert',
    group: 'feedback',
    importPath: '@/components/ui/shadcn/alert  ·  Alert / AlertTitle / AlertDescription',
    summary: '页面内的常驻提示块（表单错误、风险说明）；会消失的消息用 Toast。',
    variants: ['default', 'destructive'],
    source: 'src/components/ui/shadcn/alert.tsx',
    firstChoice: 'default',
  },
  {
    key: 'tool-notice',
    name: 'ToolNotice',
    group: 'feedback',
    importPath: '@/components/ui  ·  ToolNotice',
    summary: '工具页顶部的提示条（info / warn / error），比 Alert 更紧凑。',
    variants: ['info', 'warn', 'error'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: 'info',
  },
  {
    key: 'tool-empty',
    name: 'ToolEmpty',
    group: 'feedback',
    importPath: '@/components/ui  ·  ToolEmpty',
    summary: '列表或结果区为空的提示块：带图标、标题和一句引导。',
    variants: ['默认'],
    source: 'src/components/ui/ToolKit.tsx',
    firstChoice: '默认',
  },
  {
    key: 'breathing-empty-state',
    name: 'BreathingEmptyState',
    group: 'feedback',
    importPath: '@/components/ui  ·  BreathingEmptyState',
    summary: '整页级空态：带呼吸动效的示意插画加说明，用于首次进入的空白页面。',
    variants: ['默认'],
    source: 'src/components/ui/BreathingEmptyState.tsx',
    firstChoice: '默认',
  },
  {
    key: 'progress',
    name: 'Progress',
    group: 'feedback',
    importPath: '@/components/ui/shadcn/progress  ·  Progress',
    summary: '有明确总进度的任务进度条（下载、导入）。',
    variants: ['默认'],
    source: 'src/components/ui/shadcn/progress.tsx',
    firstChoice: '默认',
  },


  /* ---------------- 数据展示 ---------------- */
  {
    key: 'table',
    name: 'Table',
    group: 'data',
    importPath: '@/components/ui/shadcn  ·  Table / TableHeader / TableBody / TableRow / TableHead / TableCell',
    summary: '静态表格骨架。列多、要排序或虚拟滚动时改用 DataTable。',
    variants: ['默认'],
    source: 'src/components/ui/table.tsx',
    firstChoice: '默认',
  },
  {
    key: 'data-table',
    name: 'DataTable',
    group: 'data',
    importPath: '@/components/ui/shadcn  ·  DataTable',
    summary: '基于 tanstack-table 的通用数据表：排序、列定义、虚拟行。',
    variants: ['默认'],
    source: 'src/components/ui/data-table.tsx',
    firstChoice: '默认',
  },
  {
    key: 'note-card',
    name: 'NoteCard',
    group: 'data',
    importPath: '@/components/ui  ·  NoteCard',
    summary: '一处信息摘要卡片（笔记、订阅、公告），variant 用语义色而不是任意配色。',
    variants: ['brand', 'neutral', 'warning', 'danger', 'success'],
    source: 'src/components/ui/NoteCard.tsx',
    firstChoice: 'brand',
  },
  {
    key: 'tool-history-overlay',
    name: 'ToolHistoryOverlay',
    group: 'data',
    importPath: '@/components/ui  ·  ToolHistoryOverlay',
    summary: '工具页的「最近记录」侧滑浮层：列表、搜索、单条删除、清空。',
    variants: ['默认'],
    source: 'src/components/ui/ToolHistoryOverlay.tsx',
    firstChoice: '默认',
  },
  {
    key: 'count-up',
    name: 'CountUp',
    group: 'data',
    importPath: '@/components/ui  ·  CountUp',
    summary: '数字从旧值滚动到新值，用于摘要指标的变化动画。',
    variants: ['默认'],
    source: 'src/components/ui/CountUp.tsx',
    firstChoice: '默认',
  },
  {
    key: 'virtual-list',
    name: 'VirtualList',
    group: 'data',
    importPath: '@/components/ui  ·  VirtualList',
    summary: '固定行高的长列表只渲染可视窗口，几十到几百行不卡；外层容器限高，行内容必须 truncate。',
    variants: ['默认'],
    source: 'src/components/ui/VirtualList.tsx',
    firstChoice: '默认',
  },

  /* ---------------- 质感控件：从代理页 / 工具页收编的公共件 ---------------- */
  {
    key: 'status-shimmer-pill',
    name: 'StatusShimmerPill',
    group: 'tactile',
    importPath: '@/components/ui  ·  StatusShimmerPill',
    summary: '代理页左上角那颗开关代理用的状态胶囊：锥形流光描边 + 滚翻文案。任何「开关 / 运行状态」控件都用它，不要自拼。',
    variants: ['静态', '可点击', 'busy 流光', 'disabled'],
    source: 'src/components/ui/StatusShimmerPill.tsx',
    firstChoice: '可点击',
  },
  {
    key: 'tactile-switch',
    name: 'TactileSwitch',
    group: 'tactile',
    importPath: '@/components/ui  ·  TactileSwitch',
    summary: '凹陷底座 + 可拉长旋钮的实体开关，用于「开 / 关某个大功能」。普通表单项仍用 Switch。',
    variants: ['off', 'on', 'disabled'],
    source: 'src/components/ui/TactileSwitch.tsx',
    firstChoice: 'on',
  },
  {
    key: 'spring-segmented',
    name: 'SpringSegmented',
    group: 'tactile',
    importPath: '@/components/ui  ·  SpringSegmented',
    summary: '带弹簧滑块的胶囊分段器，切换有弹感。导入弹窗顶部、代理顶栏的开关型 tab 用它；只是普通分段用 Segmented。',
    variants: ['2 项', '带图标'],
    source: 'src/components/ui/SpringSegmented.tsx',
    firstChoice: '2 项',
  },
  {
    key: 'toolbar-search',
    name: 'ToolbarSearch',
    group: 'tactile',
    importPath: '@/components/ui  ·  ToolbarSearch',
    summary: '工具页 / 工作区顶部统一的搜索条：边框外壳 + 前缀图标 + 右侧额外控件。',
    variants: ['默认', '带 extra'],
    source: 'src/components/ui/ToolbarSearch.tsx',
    firstChoice: '默认',
  },
  {
    key: 'paste-field',
    name: 'PasteField',
    group: 'tactile',
    importPath: '@/components/ui  ·  PasteField',
    summary: '右端内置「粘贴」钮的输入框 / 文本域，用于 Token、分享链接、配置片段这类粘贴高频的输入。普通输入仍用 Input，不要因为它好看就到处用。',
    variants: ['单行', '多行', 'disabled'],
    source: 'src/components/ui/PasteField.tsx',
    firstChoice: '单行',
  },
  {
    key: 'policy-group-card',
    name: 'PolicyGroupCard / PolicyGroupBadge',
    group: 'tactile',
    importPath: '@/components/ui  ·  PolicyGroupCard / PolicyGroupBadge',
    summary: '「从一组里选一个」的摘要小卡：组名 + 类型徽章 + 当前选项 + 延迟胶囊，悬停上浮、选中描边。',
    variants: ['默认', '选中', '带国旗', '带图标'],
    source: 'src/components/ui/PolicyGroupCard.tsx',
    firstChoice: '选中',
  },
  {
    key: 'policy-node-card',
    name: 'PolicyNodeCard',
    group: 'tactile',
    importPath: '@/components/ui  ·  PolicyNodeCard',
    summary: '组内单个节点卡：地区徽章 + 协议 + 地址 + 延迟胶囊 + 测速按钮，支持选中态。',
    variants: ['默认', '选中', '测速中'],
    source: 'src/components/ui/PolicyNodeCard.tsx',
    firstChoice: '选中',
  },
  {
    key: 'latency-chip',
    name: 'LatencyChip / latencyClass / latencyText',
    group: 'tactile',
    importPath: '@/components/ui  ·  LatencyChip',
    summary: '三档语义色的延迟胶囊 + 滚翻数字，未测 / 测试中 / 超时都收在这一颗里。',
    variants: ['fast', 'mid', 'slow', 'idle', 'testing'],
    source: 'src/components/ui/LatencyChip.tsx',
    firstChoice: 'fast',
  },
  {
    key: 'rolling-value',
    name: 'RollingValue / NumericRoll',
    group: 'tactile',
    importPath: '@/components/ui  ·  RollingValue / NumericRoll',
    summary: '数字或文案变化时的滚翻切换（里程表手感），用按钮触发一次变化就能看到。',
    variants: ['文案', '数字'],
    source: 'src/components/ui/RollingValue.tsx',
    firstChoice: '数字',
  },
  {
    key: 'drag-drop-overlay',
    name: 'DragDropOverlay',
    group: 'tactile',
    importPath: '@/components/ui  ·  DragDropOverlay',
    summary: '全窗口拖拽遮罩：锁定蓄力环 → 吸收中 → 成功 / 失败。局域网互传页用的就是它。',
    variants: ['armed', 'sending', 'done', 'failed'],
    source: 'src/components/ui/DragDropOverlay.tsx',
    firstChoice: 'armed',
  },
  {
    key: 'tag-label',
    name: 'TagLabel / CountryFlag / RegionBadge / REGION_LABEL / stripEmoji',
    group: 'tactile',
    importPath: '@/components/ui  ·  TagLabel / CountryFlag / RegionBadge / stripEmoji / REGION_LABEL',
    summary: '把配置里的 tag / 节点名画成人能读的样子：摘 emoji、旗子换地区徽章、补中文地区名。',
    variants: ['TagLabel', 'CountryFlag', 'RegionBadge', 'stripEmoji'],
    source: 'src/components/ui/TagLabel.tsx',
    firstChoice: 'RegionBadge',
  },
]


/* ------------------------------------------------------------------ */
/* 禁用写法：校验脚本按此扫源码                                        */
/* ------------------------------------------------------------------ */

/*
 * pattern 是字符串字面量而不是正则：校验脚本自己决定匹配方式（子串或正则），
 * 这里只负责说清「什么不能写」和「应该换成什么」。文案直接写给 AI 看 ——
 * 它是最可能先去读 registry 的读者。
 */
export const DS_BANNED: { pattern: string; instead: string }[] = [
  { pattern: '<select', instead: '使用 @/components/ui 的 Select' },
  { pattern: 'window.confirm', instead: '使用 @/components/ui 的 confirmAction() / <ConfirmDialog>' },
  { pattern: 'window.alert', instead: '使用 @/components/ui 的 useToast()' },
  { pattern: 'slate-', instead: '使用暖灰令牌：bg-wash / border-line / text-ink-muted' },
  { pattern: 'zinc-', instead: '使用暖灰令牌：bg-wash / border-line / text-ink-muted' },
  { pattern: 'sky-', instead: '使用 cobalt / cobalt-wash 表达强调' },
  { pattern: 'gray-', instead: '使用暖灰令牌：bg-wash / border-line / text-ink-muted' },
  { pattern: 'blue-', instead: '使用 cobalt / cobalt-wash 表达强调' },
  { pattern: '#2563EB', instead: '使用 cobalt 令牌' },
  { pattern: '#0b4757', instead: '使用 cobalt / cobalt-deep 令牌' },
  { pattern: 'tool-button-', instead: '使用 @/components/ui 的 Button 或 BTN 常量' },
  { pattern: 'tool-input', instead: '使用 @/components/ui 的 Input / Textarea' },
  { pattern: 'tool-textarea', instead: '使用 @/components/ui 的 Textarea' },
  { pattern: 'tool-label', instead: '使用 @/components/ui/shadcn 的 Label' },
  { pattern: 'tool-chip', instead: '使用 @/components/ui 的 ToolTag' },
]

/** 按 key 查条目；未知 key 返回 undefined，供展示页做兜底不是组件条目的判断 */
export function getDsComponent(key: string): DsComponent | undefined {
  return DS_COMPONENTS.find((item) => item.key === key)
}
