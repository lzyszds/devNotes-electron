import { platform } from '../../platform'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import QRCode from 'qrcode'
import {
  AlignLeft,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  File as FileIcon,
  FileWarning,
  FolderOpen,
  RefreshCw,
  Send,
  Trash2,
  UploadCloud,
  Wifi,
} from 'lucide-react'
import {
  CopyButton,
  META,
  Segmented,
  Switch,
  ToolBadge,
  ToolCard,
  ToolCardFooter,
  ToolCardHeader,
  ToolEmpty,
  ToolNotice,
  ToolShell,
  ToolTag,
  buttonClass,
  iconButtonClass,
  type SegmentOption,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'

type Side = 'inbox' | 'outbox'

/** 危险操作要点两次：第一次点击变成「确定」，几秒内不再点就撤回 */
function ArmedButton({
  label,
  confirmLabel,
  onConfirm,
  children,
  className,
  armedClassName = 'bg-rose-500 text-white hover:bg-rose-600',
}: {
  label: string
  confirmLabel: string
  onConfirm: () => void
  children: ReactNode
  className: string
  armedClassName?: string
}) {
  const [armed, setArmed] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])

  const click = () => {
    if (!armed) {
      setArmed(true)
      timer.current = window.setTimeout(() => setArmed(false), 2500)
      return
    }
    if (timer.current !== null) window.clearTimeout(timer.current)
    setArmed(false)
    onConfirm()
  }

  return (
    <button
      type="button"
      onClick={click}
      aria-label={armed ? confirmLabel : label}
      className={`${className} ${armed ? armedClassName : ''}`}
    >
      {armed ? <Check size={13} strokeWidth={2.5} /> : children}
      {armed && <span>{confirmLabel}</span>}
    </button>
  )
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

function formatTime(ts: number) {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function getShortExt(name: string) {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  const ext = name.slice(dot + 1).toUpperCase()
  return ext.length <= 4 ? ext : ''
}

function EntryThumb({
  kind,
  name,
  mime,
  thumb,
}: {
  kind: 'file' | 'text'
  name?: string
  mime?: string
  thumb?: string | null
}) {
  const isImage = kind === 'file' && Boolean(mime?.startsWith('image/'))
  const ext = kind === 'file' && name ? getShortExt(name) : ''

  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#E6E6E3] bg-[#F3F3F1]">
      {isImage && thumb ? (
        <img src={thumb} alt="" className="block h-full w-full object-cover" draggable={false} />
      ) : kind === 'text' ? (
        <AlignLeft size={15} className="text-[#787774]" />
      ) : ext ? (
        <span className="font-mono text-[10px] font-bold tracking-tight text-[#787774]">{ext}</span>
      ) : (
        <FileIcon size={15} className="text-[#787774]" />
      )}
    </div>
  )
}

function InboxRow({
  entry,
  thumb,
  fresh,
  onCopy,
  onReveal,
  onDelete,
}: {
  entry: LanInboxEntry
  thumb: string | null | undefined
  fresh: boolean
  onCopy: () => Promise<boolean>
  onReveal: () => void
  onDelete: () => void
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  useEffect(() => () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current) }, [])

  const handleCopy = async () => {
    const ok = await onCopy()
    if (!ok) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    setCopied(true)
    timerRef.current = window.setTimeout(() => setCopied(false), 1300)
  }

  return (
    <li
      className={`group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#FBFBFA] ${
        fresh ? 'fe-rise bg-[#F3F3F1]/80' : 'bg-white'
      }`}
    >
      <EntryThumb
        kind={entry.kind}
        name={entry.kind === 'file' ? entry.name : undefined}
        mime={entry.kind === 'file' ? entry.mime : undefined}
        thumb={thumb}
      />

      <div className="min-w-0 flex-1">
        {entry.kind === 'file' ? (
          <>
            <p className="truncate text-[12.5px] font-semibold text-[#191918]">{entry.name}</p>
            <p className={`${META} mt-0.5 font-mono tabular-nums`}>
              {formatSize(entry.size)} · {formatTime(entry.receivedAt)}
            </p>
          </>
        ) : (
          <>
            <p className="line-clamp-2 break-words text-[12.5px] leading-snug text-[#191918]">
              {entry.text}
            </p>
            <p className={`${META} mt-0.5 font-mono tabular-nums`}>
              {entry.text.length} 字 · {formatTime(entry.receivedAt)}
            </p>
          </>
        )}
      </div>

      {/* 固定把「复制 / 删除」放在最右两列，确保文件行与文字行的操作按钮纵向对齐 */}
      <div className="flex shrink-0 items-center gap-1">
        {entry.kind === 'file' && (
          <Tooltip content="在文件夹中显示">
            <button type="button" onClick={onReveal} className={iconButtonClass('neutral')}>
              <FolderOpen size={14} />
            </button>
          </Tooltip>
        )}
        <Tooltip content={copied ? '已复制' : entry.kind === 'text' ? '复制文字' : '复制到剪贴板'}>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className={iconButtonClass(copied ? 'emerald' : 'brand')}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </Tooltip>
        <ArmedButton
          label="删除"
          confirmLabel="确定"
          onConfirm={onDelete}
          className="inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1 rounded-lg text-[11px] font-semibold text-[#787774] transition-colors hover:bg-rose-50 hover:text-rose-600"
          armedClassName="bg-rose-500 px-2 text-white hover:bg-rose-600"
        >
          <Trash2 size={14} />
        </ArmedButton>
      </div>
    </li>
  )
}

