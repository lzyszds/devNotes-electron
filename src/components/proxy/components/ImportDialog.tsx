/*
 * 导入弹窗：双层同心托盘（26px 外托盘 / 19px 内白卡 / 12px 输入区） + 行内属性胶囊。
 *
 * 彻底去表单化：
 * - 顶部标题与模式分段切换（订阅链接 / 配置文本）同排；
 * - 主输入区自带「粘贴」微按钮；
 * - 名称、格式、定时更新收进一排行内属性胶囊（.prop-pill），点击即改，不再堆叠传统表单行；
 * - 外层托盘底部左侧提示状态、右侧放置取消与主动作按钮。
 */
import { useMemo, useRef, useState } from 'react'
import { Clock, Code2, Loader2, Plus, RefreshCw, Tag } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  PasteField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SpringSegmented,
} from '@/components/ui'
import { cn } from '@/lib/utils'
import type { SubscriptionFormat } from '../proxyTypes'

const FORMAT_OPTIONS: Array<{ value: SubscriptionFormat; label: string }> = [
  { value: 'auto', label: '自动识别' },
  { value: 'clash', label: 'Clash YAML' },
  { value: 'surge', label: 'Surge' },
  { value: 'base64', label: 'Base64' },
  { value: 'singbox', label: 'sing-box' },
]

export interface ImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy?: boolean
  onAddSubscription: (input: { url: string; name: string; format: SubscriptionFormat; autoUpdateHours: number }) => Promise<boolean>
  onAddNodes: (links: string) => Promise<boolean>
}

