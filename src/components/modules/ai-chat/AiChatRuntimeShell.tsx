/*
 * 智聊的 assistant-ui 接入层（最小侵入）。
 *
 * 这里只做「接库」的三件事，消息长什么样、输入台长什么样都不归它管：
 *
 * 1. 用 useExternalStoreRuntime 把 AiChatTool 落库的消息挂给 assistant-ui；
 * 2. 把 runtime 的回调（发送 / 重新生成 / 编辑 / 删除 / 停止 / 加载更早）转给 AiChatTool；
 * 3. 把「流式中的半截回复」也接到 runtime 上（见 toStreamingMessage）。
 *
 * 之所以要第 3 条：如果流式内容画在 runtime 外面，一旦正文有代码块或列表，
 * 流式结束时就会从「另一套渲染」整块跳成 assistant-ui 的排版，视觉上是断的。
 * 现在流式那条消息就是 runtime 里的真实消息（status 为 running），流式增量与
 * 最终落库共用同一套渲染，结束时只换数据不换组件。
 */

import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import {
  AssistantRuntimeProvider,
  useAui,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessageLike,
} from '@assistant-ui/react'
import type { AiChatMessage } from '../../../utils/aiChatStorage'

/** ThreadMessageLike 里 content 的单个 part 类型 */
type Part = NonNullable<Exclude<ThreadMessageLike['content'], string>>[number]

