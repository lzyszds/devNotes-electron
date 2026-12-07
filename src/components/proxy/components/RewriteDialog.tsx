/*
 * 改写规则编辑弹窗：URL 重写 / Header 改写 / Map Local 三种结构共用一个外壳，
 * 按 kind 切换表单。三种规则的字段差异大，拆成三个弹窗会有三份几乎一样的外壳代码。
 */
import { useState } from 'react'
import { Button, FormDialog, Input, Select, Switch, Textarea } from '@/components/ui'
import type { MitmHeaderRewrite, MitmMapLocal, MitmUrlAction, MitmUrlRewrite } from '../proxyTypes'

type Kind = 'url' | 'header' | 'map'
type Draft = MitmUrlRewrite | MitmHeaderRewrite | MitmMapLocal

const URL_ACTIONS: Array<{ value: MitmUrlAction; label: string }> = [
  { value: 'redirect-302', label: '302 重定向' },
  { value: 'redirect-307', label: '307 重定向' },
  { value: 'reject', label: '拒绝（断开）' },
  { value: 'reject-200', label: '拒绝并返回 200' },
  { value: 'reject-dict', label: '拒绝并返回空 JSON' },
]

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export default function RewriteDialog({
  open,
  kind,
  initial,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  kind: Kind
  initial?: Draft
  onOpenChange: (open: boolean) => void
  onSubmit: (draft: Draft) => void
}) {
  const [enabled, setEnabled] = useState(initial?.enabled ?? true)
  const [pattern, setPattern] = useState(patternOf(initial))
  const [action, setAction] = useState<MitmUrlAction>((initial as MitmUrlRewrite | undefined)?.action ?? 'redirect-302')
  const [target, setTarget] = useState((initial as MitmUrlRewrite | undefined)?.target ?? '')
  const [direction, setDirection] = useState<MitmHeaderRewrite['direction']>((initial as MitmHeaderRewrite | undefined)?.direction ?? 'request')
  const [op, setOp] = useState<MitmHeaderRewrite['op']>((initial as MitmHeaderRewrite | undefined)?.op ?? 'set')
  const [headerName, setHeaderName] = useState((initial as MitmHeaderRewrite | undefined)?.name ?? '')
  const [headerValue, setHeaderValue] = useState((initial as MitmHeaderRewrite | undefined)?.value ?? '')
  const [localPath, setLocalPath] = useState((initial as MitmMapLocal | undefined)?.localPath ?? '')
  const [mockBody, setMockBody] = useState((initial as MitmMapLocal | undefined)?.mockBody ?? '')
  const [mockStatus, setMockStatus] = useState(String((initial as MitmMapLocal | undefined)?.mockStatus ?? 200))

  const isRedirect = action.startsWith('redirect')
  const valid =
    pattern.trim().length > 0 &&
    (kind !== 'url' || !isRedirect || target.trim().length > 0) &&
    (kind !== 'header' || headerName.trim().length > 0)

  const submit = () => {
    if (!valid) return
    if (kind === 'url') {
      const draft: MitmUrlRewrite = {
        id: (initial as MitmUrlRewrite | undefined)?.id ?? newId('url'),
        enabled,
        pattern: pattern.trim(),
        action,
        target: isRedirect ? target.trim() : undefined,
      }
      onSubmit(draft)
    } else if (kind === 'header') {
      const draft: MitmHeaderRewrite = {
        id: (initial as MitmHeaderRewrite | undefined)?.id ?? newId('hdr'),
        enabled,
        urlPattern: pattern.trim(),
        direction,
        op,
        name: headerName.trim(),
        value: op === 'remove' ? undefined : headerValue,
      }
      onSubmit(draft)
    } else {
      const draft: MitmMapLocal = {
        id: (initial as MitmMapLocal | undefined)?.id ?? newId('map'),
        enabled,
        urlPattern: pattern.trim(),
        localPath: localPath.trim() || undefined,
        mockBody: mockBody.trim() || undefined,
        mockStatus: Number(mockStatus) || 200,
        mockContentType: 'application/json',
      }
      onSubmit(draft)
    }
    onOpenChange(false)
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={initial ? '编辑改写规则' : '新增改写规则'}
      description="正则匹配 URL；只对命中 MITM 白名单、已被解密的流量生效。"
      cancelText="取消"
      footer={<Button size="sm" onClick={submit} disabled={!valid}>保存</Button>}
    >
      <div className="mt-3.5 mb-2 space-y-3">
        <Field label="URL 正则">
          <Input value={pattern} onChange={(event) => setPattern(event.target.value)} placeholder="^https://api\\.example\\.com/v1/.*" className="font-mono text-[13px]" />
        </Field>

        {kind === 'url' && (
          <>
            <Field label="动作"><Select value={action} options={URL_ACTIONS} onChange={setAction} size="sm" /></Field>
            {isRedirect && (
              <Field label="目标地址">
                <Input value={target} onChange={(event) => setTarget(event.target.value)} placeholder="https://mock.local/$1" className="font-mono text-[13px]" />
              </Field>
            )}
          </>
        )}

        {kind === 'header' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Field label="方向">
                <Select value={direction} options={[{ value: 'request', label: '请求头' }, { value: 'response', label: '响应头' }]} onChange={setDirection} size="sm" />
              </Field>
              <Field label="操作">
                <Select value={op} options={[{ value: 'set', label: '设置' }, { value: 'add', label: '追加' }, { value: 'remove', label: '删除' }]} onChange={setOp} size="sm" />
              </Field>
            </div>
            <Field label="Header 名">
              <Input value={headerName} onChange={(event) => setHeaderName(event.target.value)} placeholder="Authorization" className="font-mono text-[13px]" />
            </Field>
            {op !== 'remove' && (
              <Field label="值">
                <Input value={headerValue} onChange={(event) => setHeaderValue(event.target.value)} placeholder="Bearer …" className="font-mono text-[13px]" />
              </Field>
            )}
          </>
        )}

        {kind === 'map' && (
          <>
            <Field label="本地文件路径（可选）">
              <Input value={localPath} onChange={(event) => setLocalPath(event.target.value)} placeholder="/Users/me/mock.json" className="font-mono text-[13px]" />
            </Field>
            <Field label="或内联 Mock 正文">
              <Textarea rows={4} value={mockBody} onChange={(event) => setMockBody(event.target.value)} placeholder='{"ok": true}' className="min-h-20 resize-none font-mono text-[13px]" />
            </Field>
            <Field label="状态码">
              <Input value={mockStatus} onChange={(event) => setMockStatus(event.target.value.replace(/[^0-9]/g, '').slice(0, 3))} className="w-24 font-mono text-[13px]" />
            </Field>
          </>
        )}

        <Switch checked={enabled} onChange={setEnabled} label="立即启用" />
      </div>
    </FormDialog>
  )
}

function patternOf(initial?: Draft): string {
  if (!initial) return ''
  return 'pattern' in initial ? initial.pattern : initial.urlPattern
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <span className="block text-[13px] font-medium text-notion-ink">{label}</span>
      {children}
    </div>
  )
}