function detectManualPreview(raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  if (/^\s*(proxies|proxy-groups)\s*:/m.test(text)) return '已识别为 Clash YAML 配置'
  if (/^\s*\{[\s\S]*"outbounds"\s*:/m.test(text)) return '已识别为 sing-box JSON 配置'
  if (/^\s*\[Proxy\]/m.test(text)) return '已识别为 Surge 配置'
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => /^[a-z0-9+.-]+:\/\//i.test(l))
  if (lines.length > 0) return `已识别 ${lines.length} 条节点链接`
  if (/^[A-Za-z0-9+/=\s]{40,}$/.test(text)) return '已识别为 Base64 编码内容'
  return '将尝试自动解析内容'
}

export default function ImportDialog({
  open,
  onOpenChange,
  busy = false,
  onAddSubscription,
  onAddNodes,
}: ImportDialogProps) {
  const [tab, setTab] = useState<'sub' | 'manual'>('sub')
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [format, setFormat] = useState<SubscriptionFormat>('auto')
  const [formatOpen, setFormatOpen] = useState(false)
  const [autoUpdateHours, setAutoUpdateHours] = useState(12)
  const [links, setLinks] = useState('')
  const urlRef = useRef<HTMLInputElement>(null)
  const linksRef = useRef<HTMLTextAreaElement>(null)

  const manualHint = useMemo(() => detectManualPreview(links), [links])
  const formatLabel = FORMAT_OPTIONS.find((item) => item.value === format)?.label ?? '自动识别'

  const submitSubscription = async () => {
    if (!url.trim()) return
    const ok = await onAddSubscription({ url: url.trim(), name: name.trim(), format, autoUpdateHours })
    if (ok) {
      setUrl('')
      setName('')
      setFormat('auto')
      setAutoUpdateHours(12)
      onOpenChange(false)
    }
  }

  const submitLinks = async () => {
    if (!links.trim()) return
    const ok = await onAddNodes(links)
    if (ok) {
      setLinks('')
      onOpenChange(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        className="tray-outer gap-0"
        style={{ maxWidth: 492, width: 'calc(100vw - 2rem)' }}
        onOpenAutoFocus={(event) => {
          const target = tab === 'sub' ? urlRef.current : linksRef.current
          if (!target) return
          event.preventDefault()
          target.focus()
        }}
      >
        {/* 内层精装白卡（19px 同心圆角） */}
        <div className="tray-inner flex flex-col gap-4">
          {/* 标题 + 紧凑分段器 */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <AlertDialogTitle className="text-[14.5px] font-bold tracking-tight text-ink">
                导入订阅与节点
              </AlertDialogTitle>
              <AlertDialogDescription className="mt-0.5 text-[11px] text-ink-muted">
                支持订阅链接定时更新或直接解析文本
              </AlertDialogDescription>
            </div>
            <SpringSegmented
              className="shrink-0"
              ariaLabel="导入模式"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'sub', label: '订阅链接' },
                { value: 'manual', label: '配置文本' },
              ]}
            />
          </div>

          {tab === 'sub' ? (
            <>
              {/* 主输入区（12px 同心圆角，内置粘贴钮） */}
              <PasteField
                inputRef={urlRef}
                value={url}
                onChange={setUrl}
                ariaLabel="订阅链接"
                placeholder="https://example.com/subscribe?token=..."
                onSubmit={() => {
                  if (url.trim() && !busy) void submitSubscription()
                }}
              />

              {/* 行内属性胶囊：彻底去表单化 */}
              <div className="flex flex-wrap items-center gap-2">
                <label className={cn('prop-pill', name.trim() && 'is-set')}>
                  <Tag size={12} className="shrink-0" />
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="名称：自动识别"
                    className={cn(
                      'w-28 bg-transparent text-[11.5px] font-semibold outline-none',
                      name.trim() ? 'text-current placeholder:text-current/60' : 'text-ink placeholder:text-ink-muted',
                    )}
                  />
                </label>

                <Popover open={formatOpen} onOpenChange={setFormatOpen}>
                  <PopoverTrigger asChild>
                    <button type="button" className={cn('prop-pill', format !== 'auto' && 'is-set')}>
                      <Code2 size={12} className="shrink-0" />
                      <span>格式：{formatLabel}</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" sideOffset={6} className="w-40 rounded-xl border-line bg-sheet p-1 shadow-lg">
                    {FORMAT_OPTIONS.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          setFormat(item.value)
                          setFormatOpen(false)
                        }}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors',
                          format === item.value ? 'bg-wash font-semibold text-ink' : 'text-ink-muted hover:bg-wash/60 hover:text-ink',
                        )}
                      >
                        <span>{item.label}</span>
                        {format === item.value && <span className="h-1.5 w-1.5 rounded-full bg-ink" />}
                      </button>
                    ))}
                  </PopoverContent>
                </Popover>

                <button
                  type="button"
                  onClick={() => setAutoUpdateHours((h) => (h > 0 ? 0 : 12))}
                  className={cn('prop-pill', autoUpdateHours > 0 && 'is-set')}
                >
                  <Clock size={12} className="shrink-0" />
                  <span>{autoUpdateHours > 0 ? '定时更新：开' : '定时更新：关'}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <PasteField
                multiline
                textareaRef={linksRef}
                value={links}
                onChange={setLinks}
                ariaLabel="配置文本"
                placeholder={'粘贴 ss://、vless://、trojan:// 链接或 Clash / Surge / sing-box 配置片段…'}
              />
            </div>
          )}
        </div>

        {/* 外层托盘底部动作条 */}
        <div className="tray-footer justify-between pt-2.5">
          <span className="truncate pl-1 text-[11px] text-ink-muted">
            {tab === 'sub'
              ? '粘贴后自动识别机场名称与协议格式'
              : manualHint ?? '支持分享链接及 Clash / Surge / sing-box'}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <AlertDialogCancel
              onClick={() => onOpenChange(false)}
              className="mt-0 h-8 rounded-xl border-line bg-white/80 px-3.5 text-[12px] font-semibold text-ink-muted hover:bg-white hover:text-ink dark:bg-white/10 dark:hover:bg-white/15"
            >
              取消
            </AlertDialogCancel>
            {tab === 'sub' ? (
              <Button
                size="sm"
                className="h-8 rounded-xl !bg-[#1C1C1C] px-4 text-[12px] font-semibold !text-white hover:!bg-[#1C1C1C]/90 disabled:opacity-35 dark:!bg-white dark:!text-[#1C1C1C]"
                onClick={() => void submitSubscription()}
                disabled={busy || !url.trim()}
              >
                {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={12.5} />}
                <span>{busy ? '正在拉取…' : '添加并拉取'}</span>
              </Button>
            ) : (
              <Button
                size="sm"
                className="h-8 rounded-xl !bg-[#1C1C1C] px-4 text-[12px] font-semibold !text-white hover:!bg-[#1C1C1C]/90 disabled:opacity-35 dark:!bg-white dark:!text-[#1C1C1C]"
                onClick={() => void submitLinks()}
                disabled={busy || !links.trim()}
              >
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                <span>{busy ? '正在导入…' : '导入节点'}</span>
              </Button>
            )}
          </div>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
