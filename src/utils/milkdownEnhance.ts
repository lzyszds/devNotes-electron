/**
 * 所见即所得的高级排版增强（容器面板 / 手风琴 / 目录 / 图表 / 行号）。
 *
 * ⚠️ 全部走 ProseMirror 的 **Decoration**（装饰器）机制，绝不再直接往
 * `.milkdown-content` 里插节点或克隆段落。
 *
 * 为什么必须这样：contenteditable 的 DOM 与文档位置之间存在一一映射，
 * 手工 insertBefore / cloneNode / style.display 会让映射错位 —— 表现就是
 * 标记（超链接、下划线等）外溢到正文、光标跳错位置、文字莫名并入链接。
 * 装饰器产出的 DOM 由 ProseMirror 自己托管，它知道哪些不是文档内容，
 * 因此不会污染映射。
 *
 * 具体分工：
 *   - 块级插入（图表卡片、目录卡片、标注头、行号轴、折叠按钮）→ Decoration.widget
 *   - 行/块级换肤（容器面板、标注卡片）                      → Decoration.node
 *   - 隐藏语法标记（::: info、[!NOTE]、[TOC]）               → Decoration.inline
 */
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import type { EditorState } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import type { Mermaid } from 'mermaid'
import { copyText } from './clipboard'
import {
  CODE_BLOCK_THEMES,
  getCachedCodeBlockTheme,
  saveCodeBlockTheme,
} from './codeBlockTheme'
import { canonicalLanguageId, LANGUAGE_OPTIONS } from './milkdownShiki'

/*
 * 开发期强制整页重载。
 *
 * 编辑器实例是长生命周期的：改这个文件时，Vite 会把更新冒泡到引入它的
 * MilkdownMarkdownEditor.tsx，而那是个 React Fast Refresh 边界 ——
 * 组件会重渲染，但 `useEffect(..., [])` 里建 ProseMirror 的那段不会重跑。
 * 结果是实例仍握着**旧插件**（闭包里是旧的 buildDecorations），
 * 改动看起来「改了没用」，非要切一次笔记或整页刷新才生效。
 *
 * 主动 invalidate 让 Vite 走整页重载，省掉这个反复踩的坑。
 */
const hot = (
  import.meta as unknown as {
    hot?: { accept: (cb: () => void) => void; invalidate: () => void }
  }
).hot
if (hot) hot.accept(() => hot.invalidate())

export const enhancePluginKey = new PluginKey<EnhanceState>('fehelper-enhance')

/* ============================ 1. 容器面板 ::: type 标题 ============================ */

/**
 * 图标一律用内联 SVG，不再用 emoji。
 *
 * emoji 的问题在排版上：各平台字形宽度不一、基线与正文对不齐、颜色还锁死在字体里，
 * 没法跟着主题走。这里取 Lucide 的描边路径，`stroke: currentColor` 直接继承卡片主色。
 */
const ICON_PATHS: Record<string, string> = {
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  note: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  tip: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>',
  success: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  warning:
    '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  danger:
    '<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>',
  accordion:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  timeline: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  important:
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  wrap: '<path d="M3 6h18"/><path d="M3 12h13a3 3 0 1 1 0 6h-4"/><path d="m9 21-3-3 3-3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  // 调色盘：代码块主题的快捷入口
  palette:
    '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  caret: '<path d="m6 9 6 6 6-6"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
}

/** 渲染成一段可直接塞进 innerHTML 的 SVG */
function svgIcon(name: string): string {
  const path = ICON_PATHS[name] ?? ICON_PATHS.info
  return `<svg class="fe-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}

const CONTAINERS: Record<string, { icon: string }> = {
  primary: { icon: 'info' },
  info: { icon: 'info' },
  note: { icon: 'note' },
  tip: { icon: 'tip' },
  success: { icon: 'success' },
  warning: { icon: 'warning' },
  danger: { icon: 'danger' },
  accordion: { icon: 'accordion' },
  timeline: { icon: 'timeline' },
}

/**
 * 时间线条目的状态 → 圆点配色。
 * 取值与 Cherry 保持一致（done / doing / todo / error 各类写法都归一到这几个桶）。
 */
const TIMELINE_STATUS: Record<string, string> = {
  done: 'done',
  success: 'done',
  finished: 'done',
  doing: 'doing',
  process: 'doing',
  processing: 'doing',
  error: 'error',
  fail: 'error',
  failed: 'error',
  warning: 'warning',
  warn: 'warning',
  todo: 'todo',
}

/** `- [状态] 时间 标题` 的开头部分；Cherry 里状态缺省是 todo */
const TIMELINE_STATUS_RE = /^\s*\[([^\]]*)\]\s*/

/** 开标记：`::: info 标题` */
const OPEN_RE = /^:::\s*([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/
/** 闭标记：单独一行 `:::` */
const CLOSE_RE = /^:::\s*$/

/* ============================ 2. GitHub Alert：> [!NOTE] ============================ */

const ALERTS: Record<string, { icon: string; label: string; tone: string }> = {
  NOTE: { icon: 'info', label: '提示说明', tone: 'note' },
  INFO: { icon: 'info', label: '相关信息', tone: 'note' },
  TIP: { icon: 'tip', label: '最佳实践', tone: 'tip' },
  HINT: { icon: 'tip', label: '关键要点', tone: 'tip' },
  IMPORTANT: { icon: 'important', label: '重要规范', tone: 'important' },
  WARNING: { icon: 'warning', label: '注意事项', tone: 'warning' },
  WARN: { icon: 'warning', label: '注意事项', tone: 'warning' },
  CAUTION: { icon: 'danger', label: '风险警示', tone: 'caution' },
  DANGER: { icon: 'danger', label: '危险操作', tone: 'caution' },
}

const ALERT_RE = /^\s*\[!(NOTE|INFO|TIP|HINT|IMPORTANT|WARNING|WARN|CAUTION|DANGER)\]\s*/

/* ============================ 3. Mermaid 图表识别 ============================ */

const MERMAID_RE =
  /^(graph\s+(TD|TB|BT|RL|LR)|flowchart\s+(TD|TB|BT|RL|LR)|sequenceDiagram|timeline|pie|gantt|classDiagram|erDiagram|stateDiagram|mindmap|journey)/i

/**
 * 判断代码块是不是图表。
 *
 * 两道路径：优先看语言标（```mermaid）；没有语言标时嗅探内容 ——
 * 只认「第一行」不够，粘进来的图表前面常带空行或注释，所以看前几行里有没有出现图表关键字。
 */
function isMermaidBlock(node: ProseNode): boolean {
  if (node.type.name !== 'code_block') return false
  const lang = String(node.attrs.language ?? '').toLowerCase().trim()
  if (lang === 'mermaid') return true

  const head = node.textContent
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4)
  return head.some((line) => MERMAID_RE.test(line))
}

/* ============================ Mermaid 全局配置 ============================ */

/*
 * mermaid 改为按需加载：它连带 elk / cytoscape / katex 等约 4.4MB 的分包，
 * 以前在文件顶层静态 import，只要进笔记页就整包解析执行，哪怕一篇文档里
 * 一个图表都没有。现在等真正要渲染图表时才 await import('mermaid')，
 * 单例缓存，后续复用；加载失败返回 null，调用方回退成代码块。
 */
let mermaidInstance: Promise<Mermaid | null> | null = null
let mermaidTheme: 'dark' | 'default' | null = null

function loadMermaid(): Promise<Mermaid | null> {
  if (!mermaidInstance) {
    mermaidInstance = import('mermaid')
      .then((mod) => mod.default)
      .catch((error) => {
        console.error('[Mermaid] 模块加载失败:', error)
        // 允许下次重试，而不是把这个会话永久钉死成失败
        mermaidInstance = null
        return null
      })
  }
  return mermaidInstance
}

