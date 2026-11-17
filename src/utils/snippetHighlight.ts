/**
 * 代码片段库的语法高亮（shiki）。
 *
 * 为什么不用 monaco-editor：片段库要的只是「着色 + 能复制」，monaco 带着补全、
 * 语法诊断、worker、自己那套主题，为了这几十行界面再挂一份 3MB 级的实现不划算。
 * 项目里笔记早就用 shiki 做了高亮（见 milkdownShiki.ts），这里复用它那套取舍：
 *
 * 1. **独立建一个 highlighter，不与笔记共用。** 那边是编辑器插件的一部分、跟着编辑器
 *    一起按需加载；片段页只有代码块、没有编辑器，硬塞进来会让打开片段页也把整条编辑器
 *    链路拉起来。代价是主题再载入一次，换来两边互不牵连。
 * 2. **只从子路径导入**（`shiki/core`、`shiki/engine/javascript`、`shiki/themes`），理由同
 *    milkdownShiki.ts：顶层入口静态依赖 Oniguruma 的 wasm，asar 里从 file:// 取会出问题。
 * 3. **纯 JS 引擎 + `forgiving`**：少数 grammar 用了 Oniguruma 专有语法，跳过那几条模式
 *    比整块失去配色好。
 * 4. **语言清单沿用 highlightLanguages.ts**：那份清单是打包白名单，只有列进去的语言才会
 *    被打进包里；这里再列一遍等于维护两处，而且很容易漏掉某个语言。
 */
import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { bundledThemes } from 'shiki/themes'
import type { BundledTheme } from 'shiki/themes'
import type { ThemedToken } from '@shikijs/types'
import { getCachedCodeBlockTheme } from './codeBlockTheme'
import { BUNDLED_LANGUAGES } from './highlightLanguages'

/** 认不出 / 未列在打包清单里的语言退到 text：不解析，只给一个主题前景色 */
const FALLBACK_LANG = 'text'

const LANG_IDS = new Map<string, { id: string; load: () => Promise<{ default: unknown }> }>()
for (const { id, aliases, load } of BUNDLED_LANGUAGES) {
  const entry = { id, load }
  LANG_IDS.set(id, entry)
  for (const alias of aliases) LANG_IDS.set(alias, entry)
}

/**
 * 选择器里能选到的语言。片段库里的语言就那么几种，把全部 60 多个都摆出来反而挑不动，
 * 所以只列常用的一组；清单外的语言仍然可以正常着色（按别名解析），只是不能在下拉里选。
 *
 * 值写的是 shiki 的规范 id，展示名直接取清单里的 name。
 */
export const SNIPPET_LANGUAGE_IDS = [
  'shellscript',
  'nginx',
  'json',
  'yaml',
  'docker',
  'sql',
  'python',
  'javascript',
  'typescript',
  'tsx',
  'go',
  'rust',
  'html',
  'css',
  'markdown',
  'ini',
  'toml',
] as const

export const SNIPPET_LANGUAGE_OPTIONS: { id: string; label: string }[] = SNIPPET_LANGUAGE_IDS.map(
  (id) => ({
    id,
    label: BUNDLED_LANGUAGES.find((language) => language.id === id)?.name ?? id,
  }),
)

/** 语言 id（可能是别名）→ 选择器里显示的名字。没法换算时原样返回，别让界面上空着 */
export function snippetLanguageLabel(raw: string): string {
  const id = raw ? LANG_IDS.get(raw.trim().toLowerCase())?.id : undefined
  if (!id) return raw || '未知'
  return BUNDLED_LANGUAGES.find((language) => language.id === id)?.name ?? id
}

/**
 * 选择器里该点亮哪一格。
 *
 * 老片段存的是 `bash` / `sh`，跟 `shellscript` 是同一种语言，不归一的话
 * 选择器里一颗都不亮、看着像没选语言。认不出、或不在上面那排里的，一律按 Shell ——
 * 片段库里九成内容就是命令，这样至少不会出现一片空白。
 */
export function normalizeSnippetLanguage(raw: string): string {
  const id = raw ? LANG_IDS.get(raw.trim().toLowerCase())?.id : undefined
  if (id && (SNIPPET_LANGUAGE_IDS as readonly string[]).includes(id)) return id
  return 'shellscript'
}

/* ==================== highlighter 单例 ==================== */

/** shiki 的 highlighter 单例。第一个片段要着色时才建，之后所有片段共用 */
let highlighterPromise: Promise<HighlighterCore | null> | null = null
let loadedTheme: BundledTheme = getCachedCodeBlockTheme()

