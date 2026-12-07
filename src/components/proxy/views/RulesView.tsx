/*
 * 规则：顶部常驻命中测试器，下面是自定义规则与规则集。
 *
 * 排序用上移 / 下移而不是拖拽：规则命中是「第一条说了算」，顺序就是优先级，
 * 按钮比拖拽更精确，也不会和虚拟滚动抢指针事件。
 */
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, FlaskConical, Plus, Trash2 } from 'lucide-react'
import { Button, Switch, ToolEmpty, iconButtonClass } from '@/components/ui'
import { confirmAction } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getProxyWorkbench } from '@/platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../useProxyStore'
import { TagLabel, stripEmoji } from '../components/TagLabel'
import RuleEditorDialog from '../components/RuleEditorDialog'
import type { ProxyRule, RuleMatchResult, RuleSetConfig } from '../proxyTypes'

const BUILTIN_TARGETS = ['DIRECT', 'REJECT']

export default function RulesView() {
  const config = useProxyStore((s) => s.config)
  const refreshConfig = useProxyStore((s) => s.refreshConfig)
  const { showToast, showErrorToast } = useToast()
  const profile = activeProfileOf(config)

  const [probe, setProbe] = useState('')
  const [probing, setProbing] = useState(false)
  const [result, setResult] = useState<RuleMatchResult | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<ProxyRule | undefined>(undefined)
  const probeRef = useRef<HTMLInputElement>(null)

  const rules = profile?.customRules ?? []
  const ruleSets = profile?.ruleSets ?? []
  const targets = [...(profile?.policyGroups.map((group) => group.tag) ?? []), ...BUILTIN_TARGETS]

  const save = async (patch: { customRules?: ProxyRule[]; ruleSets?: RuleSetConfig[] }, success: string) => {
    if (!profile) return
    try {
      await getProxyWorkbench().updateProfile(profile.id, patch)
      await refreshConfig()
      showToast(success)
    } catch (error) {
      showErrorToast(error)
    }
  }

  const runProbe = async () => {
    const value = probe.trim()
    if (!value) return
    setProbing(true)
    try {
      const kind = /^\d{1,3}(\.\d{1,3}){3}$/.test(value) ? 'ip' : value.includes('.') ? 'domain' : 'process'
      setResult(await getProxyWorkbench().testRule({ value, kind }))
    } catch (error) {
      showErrorToast(error)
    } finally {
      setProbing(false)
    }
  }

  const move = (index: number, direction: -1 | 1) => {
    const next = [...rules]
    const target = index + direction
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    void save({ customRules: next }, '规则顺序已更新')
  }

  const remove = async (rule: ProxyRule) => {
    const confirmed = await confirmAction({
      title: '删除规则',
      description: `确定删除「${rule.type} ${rule.value || '兜底'}」吗？`,
      confirmText: '删除',
      danger: true,
    })
    if (!confirmed) return
    void save({ customRules: rules.filter((item) => item.id !== rule.id) }, '规则已删除')
  }

  const submitRule = (draft: Omit<ProxyRule, 'id'>) => {
    if (editing) {
      void save(
        { customRules: rules.map((item) => (item.id === editing.id ? { ...item, ...draft } : item)) },
        '规则已更新',
      )
    } else {
      const created: ProxyRule = { ...draft, id: `rule-${Date.now().toString(36)}` }
      void save({ customRules: [created, ...rules] }, '规则已添加')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void runProbe()
        }}
        className="flex shrink-0 items-center gap-2.5 border-b border-notion-200 px-5 py-3"
      >
        <FlaskConical size={16} className="shrink-0 text-notion-muted" />
        <input
          ref={probeRef}
          data-proxy-search
          value={probe}
          onChange={(event) => {
            if (event.target.value !== probe) setProbe(event.target.value)
          }}
          placeholder="输入域名 / IP / 进程名，测试命中哪条规则"
          aria-label="规则命中测试"
          className="h-9 min-w-0 flex-1 rounded-lg border border-notion-200 bg-white px-3 text-[13px] text-notion-ink placeholder:text-notion-faint focus:outline-none focus:ring-2 focus:ring-notion-300"
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className="h-9 shrink-0 border-notion-200 px-3.5 text-[13px] text-notion-ink hover:bg-notion-150"
          disabled={probing || !probe.trim()}
        >
          {probing ? '测试中…' : '测试'}
        </Button>
      </form>

      {result && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-notion-200 bg-notion-50 px-5 py-3 text-[13px]">
          <span className="text-notion-muted">命中</span>
          <span className="font-mono font-semibold text-notion-ink">{result.rule}</span>
          <span className="text-notion-faint">→</span>
          <TagLabel tag={result.target} size={15} className="min-w-0" textClassName="font-medium text-notion-ink" />
          <span className="text-notion-muted">落地</span>
          <span className="font-medium text-notion-ink">{stripEmoji(result.resolved)}</span>
          {result.chain.length > 0 && (
            <span className="w-full truncate font-mono text-[12px] text-notion-muted" title={result.chain.join(' → ')}>
              {result.chain.map(stripEmoji).join(' → ')}
            </span>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 [scrollbar-gutter:stable]">
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-notion-ink">自定义规则</h3>
            <Button
              variant="outline"
              size="sm"
              className="h-9 border-notion-200 px-3 text-[13px] text-notion-ink hover:bg-notion-150"
              disabled={!profile}
              onClick={() => {
                setEditing(undefined)
                setEditorOpen(true)
              }}
            >
              <Plus size={14} />
              新增规则
            </Button>
          </div>
          {rules.length === 0 ? (
            <ToolEmpty icon={FlaskConical} title="还没有自定义规则" hint="自定义规则优先于规则集匹配" className="py-6" />
          ) : (
            <ul className="space-y-2">
              {rules.map((rule, index) => (
                <li key={rule.id} className="flex min-h-11 items-center gap-2.5 rounded-lg border border-notion-200 bg-white px-3 py-2">
                  <Switch
                    checked={rule.enabled}
                    onChange={(enabled) =>
                      void save(
                        { customRules: rules.map((item) => (item.id === rule.id ? { ...item, enabled } : item)) },
                        enabled ? '规则已启用' : '规则已停用',
                      )
                    }
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(rule)
                      setEditorOpen(true)
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                  >
                    <span className="shrink-0 rounded-md bg-notion-100 px-1.5 py-0.5 font-mono text-[11px] text-notion-muted">{rule.type}</span>
                    <span className={cn('min-w-0 truncate font-mono text-[13px]', rule.enabled ? 'text-notion-ink' : 'text-notion-faint line-through')}>
                      {rule.value || '（兜底）'}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-notion-faint">→</span>
                    <TagLabel tag={rule.target} size={14} className="min-w-0 shrink-0" textClassName="text-[13px] text-notion-ink" />
                    {rule.comment && <span className="min-w-0 truncate text-[12px] text-notion-muted">{rule.comment}</span>}
                  </button>
                  <button type="button" aria-label="上移" disabled={index === 0} onClick={() => move(index, -1)} className={iconButtonClass('neutral')}>
                    <ArrowUp size={14} />
                  </button>
                  <button type="button" aria-label="下移" disabled={index === rules.length - 1} onClick={() => move(index, 1)} className={iconButtonClass('neutral')}>
                    <ArrowDown size={14} />
                  </button>
                  <button type="button" aria-label="删除规则" onClick={() => void remove(rule)} className={iconButtonClass('danger')}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-2.5 text-[14px] font-semibold text-notion-ink">规则集</h3>
          {ruleSets.length === 0 ? (
            <p className="text-[13px] text-notion-muted">当前配置没有规则集</p>
          ) : (
            <ul className="space-y-2">
              {ruleSets.map((set) => (
                <li key={set.id} className="flex min-h-11 items-center gap-2.5 rounded-lg border border-notion-200 bg-white px-3 py-2">
                  <Switch
                    checked={set.enabled}
                    onChange={(enabled) =>
                      void save(
                        { ruleSets: ruleSets.map((item) => (item.id === set.id ? { ...item, enabled } : item)) },
                        enabled ? `已启用 ${set.tag}` : `已停用 ${set.tag}`,
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[13px] text-notion-ink">{set.tag}</span>
                    {set.url && <span className="block truncate text-[11.5px] text-notion-faint">{set.url}</span>}
                  </span>
                  <span className="shrink-0 text-[12px] text-notion-muted">{set.format === 'binary' ? '二进制' : '源码'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {editorOpen && (
        <RuleEditorDialog
          open={editorOpen}
          onOpenChange={setEditorOpen}
          initial={editing}
          targets={targets}
          onSubmit={submitRule}
        />
      )}
    </div>
  )
}
