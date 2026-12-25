export type Mapping = {
  expose: { id: string; name: string }[]
  route: Record<string, string>
  upstream: Record<string, string>
}

export const MAP: Mapping = {
  expose: [
    { id: "claude-haiku-4-5", name: "Haiku -> grok-4.7" },
    { id: "claude-hex-646565707365656b2d666c617368", name: "Claude Desktop -> DeepSeek Flash" },
    { id: "claude-hex-646565707365656b2d76342d70726f", name: "Claude Desktop -> DeepSeek V4 Pro" },
    { id: "claude-hex-6770742d362e332d6173747261", name: "Claude Desktop -> GPT-6.3 Astra" },
    { id: "claude-hex-6770742d362e33736f6c", name: "Claude Desktop -> GPT-6.3 Sol" },
    { id: "claude-hex-67726f6b2d342e37", name: "Claude Desktop -> Grok 4.7" },
    { id: "claude-opus-4-5", name: "Opus -> claude-smart-ops" },
    { id: "claude-smart-ops", name: "Claude Smart Ops (qlink)" },
    { id: "claude-sonnet-4-5", name: "Sonnet -> deepseek-v4-pro" },
    { id: "deepseek-flash", name: "DeepSeek Flash" },
    { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
    { id: "gpt-6.3-astra", name: "GPT-6.3 Astra" },
    { id: "gpt-6.3sol", name: "GPT-6.3 Sol" },
    { id: "grok-4.7", name: "Grok 4.7" },
    { id: "claude-mmx-opus-4-5", name: "Opus 4.5 (MiniMax)" },
  ],
  route: {
    "claude-smart-ops": "deepseek-v4-pro",
    "claude-opus-*": "claude-opus-4-5",
    "claude-sonnet-*": "claude-sonnet-4-5",
    "claude-haiku-*": "claude-haiku-4-5",
    "claude-*": "claude-opus-4-5",
    "grok-*": "grok-4.7",
    "grok-4.7": "grok-4.7",
    "deepseek-v4-pro": "deepseek-v4-pro",
    "deepseek-flash": "deepseek-flash",
    "gpt-6.3-astra": "gpt-6.3-astra",
    "gpt-6.3sol": "gpt-6.3sol",
    "claude-hex-67726f6b2d342e37": "grok-4.7",
    "claude-hex-646565707365656b2d666c617368": "deepseek-flash",
    "claude-hex-6770742d362e332d6173747261": "gpt-6.3-astra",
    "claude-hex-6770742d362e33736f6c": "gpt-6.3sol",
    "claude-hex-646565707365656b2d76342d70726f": "deepseek-v4-pro",
  },
  upstream: {
    "claude-opus-4-5": "claude-smart-ops",
    "claude-sonnet-4-5": "deepseek-v4-pro",
    "claude-haiku-4-5": "grok-4.7",
    "grok-4.7": "grok-4.7",
    "claude-smart-ops": "deepseek-v4-pro",
    "deepseek-v4-pro": "deepseek-v4-pro",
    "deepseek-flash": "deepseek-flash",
    "gpt-6.3-astra": "gpt-6.3-astra",
    "gpt-6.3sol": "gpt-6.3sol",
    "claude-hex-67726f6b2d342e37": "grok-4.7",
    "claude-hex-646565707365656b2d666c617368": "deepseek-flash",
    "claude-hex-6770742d362e332d6173747261": "gpt-6.3-astra",
    "claude-hex-6770742d362e33736f6c": "gpt-6.3sol",
    "claude-hex-646565707365656b2d76342d70726f": "deepseek-v4-pro",
  },
}

export const MINIMAX_MODELS: Record<string, string> = {
  "claude-mmx-opus-4-5": "MiniMax-M4",
}

export function isMinimax(model: unknown): model is string {
  return typeof model === "string" && Object.hasOwn(MINIMAX_MODELS, model)
}

export function toExposed(model: unknown): string {
  if (typeof model !== "string" || !model) return MAP.expose[0].id
  if (MAP.route[model]) return MAP.route[model]
  for (const [pattern, target] of Object.entries(MAP.route)) {
    if (pattern.endsWith("*") && model.startsWith(pattern.slice(0, -1))) return target
  }
  return MAP.expose[0].id
}

export function toUpstream(exposed: string): string {
  return MAP.upstream[exposed] ?? exposed
}