/**
 * 载入失败过的语言。失败后必须收敛到 text，否则每次渲染都会重新 import 一次坏掉的 chunk，
 * 而且回退到 text 之后不会再触发失败分支，正好形成收敛点。
 */
const failedLangs = new Set<string>()

async function createHighlighter(): Promise<HighlighterCore | null> {
  try {
    // 同理：只载入当前主题，其余等用户真的换了再 loadTheme，65 套主题各是一个独立 chunk
    return await createHighlighterCore({
      engine: createJavaScriptRegexEngine({ forgiving: true }),
      themes: [await bundledThemes[loadedTheme]()],
      langs: [],
    })
  } catch (error) {
    console.error('[Snippets] shiki 初始化失败，片段将不带语法配色:', error)
    return null
  }
}

function ensureHighlighter(): Promise<HighlighterCore | null> {
  highlighterPromise ??= createHighlighter()
  return highlighterPromise
}

/** 按 id / 别名解析规范语言，载入 grammar；返回 null 表示只能用 text */
async function resolveLanguage(hl: HighlighterCore, raw: string): Promise<string | null> {
  const entry = LANG_IDS.get(raw.trim().toLowerCase())
  if (!entry || failedLangs.has(entry.id)) return null
  if (hl.getLoadedLanguages().includes(entry.id)) return entry.id
  try {
    const mod = await entry.load()
    await hl.loadLanguage(mod as Parameters<HighlighterCore['loadLanguage']>[0])
    return entry.id
  } catch (error) {
    failedLangs.add(entry.id)
    console.error(`[Snippets] 加载 shiki 语言「${entry.id}」失败，该片段退化为单色:`, error)
    return null
  }
}

/* ==================== 对外接口 ==================== */

/** 高亮结果：按行分组的 token */
export interface HighlightedCode {
  /** 每行一组 token，token.content 里可能自带换行 —— 空行要单独补出来 */
  lines: ThemedToken[][]
  /** 外层容器的前景 / 背景，取自主题 */
  fg?: string
  bg?: string
}

const CACHE_LIMIT = 40
const cache = new Map<string, HighlightedCode>()

const cacheKey = (code: string, language: string, theme: BundledTheme) =>
  `${theme}\u0000${language}\u0000${code}`

function remember(key: string, value: HighlightedCode): HighlightedCode {
  // Map 的插入顺序即 LRU 顺序：命中时删掉再写回，队首就是最久未用的
  if (cache.has(key)) cache.delete(key)
  else if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, value)
  return value
}

/**
 * 把一段代码解析成按行分组的 token。
 *
 * 返回 null 表示 highlighter 建不起来（理论上只会在打包/运行时出问题时发生），
 * 调用方按纯文本渲染即可 —— 本来块里就有原始文本，没有配色也不影响复制。
 */
export async function highlightSnippet(
  code: string,
  language: string,
  theme: BundledTheme = loadedTheme,
): Promise<HighlightedCode | null> {
  let key = cacheKey(code, language, theme)
  const cached = cache.get(key)
  if (cached) return remember(key, cached)

  const hl = await ensureHighlighter()
  if (!hl) return null

  if (theme !== loadedTheme) {
    // 换主题：先载入再改记录，顺序反了的话 codeToTokens 会拿到一个没载入的主题直接抛错
    if (!hl.getLoadedThemes().includes(theme)) {
      try {
        await hl.loadTheme(await bundledThemes[theme]())
      } catch (error) {
        console.error(`[Snippets] 载入 shiki 主题「${theme}」失败，沿用当前主题:`, error)
        theme = loadedTheme
      }
    }
    loadedTheme = theme
    // 缓存键里带了主题，混用不会串色；这里只是把旧主题那一批放掉，省内存
    key = cacheKey(code, language, theme)
    if (cache.size > CACHE_LIMIT / 2) cache.clear()
  }

  const lang = (await resolveLanguage(hl, language)) ?? FALLBACK_LANG
  // 解析语法时可能又过了一轮事件循环（chunk 是异步 import 的），主题和最初取的不一定还是同一个
  const resolveTheme = theme === loadedTheme ? theme : loadedTheme
  const store = (result: { tokens: ThemedToken[][]; fg?: string; bg?: string }) =>
    remember(cacheKey(code, language, resolveTheme), {
      lines: result.tokens,
      fg: result.fg,
      bg: result.bg,
    })

  try {
    return store(hl.codeToTokens(code, { lang, theme: resolveTheme }))
  } catch (error) {
    console.error(`[Snippets] 代码高亮失败（language=${lang}），退化为单色:`, error)
    try {
      return store(hl.codeToTokens(code, { lang: FALLBACK_LANG, theme: resolveTheme }))
    } catch {
      return null
    }
  }
}
