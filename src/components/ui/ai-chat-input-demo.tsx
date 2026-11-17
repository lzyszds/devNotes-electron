import { PromptInput } from './ai-chat-input'

/** 独立展示组件；实际智聊使用真实渠道配置与消息发送逻辑。 */
export default function PromptInputDemo() {
  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden" style={{ backgroundImage: 'radial-gradient(125% 125% at 50% 101%, #f55702 10.5%, #f57802 16%, #f58c02 17.5%, #f5aa64 25%, #eeaeca 40%, #cab3d6 65%, #94c9e9 100%)' }}>
      <div className="z-10 flex w-full max-w-lg justify-center p-4">
        <PromptInput placeholder="Ask anything..." onSubmit={(message, meta) => console.log('Message Submitted:', message, meta)} />
      </div>
    </div>
  )
}