async function initMermaid(mermaid: Mermaid, isDark: boolean) {
  const theme = isDark ? 'dark' : 'default'
  if (mermaidTheme === theme) return
  mermaidTheme = theme
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    theme,
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Inter", sans-serif',
    fontSize: 13,
  })
}

/** 图表块的稳定标识：内容指纹，用来记住这一块当前是「预览」还是「源码」 */
function mermaidKey(code: string): string {
  return `${code.length}:${code.slice(0, 40)}`
}

/** 「预览 / 源码」页签 + 删除。挂在代码块**上方**，切换的是源码块的显隐，见 buildDecorations */
function createMermaidTabs(
  view: EditorView,
  key: string,
  showSource: boolean,
  blockPos: number,
  blockSize: number
): HTMLElement {
  const bar = document.createElement('div')
  bar.className = 'fe-mermaid-tabs'
  bar.contentEditable = 'false'

  const makeTab = (label: string, active: boolean, source: boolean) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `fe-mermaid-tab${active ? ' is-active' : ''}`
    btn.textContent = label
    // 点页签不该让编辑区失焦 —— 一失焦选区就没了
    btn.addEventListener('mousedown', (event) => event.preventDefault())
    btn.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (active) return
      view.dispatch(
        view.state.tr.setMeta(enhancePluginKey, { mermaidSource: { key, showSource: source } })
      )
    })
    return btn
  }

  bar.appendChild(makeTab('预览', !showSource, false))
  bar.appendChild(makeTab('源码', showSource, true))

  /*
   * 「删除该图表」。
   *
   * 页签栏是这个图表唯一的常驻 UI，而删除原先只能走左侧块手柄（得先把鼠标挪出
   * 编辑区）或者整块选中再删，都不顺手。放栏尾而不是紧贴页签：页签天天点、
   * 删除偶尔点，隔开一段距离免得误触。
   */
  const delBtn = document.createElement('button')
  delBtn.type = 'button'
  delBtn.className = 'fe-mermaid-tab-delete'
  delBtn.title = '删除该图表'
  delBtn.innerHTML = svgIcon('trash')
  delBtn.addEventListener('mousedown', (event) => event.preventDefault())
  delBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()

    // 文档只剩这一块时不能直接删空：schema 要求 doc 至少有一个块，换成空段落
    const tr =
      view.state.doc.childCount === 1
        ? view.state.tr.replaceWith(
            blockPos,
            blockPos + blockSize,
            view.state.schema.nodes.paragraph.create()
          )
        : view.state.tr.delete(blockPos, blockPos + blockSize)

    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(blockPos, tr.doc.content.size))))
    view.dispatch(tr)
    view.focus()
  })
  bar.appendChild(delBtn)

  return bar
}

/** 生成图表卡片容器，异步把 SVG 填进去（DOM 归 ProseMirror 托管，填内容安全） */
function createMermaidCard(code: string, isDark: boolean): HTMLElement {
  const card = document.createElement('div')
  card.className = 'fe-mermaid-card'
  card.contentEditable = 'false'

  const body = document.createElement('div')
  body.className = 'fe-mermaid-body'
  card.appendChild(body)

  void (async () => {
    body.textContent = '正在渲染图表…'
    try {
      const mermaid = await loadMermaid()
      if (!mermaid) {
        body.innerHTML = '<span class="fe-mermaid-error">图表引擎加载失败</span>'
        return
      }
      await initMermaid(mermaid, isDark)
      const id = `fe_mermaid_${Math.random().toString(36).slice(2, 9)}`
      const { svg } = await mermaid.render(id, code)
      body.innerHTML = svg
    } catch (error) {
      // 把真实原因显示出来 —— 早先只给一句「语法尚未完整」，
      // 引擎真出错时看不出所以然，排查全靠猜
      const detail = String((error as Error)?.message ?? error).slice(0, 200)
      console.error('[Mermaid] 图表渲染失败:', error)
      body.innerHTML = `<span class="fe-mermaid-error">图表渲染失败：${detail}</span>`
    }
  })()

  return card
}

/* ============================ 插件状态（手风琴开合） ============================ */

export interface EnhanceState {
  /** 处于展开状态的手风琴（按容器标题去重） */
  open: string[]
  /** 「源码」页签被选中的图表块（按内容指纹去重），不在其中的一律显示预览 */
  sourceOpen: string[]
  /** [TOC] 目录是否展开。默认收起，只留一个小胶囊，避免一进文档就被目录占满首屏 */
  tocOpen: boolean
  /** 开了自动换行的代码块（按内容指纹去重） */
  wrapped: string[]
}

/* ============================ 装饰集构建 ============================ */

type Block = { node: ProseNode; pos: number }
type TocItem = { text: string; level: number; pos: number }

/**
 * 装饰构建缓存 —— 打字热路径的第一道闸。
 *
 * 背景：`props.decorations` 在每个 transaction 都会跑一次，而一次敲键就是
 * 一次 transaction。原实现每次都对全文档做三遍遍历（顶层块扫描 + 全文档
 * descendants + TOC 再扫一遍），长文 + 多代码块时每按一个键都是几 ms 起步的
 * 主线程尖峰。
 *
 * 缓存策略是「按顶层块的原文指纹分段命中」：
 *  - 装饰位置天然按顶层块聚簇（每块的装饰都落在自己的 pos..pos+size 内），
 *    所以把上次的装饰按顶层块切桶保存；
 *  - 新文档的每个顶层块拿「类型 + 原文 + 同文块序号」做 key 查桶，命中就把
 *    桶内装饰按 pos 差值整体平移，只有「改了的那一块」重新完整扫描；
 *  - 涉及外观的状态（暗色、目录展开、手风琴、mermaid 源码、代码换行）作为
 *    缓存版本号，任一变化就整体重算（这些变更本来就低频，一次全量可以接受）。
 *
 * 为什么用原文指纹而不是纯位置增量：块一旦被编辑，位置和后续块偏移都可能变，
 * 指纹命中能让「在文末敲字」完全跳过前面所有块的重复扫描。
 */
interface DecorationBucket {
  /** 这一段覆盖的顶层块数（命中时直接跳过这么多块，不必再扫一遍） */
  count: number
  /** 段内相对偏移的装饰；命中时按新段起点平移回去 */
  decos: Decoration[]
}

interface DecorationCache {
  version: string
  buckets: Map<string, DecorationBucket>
}

let decorationCache: DecorationCache | null = null

function decorationVersion(
  isDark: boolean,
  stamp: number,
  openAccordions: string[],
  openSources: string[],
  tocOpen: boolean,
  wrappedCodes: string[]
): string {
  return [
    isDark ? 'd' : 'l',
    stamp,
    tocOpen ? 't1' : 't0',
    [...openAccordions].sort().join(','),
    [...openSources].sort().join(','),
    [...wrappedCodes].sort().join(','),
  ].join('|')
}

/*
 * 装饰位置的坐标系转换。
 *
 * 缓存的桶里存的是「段内相对偏移」，命中时按新段起点平移回绝对位置。Decoration 的
 * from/to 是 readonly 且构造函数参数全被标成 @internal（公开 d.ts 是零参签名），
 * 没法 from 一个新的 Decoration 实例；但 ProseMirror 的 map / eq 只读
 * `from / to / type` 三个字段，所以造一个同形对象、从原型链继承
 * `Decoration.prototype` 即可 —— 类型上满足结构要求，运行时行为与新建实例一致。
 * type 复用源装饰的，widget 闭包 / attrs / key 都不变，DOM 因此可以照常复用。
 */
function createDecoration(from: number, to: number, source: Decoration): Decoration {
  const copy = Object.create(Decoration.prototype) as Decoration
  Object.assign(copy, { from, to, type: (source as unknown as { type: unknown }).type })
  return copy
}

