export { default as Select } from './Select'
export type { SelectOption, SelectProps } from './Select'
export { default as CodeEditor } from './CodeEditor'
export { default as Switch } from './Switch'
export type { SwitchProps } from './Switch'
export { default as Checkbox, Checkbox as CheckboxPrimitiveComponent } from './Checkbox'
export type { CheckboxProps } from './Checkbox'
export { default as NoteCard } from './NoteCard'
export type { NoteCardProps, NoteVariant } from './NoteCard'
export { default as ToolShell, ToolBadge, ToolShellHeaderSlot } from './ToolShell'
export type { ToolShellProps, ToolBadgeProps, ToolBadgeTone } from './ToolShell'
export {
  ToolCard,
  ToolCardHeader,
  ToolCardFooter,
  ToolActionBar,
  ToolEmpty,
  ToolNotice,
  ToolTag,
  Segmented,
  StatTile,
  BTN,
  BTN_ACTIVE,
  CARD,
  CARD_BODY,
  BODY_TEXTAREA,
  BODY_OUTPUT,
  META,
  META_MONO,
  SECTION_LABEL,
  buttonClass,
  iconButtonClass,
  pillClass,
} from './ToolKit'
export type { ButtonVariant, IconTone, NoticeTone, SegmentOption, TagTone } from './ToolKit'
export { default as ToolHistoryOverlay } from './ToolHistoryOverlay'
export type { ToolHistoryOverlayProps } from './ToolHistoryOverlay'
export { default as CopyButton, CopyButtonPrimary, CopyImageButton } from './CopyButton'
export type { CopyButtonProps, CopyButtonPrimaryProps, CopyImageButtonProps } from './CopyButton'
export { PreviewButton, PreviewModal } from './PreviewModal'
export type { PreviewModalState } from './PreviewModal'
export { default as CountUp } from './CountUp'
export type { CountUpProps } from './CountUp'
export { default as VirtualList } from './VirtualList'
export type { VirtualListProps } from './VirtualList'
export { default as SplitPane } from './SplitPane'
export type { SplitPaneProps } from './SplitPane'
export { Button, buttonVariants } from './shadcn/button'
export type { ButtonProps } from './shadcn/button'
export { Input } from './shadcn/input'
export { Textarea } from './shadcn/textarea'
/*
 * 下面这些原语组件整个拿桶里的入口，不再从 shadcn/* 深层引用：
 * 换一套原语实现时只改桶文件，消费方一行不动。
 */
export { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
export { Tabs, TabsContent, TabsList, TabsTrigger } from './shadcn/tabs'
export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
} from './shadcn/popover'
export {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from './shadcn/resizable'
export type {
  ResizableHandleProps,
  ImperativePanelHandle,
  ImperativePanelGroupHandle,
} from './shadcn/resizable'
export {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from './shadcn/alert-dialog'
export {
  ConfirmDialog,
  ConfirmDialogHost,
  confirmAction,
} from './ConfirmDialog'
export type {
  ConfirmDialogProps,
  ConfirmActionOptions,
} from './ConfirmDialog'
export { FormDialog } from './FormDialog'
export type { FormDialogProps } from './FormDialog'
export { handleTextareaKeyDown } from '../../utils/textareaIndent'
export type { TextareaIndentOptions } from '../../utils/textareaIndent'
export { LiquidDropzone } from './LiquidDropzone'
export type { LiquidDropzoneProps, DropzoneState } from './LiquidDropzone'
export { BreathingEmptyState } from './BreathingEmptyState'
export type { BreathingEmptyStateProps } from './BreathingEmptyState'

/* 从代理页 / 工具页收编的公共件（2026-12）：页面用的就是这一份，展示页摆的也是这一份 */
export { default as StatusShimmerPill } from './StatusShimmerPill'
export type { StatusShimmerPillProps } from './StatusShimmerPill'
export { default as RollingValue, NumericRoll } from './RollingValue'
export type { RollingValueProps, NumericRollProps } from './RollingValue'
export { default as LatencyChip, latencyClass, latencyColorOf, latencyText, latencyTone } from './LatencyChip'
export type { LatencyChipProps, LatencyState } from './LatencyChip'
export { default as TactileSwitch } from './TactileSwitch'
export type { TactileSwitchProps } from './TactileSwitch'
export { default as SpringSegmented } from './SpringSegmented'
export type { SpringSegmentedProps, SpringSegmentOption } from './SpringSegmented'
export { default as ToolbarSearch } from './ToolbarSearch'
export type { ToolbarSearchProps } from './ToolbarSearch'
export { default as PasteField } from './PasteField'
export type { PasteFieldProps } from './PasteField'
export { default as DragDropOverlay } from './DragDropOverlay'
export type { DragDropOverlayProps, DragDropPhase } from './DragDropOverlay'
export { default as PolicyGroupCard, PolicyGroupBadge } from './PolicyGroupCard'
export type { PolicyGroupCardProps } from './PolicyGroupCard'
export { default as PolicyNodeCard } from './PolicyNodeCard'
export type { PolicyNodeCardProps } from './PolicyNodeCard'
export * from './TagLabel'
