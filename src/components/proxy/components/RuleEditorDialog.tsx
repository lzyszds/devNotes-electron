/*
 * 规则编辑弹窗：新增 / 修改一条自定义规则。
 *
 * 类型覆盖全部 RuleType；FINAL 没有匹配值（它是兜底），IP-CIDR 才有
 * no-resolve 选项 —— 其余类型上显示这些控件只会让人填了不生效。
 */
import { useRef, useState } from 'react'
import { Button, FormDialog, Input, Select, Switch, Textarea } from '@/components/ui'
import { stripEmoji } from './TagLabel'
import type { ProxyRule, RuleType } from '../proxyTypes'

const RULE_TYPES: Array<{ value: RuleType; label: string }> = [
  { value: 'DOMAIN', label: 'DOMAIN 完整域名' },
  { value: 'DOMAIN-SUFFIX', label: 'DOMAIN-SUFFIX 域名后缀' },
  { value: 'DOMAIN-KEYWORD', label: 'DOMAIN-KEYWORD 关键词' },
  { value: 'DOMAIN-REGEX', label: 'DOMAIN-REGEX 正则' },
  { value: 'IP-CIDR', label: 'IP-CIDR 网段' },
  { value: 'PROCESS-NAME', label: 'PROCESS-NAME 进程名' },
  { value: 'RULE-SET', label: 'RULE-SET 规则集' },
  { value: 'FINAL', label: 'FINAL 兜底' },
]

const VALUE_PLACEHOLDER: Record<RuleType, string> = {
  DOMAIN: 'openai.com',
  'DOMAIN-SUFFIX': 'example.com',
  'DOMAIN-KEYWORD': 'google',
  'DOMAIN-REGEX': '.*\\.example\\.com',
  'IP-CIDR': '192.168.0.0/16',
  'PROCESS-NAME': 'Cursor',
  'RULE-SET': 'geosite-cn',
  FINAL: '',
}

export interface RuleEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 编辑已有规则时传入；新增时为空 */
  initial?: ProxyRule
  /** 出口候选：策略组 tag + DIRECT / REJECT */
  targets: string[]
  onSubmit: (rule: Omit<ProxyRule, 'id'>) => void
}

export default function RuleEditorDialog({
  open,
  onOpenChange,
  initial,
  targets,
  onSubmit,
}: RuleEditorDialogProps) {
  const [type, setType] = useState<RuleType>(initial?.type ?? 'DOMAIN-SUFFIX')
  const [value, setValue] = useState(initial?.value ?? '')
  const [target, setTarget] = useState(initial?.target ?? targets[0] ?? 'DIRECT')
  const [noResolve, setNoResolve] = useState(initial?.noResolve ?? false)
  const [comment, setComment] = useState(initial?.comment ?? '')
  const [enabled, setEnabled] = useState(initial?.enabled ?? true)
  const valueRef = useRef<HTMLInputElement>(null)

  const needsValue = type !== 'FINAL'
  const valid = !needsValue || value.trim().length > 0

  const submit = () => {
    if (!valid) return
    onSubmit({
      enabled,
      type,
      value: needsValue ? value.trim() : '',
      target,
      noResolve: type === 'IP-CIDR' ? noResolve : undefined,
      comment: comment.trim() || undefined,
    })
    onOpenChange(false)
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={initial ? '编辑规则' : '新增规则'}
      description="自定义规则优先级高于规则集，排在越上面越先匹配。"
      initialFocusRef={valueRef}
      cancelText="取消"
      footer={
        <Button size="sm" onClick={submit} disabled={!valid}>
          {initial ? '保存' : '添加'}
        </Button>
      }
    >
      <div className="mt-3.5 mb-2 space-y-3">
        <div className="space-y-1.5">
          <span className="block text-[13px] font-medium text-notion-ink">规则类型</span>
          <Select value={type} options={RULE_TYPES} onChange={setType} size="sm" />
        </div>
        {needsValue && (
          <div className="space-y-1.5">
            <label htmlFor="proxy-rule-value" className="block text-[13px] font-medium text-notion-ink">
              匹配值
            </label>
            <Input
              id="proxy-rule-value"
              ref={valueRef}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={VALUE_PLACEHOLDER[type]}
              className="font-mono text-[13px]"
            />
          </div>
        )}
        <div className="space-y-1.5">
          <span className="block text-[13px] font-medium text-notion-ink">出口</span>
          {/* value 必须是原始 tag（规则按它匹配内核出站），只把展示文案里的 emoji 摘掉 */}
          <Select
            value={target}
            options={(targets.length ? targets : ['DIRECT', 'REJECT']).map((item) => ({
              value: item,
              label: stripEmoji(item),
            }))}
            onChange={setTarget}
            size="sm"
          />
        </div>
        {type === 'IP-CIDR' && (
          <Switch
            checked={noResolve}
            onChange={setNoResolve}
            label="跳过 DNS 解析（no-resolve）"
            description="命中前不再为域名查 IP，避免 IP 规则把域名流量提前截走"
          />
        )}
        <div className="space-y-1.5">
          <label htmlFor="proxy-rule-comment" className="block text-[13px] font-medium text-notion-ink">
            备注（可选）
          </label>
          <Textarea
            id="proxy-rule-comment"
            rows={2}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="这条规则是干什么的"
            className="min-h-14 resize-none text-[13px]"
          />
        </div>
        <Switch checked={enabled} onChange={setEnabled} label="立即启用" />
      </div>
    </FormDialog>
  )
}