/** 把一段「段内相对偏移」的装饰平移到 base 起的绝对位置 */
function offsetDecoration(deco: Decoration, base: number): Decoration {
  if (base === 0) return deco
  return createDecoration(deco.from + base, deco.to + base, deco)
}

/** 单块指纹：类型 + 原文 + 同文序号（同文重复块各占一桶，避免互相覆盖） */
function blockKey(node: ProseNode, text: string, ordinal: number): string {
  return `${node.type.name}#${node.attrs.language ?? ''}#${ordinal}#${text}`
}

/*
 * 收集全文标题（返回文档绝对位置）。两处调用：画目录卡片、点目录行跳转 ——
 * 后者按序号现取一次，因为卡片 DOM 是常驻的、里面闭包住的 pos 早就过期了。
 * 截断 80 条是给卡片用的（再长的目录没人看），两处规则一致才不会错行。
 */
function collectHeadings(doc: ProseNode): TocItem[] {
  const items: TocItem[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'heading') return true
    items.push({ text: node.textContent || '未命名标题', level: Number(node.attrs.level ?? 1), pos })
    return true
  })
  return items.slice(0, 80)
}

/**
 * 紧凑写法（`::: info 标题` / 内容 / `:::` 三行之间没有空行）的容器面板。
 *
 * 三行被 CommonMark 并成同一个段落，所以整套装饰都落在这一段的段内：
 * 前缀 `::: info ` 与结尾的 `\n:::` 用 inline 装饰藏掉，标题单独标粗上色，
 * 整段套一层节点装饰当面板底。
 *
 * 之所以敢按字面偏移算位置：这一段的正文是**单个文本节点**（软换行是文本里的 `\n`），
 * 文本偏移与文档位置一一对应。`at()` 再做一次收敛，即便哪天解析形态变了也不会越界抛错。
 */
function pushInlineContainer(
  decos: Decoration[],
  block: { node: ProseNode; pos: number },
  lines: string[],
  type: string,
  titleRaw: string,
  icon: string,
  openAccordions: string[]
) {
  const blockOffset = block.pos
  const raw = block.node.textContent
  // 块内相对偏移：调用方会把整块装饰平移到块的绝对位置，见 buildDecorations 的缓存分段
  const start = blockOffset + 1
  const size = block.node.content.size
  const at = (offset: number) => start + Math.max(0, Math.min(offset, size))

  const title = titleRaw.trim()
  const prefixEnd = lines[0].length - title.length
  const titleLineEnd = at(lines[0].length)

  if (prefixEnd > 0) {
    decos.push(Decoration.inline(start, at(prefixEnd), { class: 'fe-hidden-marker' }))
  }
  if (title.length > 0) {
    decos.push(Decoration.inline(at(prefixEnd), titleLineEnd, { class: 'fe-container-title' }))
  }

  // 结尾的 `\n:::`（连同它前面那个换行一起藏）
  const closeFrom = at(raw.length - lines[lines.length - 1].length - 1)
  if (closeFrom < at(raw.length)) {
    decos.push(Decoration.inline(closeFrom, at(raw.length), { class: 'fe-hidden-marker' }))
  }

  // 手风琴：正文（标题行之后到闭合标记之前）可整段收起，按钮挂在标题行末尾
  const isAccordion = type === 'accordion'
  const key = title || `${type}-${blockOffset}`
  const collapsed = isAccordion && !openAccordions.includes(key)
  if (isAccordion) {
    if (collapsed && closeFrom > titleLineEnd) {
      decos.push(Decoration.inline(titleLineEnd, closeFrom, { class: 'fe-hidden-marker' }))
    }
    decos.push(
      Decoration.widget(titleLineEnd, (view) => createAccordionToggle(view, key, collapsed), {
        side: 1,
        key: `accordion-inline-toggle-${collapsed}`,
      })
    )
  }

  /*
   * 标题与正文之间补一个换行。
   *
   * 紧凑写法的三行会被 CommonMark 并成**同一个段落**，软换行到了 ProseMirror 里
   * 不一定还表现为折行 —— 实测标题和正文会挤在同一行，卡片看着像一条色带。
   * 这里在标题末尾挂一个 <br> widget 把正文顶到下一行，卡片才有"标题行 + 正文"的样子。
   * 手风琴收起时正文整段是藏着的，就不用补了，否则会多出一条空行。
   */
  if (!(isAccordion && collapsed)) {
    decos.push(
      Decoration.widget(titleLineEnd, () => document.createElement('br'), {
        side: 1,
        key: 'container-title-break',
      })
    )
  }

  decos.push(
    Decoration.widget(
      start,
      () => {
        const el = document.createElement('span')
        el.className = 'fe-container-icon'
        el.innerHTML = svgIcon(icon)
        return el
      },
      { side: -1 }
    )
  )
  decos.push(
    Decoration.node(blockOffset, blockOffset + block.node.nodeSize, {
      class: `fe-container-inline fe-container-inline--${type}`,
    })
  )
}

/**
 * 时间线：把容器内的无序列表逐条改造成「圆点 + 时间 + 标题」。
 *
 * Cherry 的条目写法是 `- [状态] 时间 标题`（时间可省），缩进行是描述。
 * 这里**不改文档结构** —— 只给列表挂节点装饰去画圆点与连线，
 * 再用行内装饰把 `[状态]` 藏起来、给时间与标题上色，正文因此始终可编辑。
 */
function pushTimelineItems(
  decos: Decoration[],
  doc: ProseNode,
  from: number,
  to: number
) {
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'fe-timeline-list' }))
      return true
    }
    if (node.type.name !== 'list_item') return true

    const para = node.firstChild
    if (!para || !para.isTextblock) return false

    // list_item(1) + paragraph(1) 之后才是正文起点
    const start = pos + 2
    const raw = para.textContent
    const end = start + raw.length

    let status = 'todo'
    let rest = raw
    const marker = TIMELINE_STATUS_RE.exec(raw)
    if (marker) {
      status = TIMELINE_STATUS[marker[1].trim().toLowerCase()] ?? 'todo'
      rest = raw.slice(marker[0].length)
      decos.push(Decoration.inline(start, start + marker[0].length, { class: 'fe-hidden-marker' }))
    }

    // 第一个词以数字或 v1 这类版本号开头时算时间，否则整句都是标题
    const first = /^\s*(\S+)/.exec(rest)?.[1] ?? ''
    const time = /^\d/.test(first) || /^v\d/i.test(first) ? first : ''
    const base = end - rest.length

    if (time) {
      decos.push(Decoration.inline(base, base + time.length, { class: 'fe-timeline-time' }))
    }
    const titleFrom = base + time.length
    if (titleFrom < end) {
      decos.push(Decoration.inline(titleFrom, end, { class: 'fe-timeline-title' }))
    }

    decos.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: `fe-timeline-item fe-timeline-item--${status}`,
      })
    )
    return false
  })
}

/* ============================ 4. 代码块常驻表头 ============================ */

/** 语言的展示名；认不出来就照原样显示 */
function languageLabel(raw: string): string {
  if (!raw) return '纯文本'
  const id = canonicalLanguageId(raw) || raw
  return LANGUAGE_OPTIONS.find((item) => item.id === id)?.label ?? raw
}

/** 代码块的稳定标识（内容指纹），用来记住这一块有没有开自动换行 */
function codeKey(node: ProseNode): string {
  const text = node.textContent
  return `${text.length}:${text.slice(0, 32)}`
}

/**
 * 代码块常驻表头：左侧是当前语言（点开可切换），右侧是自动换行与复制。
 *
 * 每块一个 —— 早先的语言标签是**全局单例**浮条，只跟着光标跑，一屏上永远只有一条，
 * 其余代码块是什么语言完全看不到。做成表头后每块自带控件。
 *
 * 语言菜单用 position: fixed：`.milkdown-scroll` 是 overflow: auto，
 * 菜单若用 absolute 会被滚动容器裁掉（越靠文档底部裁得越狠）。
 * fixed 不受 overflow 祖先裁剪，同时仍留在 widget 自己的 DOM 里，
 * 随装饰器一起销毁，不会在 body 上留垃圾。
 *
 * 收起菜单用 focusout 而不是 document 上的全局 mousedown：后者每建一个表头就挂一条，
 * DOM 被重建时又摘不掉，是个只会涨的监听器泄漏。
 */
