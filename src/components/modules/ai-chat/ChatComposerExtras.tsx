/*
 * 智聊输入台里的小控件。
 *
 * 它们都长在 ChatThreadView 的 ComposerExtra 插槽里，形态统一是「无边框文字微按钮」：
 * 平时只有浅灰字，激活时才亮一点主题色（见 ChatThreadView 的 ComposerTextButton）。
 *
 * 单独成文件，是为了让 AiChatTool 里剩下的全是业务接线（发送 / 重生成 / 引用 / 滚动），
 * 不被几条几乎一样的按钮撑到看不清主线。
 */

import type { FC, ReactNode } from 'react'
import { BrainCircuit, Globe } from 'lucide-react'
import { ComposerTextButton } from './ChatThreadView'

/** 深度思考 / 联网检索这类布尔开关 */
export const ComposerToggle: FC<{
  active: boolean
  icon: ReactNode
  label: string
  title?: string
  onClick: () => void
}> = ({ active, icon, label, title, onClick }) => (
  <ComposerTextButton active={active} onClick={onClick} title={title}>
    {icon}
    <span>{label}</span>
  </ComposerTextButton>
)

export const ThinkingToggle: FC<{ active: boolean; onClick: () => void }> = ({ active, onClick }) => (
  <ComposerToggle
    active={active}
    icon={<BrainCircuit size={12} />}
    label="深度思考"
    title="让模型先做推理再回答"
    onClick={onClick}
  />
)

export const WebSearchToggle: FC<{ active: boolean; onClick: () => void }> = ({ active, onClick }) => (
  <ComposerToggle
    active={active}
    icon={<Globe size={12} />}
    label="联网检索"
    title="要求模型结合联网检索"
    onClick={onClick}
  />
)


