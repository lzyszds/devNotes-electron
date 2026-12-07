/*
 * 导入弹窗：订阅地址与手动粘贴共用一个入口。
 *
 * 两种来源走不同的主进程接口 —— 订阅要登记成可自动更新的源，手动粘贴
 * 只是一次性把节点塞进「本地节点」，所以不能合成一次调用。
 */
import { useRef, useState } from 'react'
import { Loader2, Plus, RefreshCw } from 'lucide-react'
import { Button, FormDialog, Input, Select, Textarea } from '@/components/ui'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs'
import type { SubscriptionFormat } from '../proxyTypes'

const FORMAT_OPTIONS: Array<{ value: SubscriptionFormat; label: string }> = [
  { value: 'auto', label: '自动识别' },
  { value: 'clash', label: 'Clash YAML' },
  { value: 'surge', label: 'Surge 配置' },
  { value: 'base64', label: 'Base64 / 分享链接' },
  { value: 'singbox', label: 'sing-box JSON' },
]

export interface ImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy?: boolean
  onAddSubscription: (input: { url: string; name: string; format: SubscriptionFormat }) => Promise<boolean>
  onAddNodes: (links: string) => Promise<boolean>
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
  const [links, setLinks] = useState('')
  const urlRef = useRef<HTMLInputElement>(null)
  const linksRef = useRef<HTMLTextAreaElement>(null)

  const submitSubscription = async () => {
    if (!url.trim()) return
    const ok = await onAddSubscription({ url: url.trim(), name: name.trim(), format })
    if (ok) {
      setUrl('')
      setName('')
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
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="导入节点"
      description="订阅会登记成可自动更新的源；手动粘贴的节点归到「本地节点」。"
      initialFocusRef={tab === 'sub' ? urlRef : linksRef}
      footer={
        tab === 'sub' ? (
          <Button size="sm" onClick={() => void submitSubscription()} disabled={busy || !url.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw size={13} />}
            添加订阅
          </Button>
        ) : (
          <Button size="sm" onClick={() => void submitLinks()} disabled={busy || !links.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus size={13} />}
            添加节点
          </Button>
        )
      }
    >
      <div className="mt-3.5 mb-2">
        <Tabs value={tab} onValueChange={(value) => setTab(value as 'sub' | 'manual')}>
          <TabsList className="mb-3 grid h-9 w-full grid-cols-2 items-stretch rounded-lg border border-notion-200 bg-notion-100 p-0.5">
            <TabsTrigger
              value="sub"
              className="rounded-md text-[13px] font-medium text-notion-muted transition data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:text-notion-ink data-[state=active]:shadow-2xs"
            >
              订阅链接
            </TabsTrigger>
            <TabsTrigger
              value="manual"
              className="rounded-md text-[13px] font-medium text-notion-muted transition data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:text-notion-ink data-[state=active]:shadow-2xs"
            >
              手动粘贴
            </TabsTrigger>
          </TabsList>

          <TabsContent value="sub" className="mt-0 space-y-2.5">
            <div className="space-y-1.5">
              <label htmlFor="proxy-import-url" className="block text-[13px] font-medium text-notion-ink">
                订阅地址
              </label>
              <Input
                id="proxy-import-url"
                ref={urlRef}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/subscription"
                className="h-9 font-mono text-[13px]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <label htmlFor="proxy-import-name" className="block text-[13px] font-medium text-notion-ink">
                  名称（可选）
                </label>
                <Input
                  id="proxy-import-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="主力机场"
                  className="h-9 text-[13px]"
                />
              </div>
              <div className="space-y-1.5">
                <span className="block text-[13px] font-medium text-notion-ink">格式</span>
                <Select value={format} options={FORMAT_OPTIONS} onChange={setFormat} size="sm" />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="manual" className="mt-0 space-y-2">
            <label htmlFor="proxy-import-links" className="block text-[13px] font-medium text-notion-ink">
              节点内容
            </label>
            <Textarea
              id="proxy-import-links"
              ref={linksRef}
              rows={6}
              value={links}
              onChange={(event) => setLinks(event.target.value)}
              placeholder={'每行一个分享链接，或整段 Clash YAML / Surge 配置 / Base64 文本'}
              className="min-h-32 resize-none font-mono text-[13px] leading-relaxed"
            />
            <p className="text-[12.5px] leading-relaxed text-notion-muted">
              支持 ss://、vmess://、vless://、trojan://、hysteria2://、tuic://、socks5://、http(s)://，
              以及 Clash / Surge / sing-box 整段配置。
            </p>
          </TabsContent>
        </Tabs>
      </div>
    </FormDialog>
  )
}