function createCodeHeader(
  view: EditorView,
  blockPos: number,
  language: string,
  wrapOn: boolean,
  key: string,
  code: string
): HTMLElement {
  const bar = document.createElement('div')
  bar.className = 'fe-code-header'
  bar.contentEditable = 'false'

  const langBtn = document.createElement('button')
  langBtn.type = 'button'
  langBtn.className = 'fe-code-lang'
  langBtn.title = '切换代码块语言'
  langBtn.innerHTML = `${svgIcon('code')}<span>${languageLabel(language)}</span>${svgIcon('caret')}`

  const actions = document.createElement('div')
  actions.className = 'fe-code-header-actions'

  const wrapBtn = document.createElement('button')
  wrapBtn.type = 'button'
  wrapBtn.className = `fe-code-action${wrapOn ? ' is-on' : ''}`
  wrapBtn.title = wrapOn ? '关闭自动换行' : '开启自动换行'
  wrapBtn.innerHTML = `${svgIcon('wrap')}<span>换行</span>`

  /*
   * 代码块主题的快捷入口。
   *
   * 切的是**全局**档位（与设置面板里那个下拉同一份状态），不针对单个代码块 ——
   * 每个块各用一套主题的话，shiki 得同时加载多套、还要把选择写进文档跟着云同步，
   * 代价远大于收益，而这里要解决的只是「不想每次翻设置」。
   *
   * 只列深/浅两组的代表档，不做完整清单：表头这颗按钮是快捷方式，
   * 完整的 65 套主题仍然去设置里挑。
   */
  const themeBtn = document.createElement('button')
  themeBtn.type = 'button'
  themeBtn.className = 'fe-code-action'
  themeBtn.title = '切换代码块主题（全局）'
  themeBtn.innerHTML = `${svgIcon('palette')}<span>主题</span>`

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'fe-code-action'
  copyBtn.title = '复制代码'
  copyBtn.innerHTML = `${svgIcon('copy')}<span>复制</span>`

  // ---- 语言菜单 ----
  const menu = document.createElement('div')
  menu.className = 'fe-code-lang-menu'
  menu.hidden = true

  const search = document.createElement('input')
  search.type = 'text'
  search.placeholder = '筛选语言…'
  search.className = 'fe-code-lang-search'

  const list = document.createElement('div')
  list.className = 'fe-code-lang-list'
  menu.append(search, list)

  const currentId = canonicalLanguageId(language) || language

  const fillList = (keyword: string) => {
    const q = keyword.trim().toLowerCase()
    const options = q
      ? LANGUAGE_OPTIONS.filter(
          (item) => item.label.toLowerCase().includes(q) || item.id.includes(q)
        )
      : LANGUAGE_OPTIONS
    list.replaceChildren(
      ...options.slice(0, 200).map((item) => {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = `fe-code-lang-option${item.id === currentId ? ' is-active' : ''}`
        row.innerHTML = `<span>${item.label}</span><code>${item.id}</code>`
        row.addEventListener('mousedown', (event) => event.preventDefault())
        row.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          view.dispatch(
            view.state.tr.setMeta(enhancePluginKey, {
              codeLanguage: { pos: blockPos, language: item.id },
            })
          )
          menu.hidden = true
        })
        return row
      })
    )
  }

  const closeMenu = () => {
    menu.hidden = true
  }

  langBtn.addEventListener('mousedown', (event) => event.preventDefault())
  langBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!menu.hidden) {
      closeMenu()
      return
    }
    const rect = langBtn.getBoundingClientRect()
    menu.style.top = `${Math.round(rect.bottom + 6)}px`
    menu.style.left = `${Math.round(rect.left)}px`
    menu.hidden = false
    search.value = ''
    fillList('')
    search.focus()
  })

  search.addEventListener('input', () => fillList(search.value))
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu()
    }
  })

  // 焦点离开整条表头（且没落回菜单里）就收起
  bar.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null
    // 焦点落在任何一个菜单里都保持展开（两个菜单各自可能持焦）
    if (next && (bar.contains(next) || themeMenu.contains(next))) return
    closeMenu()
    closeThemeMenu()
  })
  // 菜单里非输入的按下不该把焦点/光标带走
  menu.addEventListener('mousedown', (event) => {
    if ((event.target as HTMLElement).closest('input')) return
    event.preventDefault()
  })

  // ---- 主题菜单 ----
  const themeMenu = document.createElement('div')
  themeMenu.className = 'fe-code-lang-menu fe-code-theme-menu'
  themeMenu.hidden = true

  /*
   * 取精选清单的前几档，**不另抄一份**。
   *
   * 表头这颗按钮是快捷方式（目的是「不想为了换个主题翻设置面板」），
   * 不必把 15 档全铺出来；但清单本身要来自同一处 —— 硬编码第二份的话，
   * 改精选清单时这里就会漏改，两处显示的主题对不上。
   */
  const THEME_SHORTCUTS = CODE_BLOCK_THEMES.slice(0, 8)

  const renderThemeMenu = () => {
    const current = getCachedCodeBlockTheme()
    themeMenu.replaceChildren(
      ...THEME_SHORTCUTS.map((item) => {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = `fe-code-lang-option${item.id === current ? ' is-active' : ''}`
        row.innerHTML = `<span>${item.label}</span>`
        row.addEventListener('mousedown', (event) => event.preventDefault())
        row.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          // 全局切换：订阅者（编辑器）收到广播后自己重算装饰
          saveCodeBlockTheme(item.id)
          themeMenu.hidden = true
        })
        return row
      }),
      // 完整清单仍在设置里，这里给一句指路，免得用户以为只有这六档
      Object.assign(document.createElement('div'), {
        className: 'fe-code-theme-hint',
        textContent: '更多主题见设置',
      })
    )
  }

  const closeThemeMenu = () => {
    themeMenu.hidden = true
  }

  themeBtn.addEventListener('mousedown', (event) => event.preventDefault())
  themeBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!themeMenu.hidden) {
      closeThemeMenu()
      return
    }
    const rect = themeBtn.getBoundingClientRect()
    /*
     * 右对齐到按钮的右边缘，而不是左对齐 —— 这颗按钮在表头最右端，
     * 左对齐会让面板往右溢出视口。
     *
     * 用 `right` 而**不是** `transform: translateX(-100%)`：菜单自带入场动画
     * （.fe-code-lang-menu 的 fe-menu-in），那个动画里也有 transform，
     * 会把这里写的 translateX 顶掉 —— 表现就是「打开瞬间在右边、动画一结束跳到左边」。
     * 改用 right 定位，两者互不干扰。
     */
    themeMenu.style.top = `${Math.round(rect.bottom + 6)}px`
    themeMenu.style.right = `${Math.round(window.innerWidth - rect.right)}px`
    themeMenu.style.left = 'auto'
    themeMenu.hidden = false
    renderThemeMenu()
  })
  themeMenu.addEventListener('mousedown', (event) => event.preventDefault())

  // ---- 自动换行 ----
  wrapBtn.addEventListener('mousedown', (event) => event.preventDefault())
  wrapBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    view.dispatch(view.state.tr.setMeta(enhancePluginKey, { codeWrap: { key, on: !wrapOn } }))
  })

  // ---- 复制 ----
  copyBtn.addEventListener('mousedown', (event) => event.preventDefault())
  copyBtn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    void copyText(code).then((ok) => {
      if (!ok) return
      copyBtn.classList.add('is-done')
      copyBtn.innerHTML = `${svgIcon('check')}<span>已复制</span>`
      window.setTimeout(() => {
        copyBtn.classList.remove('is-done')
        copyBtn.innerHTML = `${svgIcon('copy')}<span>复制</span>`
      }, 1600)
    })
  })

  // 主题按钮排在操作组**最前**：它改的是全局观感，与「换行/复制」这类
  // 只作用于本块的动作性质不同，靠左一点、与它们拉开语义距离
  actions.append(themeBtn, wrapBtn, copyBtn)
  bar.append(langBtn, actions, menu, themeMenu)

  /*
   * 记下「这个表头对应哪个代码块」的取值方式，供底色同步与主题切换时重算。
   *
   * 用 view.nodeDOM(blockPos) 定位，**不靠 DOM 相邻关系**：表头是块级 widget，
   * ProseMirror 把节点插进 DOM 后的相邻顺序不是稳定契约（代码块自身挂
   * fe-code-block 类就是为这个才加的，见 index.css 里的说明）。
   */
  headerSources.set(bar, () => {
    // view.nodeDOM 在位置已失效时返回 null，且它内部不判空，会直接抛
    // 「Cannot read properties of null (reading 'descAt')」。装饰被重算、
    // 文档已切换、块被删掉都会走到这里，所以先确认表头还在文档里、再取 DOM。
    if (!view.dom.contains(bar)) return null
    try {
      return view.nodeDOM(blockPos) as HTMLElement | null
    } catch {
      // 位置越界等异常同样按「找不到」处理，后续同步会直接跳过
      return null
    }
  })

  // 挂上去之后再同步 —— widget 刚建好时 <pre> 上的 shiki 变量还没写上
  requestAnimationFrame(() => syncCodeHeaderTone(bar))

  return bar
}

