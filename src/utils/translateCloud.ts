/*
 * 国内直连官方云翻译适配器：腾讯云机器翻译（TMT）与火山翻译（字节跳动）。
 *
 * 为什么用 Web Crypto API（crypto.subtle）而不引入官方 SDK：
 * 1. 两个 SDK 体积都很大，且在渲染层打包容易带进 Node 专属依赖；
 * 2. TC3-HMAC-SHA256 与火山 HMAC-SHA256 签名逻辑各不到 40 行，纯标准 Web Crypto 即可完成；
 * 3. 请求统一走现有 translateFetch（Electron 主进程代发，无 CORS 问题）。
 */
import { translateFetch } from './translateFetch'

export interface TencentTranslateConfig {
  secretId: string
  secretKey: string
  region?: string
}

export interface VolcengineTranslateConfig {
  accessKeyId: string
  secretAccessKey: string
}

export interface CloudTranslateOutcome {
  ok: boolean
  text?: string
  error?: string
}

const CLOUD_TIMEOUT_MS = 10_000

const encoder = new TextEncoder()

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function sha256Hex(message: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(message))
  return toHex(hash)
}

async function hmacSha256(key: string | ArrayBuffer, message: string): Promise<ArrayBuffer> {
  const keyBytes = typeof key === 'string' ? encoder.encode(key) : key
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message))
}

function utcDateStamp(timestampSec: number): string {
  const d = new Date(timestampSec * 1000)
  return d.toISOString().slice(0, 10)
}

function volcAmzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '')
}

/* ---------------- 腾讯云机器翻译（TMT，每月 500 万字符免费） ---------------- */

const TENCENT_LANG_MAP: Record<string, string> = {
  auto: 'auto',
  zh: 'zh',
  'zh-TW': 'zh-TW',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  es: 'es',
  ru: 'ru',
  pt: 'pt',
  it: 'it',
  ar: 'ar',
  vi: 'vi',
  th: 'th',
  id: 'id',
  ms: 'ms',
  tr: 'tr',
  hi: 'hi',
}

export async function translateWithTencent(
  text: string,
  sourceLang: string,
  targetLang: string,
  config: TencentTranslateConfig,
  signal?: AbortSignal,
): Promise<CloudTranslateOutcome> {
  if (signal?.aborted) return { ok: false, error: '已取消' }
  if (!text.trim()) return { ok: true, text }

  const secretId = config.secretId.trim()
  const secretKey = config.secretKey.trim()
  const region = (config.region || 'ap-guangzhou').trim() || 'ap-guangzhou'
  if (!secretId || !secretKey) {
    return { ok: false, error: '未填写腾讯云 SecretId / SecretKey' }
  }

  const host = 'tmt.tencentcloudapi.com'
  const service = 'tmt'
  const action = 'TextTranslate'
  const version = '2018-03-21'
  const timestamp = Math.floor(Date.now() / 1000)
  const date = utcDateStamp(timestamp)
  const contentType = 'application/json; charset=utf-8'

  const payload = JSON.stringify({
    SourceText: text,
    Source: TENCENT_LANG_MAP[sourceLang] || 'auto',
    Target: TENCENT_LANG_MAP[targetLang] || targetLang,
    ProjectId: 0,
  })

  try {
    const hashedPayload = await sha256Hex(payload)
    const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`
    const signedHeaders = 'content-type;host;x-tc-action'
    const canonicalRequest = [
      'POST',
      '/',
      '',
      canonicalHeaders,
      signedHeaders,
      hashedPayload,
    ].join('\n')

    const credentialScope = `${date}/${service}/tc3_request`
    const stringToSign = [
      'TC3-HMAC-SHA256',
      String(timestamp),
      credentialScope,
      await sha256Hex(canonicalRequest),
    ].join('\n')

    const kDate = await hmacSha256(`TC3${secretKey}`, date)
    const kService = await hmacSha256(kDate, service)
    const kSigning = await hmacSha256(kService, 'tc3_request')
    const signature = toHex(await hmacSha256(kSigning, stringToSign))
    const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const res = await translateFetch(`https://${host}/`, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        Host: host,
        'X-TC-Action': action,
        'X-TC-Version': version,
        'X-TC-Timestamp': String(timestamp),
        'X-TC-Region': region,
        Authorization: authorization,
      },
      body: payload,
      timeout: CLOUD_TIMEOUT_MS,
      signal,
    })

    if (signal?.aborted) return { ok: false, error: '已取消' }
    if (res.status === 0 || res.error) return { ok: false, error: res.error || '腾讯云请求失败' }

    const data = JSON.parse(res.text) as {
      Response?: {
        TargetText?: string
        Error?: { Code?: string; Message?: string }
      }
    }
    const err = data?.Response?.Error
    if (err) return { ok: false, error: `腾讯云 ${err.Code || ''}: ${err.Message || '翻译失败'}` }
    const targetText = data?.Response?.TargetText
    if (typeof targetText !== 'string') return { ok: false, error: '腾讯云返回格式异常' }
    return { ok: true, text: targetText }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '腾讯云翻译失败' }
  }
}