/** 从 AppendMessage（新发 / 编辑提交）里取文本 */
function textOfAppend(message: AppendMessage): string {
  return message.content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

/**
 * 一条已落库消息 → runtime 消息。
 *
 * 推理内容放在正文之前，渲染层会把它折成一条轻量时间轴；正文一个 text part。
 * 助手消息的 status 标 complete：这是历史消息，库不需要再给它画「生成中」。
 *
 * status 只给 assistant 带 —— 库里 fromThreadMessageLike 遇到 user 消息带 status 会直接抛
 * 「status is only supported for assistant messages」，整块消息区随之崩掉。
 */
function toThreadMessage(msg: AiChatMessage): ThreadMessageLike {
  const parts: Part[] = []
  if (msg.reasoningContent?.trim()) {
    parts.push({ type: 'reasoning', text: msg.reasoningContent } as Part)
  }
  // 历史里的图片附件直接当图片 part 渲染（模型回复一般没有，用户消息会有）
  for (const image of msg.images ?? []) {
    parts.push({ type: 'image', image: image.dataUrl, filename: image.name } as Part)
  }
  if (msg.content) parts.push({ type: 'text', text: msg.content })

  return {
    // 保留原 id：切会话 / 重新生成后库靠它保住行的身份与滚动位置
    id: msg.id,
    role: msg.role,
    content: parts,
    createdAt: new Date(msg.createdAt),
    ...(msg.role === 'assistant'
      ? { status: { type: 'complete', reason: 'stop' } as const }
      : {}),
    // 引用标签、模型名、首字 / 耗时这些项目专属数据走 custom，渲染层按需取
    metadata: { custom: messageCustom(msg) },
  }
}

/** 流式中的半截回复 → runtime 消息（status running，渲染层据此显示「思考中」） */
function toStreamingMessage(msg: AiChatMessage): ThreadMessageLike {
  const parts: Part[] = []
  if (msg.reasoningContent?.trim()) {
    parts.push({ type: 'reasoning', text: msg.reasoningContent } as Part)
  }
  if (msg.content) parts.push({ type: 'text', text: msg.content })
  return {
    id: msg.id,
    role: 'assistant',
    // 刚发出、还没收到任何字节时也给一个空 text part，消息在列表里才有落点
    content: parts.length ? parts : [{ type: 'text', text: '' }],
    createdAt: new Date(msg.createdAt),
    status: { type: 'running' },
    metadata: { custom: messageCustom(msg) },
  }
}

/** 渲染层从 message.metadata.custom 里读的项目专属字段 */
export type ChatMessageCustom = {
  contextPills: { icon?: string; label: string }[] | undefined
  model: string | undefined
  firstTokenMs: number | undefined
  elapsedMs: number | undefined
  toolCalls: AiChatMessage['toolCalls']
}

function messageCustom(msg: AiChatMessage): Record<string, unknown> {
  return {
    contextPills: msg.contextPills,
    model: msg.model,
    firstTokenMs: msg.firstTokenMs,
    elapsedMs: msg.elapsedMs,
    toolCalls: msg.toolCalls,
  }
}

export interface ChatComposerApi {
  /** 把草稿塞回输入框（发送失败时用） */
  setText: (text: string) => void
  /** 把光标放回输入框（快捷标签插入、发送失败后） */
  focus: () => void
}

export interface AiChatRuntimeShellProps {
  /** 尾部窗口内的已落库消息 */
  messages: AiChatMessage[]
  /** 正在流式生成的那条助手消息（没在生成就是 null） */
  streamingMessage: AiChatMessage | null
  hasEarlier: boolean
  onLoadEarlier: () => Promise<void> | void
  onSend: (text: string) => Promise<void> | void
  onCancel: () => void
  /** 库给的是被重生成那条助手消息的 parentId（即它的上一条用户消息） */
  onReload: (parentId: string | null) => void
  onEditMessage: (userMessageId: string, content: string) => void
  onDeleteMessage: (messageId: string) => void
  /** 拿到输入台控制口（发送失败回填草稿） */
  onComposerReady?: (api: ChatComposerApi) => void
  children: ReactNode
}

/** 拿到 aui 控制器后交给外层（只在挂载 / 控制器变化时回调一次） */
function ComposerBridge({ onReady }: { onReady: (api: ChatComposerApi) => void }) {
  const aui = useAui()
  useEffect(() => {
    onReady({
      setText: (text: string) => aui.composer.setText(text),
      focus: () => {
        const input = document.querySelector<HTMLTextAreaElement>('[data-slot="aui_composer-input"]')
        input?.focus()
      },
    })
  }, [aui, onReady])
  return null
}

export function AiChatRuntimeShell(props: AiChatRuntimeShellProps) {
  const { messages, streamingMessage, hasEarlier } = props

  // runtime 的回调只绑一次，闭包用 ref 转到最新 props，避免每次输入都重建 runtime
  const handlers = useRef(props)
  handlers.current = props

  /*
   * 交给库的消息列表：落库历史 +（可选）流式中的那一条。
   * useMemo 稳住数组身份，父组件因输入框而重渲时不会让 runtime 重算整张表。
   */
  const storeMessages = useMemo(
    () => (streamingMessage ? [...messages, streamingMessage] : messages),
    [messages, streamingMessage],
  )

  /*
   * 流式那条消息在 store 里的位置不固定（新消息是追加，重新生成是覆盖），
   * 所以按 id 决定用哪种转换，而不是按下标。
   */
  const streamingId = streamingMessage?.id
  const convertMessage = useMemo(
    () => (message: AiChatMessage) =>
      streamingId && message.id === streamingId
        ? toStreamingMessage(message)
        : toThreadMessage(message),
    [streamingId],
  )

  const runtime = useExternalStoreRuntime<AiChatMessage>({
    messages: storeMessages,
    isRunning: Boolean(streamingMessage),
    convertMessage,
    onNew: async (message) => {
      const text = textOfAppend(message)
      if (text.trim()) await handlers.current.onSend(text)
    },
    onEdit: async (message) => {
      // 编辑提交里 parentId 指向被编辑的那条用户消息
      const id = message.parentId
      if (id) handlers.current.onEditMessage(id, textOfAppend(message))
    },
    onReload: async (parentId) => {
      handlers.current.onReload(parentId ?? null)
    },
    onDelete: async (messageId) => {
      handlers.current.onDeleteMessage(messageId)
    },
    onCancel: async () => {
      handlers.current.onCancel()
    },
    // 「加载更早」由外层撑大渲染窗口（同步 setState），包成 Promise 以符合库的签名
    hasEarlier,
    onLoadEarlier: async () => {
      await handlers.current.onLoadEarlier()
    },
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {props.onComposerReady ? <ComposerBridge onReady={props.onComposerReady} /> : null}
      {props.children}
    </AssistantRuntimeProvider>
  )
}
