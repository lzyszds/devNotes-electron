"use client";

import * as React from 'react'
import * as Popover from '@radix-ui/react-popover'
import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowUp, Check, ChevronDown, Plus, Square, X, ChartNoAxesColumn } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Attachment { id: string; file: File; url: string; name: string }

export interface PromptInputProps {
  onSubmit?: (value: string, meta: { model: string; effort: string; attachments: File[] }) => void | Promise<void>
  placeholder?: string
  className?: string
  models?: string[]
  efforts?: string[]
  defaultValue?: string
  value?: string
  onChange?: (value: string) => void
  maxAttachments?: number
  /** 真实会话复用上层草稿与渠道配置，避免组件内生成第二份附件状态。 */
  modelControl?: React.ReactNode
  attachmentControls?: React.ReactNode
  hasAttachments?: boolean
  onPasteImages?: (files: File[]) => void
  busy?: boolean
  onStop?: () => void
  textareaRef?: React.RefObject<HTMLTextAreaElement>
}

const DEFAULT_MODELS = ['GPT 5.5', 'Opus 4.8', 'Gemini 3.5 Flash', 'Composer 2.5', 'GLM 5.2']

export const PromptInput = React.forwardRef<HTMLDivElement, PromptInputProps>(function PromptInput({
  onSubmit, placeholder = 'Ask anything', className, models = DEFAULT_MODELS,
  efforts = ['Low', 'Medium', 'Max Effort'], defaultValue = '', value: controlledValue,
  onChange, maxAttachments = 6, modelControl, attachmentControls, hasAttachments = false,
  onPasteImages, busy = false, onStop, textareaRef: externalTextareaRef,
}, ref) {
  const [localValue, setLocalValue] = React.useState(defaultValue)
  const [expanded, setExpanded] = React.useState(false)
  const [selectedModel, setSelectedModel] = React.useState(models[0] || '')
  const [effortIndex, setEffortIndex] = React.useState(1)
  const [modelOpen, setModelOpen] = React.useState(false)
  const [attachments, setAttachments] = React.useState<Attachment[]>([])
  const [activeAttachment, setActiveAttachment] = React.useState<Attachment | null>(null)
  const [error, setError] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const reduced = useReducedMotion()
  const value = controlledValue ?? localValue
  const hasFiles = hasAttachments || attachments.length > 0
  const isExpanded = expanded || !!value || hasFiles || busy
  const locked = busy || submitting
  const updateValue = (next: string) => {
    if (controlledValue === undefined) setLocalValue(next)
    onChange?.(next)
  }

  React.useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.max(68, Math.min(el.scrollHeight, 160))}px`
  }, [value, isExpanded])

  const addFiles = async (files: File[]) => {
    if (locked) return
    setError('')
    const supported = files.filter((file) => ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) && file.size <= 5 * 1024 * 1024)
    if (supported.length !== files.length) setError('请选择不超过 5 MB 的 JPEG、PNG、WebP 或 GIF 图片')
    try {
      // data URL 不依赖可撤销的对象 URL，附件增删不会意外使其他缩略图失效。
      const loaded = await Promise.all(supported.slice(0, maxAttachments).map((file) => new Promise<Attachment>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve({ id: crypto.randomUUID(), file, url: String(reader.result), name: file.name })
        reader.onerror = () => reject(new Error('图片读取失败'))
        reader.readAsDataURL(file)
      })))
      setAttachments((current) => [...current, ...loaded].slice(0, maxAttachments))
      setExpanded(true)
    } catch { setError('图片读取失败，请重试') }
  }

  const submit = async () => {
    if (locked || (!value.trim() && !hasFiles) || !onSubmit) return
    setSubmitting(true)
    setError('')
    try {
      await onSubmit(value, { model: selectedModel, effort: efforts[effortIndex % efforts.length] || '', attachments: attachments.map((item) => item.file) })
      // 受控模式由会话层决定何时清空，配置错误时仍可保留草稿。
      if (controlledValue === undefined) { setLocalValue(''); setAttachments([]); setExpanded(false) }
    } catch { setError('发送失败，草稿已保留，请重试') }
    finally { setSubmitting(false) }
  }

  return (
    <motion.div ref={ref} animate={{ maxWidth: isExpanded ? 480 : 320 }} transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 25 }}
      className={cn('prompt-input relative flex w-full flex-col text-foreground', className)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node) && !value && !hasFiles && !modelOpen) setExpanded(false) }}>
      <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={(event) => { void addFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
      <AnimatePresence initial={false}>
        {attachments.length > 0 && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 68, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : 0.2 }} className="mx-5 flex gap-2 overflow-x-auto rounded-t-2xl border border-b-0 border-border bg-muted p-2">
          {attachments.map((item) => <div key={item.id} className="relative size-12 shrink-0">
            <button type="button" onClick={() => setActiveAttachment(item)} aria-label={`预览 ${item.name}`} className="size-full overflow-hidden rounded-xl border border-border focus-visible:ring-2 focus-visible:ring-ring"><motion.img layoutId={`prompt-${item.id}`} src={item.url} alt={item.name} className="size-full object-cover" /></button>
            <button type="button" disabled={locked} onClick={() => setAttachments((current) => current.filter((image) => image.id !== item.id))} aria-label={`移除 ${item.name}`} className="absolute -right-1 -top-1 rounded-full bg-background p-1 shadow-sm"><X size={10} /></button>
          </div>)}
        </motion.div>}
      </AnimatePresence>
      <motion.div layout transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 28 }} className="relative z-10 rounded-[24px] border border-border bg-card shadow-sm focus-within:border-ring/40 focus-within:ring-1 focus-within:ring-ring/20">
        {isExpanded ? <textarea ref={(node) => { textareaRef.current = node; if (externalTextareaRef) (externalTextareaRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = node }}
          value={value} onChange={(event) => updateValue(event.target.value)} aria-label="消息内容" placeholder={placeholder} rows={2}
          onPaste={(event) => { const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/')); if (files.length) { event.preventDefault(); if (onPasteImages) onPasteImages(files); else void addFiles(files) } }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void submit() } }}
          className="block max-h-40 min-h-[68px] w-full resize-none rounded-t-[24px] bg-transparent px-4 py-3 text-sm leading-[22px] outline-none placeholder:text-muted-foreground" />
          : <button type="button" onClick={() => { setExpanded(true); requestAnimationFrame(() => textareaRef.current?.focus()) }} className="h-12 w-full rounded-[24px] px-4 pr-12 text-left text-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring">{placeholder}</button>}
        {isExpanded && <div className="flex min-h-11 items-center gap-1 px-3 pb-2 pr-12">
          {modelControl ?? <Popover.Root open={modelOpen} onOpenChange={setModelOpen}><Popover.Trigger asChild><button type="button" className="flex min-w-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-accent" aria-label="选择模型"><span className="truncate">{selectedModel || '选择模型'}</span><ChevronDown size={12} /></button></Popover.Trigger><Popover.Portal><Popover.Content side="top" align="start" sideOffset={12} className="z-[100] max-h-72 w-52 overflow-y-auto rounded-2xl border border-border bg-card p-1 shadow-xl">
            {models.map((model) => <button type="button" key={model} onClick={() => { setSelectedModel(model); setModelOpen(false) }} className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs hover:bg-accent focus-visible:bg-accent">{model}{selectedModel === model && <Check size={13} />}</button>)}
          </Popover.Content></Popover.Portal></Popover.Root>}
          {efforts.length > 0 && <button type="button" aria-label="切换思考强度" onClick={() => setEffortIndex((index) => (index + 1) % efforts.length)} className="flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs text-muted-foreground hover:bg-accent"><ChartNoAxesColumn size={14} /><span>{efforts[effortIndex % efforts.length]}</span></button>}
          {attachmentControls ?? <button type="button" disabled={locked || attachments.length >= maxAttachments} aria-label="添加图片" onClick={() => fileInputRef.current?.click()} className="ml-auto rounded-full p-1.5 text-muted-foreground hover:bg-accent disabled:opacity-40"><Plus size={15} /></button>}
        </div>}
        <button type="button" disabled={!busy && (submitting || (!value.trim() && !hasFiles))} onClick={() => busy ? onStop?.() : void submit()} aria-label={busy ? '停止生成' : '发送消息'} className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30">{busy ? <Square size={13} fill="currentColor" /> : <ArrowUp size={15} />}</button>
      </motion.div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      <Dialog.Root open={!!activeAttachment} onOpenChange={(open) => { if (!open) setActiveAttachment(null) }}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-[110] bg-black/50 backdrop-blur-md" /><Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[111] w-[min(86vw,560px)] -translate-x-1/2 -translate-y-1/2 outline-none"><Dialog.Title className="sr-only">{activeAttachment?.name || '图片预览'}</Dialog.Title>{activeAttachment && <motion.img layoutId={reduced ? undefined : `prompt-${activeAttachment.id}`} src={activeAttachment.url} alt={activeAttachment.name} className="max-h-[78vh] w-full rounded-2xl object-contain shadow-2xl" />}<Dialog.Close aria-label="关闭图片预览" className="absolute -top-11 right-0 rounded-full bg-card p-2 text-foreground"><X size={18} /></Dialog.Close></Dialog.Content></Dialog.Portal></Dialog.Root>
    </motion.div>
  )
})

PromptInput.displayName = 'PromptInput'
