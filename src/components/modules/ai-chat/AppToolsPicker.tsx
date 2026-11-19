/*
 * 智聊输入台「应用工具」勾选器（底层基于 shadcn Popover 原语）。
 *
 * 按分组列出注册表里的工具，用户勾哪些，本轮请求就带哪些。
 * 勾选状态落 uiPrefsStore，跨会话记住。
 */

import { useMemo, useState, type FC } from 'react'
import { Check, ChevronDown, Wrench } from 'lucide-react'
import { Checkbox } from '../../ui/Checkbox'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../../ui/shadcn/popover'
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
  const enabled = useUiPrefsStore((s) => s.enabledAiAppTools)
  const setEnabled = useUiPrefsStore((s) => s.setEnabledAiAppTools)
  const toggle = useUiPrefsStore((s) => s.toggleAiAppTool)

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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ComposerTextButton
          active={open || knownEnabledCount > 0}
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
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="flex max-h-[min(420px,70vh)] w-80 flex-col overflow-hidden p-0"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#E6E6E3] bg-[#FBFBFA] px-3 py-2">
          <div className="text-xs font-semibold text-[#191918]">勾选可用工具</div>
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              className="text-[#787774] hover:text-[#191918] cursor-pointer"
              onClick={() => setEnabled([...DEFAULT_ENABLED_APP_TOOLS])}
            >
              恢复默认
            </button>
            <button
              type="button"
              className="text-[#787774] hover:text-[#191918] cursor-pointer"
              onClick={() => setEnabled([...allNames])}
            >
              全选
            </button>
            <button
              type="button"
              className="text-[#787774] hover:text-[#191918] cursor-pointer"
              onClick={() => setEnabled([])}
            >
              清空
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2">
          {groups.map((group) => (
            <div key={group.id} className="mb-2 last:mb-0">
              <div className="px-1.5 py-1 text-[10px] font-semibold tracking-wider text-[#787774] uppercase">
                {group.label}
              </div>
              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const checked = enabledSet.has(item.name)
                  return (
                    <div
                      key={item.name}
                      className="rounded-lg px-1.5 py-1 hover:bg-[#F3F3F1]/70"
                      title={item.description}
                    >
                      <Checkbox
                        size="sm"
                        checked={checked}
                        onChange={(on) => toggle(item.name, on)}
                        label={
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="flex items-center gap-1.5 text-xs font-medium text-[#191918]">
                              {item.label}
                              {checked ? (
                                <Check size={11} className="text-[#22C55E]" />
                              ) : null}
                            </span>
                            <span className="line-clamp-2 text-[10.5px] leading-snug font-normal text-[#787774]">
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

        <div className="border-t border-[#E6E6E3] bg-[#FBFBFA] px-3 py-1.5 text-[10.5px] text-[#787774]">
          未勾选的工具不会发给模型；持仓数据只读，不会下单。
        </div>
      </PopoverContent>
    </Popover>
  )
}