/**
 * 表头 → 「它下方那个代码块」的取值函数。
 *
 * WeakMap 而不是往 DOM 节点上挂属性：widget 会被 ProseMirror 在重算装饰时整个丢弃，
 * WeakMap 让这些闭包随节点一起被回收，不会攒下一堆指向旧 view 的引用。
 */
const headerSources = new WeakMap<HTMLElement, () => HTMLElement | null>()

/**
 * 让表头的底色跟随下方的代码块。
 *
 * 代码块的底色是 shiki 在**运行时**以 CSS 变量（--prosemirror-highlight-bg）写在
 * `<pre>` 上的，而表头是它的**前一个兄弟节点** —— CSS 取不到兄弟身上的自定义属性，
 * 主题档位（codeBlockTheme.ts）里也只存了 id 与明暗、没存底色值，
 * 所以只能把值读出来、自己算一份写上去。
 *
 * 推一帧再读：widget 与 node 装饰是同一次事务算出来的，表头刚建好时
 * `<pre>` 上的变量未必已经挂上。
 */
function syncCodeHeaderTone(bar: HTMLElement): void {
  const pre = headerSources.get(bar)?.()
  if (!pre) return

  const style = getComputedStyle(pre)
  const bg = style.getPropertyValue('--prosemirror-highlight-bg').trim()
  if (!bg) return
  const fg = style.getPropertyValue('--prosemirror-highlight').trim() || '#888888'

  /*
   * 表头要比代码块**深一档**，否则两块连成一片、看不出分界。
   *
   * 在底色里掺一点前景色：深色主题下前景是浅色，掺进去是提亮；
   * 浅色主题下前景是深色，掺进去是压暗 —— 一个公式同时覆盖明暗两种主题，
   * 不用去分辨当前用的是哪一档。
   */
  bar.style.background = `color-mix(in srgb, ${bg} 88%, ${fg} 12%)`
  bar.style.borderColor = `color-mix(in srgb, ${bg} 70%, ${fg} 30%)`
  // 语言与按钮的文字色也跟随，否则浅色主题下还是一身浅灰、糊在底色上
  bar.style.color = fg
}

/* ============================ 5. <details> 折叠块 ============================ */

/**
 * `<details>` / `<summary>` 的折叠块。
 *
 * 它在 mdast 里是**块级 html 节点**，不是行内标签，行内渲染器接不住，只能原样显示源码。
 * 这一段与 `::: accordion` 走同一套外观，只多认一种写法：
 *
 *   html      "<details>\n<summary>标题</summary>"
 *   paragraph  正文（可以多段）
 *   html      "</details>"
 *
 * ⚠️ 只在装饰层做文章，**不改文档**：`<details>` / `<summary>` / `</details>`
 * 三处标记用 inline 装饰藏起来，源码原样保留，存回磁盘仍是用户写的 HTML。
 * 换成解析期改写成 `:::` 是另一条路，但那会在保存时悄悄改掉用户的 Markdown。
 */
const DETAILS_HEAD_RE = /^<details>\s*<summary>([\s\S]*?)<\/summary>\s*$/i
const DETAILS_CLOSE_RE = /<\/details>/i

/** 手风琴的开合按钮（::: accordion 与 <details> 共用） */
function createAccordionToggle(view: EditorView, key: string, collapsed: boolean): HTMLElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.contentEditable = 'false'
  btn.className = `fe-accordion-toggle${collapsed ? '' : ' is-open'}`
  btn.title = collapsed ? '展开内容' : '收起内容'
  btn.setAttribute('aria-label', btn.title)
  btn.setAttribute('aria-expanded', String(!collapsed))
  // 用矢量箭头而不是 ▸ 字符：字符在不同字体下基线、粗细都对不齐
  btn.innerHTML = svgIcon('caret')
  btn.addEventListener('mousedown', (event) => event.preventDefault())
  btn.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    view.dispatch(view.state.tr.setMeta(enhancePluginKey, { accordion: key }))
  })
  return btn
}

/**
 * `<details><summary>` 折叠块。
 *
 * head / close 与本段内正文块都以**段起点**为基准（调用方把整个 <details> 段
 * 当成一段来缓存，段内所有块都是绝对位置减去段起点），所以这里所有位置都在
 * 同一坐标系里算，与 pushInlineContainer 的「块内偏移」口径一致。
 */
function pushDetailsBlock(
  decos: Decoration[],
  block: ProseNode,
  blockOffset: number,
  close: ProseNode,
  closeOffset: number,
  bodyBlocks: { node: ProseNode; pos: number }[],
  openAccordions: string[]
): void {
  const raw = block.textContent
  // 段内相对偏移：调用方会把整段装饰平移到段的绝对位置，见 buildDecorations 的缓存分段
  const start = blockOffset + 1
  const size = block.content.size
  const at = (offset: number) => start + Math.max(0, Math.min(offset, size))

  const titleStart = raw.indexOf('<summary>') + '<summary>'.length
  const titleEnd = raw.indexOf('</summary>')
  if (titleStart <= 0 || titleEnd < titleStart) return

  const title = raw.slice(titleStart, titleEnd).trim()
  const key = title || `details-${blockOffset}`
  const collapsed = !openAccordions.includes(key)

  // 藏掉 `<details>` 与 `<summary>`（含中间那个换行），只留标题
  decos.push(Decoration.inline(start, at(titleStart), { class: 'fe-hidden-marker' }))
  decos.push(Decoration.inline(at(titleStart), at(titleEnd), { class: 'fe-container-title' }))
  decos.push(Decoration.inline(at(titleEnd), at(raw.length), { class: 'fe-hidden-marker' }))

  decos.push(
    Decoration.widget(at(raw.length), (view) => createAccordionToggle(view, key, collapsed), {
      side: 1,
      key: `details-toggle-${collapsed}`,
    })
  )

  decos.push(
    Decoration.node(blockOffset, blockOffset + block.nodeSize, {
      class: `fe-container-head fe-container-head--accordion${collapsed ? ' is-collapsed' : ''}`,
    })
  )

  // `</details>` 整行藏掉（留个可编辑的空位，不 display:none）
  decos.push(
    Decoration.inline(closeOffset + 1, closeOffset + 1 + close.content.size, {
      class: 'fe-hidden-marker',
    })
  )
  decos.push(
    Decoration.node(closeOffset, closeOffset + close.nodeSize, {
      class: `fe-container-close fe-container-close--accordion${collapsed ? ' is-collapsed' : ''}`,
    })
  )

  // 中间的正文段落
  bodyBlocks.forEach((body, idx) => {
    const classes = ['fe-container-body', 'fe-container-body--accordion']
    if (idx === 0) classes.push('fe-container-body--first')
    if (idx === bodyBlocks.length - 1) classes.push('fe-container-body--last')
    if (collapsed) classes.push('is-collapsed')
    decos.push(Decoration.node(body.pos, body.pos + body.node.nodeSize, { class: classes.join(' ') }))
  })
}

