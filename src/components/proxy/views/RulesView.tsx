/*
 * 分流规则（极简通透双栏）：
 * - 顶部轻量命中测试条，直接落于画布（无冗余金框大盒），命中后展开单行链路回显；
 * - 主体左右分栏：左侧为自定义规则无框行列表（支持搜索、优先级编号、上下移与 InlineConfirm），
 *   右侧为紧凑规则集开关列表。
 */
import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, FlaskConical, Plus, Search, X } from 'lucide-react'
import { Button, InlineConfirm, JadeSwitch, ToolEmpty, iconButtonClass } from '@/components/ui'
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
  const [filterQuery, setFilterQuery] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<ProxyRule | undefined>(undefined)
  const probeRef = useRef<HTMLInputElement>(null)

  const rules = profile?.customRules ?? []
  const ruleSets = profile?.ruleSets ?? []
  const targets = [...(profile?.policyGroups.map((group) => group.tag) ?? []), ...BUILTIN_TARGETS]

  const enabledSetCount = useMemo(() => ruleSets.filter((r) => r.enabled).length, [ruleSets])

  const filteredRules = useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    if (!q) return rules.map((rule, index) => ({ rule, index }))
    return rules
      .map((rule, index) => ({ rule, index }))
      .filter(
        ({ rule }) =>
          rule.type.toLowerCase().includes(q) ||
          rule.value.toLowerCase().includes(q) ||
          rule.target.toLowerCase().includes(q) ||
          (rule.comment ?? '').toLowerCase().includes(q),
      )
  }, [rules, filterQuery])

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

  const remove = (rule: ProxyRule) => {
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
    <div className="px-view-in flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-5 pt-1 pb-16 [scrollbar-gutter:stable]">
      {/* 顶部轻量命中测试条 */}
      <div className="space-y-2">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void runProbe()
          }}
          className="flex items-center gap-2"
        >
          <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-sheet/85 px-3 transition-colors focus-within:border-line-strong">
            <FlaskConical size={13} className="shrink-0 text-faint" />
            <input
              ref={probeRef}
              value={probe}
              onChange={(event) => setProbe(event.target.value)}
              placeholder="输入域名、IP 或进程名，即时测试命中哪条规则与最终出口…"
              aria-label="规则命中测试"
              className="w-full min-w-0 bg-transparent font-mono text-[12.5px] text-ink placeholder:font-sans placeholder:text-faint focus:outline-none"
            />
            {probe && (
              <button
                type="button"
                aria-label="清空输入"
                onClick={() => {
                  setProbe('')
                  setResult(null)
                }}
                className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-faint hover:bg-wash hover:text-ink"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <Button type="submit" variant="outline" size="default" disabled={probing || !probe.trim()}>
            {probing ? '测试中…' : '测试命中'}
          </Button>
        </form>

        {result && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-sheet/90 px-3.5 py-2 text-[12.5px]"
            style={{ borderColor: 'var(--px-border-jade)' }}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[11.5px] text-ink-muted">命中</span>
              <span className="rounded bg-wash px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-ink">
                {result.rule}
              </span>
              <ArrowRight size={12} className="shrink-0 text-faint" />
              <TagLabel tag={result.target} size={14} className="min-w-0" textClassName="font-medium text-ink" />
              <ArrowRight size={12} className="shrink-0 text-faint" />
              <span className="font-mono text-[12px] font-semibold" style={{ color: 'var(--px-jade-ink)' }}>
                {stripEmoji(result.resolved)}
              </span>
              {result.chain.length > 2 && (
                <span className="w-full truncate font-mono text-[11px] text-faint" title={result.chain.join(' → ')}>
                  {result.chain.map(stripEmoji).join(' → ')}
                </span>
              )}
            </div>
            <button
              type="button"
              aria-label="收起测试结果"
              onClick={() => setResult(null)}
              className={iconButtonClass('neutral')}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {/* 主体：左右清透双栏，直接落于画布 */}
      <div className="grid min-h-0 flex-1 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* 左栏：自定义规则 */}
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-[13px] font-semibold text-ink">自定义规则</h2>
              <span className="font-mono text-[11px] text-faint tabular-nums">{rules.length} 条 · 优先于规则集</span>
            </div>
            <div className="flex items-center gap-2">
              {rules.length > 0 && (
                <div className="flex h-7 w-40 items-center gap-1.5 rounded-lg border border-line bg-sheet/80 px-2 sm:w-44">
                  <Search size={12} className="shrink-0 text-faint" />
                  <input
                    value={filterQuery}
                    onChange={(event) => setFilterQuery(event.target.value)}
                    placeholder="筛选规则…"
                    aria-label="筛选自定义规则"
                    className="w-full min-w-0 bg-transparent text-[11.5px] text-ink placeholder:text-faint focus:outline-none"
                  />
                  {filterQuery && (
                    <button
                      type="button"
                      aria-label="清除筛选"
                      onClick={() => setFilterQuery('')}
                      className="cursor-pointer text-faint hover:text-ink"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={!profile}
                onClick={() => {
                  setEditing(undefined)
                  setEditorOpen(true)
                }}
              >
                <Plus size={13} />
                新增规则
              </Button>
            </div>
          </div>

          {rules.length === 0 ? (
            <ToolEmpty
              icon={FlaskConical}
              title="还没有自定义规则"
              hint="添加域名、IP 或进程规则后，会按自上而下的优先级进行分流"
              className="py-12"
            />
          ) : filteredRules.length === 0 ? (
            <p className="py-10 text-center text-[12.5px] text-faint">没有匹配的自定义规则</p>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-line bg-sheet/85 shadow-tile">
              <ul className="divide-y divide-line-soft">
                {filteredRules.map(({ rule, index }) => (
                  <li
                    key={rule.id}
                    className={cn(
                      'group flex items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-wash/60',
                      !rule.enabled && 'opacity-55',
                    )}
                  >
                    <span className="w-5 shrink-0 font-mono text-[10.5px] text-faint tabular-nums">
                      {String(index + 1).padStart(2, '0')}
                    </span>

                    <JadeSwitch
                      size="sm"
                      checked={rule.enabled}
                      ariaLabel={`启用规则 ${rule.value || '兜底'}`}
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
                      className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 text-left"
                    >
                      <span className="shrink-0 rounded bg-wash px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted">
                        {rule.type}
                      </span>
                      <span
                        className={cn(
                          'min-w-0 truncate font-mono text-[12.5px]',
                          rule.enabled ? 'text-ink' : 'text-faint line-through',
                        )}
                        title={rule.value || '（兜底）'}
                      >
                        {rule.value || '（兜底）'}
                      </span>
                      <ArrowRight size={11} className="shrink-0 text-faint" />
                      <TagLabel
                        tag={rule.target}
                        size={13}
                        className="min-w-0 shrink-0"
                        textClassName="text-[12px] font-medium text-ink"
                      />
                      {rule.comment && (
                        <span className="min-w-0 truncate text-[11.5px] text-faint">{rule.comment}</span>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {!filterQuery && (
                        <>
                          <button
                            type="button"
                            aria-label="上移"
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                            className={iconButtonClass('neutral')}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            aria-label="下移"
                            disabled={index === rules.length - 1}
                            onClick={() => move(index, 1)}
                            className={iconButtonClass('neutral')}
                          >
                            <ArrowDown size={13} />
                          </button>
                        </>
                      )}
                      <InlineConfirm size="xs" label="删除" confirmLabel="确认" onConfirm={() => remove(rule)} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* 右栏：规则集 */}
        <section className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-semibold text-ink">规则集</h2>
            <span className="font-mono text-[11px] text-faint tabular-nums">
              已启用 {enabledSetCount}/{ruleSets.length}
            </span>
          </div>

          {ruleSets.length === 0 ? (
            <p className="py-6 text-[12.5px] text-faint">当前配置没有规则集</p>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-line bg-sheet/85 shadow-tile">
              <ul className="divide-y divide-line-soft">
                {ruleSets.map((set) => (
                  <li
                    key={set.id}
                    className={cn(
                      'flex items-center gap-3 px-3.5 py-2.5 transition-opacity',
                      !set.enabled && 'opacity-60',
                    )}
                  >
                    <JadeSwitch
                      size="sm"
                      checked={set.enabled}
                      ariaLabel={`启用规则集 ${set.tag}`}
                      onChange={(enabled) =>
                        void save(
                          { ruleSets: ruleSets.map((item) => (item.id === set.id ? { ...item, enabled } : item)) },
                          enabled ? `已启用 ${set.tag}` : `已停用 ${set.tag}`,
                        )
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[12.5px] font-medium text-ink">{set.tag}</span>
                        <span className="shrink-0 font-mono text-[10px] text-faint uppercase">
                          {set.format === 'binary' ? 'SRS' : 'SRC'}
                        </span>
                      </div>
                      {set.url && (
                        <p className="mt-0.5 truncate font-mono text-[11px] text-faint" title={set.url}>
                          {set.url}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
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