export default function LanTransferTool() {
  const api = platform.native
  const available = !!api?.lanStart
  const { showToast } = useToast()

  const [side, setSide] = useState<Side>('inbox')
  const [status, setStatus] = useState<LanStatus>({ running: false, url: null })
  const [qr, setQr] = useState('')
  const [starting, setStarting] = useState(false)
  const [autoCopy, setAutoCopy] = useState(true)
  const [inbox, setInbox] = useState<LanInboxEntry[]>([])
  const [thumbs, setThumbs] = useState<Record<string, string | null | undefined>>({})
  const [freshId, setFreshId] = useState<string | null>(null)
  const [outbox, setOutbox] = useState<LanOutboxEntry[]>([])
  const [draft, setDraft] = useState('')
  const [dragging, setDragging] = useState(false)

  // 进入工具就开启服务，离开就停止；发出去的列表只属于这一次会话
  useEffect(() => {
    if (!available || !api) return
    let alive = true
    setStarting(true)
    api.lanStart!()
      .then((next) => alive && setStatus(next))
      .catch(() => alive && showToast('无法开启局域网服务', 'error'))
      .finally(() => alive && setStarting(false))
    api.lanInboxList?.().then((list) => alive && setInbox(list)).catch(() => {})
    api.lanOutboxList?.().then((list) => alive && setOutbox(list)).catch(() => {})
    const off = api.onLanInboxReceived?.((entry) => {
      if (!alive) return
      setInbox((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)])
      setFreshId(entry.id)
      showToast('收到一条新内容')
    })
    return () => {
      alive = false
      off?.()
      void api.lanStop?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available])

  useEffect(() => {
    if (!freshId) return
    const timer = window.setTimeout(() => setFreshId(null), 1200)
    return () => window.clearTimeout(timer)
  }, [freshId])

  useEffect(() => {
    api?.lanSetAutoCopy?.(autoCopy)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCopy, available])

  useEffect(() => {
    if (!status.url) return setQr('')
    let cancelled = false
    // 2x 分辨率出图，保证 Retina 屏下码点锐利；用 #191918 暖炭黑呼应整站字色
    QRCode.toDataURL(status.url, {
      width: 392,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#191918', light: '#FFFFFF' },
    })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(''))
    return () => { cancelled = true }
  }, [status.url])

  // 图片缩略图按需取一次
  useEffect(() => {
    if (!api?.lanInboxThumb) return
    inbox.forEach((entry) => {
      if (entry.kind !== 'file' || !entry.mime.startsWith('image/') || entry.id in thumbs) return
      setThumbs((prev) => ({ ...prev, [entry.id]: undefined }))
      api.lanInboxThumb!(entry.id)
        .then((url) => setThumbs((prev) => ({ ...prev, [entry.id]: url })))
        .catch(() => setThumbs((prev) => ({ ...prev, [entry.id]: null })))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inbox])

  const regenerate = async () => {
    if (!api?.lanStop || !api.lanStart) return
    setStarting(true)
    try {
      await api.lanStop()
      setStatus(await api.lanStart())
      showToast('已生成新的二维码，旧码已失效')
    } catch {
      showToast('重新生成失败', 'error')
    } finally {
      setStarting(false)
    }
  }

  const copyInbox = async (entry: LanInboxEntry) => {
    const ok = await api?.lanInboxCopy?.(entry.id)
    if (!ok) {
      showToast('这条内容无法复制', 'error')
      return false
    }
    return true
  }

  const deleteInbox = async (id: string) => {
    if (await api?.lanInboxDelete?.(id)) {
      setInbox((prev) => prev.filter((item) => item.id !== id))
      setThumbs((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
  }

  const addFiles = async (paths: string[]) => {
    if (paths.length === 0 || !api?.lanOutboxAddFiles) return
    setOutbox(await api.lanOutboxAddFiles(paths))
  }

  const sendText = async () => {
    const value = draft.trim()
    if (!value || !api?.lanOutboxAddText) return
    setOutbox(await api.lanOutboxAddText(value))
    setDraft('')
  }

  const fileOutbox = useMemo(
    () => outbox.filter((item): item is Extract<LanOutboxEntry, { kind: 'file' }> => item.kind === 'file'),
    [outbox],
  )

  const sideOptions: SegmentOption<Side>[] = useMemo(
    () => [
      {
        value: 'inbox',
        icon: ArrowDownToLine,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <span>收到的</span>
            {inbox.length > 0 && (
              <span
                className={`rounded px-1 font-mono text-[10px] tabular-nums leading-4 ${
                  side === 'inbox' ? 'bg-white/20 text-white' : 'bg-[#E6E6E3] text-[#787774]'
                }`}
              >
                {inbox.length}
              </span>
            )}
          </span>
        ),
      },
      {
        value: 'outbox',
        icon: ArrowUpFromLine,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <span>发给手机</span>
            {outbox.length > 0 && (
              <span
                className={`rounded px-1 font-mono text-[10px] tabular-nums leading-4 ${
                  side === 'outbox' ? 'bg-white/20 text-white' : 'bg-[#E6E6E3] text-[#787774]'
                }`}
              >
                {outbox.length}
              </span>
            )}
          </span>
        ),
      },
    ],
    [inbox.length, outbox.length, side],
  )

  if (!available) {
    return (
      <ToolShell icon={ArrowUpFromLine} title="局域网互传" subtitle="仅桌面版可用">
        <ToolNotice tone="info" icon={FileWarning}>
          局域网互传需要运行在 devNotes 桌面版中。
        </ToolNotice>
      </ToolShell>
    )
  }

  return (
    <ToolShell
      icon={ArrowUpFromLine}
      title="局域网互传"
      subtitle="手机扫一次码，文件、图片、文字双向传"
      scroll={false}
      badge={
        status.running ? (
          <ToolBadge tone="emerald" pulse>
            已连接
          </ToolBadge>
        ) : (
          <ToolBadge tone="amber">未开启</ToolBadge>
        )
      }
    >
      {/*
       * 桌面端采用等高双栏网格，左右两张卡片顶边、40px 标题分隔线与底边完全对齐；
       * 列表内部独立滚动（overscroll-contain + scrollbar-gutter: stable），避免页面跳动。
       */}
      <div className="tool-cascade grid flex-1 min-h-0 grid-cols-1 gap-4 overflow-y-auto bg-[#FFFFFF] p-4 lg:grid-cols-[304px_minmax(0,1fr)] lg:overflow-hidden">
        {/* 左：扫码连接 */}
        <ToolCard fill={false} className="overflow-hidden lg:h-full lg:min-h-0">
          <ToolCardHeader
            title="扫码连接"
            icon={Wifi}
            meta={status.running ? '同 Wi‑Fi' : undefined}
          />

          <div className="flex flex-1 min-h-0 flex-col items-center justify-center gap-4 overflow-y-auto p-5">
            <div className="flex aspect-square w-[196px] shrink-0 items-center justify-center rounded-xl border border-[#E6E6E3] bg-white p-2.5">
              {qr ? (
                <img
                  src={qr}
                  alt="局域网互传连接二维码"
                  width={176}
                  height={176}
                  className="block h-full w-full"
                  draggable={false}
                />
              ) : (
                <span className="px-3 text-center text-[11.5px] text-[#787774]">
                  {starting ? '正在开启服务…' : '暂无可用的局域网地址'}
                </span>
              )}
            </div>

            {status.url ? (
              <div className="flex w-full items-center gap-1.5 rounded-lg border border-[#E6E6E3] bg-[#FBFBFA] py-1 pl-2.5 pr-1">
                <Tooltip content={status.url}>
                  <span
                    tabIndex={0}
                    className="min-w-0 flex-1 select-all truncate rounded font-mono text-[11px] text-[#787774] outline-none focus-visible:ring-1 focus-visible:ring-[#1C1C1C]/30"
                  >
                    {status.url}
                  </span>
                </Tooltip>
                <CopyButton value={status.url} label="复制访问地址" size={13} />
              </div>
            ) : (
              <ToolNotice tone="warn" icon={FileWarning} className="w-full">
                未找到可用的局域网 IP，请确认电脑已连接 Wi‑Fi。
              </ToolNotice>
            )}

            <p className={`${META} text-center leading-relaxed`}>
              手机与电脑需连接同一 Wi‑Fi
              <br />
              扫码可上传文件或从电脑获取内容
            </p>

            <button
              type="button"
              onClick={() => void regenerate()}
              disabled={starting}
              className={buttonClass('secondary', 'w-full')}
            >
              <RefreshCw size={13} className={starting ? 'animate-spin' : ''} />
              <span>重新生成二维码</span>
            </button>
          </div>

          <div className="shrink-0 rounded-b-xl border-t border-[#E6E6E3] bg-[#FBFBFA] px-4 py-3">
            <Switch
              checked={autoCopy}
              onChange={setAutoCopy}
              label={<span className="text-xs font-semibold text-[#191918]">收到后自动复制</span>}
              description={
                <span className="text-[11px] text-[#787774]">图片和文字直接写入剪贴板</span>
              }
            />
          </div>
        </ToolCard>

        {/* 右：收发工作区（与左卡对齐为同一高度） */}
        <ToolCard fill={false} className="overflow-hidden lg:h-full lg:min-h-0">
          {/* 40px 卡片顶栏：将方向切换与清空收口在卡片内部，消除顶边错位 */}
          <div className="flex h-[40px] shrink-0 items-center justify-between gap-3 rounded-t-xl border-b border-[#E6E6E3] bg-[#FBFBFA] px-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Segmented value={side} options={sideOptions} onChange={setSide} />
              <span className={`hidden sm:inline ${META} truncate`}>
                {side === 'inbox' ? '图片、文件与文字' : '推送文字或文件到手机'}
              </span>
            </div>

            {side === 'inbox' && inbox.length > 0 && (
              <ArmedButton
                label="清空"
                confirmLabel="确定清空"
                onConfirm={() => {
                  void api?.lanInboxClear?.()
                  setInbox([])
                  setThumbs({})
                }}
                className={buttonClass(
                  'secondary',
                  'h-7 px-2.5 text-[11px] text-rose-600 hover:border-rose-200 hover:bg-rose-50',
                )}
                armedClassName="border-rose-500 bg-rose-500 text-white hover:border-rose-600 hover:bg-rose-600"
              >
                <Trash2 size={12} />
                <span>清空</span>
              </ArmedButton>
            )}

            {side === 'outbox' && outbox.length > 0 && (
              <ArmedButton
                label="清空"
                confirmLabel="确定清空"
                onConfirm={() => {
                  void api?.lanOutboxClear?.()
                  setOutbox([])
                }}
                className={buttonClass(
                  'secondary',
                  'h-7 px-2.5 text-[11px] text-rose-600 hover:border-rose-200 hover:bg-rose-50',
                )}
                armedClassName="border-rose-500 bg-rose-500 text-white hover:border-rose-600 hover:bg-rose-600"
              >
                <Trash2 size={12} />
                <span>清空</span>
              </ArmedButton>
            )}
          </div>

          {side === 'inbox' ? (
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-white [scrollbar-gutter:stable]">
              {inbox.length === 0 ? (
                <ToolEmpty
                  icon={ArrowDownToLine}
                  title="还没有收到内容"
                  hint="用手机扫描左侧二维码，选择图片、文件或发送文字后会出现在这里"
                  className="h-full min-h-[300px]"
                />
              ) : (
                <ul className="divide-y divide-[#E6E6E3]/80">
                  {inbox.map((entry) => (
                    <InboxRow
                      key={entry.id}
                      entry={entry}
                      thumb={thumbs[entry.id]}
                      fresh={freshId === entry.id}
                      onCopy={() => copyInbox(entry)}
                      onReveal={() => void api?.lanInboxReveal?.(entry.id)}
                      onDelete={() => void deleteInbox(entry.id)}
                    />
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="flex flex-1 min-h-0 flex-col bg-white">
              {/* 上部输入区：发送文字 + 拖拽文件并排等高 */}
              <div className="shrink-0 border-b border-[#E6E6E3] bg-[#FBFBFA]/60 p-3.5">
                <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-[minmax(0,1fr)_216px]">
                  <div className="flex flex-col rounded-xl border border-[#E6E6E3] bg-white transition-colors focus-within:border-[#1C1C1C]/40">
                    <textarea
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void sendText()
                      }}
                      placeholder="输入或粘贴验证码、链接、Token 或一段文字…"
                      rows={3}
                      className="w-full flex-1 resize-none bg-transparent px-3 pt-2.5 pb-1 text-[12.5px] leading-relaxed text-[#191918] outline-none placeholder:text-[#A8A8A2]"
                    />
                    <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-1">
                      <span className={META}>
                        {draft.length > 0 ? `${draft.length} 字 · ` : ''}⌘ / Ctrl + Enter 发送
                      </span>
                      <button
                        type="button"
                        onClick={() => void sendText()}
                        disabled={!draft.trim()}
                        className={buttonClass('primary', 'h-7 px-3 text-[11.5px]')}
                      >
                        <Send size={12} />
                        <span>发给手机</span>
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragging(true)
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return
                      setDragging(false)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragging(false)
                      void addFiles(api?.filePathsFromFiles?.(Array.from(e.dataTransfer.files ?? [])) ?? [])
                    }}
                    onClick={async () => setOutbox(await api!.lanOutboxPick!())}
                    className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-3 text-center transition-colors ${
                      dragging
                        ? 'border-[#1C1C1C] bg-[#F3F3F1]'
                        : 'border-[#D4D4D0] bg-white hover:border-[#1C1C1C]/40 hover:bg-[#F3F3F1]/60'
                    }`}
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F3F3F1] text-[#787774]">
                      <UploadCloud size={16} />
                    </span>
                    <span className="text-[12px] font-semibold text-[#191918]">
                      拖入文件发给手机
                    </span>
                    <span className="text-[11px] text-[#787774]">或点击选择文件</span>
                  </button>
                </div>
              </div>

              {/* 下部待获取列表 */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
                {outbox.length === 0 ? (
                  <ToolEmpty
                    icon={ArrowUpFromLine}
                    title="还没有发给手机的内容"
                    hint="在上方输入文字或拖入文件后，可在手机页面「从电脑获取」中查看与下载"
                    className="h-full min-h-[200px]"
                  />
                ) : (
                  <>
                    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#E6E6E3] bg-[#FBFBFA] px-4 py-1.5">
                      <span className="text-[11px] font-semibold text-[#787774]">待手机获取</span>
                      <span className="font-mono text-[11px] text-[#787774] tabular-nums">
                        {outbox.length} 项
                      </span>
                    </div>
                    <ul className="divide-y divide-[#E6E6E3]/80">
                      {outbox.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center gap-3 bg-white px-4 py-3 transition-colors hover:bg-[#FBFBFA]"
                        >
                          <EntryThumb
                            kind={item.kind}
                            name={item.kind === 'file' ? item.name : undefined}
                          />
                          <div className="min-w-0 flex-1">
                            {item.kind === 'file' ? (
                              <>
                                <p className="truncate text-[12.5px] font-semibold text-[#191918]">
                                  {item.name}
                                </p>
                                <p className={`${META} mt-0.5 font-mono tabular-nums`}>
                                  {formatSize(item.size)}
                                </p>
                              </>
                            ) : (
                              <p className="line-clamp-2 break-words text-[12.5px] leading-snug text-[#191918]">
                                {item.text}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <ToolTag tone="slate">待获取</ToolTag>
                            {item.kind === 'text' && (
                              <CopyButton value={item.text} label="复制文字" size={14} />
                            )}
                            <Tooltip content="移除">
                              <button
                                type="button"
                                onClick={async () => setOutbox(await api!.lanOutboxRemove!(item.id))}
                                className={iconButtonClass('danger')}
                              >
                                <Trash2 size={14} />
                              </button>
                            </Tooltip>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          )}

          <ToolCardFooter>
            <span>
              {side === 'inbox' ? `共 ${inbox.length} 条记录` : `共 ${outbox.length} 项待获取`}
            </span>
            <span>
              {side === 'inbox'
                ? '单文件上限 200 MB'
                : fileOutbox.length > 0
                  ? '文件可在手机页面「从电脑获取」里下载'
                  : '离开工具页后发送列表会自动清空'}
            </span>
          </ToolCardFooter>
        </ToolCard>
      </div>
    </ToolShell>
  )
}