/** 一个可缓存的段落：起点，以及它内部的装饰（段内相对偏移） */
interface Segment {
  start: number
  decos: Decoration[]
}

/**
 * 把一个顶层块切成「缓存段」并生成它的装饰。
 *
 * 之所以不按单块切：`::: note` 与收尾的 `:::`、`<details>` 与 `</details>` 之间
 * 可能跨好几个顶层块，装饰也横跨它们（正文块的面板类、时间线的列表内装饰），
 * 按单块存桶会在「只改正文中间一行」时把标记行与正文拆到不同桶，拼回去时顺序乱。
 * 按段切之后，段内任一块变了就整段重算 —— 段通常只有几块，成本仍然很小。
 */
function buildSegment(
  doc: ProseNode,
  tops: Block[],
  index: number,
  isDark: boolean,
  stamp: number,
  openAccordions: string[],
  openSources: string[],
  tocOpen: boolean,
  wrappedCodes: string[]
): { segment: Segment; next: number } {
  const start = tops[index].pos
  const block = tops[index]
  const decos: Decoration[] = []
  const rel = (pos: number) => pos - start
  const finish = (endIndex: number): { segment: Segment; next: number } => ({
    segment: { start, decos },
    next: endIndex + 1,
  })

  // 非文本块（代码块 / 列表 / 引用 / 表格…）直接进下面的递归分支，不必过容器判定
  if (block.node.isTextblock) {
    const raw = block.node.textContent

    /*
     * `<details>` / `<summary>` 折叠块。认出来就交给专用分支，
     * 它和 `::: accordion` 共用外观，只是语法不同。
     */
    if (DETAILS_HEAD_RE.test(raw)) {
      let closeAt = -1
      for (let j = index + 1; j < tops.length; j += 1) {
        if (DETAILS_CLOSE_RE.test(tops[j].node.textContent)) {
          closeAt = j
          break
        }
      }
      if (closeAt !== -1) {
        const close = tops[closeAt]
        const body = tops.slice(index + 1, closeAt).map((item) => ({
          node: item.node,
          pos: rel(item.pos),
        }))
        pushDetailsBlock(
          decos,
          block.node,
          rel(block.pos),
          close.node,
          rel(close.pos),
          body,
          openAccordions
        )
        return finish(closeAt)
      }
    }

    /*
     * 紧凑写法优先：`::: info 标题` / 内容 / `:::` 三行之间没有空行时，
     * CommonMark 会把它们并成**同一个段落**（软换行），关标记根本不在兄弟节点里。
     * 这种形态要在段内做文章，不能走下面那套「找闭合段落」的逻辑。
     */
    const lines = raw.split('\n')
    if (lines.length >= 2 && CLOSE_RE.test(lines[lines.length - 1].trim())) {
      const head = OPEN_RE.exec(lines[0].trim())
      const inlineConfig = head ? CONTAINERS[head[1].toLowerCase()] : undefined
      if (head && inlineConfig) {
        pushInlineContainer(
          decos,
          { node: block.node, pos: rel(block.pos) },
          lines,
          head[1].toLowerCase(),
          head[2] ?? '',
          inlineConfig.icon,
          openAccordions
        )
        return finish(index)
      }
    }

    const open = OPEN_RE.exec(raw.trim())
    const type = open ? open[1].toLowerCase() : ''
    const config = open ? CONTAINERS[type] : undefined
    if (open && config) {
      let end = -1
      for (let j = index + 1; j < tops.length; j += 1) {
        if (CLOSE_RE.test(tops[j].node.textContent.trim())) {
          end = j
          break
        }
      }
      if (end !== -1) {
        const close = tops[end]
        const blockOffset = rel(block.pos)
        const closeOffset = rel(close.pos)
        const contentSize = block.node.content.size
        const titleText = (open[2] ?? '').trim()
        const bodyKey = titleText || `${type}-${blockOffset}`
        const isAccordion = type === 'accordion'
        const collapsed = isAccordion && !openAccordions.includes(bodyKey)

        // 把 `::: info ` 这段前缀藏起来，只留标题文字可编辑
        const prefixEnd = contentSize - (open[2] ?? '').length
        if (prefixEnd > 0) {
          decos.push(
            Decoration.inline(blockOffset + 1, blockOffset + 1 + prefixEnd, {
              class: 'fe-hidden-marker',
            })
          )
        }

        // 行首图标
        decos.push(
          Decoration.widget(
            blockOffset + 1,
            () => {
              const icon = document.createElement('span')
              icon.className = 'fe-container-icon'
              icon.innerHTML = svgIcon(config.icon)
              return icon
            },
            { side: -1 }
          )
        )

        // 手风琴：标题行末尾挂一个开合按钮（位置夹在段内，越界会让 ProseMirror 抛错）
        if (isAccordion) {
          const togglePos = Math.min(blockOffset + open[0].length + 1, blockOffset + contentSize)
          decos.push(
            Decoration.widget(togglePos, (view) => createAccordionToggle(view, bodyKey, collapsed), {
              side: 1,
              key: `accordion-toggle-${collapsed}`,
            })
          )
        }

        decos.push(
          Decoration.node(blockOffset, blockOffset + block.node.nodeSize, {
            class: `fe-container-head fe-container-head--${type}${collapsed ? ' is-collapsed' : ''}`,
          })
        )

        decos.push(
          Decoration.node(closeOffset, closeOffset + close.node.nodeSize, {
            class: `fe-container-close fe-container-close--${type}${collapsed ? ' is-collapsed' : ''}`,
          })
        )

        // 中间的块套上同色面板；首尾各自圆角，拼成一张整卡
        for (let k = index + 1; k < end; k += 1) {
          const body = tops[k]
          const bodyPos = rel(body.pos)
          const classes = ['fe-container-body', `fe-container-body--${type}`]
          if (k === index + 1) classes.push('fe-container-body--first')
          if (k === end - 1) classes.push('fe-container-body--last')
          if (collapsed) classes.push('is-collapsed')
          decos.push(
            Decoration.node(bodyPos, bodyPos + body.node.nodeSize, { class: classes.join(' ') })
          )
        }

        // 时间线：容器里的列表要逐条改造成「圆点 + 时间 + 标题」
        if (type === 'timeline') {
          pushTimelineItems(decos, doc, blockOffset + block.node.nodeSize, closeOffset)
        }

        return finish(end)
      }
    }
  }

  /*
   * 普通块：图表 / 行号 / Alert / 目录，位置一律换算成段内相对偏移。
   *
   * 只递归本段这一个顶层节点（block.node.descendants 的 pos 从 0 起算），
   * 不再扫整篇 —— 原来每敲一个键都要把全文递归一遍，正是打字卡顿的主因。
   */
  block.node.descendants((node, nodePos) => {
    // +1：顶层节点自身占第一位，子节点从 1 起；段内相对偏移即 nodePos + 1
    const relPos = nodePos + 1
    // 目录卡片要按块内绝对位置取标题，所以传的是段起点 start

    // 3.1 Mermaid：代码块上方是「预览 / 源码」页签，下方是实时渲染的矢量图
    if (isMermaidBlock(node)) {
      const code = node.textContent
      const key = mermaidKey(code)
      const showSource = openSources.includes(key)

      decos.push(
        Decoration.widget(
          relPos,
          (view) => createMermaidTabs(view, key, showSource, relPos, node.nodeSize),
          {
            side: -1,
            key: `mermaid-tabs-${key}-${showSource}`,
          }
        )
      )

      if (showSource) {
        // 看源码时把渲染结果收起，避免同一段内容上下出现两遍
        decos.push(Decoration.node(relPos, relPos + node.nodeSize, { class: 'fe-mermaid-source' }))
      } else {
        decos.push(
          Decoration.node(relPos, relPos + node.nodeSize, {
            class: 'fe-mermaid-source fe-source-hidden',
          })
        )
        decos.push(
          Decoration.widget(relPos + node.nodeSize, () => createMermaidCard(code, isDark), {
            side: 1,
            key: `mermaid-${stamp}-${key}`,
          })
        )
      }
      return false
    }

    // 3.2 普通代码块：块首插入行号轴，块前挂常驻表头
    if (node.type.name === 'code_block') {
      const lineCount = Math.max(1, node.textContent.split('\n').length)
      const key = codeKey(node)
      const wrapOn = wrappedCodes.includes(key)

      decos.push(
        Decoration.widget(
          relPos,
          (view) =>
            createCodeHeader(
              view,
              relPos,
              String(node.attrs.language ?? ''),
              wrapOn,
              key,
              node.textContent
            ),
          { side: -1, key: `code-header-${key}-${wrapOn}` }
        )
      )
      // 恒挂 fe-code-block：表头就靠它把上圆角收平，不再依赖 `+ pre` 相邻选择器
      decos.push(
        Decoration.node(relPos, relPos + node.nodeSize, {
          class: `fe-code-block${wrapOn ? ' fe-code-wrap' : ''}`,
        })
      )

      decos.push(
        Decoration.widget(
          relPos + 1,
          () => {
            const gutter = document.createElement('div')
            gutter.className = 'fe-code-gutter'
            gutter.contentEditable = 'false'
            for (let n = 1; n <= lineCount; n += 1) {
              const line = document.createElement('span')
              line.className = 'fe-code-line-num'
              line.textContent = String(n)
              gutter.appendChild(line)
            }
            return gutter
          },
          { side: -1, key: `gutter-${lineCount}` }
        )
      )
      return false
    }

    // 3.3 GitHub Alert：`> [!NOTE]`
    if (node.type.name === 'blockquote') {
      const first = node.firstChild
      if (!first || !first.isTextblock) return true
      const alert = ALERT_RE.exec(first.textContent)
      if (!alert) return true

      const config = ALERTS[alert[1].toUpperCase()]
      if (!config) return true

      const markerFrom = relPos + 1
      decos.push(
        Decoration.inline(markerFrom, markerFrom + alert[0].length, { class: 'fe-hidden-marker' })
      )
      decos.push(
        Decoration.node(relPos, relPos + node.nodeSize, {
          class: `fe-alert fe-alert--${config.tone}`,
        })
      )
      decos.push(
        Decoration.widget(
          relPos,
          () => {
            const head = document.createElement('div')
            head.className = `fe-alert-head fe-alert-head--${config.tone}`
            head.contentEditable = 'false'
            head.innerHTML = `<span class="fe-alert-icon">${svgIcon(config.icon)}</span><span>${config.label}</span>`
            return head
          },
          { side: -1 }
        )
      )
      return true
    }

    // 3.4 目录标记 `[TOC]`
    if (node.isTextblock && /^\s*\[\[?\s*toc\s*\]\]?\s*$/i.test(node.textContent)) {
      decos.push(
        Decoration.inline(relPos + 1, relPos + 1 + node.content.size, {
          class: 'fe-hidden-marker',
        })
      )
      decos.push(Decoration.node(relPos, relPos + node.nodeSize, { class: 'fe-toc-marker-block' }))
      const items = collectHeadings(doc)
      decos.push(
        Decoration.widget(relPos + node.nodeSize, (view) => createTocCard(items, view, tocOpen), {
          side: 1,
          /*
           * key 固定成常量，既不随 tocOpen 变、也不随标题变。
           *
           * 目录内容跟着标题走，改一个标题就可能变一次；key 里放内容指纹的话，
           * ProseMirror 每次都会销毁重建整块 DOM，`@starting-style` 的入场位移
           * （opacity + translateY(-4px)）跟着重放 —— 看上去就是「一改标题目录就跳一下」。
           * 内容因此改走下面的原地刷新。
           */
          key: 'toc',
          destroy: (dom) => {
            if (liveTocCard?.el === dom) liveTocCard = null
          },
        })
      )
      // 卡片已经在文档里了就原地刷新；首次构建时它还没被创建（widget 是惰性的），交给 factory
      liveTocCard?.update(items, tocOpen)
    }

    return true
  })

  return finish(index)
}

