/*
 * 展示层的「tag → 图标 + 文案」映射。
 *
 * sing-box 的出站 tag（'🚀 节点选择'、'🇭🇰 高级 专线 香港 01'）是配置里的标识符，
 * 规则、内核、Clash API 全都按原字符串匹配，所以底层字符串一个字节都不能动 ——
 * 这里只负责把同一串 tag 画成人能读的样子：
 * - emoji / 国旗从文案里摘掉，换成 lucide 图标或地区徽章；
 * - 摘掉 emoji 后留下的空隙收拢（否则 '🚀 节点选择' 会变成 '  节点选择'）；
 * - 完整原串挂到 title 上，出问题时还能跟内核日志里的 tag 对上。
 *
 * 为什么不让 emoji 直接当字形用：emoji 的宽度、基线、字体回退都不受控，
 * 一个国旗在 13px 的行里能占掉两个汉字的位置，落到等宽字体里还会因为
 * 回退链不同而左右抖动；摘掉之后行高、截断、省略号的位置才稳定。
 */
import type { ComponentType } from 'react'
import { Ban, Bot, Clapperboard, Fish, Globe, Laptop, ShieldBan, Waypoints, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { TWEMOJI_FLAGS } from '../proxy/components/twemojiFlags'

type IconComponent = ComponentType<{ size?: number | string; className?: string }>

/** 地区码 → 中文名。节点名里的国旗摘掉后，用它把归属补回可读的文字 */
export const REGION_LABEL: Record<string, string> = {
  HK: '香港', TW: '台湾', JP: '日本', SG: '新加坡', KR: '韩国', US: '美国',
  UK: '英国', GB: '英国', DE: '德国', MY: '马来西亚', CA: '加拿大', AU: '澳洲', FR: '法国',
  NL: '荷兰', RU: '俄罗斯', IN: '印度', TR: '土耳其', TH: '泰国', VN: '越南',
  PH: '菲律宾', ID: '印尼', AR: '阿根廷', BR: '巴西', CH: '瑞士', SE: '瑞典',
  FI: '芬兰', PL: '波兰', IE: '爱尔兰', IT: '意大利', ES: '西班牙', AE: '阿联酋',
  ZA: '南非', EG: '埃及', HU: '匈牙利', IL: '以色列', UA: '乌克兰', NG: '尼日利亚',
  PK: '巴基斯坦', MD: '摩尔多瓦', CN: '中国',
}

/*
 * 覆盖三类字符：区域指示符（国旗）、象形 emoji、杂项符号（⚡🛑 这类），
 * 外加把它们粘成序列的变体选择符 / ZWJ / 肤色修饰符。
 * 只摘 emoji，CJK 标点与 ASCII 一个都不碰 —— 节点名里的 [0.2]、· 都要留着。
 */
const EMOJI_PATTERN =
  /[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/gu

/** 摘掉 emoji 并收拢空隙；整串只有 emoji 时保留原样，避免把条目名清空 */
export function stripEmoji(text: string): string {
  if (!text) return ''
  const cleaned = text.replace(EMOJI_PATTERN, '').replace(/\s+/g, ' ').trim()
  return cleaned || text.trim()
}

/** 国旗（区域指示符对）→ ISO 地区码；解析层没认出地区时用它兜底 */
export function regionFromFlag(text: string): string {
  const match = text.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)
  if (!match) return ''
  return [...match[0]]
    .map((char) => String.fromCharCode(0x41 + ((char.codePointAt(0) ?? 0x1f1e6) - 0x1f1e6)))
    .join('')
}

/*
 * 策略组语义 → 图标。tag 是用户可改的（自定义组名），所以按关键词匹配而不是
 * 精确匹配：换了组名、少了 emoji 也能落到同一个图标上。
 */
const GROUP_ICONS: Array<[RegExp, IconComponent]> = [
  [/节点|选择|proxy|select/i, Waypoints],
  [/测速|自动|urltest|fallback|auto/i, Zap],
  [/\bAI\b|智能|openai|claude|gemini/i, Bot],
  [/流媒体|奈飞|netflix|disney|youtube|media|stream/i, Clapperboard],
  [/apple|苹果|开发/i, Laptop],
  [/广告|拦截|adblock|ads/i, ShieldBan],
  [/漏网|兜底|final|其他/i, Fish],
]

/** 组 tag 对应的图标；认不出来统一给「节点选择」那套 */
export function groupIconOf(tag: string, icon?: string): IconComponent {
  const text = `${tag} ${icon ?? ''}`
  for (const [pattern, Icon] of GROUP_ICONS) if (pattern.test(text)) return Icon
  return Waypoints
}

/** 内置出站（DIRECT / REJECT）走固定图标，不跟策略组的关键词表混在一起 */
export function builtinIconOf(tag: string): IconComponent | null {
  if (tag === 'DIRECT') return Globe
  if (tag === 'REJECT') return Ban
  return null
}

export function isBuiltinTag(tag: string): boolean {
  return tag === 'DIRECT' || tag === 'REJECT'
}

/**
 * 一行 tag：图标 + 干净文案。
 * 图标只是语义提示，不占可读宽度，所以 aria-hidden；原串放 title 供核对。
 */
export function TagLabel({
  tag,
  icon,
  size = 14,
  className,
  textClassName,
}: {
  tag: string
  icon?: string
  size?: number
  className?: string
  textClassName?: string
}) {
  const Icon = builtinIconOf(tag) ?? groupIconOf(tag, icon)
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={tag}>
      <Icon size={size} className="shrink-0 text-ink-muted" aria-hidden />
      <span className={cn('truncate', textClassName)}>{stripEmoji(tag)}</span>
    </span>
  )
}

/** Twemoji 国旗矢量图标（数据源自 @iconify-json/twemoji，全平台渲染一致） */
export function CountryFlag({ code, size = 14, className }: { code: string; size?: number; className?: string }) {
  const upper = code?.toUpperCase()
  const body = upper ? TWEMOJI_FLAGS[upper] : undefined
  if (!body) return null
  return (
    <svg
      viewBox="0 0 36 36"
      width={size}
      height={size}
      aria-hidden
      className={cn('inline-block shrink-0 align-middle', className)}
      dangerouslySetInnerHTML={{ __html: body }}
    />
  )
}

/** 地区徽章：Twemoji 国旗 + 中文地区名 tag */
export function RegionBadge({ code, className }: { code: string; className?: string }) {
  if (!code) return null
  const upper = code.toUpperCase()
  const label = REGION_LABEL[upper]
  const hasFlag = Boolean(TWEMOJI_FLAGS[upper])
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-line bg-wash px-1.5 text-[11px] font-medium text-ink-muted',
        className,
      )}
      title={label ? `${label}（${upper}）` : upper}
    >
      {hasFlag && <CountryFlag code={upper} size={13} />}
      <span>{label ?? upper}</span>
    </span>
  )
}
