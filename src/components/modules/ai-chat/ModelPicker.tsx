/*
 * 输入台的「模型 / 渠道」切换器（底层基于 shadcn Popover 原语）。
 *
 * 只做一件事：把 aiChannel 里已经维护好的「渠道 → 已勾选模型」摊平成一张下拉清单。
 * 渠道与模型的增删、拉取缓存全在设置页（AiChannelPanel）里做；这里切过去之后，
 * 等价于在设置页选中那个渠道 + 那个模型后再保存 —— 直接复用 switchAiChannel +
 * saveAiChannel，保证单独存的 key / baseUrl 不会被弄混。
 */

import { useEffect, useMemo, useState, type FC } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../../ui/shadcn/popover'
import {
  aiPickerChannels,
  getCachedAiChannel,
  pickerModelsFor,
  saveAiChannel,
  subscribeAiChannel,
  switchAiChannel,
  type AiChannelConfig,
} from '../../../utils/aiChannel'
import { ComposerTextButton } from './ChatThreadView'

interface ModelOption {
  channelId: string
  channelLabel: string
  model: string
}

export const ModelPicker: FC = () => {
  const [config, setConfig] = useState<AiChannelConfig>(() => getCachedAiChannel())
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState('')

  useEffect(() => subscribeAiChannel(setConfig), [])

  /*
   * 摊平清单。没有 Key 的渠道也列出来 —— 用户点过去之后可以回设置页填，
   * 隐藏它们反而会让「为什么我的渠道不见了」变成另一个要排查的问题。
   */
  const options = useMemo<ModelOption[]>(() => {
    const list: ModelOption[] = []
    for (const channel of aiPickerChannels(config)) {
      for (const model of pickerModelsFor(config, channel.id)) {
        list.push({ channelId: channel.id, channelLabel: channel.label, model })
      }
    }
    return list
  }, [config])

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return options
    return options.filter(
      (o) => o.model.toLowerCase().includes(kw) || o.channelLabel.toLowerCase().includes(kw),
    )
  }, [options, keyword])

  const activeChannel = config.activeChannel || ''
  const showChannel = config.showChannelInPicker !== false

  const handlePick = async (option: ModelOption) => {
    setOpen(false)
    const switched = switchAiChannel(config, option.channelId)
    await saveAiChannel({ ...switched, model: option.model })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ComposerTextButton active={open} title="切换渠道与模型">
          <span className="max-w-[200px] truncate font-mono">
            {config.model || '未选择模型'}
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
        className="flex w-72 flex-col overflow-hidden p-0"
      >
        <div className="flex items-center gap-2 border-b border-[var(--cf-line)] bg-[var(--cf-glass-fill)] px-3 py-2">
          <Search size={12} className="shrink-0 text-[var(--cf-faint)]" />
          <input
            autoFocus
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索模型或渠道…"
            className="w-full bg-transparent text-xs text-[var(--cf-ink)] outline-none placeholder:text-[var(--cf-faint)]"
          />
        </div>

        <div className="no-scrollbar max-h-64 overflow-y-auto p-1">
          {filtered.length === 0 ? (
            <div className="py-6 text-center text-[11px] text-[var(--cf-muted)]">
              没有可用模型，去设置里勾选
            </div>
          ) : (
            filtered.map((option) => {
              const isActive =
                option.channelId === activeChannel && option.model === config.model
              return (
                <button
                  key={`${option.channelId}::${option.model}`}
                  type="button"
                  onClick={() => void handlePick(option)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                    isActive
                      ? 'bg-[var(--cf-wash)] text-[var(--cf-ink)] font-semibold'
                      : 'text-[var(--cf-ink)] hover:bg-[var(--cf-wash)]/70'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-mono text-[var(--cf-ink)]">
                      {option.model}
                    </span>
                    {showChannel ? (
                      <span className="block truncate text-[10.5px] text-[var(--cf-muted)] font-normal">
                        {option.channelLabel}
                      </span>
                    ) : null}
                  </span>
                  {isActive ? <Check size={12} className="shrink-0 text-[var(--cf-accent)]" /> : null}
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