function buildDecorations(
  state: EditorState,
  isDark: boolean,
  stamp: number,
  openAccordions: string[],
  openSources: string[],
  tocOpen: boolean,
  wrappedCodes: string[]
): DecorationSet {
  const doc = state.doc

  /* ---------- 顶层块序列：容器面板与目录只认顶层 ---------- */
  const tops: Block[] = []
  doc.forEach((node, offset) => tops.push({ node, pos: offset }))

  const version = decorationVersion(isDark, stamp, openAccordions, openSources, tocOpen, wrappedCodes)
  // 版本不一致说明外观状态（暗色 / 手风琴 / 换行 / 目录）变了，桶里的装饰都不能复用
  const reusable = decorationCache && decorationCache.version === version ? decorationCache : null

  const decos: Decoration[] = []
  const buckets = new Map<string, DecorationBucket>()
  // 同文同类型的块/段各有编号：键里不带它，复制粘贴出来的重复块会共用同一个桶
  const seen = new Map<string, number>()

  for (let i = 0; i < tops.length; ) {
    const node = tops[i].node
    const hits = seen.get(`${node.type.name}#${node.textContent}`) ?? 0
    seen.set(`${node.type.name}#${node.textContent}`, hits + 1)

    const hash = blockKey(node, node.textContent, hits)
    const before = buckets.size
    const cached = reusable?.buckets.get(hash)

    if (cached) {
      const base = tops[i].pos
      for (const deco of cached.decos) decos.push(offsetDecoration(deco, base))
      buckets.set(hash, cached)
      i += cached.count
      continue
    }

    const { segment, next } = buildSegment(
      doc,
      tops,
      i,
      isDark,
      stamp,
      openAccordions,
      openSources,
      tocOpen,
      wrappedCodes
    )
    for (const deco of segment.decos) decos.push(offsetDecoration(deco, segment.start))
    /*
     * 仅当这段只占一个顶层块时才把桶挂到当前 hash 上：多块段（容器 / <details>）
     * 的 hash 是按首块算的，段内任何一块变了这段就会重算，重算结果不能再写回
     * 同一个 hash（尾部块可能已经被别的单块段占用），否则旧桶被悄悄覆盖。
     */
    if (next - i === 1 && buckets.size === before) {
      buckets.set(hash, { count: 1, decos: segment.decos })
    }
    i = next
  }

  decorationCache = { version, buckets }

  /*
   * DecorationSet.create 会按顺序消费传进来的数组，所以这里的顺序必须与文档一致：
   * 段按 i 递增推入，段内的相对偏移也天然递增，拼起来就是有序的。
   * 整篇都没有结构性装饰时给空集，省掉一次空跑（纯文字笔记最常见）。
   */
  return decos.length === 0 ? DecorationSet.empty : DecorationSet.create(doc, decos)
}

