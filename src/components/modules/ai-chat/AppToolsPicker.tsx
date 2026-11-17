/*
 * 智聊输入台「应用工具」勾选器。
 *
 * 不再是一键全开：按分组列出注册表里的工具，用户勾哪些，本轮请求就带哪些。
 * 勾选状态落 uiPrefsStore，跨会话记住。
 */

import { useEffect, useMemo, useRef, useState, type FC } from 'react'
import { Check, ChevronDown, Wrench } from 'lucide-react'
import { Checkbox } from '../../ui/Checkbox'
import { useUiPrefsStore } from '../../../store/uiPrefsStore'
import {
  APP_TOOL_GROUPS,
  DEFAULT_ENABLED_APP_TOOLS,
  allCatalogToolNames,
} from '../../../utils/aiAppTools/catalog'
import { getAppTool } from '../../../utils/aiAppTools'
import { ComposerTextButton } from './ChatThreadView'

export const AppToolsPicker: FC = () => {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null!)
  const enabled = useUiPrefsStore((s) => s.enabledAiAppTools)
  const setEnabled = useUiPrefsStore((s) => s.setEnabledAiAppTools)
  const toggle = useUiPrefsStore((s) => s.toggleAiAppTool)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const enabledSet = useMemo(() => new Set(enabled), [enabled])
  const allNames = useMemo(() => allCatalogToolNames(), [])
  const knownEnabledCount = useMemo(
    () => allNames.filter((n) => enabledSet.has(n)).length,
    [allNames, enabledSet],
  )

  const groups = useMemo(
    () =>
      APP_TOOL_GROUPS.map((g) => ({
        ...g,
        items: g.toolNames
          .map((name) => {
            const tool = getAppTool(name)
            if (!tool) return null
            return { name, label: tool.label, description: tool.description }
          })
          .filter((x): x is { name: string; label: string; description: string } => Boolean(x)),
      })).filter((g) => g.items.length > 0),
    [],
  )

  return (
    <div className="relative" ref={containerRef}>
      <ComposerTextButton
        active={open || knownEnabledCount > 0}
        onClick={() => setOpen((v) => !v)}
        title="选择本轮允许 AI 调用的应用工具"
      >
        <Wrench size={12} />
        <span>
          应用工具
          {knownEnabledCount > 0 ? ` · ${knownEnabledCount}` : ''}
        </span>
        <ChevronDown
          size={11}
          className={open ? 'rotate-180 transition-transform' : 'transition-transform'}
        />
      </ComposerTextButton>

      {open ? (
        <div className="absolute bottom-full left-0 z-50 mb-2 flex max-h-[min(420px,70vh)] w-80 flex-col overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-xl">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-3 py-2">
            <div className="text-[12px] font-medium text-zinc-700">勾选可用工具</div>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                className="text-zinc-500 hover:text-zinc-800"
                onClick={() => setEnabled([...DEFAULT_ENABLED_APP_TOOLS])}
              >
                恢复默认
              </button>
              <button
                type="button"
                className="text-zinc-500 hover:text-zinc-800"
                onClick={() => setEnabled([...allNames])}
              >
                全选
              </button>
              <button
                type="button"
                className="text-zinc-500 hover:text-zinc-800"
                onClick={() => setEnabled([])}
              >
                清空
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-2 py-2">
            {groups.map((group) => (
              <div key={group.id} className="mb-2 last:mb-0">
                <div className="px-1.5 py-1 text-[10.5px] font-medium tracking-wide text-zinc-400 uppercase">
                  {group.label}
                </div>
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => {
                    const checked = enabledSet.has(item.name)
                    return (
                      <div
                        key={item.name}
                        className="rounded-lg px-1.5 py-1 hover:bg-zinc-50"
                        title={item.description}
                      >
                        <Checkbox
                          size="sm"
                          checked={checked}
                          onChange={(on) => toggle(item.name, on)}
                          label={
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="flex items-center gap-1.5 text-[12.5px] text-zinc-700">
                                {item.label}
                                {checked ? (
                                  <Check size={11} className="text-emerald-500" />
                                ) : null}
                              </span>
                              <span className="line-clamp-2 text-[10.5px] leading-snug font-normal text-zinc-400">
                                {item.description}
                              </span>
                            </span>
                          }
                        />
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-zinc-100 px-3 py-1.5 text-[10.5px] text-zinc-400">
            未勾选的工具不会发给模型；持仓数据只读，不会下单。
          </div>
        </div>
      ) : null}
    </div>
  )
}