/* ---------------- 火山翻译（字节跳动，每月 200 万字符免费） ---------------- */

const VOLC_LANG_MAP: Record<string, string> = {
  auto: '',
  zh: 'zh',
  'zh-TW': 'zh-Hant',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  es: 'es',
  ru: 'ru',
  pt: 'pt',
  it: 'it',
  ar: 'ar',
  vi: 'vi',
  th: 'th',
  id: 'id',
  ms: 'ms',
  tr: 'tr',
  hi: 'hi',
}

export async function translateWithVolcengine(
  text: string,
  sourceLang: string,
  targetLang: string,
  config: VolcengineTranslateConfig,
  signal?: AbortSignal,
): Promise<CloudTranslateOutcome> {
  if (signal?.aborted) return { ok: false, error: '已取消' }
  if (!text.trim()) return { ok: true, text }

  const accessKeyId = config.accessKeyId.trim()
  const secretAccessKey = config.secretAccessKey.trim()
  if (!accessKeyId || !secretAccessKey) {
    return { ok: false, error: '未填写火山翻译 AccessKey ID / Secret Access Key' }
  }

  const host = 'translate.volcengineapi.com'
  const region = 'cn-north-1'
  const service = 'translate'
  const canonicalQuery = 'Action=TranslateText&Version=2020-06-01'
  const now = new Date()
  const xDate = volcAmzDate(now)
  const shortDate = xDate.slice(0, 8)
  const contentType = 'application/json'

  const bodyObj: Record<string, unknown> = {
    TargetLanguage: VOLC_LANG_MAP[targetLang] || targetLang,
    TextList: [text],
  }
  const src = VOLC_LANG_MAP[sourceLang]
  if (src) bodyObj.SourceLanguage = src
  const payload = JSON.stringify(bodyObj)

  try {
    const hashedPayload = await sha256Hex(payload)
    const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-content-sha256:${hashedPayload}\nx-date:${xDate}\n`
    const signedHeaders = 'content-type;host;x-content-sha256;x-date'
    const canonicalRequest = [
      'POST',
      '/',
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      hashedPayload,
    ].join('\n')

    const credentialScope = `${shortDate}/${region}/${service}/request`
    const stringToSign = [
      'HMAC-SHA256',
      xDate,
      credentialScope,
      await sha256Hex(canonicalRequest),
    ].join('\n')

    const kDate = await hmacSha256(secretAccessKey, shortDate)
    const kRegion = await hmacSha256(kDate, region)
    const kService = await hmacSha256(kRegion, service)
    const kSigning = await hmacSha256(kService, 'request')
    const signature = toHex(await hmacSha256(kSigning, stringToSign))
    const authorization = `HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const res = await translateFetch(`https://${host}/?${canonicalQuery}`, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        Host: host,
        'X-Date': xDate,
        'X-Content-Sha256': hashedPayload,
        Authorization: authorization,
      },
      body: payload,
      timeout: CLOUD_TIMEOUT_MS,
      signal,
    })

    if (signal?.aborted) return { ok: false, error: '已取消' }
    if (res.status === 0 || res.error) return { ok: false, error: res.error || '火山翻译请求失败' }

    const data = JSON.parse(res.text) as {
      TranslationList?: Array<{ Translation?: string }>
      ResponseMetadata?: { Error?: { Code?: string; Message?: string } }
    }
    const err = data?.ResponseMetadata?.Error
    if (err) return { ok: false, error: `火山翻译 ${err.Code || ''}: ${err.Message || '翻译失败'}` }
    const translated = data?.TranslationList?.[0]?.Translation
    if (typeof translated !== 'string') return { ok: false, error: '火山翻译返回格式异常' }
    return { ok: true, text: translated }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '火山翻译失败' }
  }
}