/**
 * 文档里那张目录卡片的活体引用。
 *
 * 目录内容跟着标题走，正文一改就要刷新；靠它原地更新，避免整块重建。
 * widget 被移除时（[TOC] 标记被删掉、切走文档）在 destroy 里清空，
 * 免得留着一个已经脱离文档的元素继续被刷。
 */
let liveTocCard: { el: HTMLElement; update: (items: TocItem[], open: boolean) => void } | null = null

/**
 * 目录卡片。
 *
 * ⚠️ 展开与收起、以及标题清单的更新，都**不靠重建 DOM**。
 *
 * 收起态靠 `is-collapsed` 切类名。早先是两个不同 widget（收起态换成一颗胶囊），
 * widget 的 key 里还带着 tocOpen —— 每点一次就换 key，ProseMirror 便销毁重建整块，
 * 卡片上的入场动画跟着重放，视觉上就是「点一下抖一下」。
 *
 * 内容同理：widget 的 key 现在固定成 'toc'，标题变了就调下面注册的 `update`
 * 原地换掉列表。key 里放内容指纹的话，改一次标题就重建一次 DOM，
 * `@starting-style` 那段入场位移（opacity + translateY(-4px)，配 0.26s 的 transition）
 * 跟着重放 —— 就是「一改标题目录就跳一下」。
 */
function createTocCard(items: TocItem[], view: EditorView, open: boolean): HTMLElement {
  const card = document.createElement('div')
  card.className = 'fe-toc-card'
  card.contentEditable = 'false'

  const head = document.createElement('div')
  head.className = 'fe-toc-head'
  head.innerHTML = `<span class="fe-toc-title">${svgIcon('note')}<span>本文目录</span></span>`

  const count = document.createElement('span')
  count.className = 'fe-toc-count'

  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.className = 'fe-toc-collapse'
  toggle.addEventListener('mousedown', (event) => event.preventDefault())
  toggle.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    // 先在本地切：DOM 不重建，收起动画才能接着上一次的状态跑
    const collapsed = card.classList.toggle('is-collapsed')
    toggle.textContent = collapsed ? '展开' : '收起'
    toggle.title = collapsed ? '展开目录' : '收起目录'
    toggle.setAttribute('aria-expanded', String(!collapsed))
    // 再同步进插件 state，这样文档变动触发刷新时不会跳回默认态
    view.dispatch(view.state.tr.setMeta(enhancePluginKey, { toc: !collapsed }))
  })

  head.append(count, toggle)
  card.appendChild(head)

  const body = document.createElement('div')
  body.className = 'fe-toc-body'
  card.appendChild(body)

  /** 上一次画出来的清单指纹，只比标题本身、不含位置；null 表示还没画过 */
  let digest: string | null = null

  const update = (next: TocItem[], isOpen: boolean) => {
    // 开合态每次都对齐：它由插件 state 决定，跟清单变没变无关
    card.classList.toggle('is-collapsed', !isOpen)
    toggle.textContent = isOpen ? '收起' : '展开'
    toggle.title = isOpen ? '收起目录' : '展开目录'
    toggle.setAttribute('aria-expanded', String(isOpen))

    /*
     * 只比 level + text，不比 pos：正文里随便敲个字，标题的位置就整体挪了，
     * 带上 pos 等于每敲一下都重画一遍列表。位置在点击时现取（见下面的行点击）。
     */
    const nextDigest = next.map((item) => `${item.level}:${item.text}`).join('|')
    if (nextDigest === digest) return
    digest = nextDigest

    count.textContent = `${next.length} 小节`

    if (!next.length) {
      const empty = document.createElement('div')
      empty.className = 'fe-toc-empty'
      empty.textContent = '暂无标题'
      body.replaceChildren(empty)
      return
    }

    const list = document.createElement('div')
    list.className = 'fe-toc-list'
    next.forEach((item, index) => {
      const row = document.createElement('div')
      row.className = `fe-toc-item fe-toc-item--${Math.min(item.level, 4)}`
      row.textContent = item.text
      row.addEventListener('mousedown', (event) => event.preventDefault())
      row.addEventListener('click', () => {
        // 卡片不随正文重建，行里闭包住的 pos 早就过期了 —— 按序号现取一次
        const target = collectHeadings(view.state.doc)[index]
        if (!target) return
        const pos = Math.min(target.pos + 1, view.state.doc.content.size)
        view.dispatch(
          view.state.tr
            .setSelection(TextSelection.near(view.state.doc.resolve(pos), 1))
            .scrollIntoView()
        )
        view.focus()
      })
      list.appendChild(row)
    })
    body.replaceChildren(list)
  }

  liveTocCard = { el: card, update }
  update(items, open)
  return card
}
/* ============================ 导出插件 ============================ */

/** 主题切换时自增，让 widget 的 key 变化、强制重建（图表要换配色） */
let themeStamp = 0

export function bumpEnhanceTheme() {
  themeStamp += 1
}

/**
 * 把页面上所有代码块表头的底色重新同步一遍。
 *
 * 换代码块主题档位时，shiki 装饰会被重算（`<pre>` 上的底色变量换了新值），
 * 但表头 widget 的 key 没变、**不会重建**，于是它会停在旧配色上 ——
 * 表现为「换了主题，代码块变了，上面那条表头还是老颜色」。
 *
 * 与深浅色切换不同：那条路走 bumpEnhanceTheme 强制重建，这里只需要重新读一次值。
 */
export function syncAllCodeHeaderTones(): void {
  document
    .querySelectorAll<HTMLElement>('.fe-code-header')
    .forEach((bar) => syncCodeHeaderTone(bar))
}

export const milkdownEnhance = $prose(
  () =>
    new Plugin<EnhanceState>({
      key: enhancePluginKey,
      state: {
        init: () => ({ open: [], sourceOpen: [], tocOpen: true, wrapped: [] }),
        apply(tr, value) {
          const meta = tr.getMeta(enhancePluginKey) as
            | {
                accordion?: string
                mermaidSource?: { key: string; showSource: boolean }
                toc?: boolean
                codeWrap?: { key: string; on: boolean }
                codeLanguage?: { pos: number; language: string }
              }
            | undefined
          if (!meta) return value

          if (meta.accordion) {
            const key = meta.accordion
            return {
              ...value,
              open: value.open.includes(key)
                ? value.open.filter((item) => item !== key)
                : [...value.open, key],
            }
          }

          if (meta.codeWrap) {
            const { key, on } = meta.codeWrap
            const has = value.wrapped.includes(key)
            if (on === has) return value
            return {
              ...value,
              wrapped: on ? [...value.wrapped, key] : value.wrapped.filter((item) => item !== key),
            }
          }

          if (meta.codeLanguage) {
            const { pos, language: next } = meta.codeLanguage
            const node = tr.doc.nodeAt(pos)
            if (!node) return value
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: next })
            return value
          }

          if (typeof meta.toc === 'boolean') {
            return { ...value, tocOpen: meta.toc }
          }

          if (meta.mermaidSource) {
            const { key, showSource } = meta.mermaidSource
            const has = value.sourceOpen.includes(key)
            if (showSource === has) return value
            return {
              ...value,
              sourceOpen: showSource
                ? [...value.sourceOpen, key]
                : value.sourceOpen.filter((item) => item !== key),
            }
          }

          return value
        },
      },
      props: {
        decorations(state) {
          const isDark =
            typeof document !== 'undefined' &&
            document.documentElement.classList.contains('dark')
          const pluginState = enhancePluginKey.getState(state)
          return buildDecorations(
            state,
            isDark,
            themeStamp,
            pluginState?.open ?? [],
            pluginState?.sourceOpen ?? [],
            pluginState?.tocOpen ?? false,
            pluginState?.wrapped ?? []
          )
        },
      },
    })
)
