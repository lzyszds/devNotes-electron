/*
 * HTTP 抓包详情查看器。
 *
 * Body 以 base64 下发（主进程要保住二进制），这里按内容类型决定怎么呈现：
 * JSON 美化、图片直接预览、其余尝试按 UTF-8 文本展示。解码失败（二进制）
 * 时不硬显示乱码，只给字节数 —— 乱码比空白更误导。
 */
import { useMemo, useState } from 'react'
import { Copy } from 'lucide-react'
import { Button, iconButtonClass } from '@/components/ui'
import { copyText } from '@/utils/clipboard'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import type { MitmSessionDetail } from '../proxyTypes'

type Side = 'request' | 'response'

function headerText(headers: Record<string, string | string[]>): string {
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`)
    .join('\n')
}

function headerValue(headers: Record<string, string | string[]>, name: string): string {
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name)
  if (!found) return ''
  return Array.isArray(found[1]) ? found[1].join(', ') : found[1]
}

interface DecodedBody {
  text: string | null
  /** JSON 美化后的文本；不是 JSON 时为 null */
  pretty: string | null
  /** 可直接作为 <img> 的 data URL；不是图片时为 null */
  imageUrl: string | null
  bytes: number
}

function decodeBody(base64: string | undefined, contentType: string): DecodedBody {
  if (!base64) return { text: null, pretty: null, imageUrl: null, bytes: 0 }
  let bytes: Uint8Array
  try {
    const binary = atob(base64)
    bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  } catch {
    return { text: null, pretty: null, imageUrl: null, bytes: 0 }
  }
  const imageUrl = /^image\//i.test(contentType) ? `data:${contentType};base64,${base64}` : null
  let text: string | null = null
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = null
  }
  let pretty: string | null = null
  if (text && /json/i.test(contentType)) {
    try {
      pretty = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      pretty = null
    }
  }
  return { text, pretty, imageUrl, bytes: bytes.length }
}

/** 把请求还原成可直接粘贴进终端的 cURL */
function toCurl(detail: MitmSessionDetail): string {
  const { method, url, headers, bodyBase64 } = detail.request
  const lines = [`curl '${url.replace(/'/g, `'\\''`)}'`]
  if (method !== 'GET') lines.push(`  -X ${method}`)
  for (const [name, value] of Object.entries(headers)) {
    const joined = Array.isArray(value) ? value.join(', ') : value
    lines.push(`  -H '${name}: ${joined.replace(/'/g, `'\\''`)}'`)
  }
  if (bodyBase64) {
    const decoded = decodeBody(bodyBase64, headerValue(headers, 'content-type'))
    if (decoded.text != null) lines.push(`  --data-raw '${decoded.text.replace(/'/g, `'\\''`)}'`)
  }
  return lines.join(' \\\n')
}

export default function RequestInspector({ detail }: { detail: MitmSessionDetail | null }) {
  const { showToast } = useToast()
  const [side, setSide] = useState<Side>('request')
  const [expanded, setExpanded] = useState(true)

  const view = detail ? (side === 'request' ? detail.request : detail.response) : null
  const contentType = view ? headerValue(view.headers, 'content-type') : ''
  const decoded = useMemo(
    () => (view ? decodeBody(view.bodyBase64, contentType) : null),
    [view, contentType],
  )

  if (!detail || !view || !decoded) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-notion-muted">
        选择左侧一条请求查看详情
      </div>
    )
  }

  const body = decoded.pretty ?? decoded.text
  const truncated = view.bodyTruncated

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text)
    showToast(ok ? `${label}已复制` : '复制失败', ok ? 'default' : 'error')
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-notion-200 px-3">
        <div className="inline-flex items-center gap-0.5 rounded-full bg-notion-150 p-0.5">
          {(['request', 'response'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setSide(item)}
              aria-pressed={side === item}
              className={cn(
                'h-7 cursor-pointer rounded-full px-3 text-[12.5px] transition-all',
                side === item ? 'bg-white font-semibold text-notion-ink shadow-2xs' : 'font-medium text-notion-muted hover:text-notion-ink',
              )}
            >
              {item === 'request' ? '请求' : '响应'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {side === 'request' && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[12.5px] text-notion-muted hover:bg-notion-150 hover:text-notion-ink" onClick={() => void copy(toCurl(detail), 'cURL')}>
              <Copy size={13} />
              复制 cURL
            </Button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="h-7 cursor-pointer rounded-md px-2 text-[12.5px] font-medium text-notion-muted hover:bg-notion-150 hover:text-notion-ink"
          >
            {expanded ? '收起正文' : '展开正文'}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <pre className="whitespace-pre-wrap break-all px-3 py-2 font-mono text-[12.5px] leading-relaxed text-notion-muted">
          {headerText(view.headers) || '（无请求头）'}
        </pre>
        {expanded && (
          <div className="border-t border-notion-200 px-3 py-2">
            {decoded.imageUrl && (
              <img src={decoded.imageUrl} alt="响应图片预览" className="mb-2 max-h-60 max-w-full rounded-lg border border-notion-200" />
            )}
            {body != null ? (
              <div className="relative">
                <button
                  type="button"
                  aria-label="复制正文"
                  onClick={() => void copy(body, '正文')}
                  className={cn(iconButtonClass('neutral'), 'absolute top-0 right-0')}
                >
                  <Copy size={12} />
                </button>
                <pre className="overflow-x-auto pr-8 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap text-notion-ink">
                  {body}
                </pre>
              </div>
            ) : (
              <p className="text-[12.5px] text-notion-muted">
                {decoded.bytes > 0 ? `二进制内容（${decoded.bytes} 字节），无法按文本展示` : '无正文'}
              </p>
            )}
            {truncated && (
              <p className="mt-2 text-[12.5px] text-ochre">正文超过单条上限，已被截断</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
