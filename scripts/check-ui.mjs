/*
 * check:ui —— 全仓 UI 规范门禁（npm run check:ui）。
 *
 * 为什么要有这个脚本：registry.ts 开头写着「新增组件必须先登记」，但那条约定
 * 只活在注释里，没人会去执行。这里把它变成一条能退出非零的检查：
 *  - 公共件导出没进 registry → 失败（否则展示页看不到它，AI 就继续手搓）；
 *  - 原生 <select> / window.confirm → 失败；
 *  - 冷灰 / 散乱主色类名、已废弃的 tool-* 拼接类 → 失败；
 *  - 绕过 @/components/ui 桶直接 import shadcn 深层文件 → 失败。
 *
 * 零依赖：用正则扫源码而不是引 TypeScript 编译器 —— 这些规则都是字面量模式，
 * 正则足够，也不会把启动时间拖到几秒。
 *
 * 结构：规则全部是导出的纯函数（checkSource / checkRegistryCompleteness），
 * 供 scripts/check-ui.test.mjs 直接调用；扫仓库只发生在 main()，且仅在
 * 被直接 `node scripts/check-ui.mjs` 执行时才跑。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/* ------------------------------------------------------------------ */
/* 白名单：所有「扫描到了但不该失败」的名字都写在这里                     */
/* ------------------------------------------------------------------ */

/*
 * 不登记 registry 的导出。必须逐个列出而不是用模式匹配：这份名单会被 review，
 * 一眼能看出「谁被豁免了、为什么」。分组说明见数组里的注释。
 */
export const ALLOWLISTED_EXPORTS = [
  // ---- shadcn 子部件 ----
  'AccordionContent',
  'AccordionItem',
  'AccordionTrigger',
  'AlertDescription',
  'AlertTitle',
  'AlertDialogAction',
  'AlertDialogCancel',
  'AlertDialogContent',
  'AlertDialogDescription',
  'AlertDialogFooter',
  'AlertDialogHeader',
  'AlertDialogOverlay',
  'AlertDialogPortal',
  'AlertDialogTitle',
  'AlertDialogTrigger',
  'CardContent',
  'CardDescription',
  'CardFooter',
  'CardHeader',
  'CardTitle',
  'CollapsibleContent',
  'CollapsibleTrigger',
  'ContextMenuCheckboxItem',
  'ContextMenuContent',
  'ContextMenuGroup',
  'ContextMenuItem',
  'ContextMenuLabel',
  'ContextMenuPortal',
  'ContextMenuRadioGroup',
  'ContextMenuRadioItem',
  'ContextMenuSeparator',
  'ContextMenuShortcut',
  'ContextMenuSub',
  'ContextMenuSubContent',
  'ContextMenuSubTrigger',
  'ContextMenuTrigger',
  'DialogClose',
  'DialogContent',
  'DialogDescription',
  'DialogFooter',
  'DialogHeader',
  'DialogOverlay',
  'DialogPortal',
  'DialogTitle',
  'DialogTrigger',
  'DropdownMenuCheckboxItem',
  'DropdownMenuContent',
  'DropdownMenuGroup',
  'DropdownMenuItem',
  'DropdownMenuLabel',
  'DropdownMenuPortal',
  'DropdownMenuRadioGroup',
  'DropdownMenuRadioItem',
  'DropdownMenuSeparator',
  'DropdownMenuShortcut',
  'DropdownMenuSub',
  'DropdownMenuSubContent',
  'DropdownMenuSubTrigger',
  'DropdownMenuTrigger',
  'PopoverAnchor',
  'PopoverContent',
  'PopoverTrigger',
  'ProgressIndicator',
  'ResizableHandle',
  'ResizablePanel',
  'ResizablePanelGroup',
  'ScrollAreaViewport',
  'ScrollBar',
  'SelectContent',
  'SelectGroup',
  'SelectItem',
  'SelectLabel',
  'SelectScrollDownButton',
  'SelectScrollUpButton',
  'SelectSeparator',
  'SelectTrigger',
  'SelectValue',
  'SliderThumb',
  'SliderTrack',
  'TabsContent',
  'TabsList',
  'TabsTrigger',
  'TableBody',
  'TableCaption',
  'TableCell',
  'TableFooter',
  'TableHead',
  'TableHeader',
  'TableRow',
  'ToggleGroupItem',
  'TooltipContent',
  'TooltipProvider',
  'TooltipTrigger',

  // ---- 非组件导出 ----
  'BTN_ACTIVE',
  'badgeVariants',
  'buttonVariants',
  'cn',
  'toggleVariants',

  // index.ts 里对同一组件的第二个名字（与 Checkbox 同一实现，registry 里以 Checkbox 登记）
  'CheckboxPrimitiveComponent',

  // ---- 业务复合件（多个基础件拼合，保留导出给业务页，不进设计系统基础组件展示页）----
  'PolicyGroupBadge',
  'PolicyGroupCard',
  'PolicyNodeCard',

  /*
   * ---- 以下公共件导出尚未进 registry（registry 目前只有 data 等分组在补，其他分组
   * 是占位）----
   * 这是刻意留白的：等对应分组补齐时，逐个从这里删掉并登记。
   * 往这里加名字等同于宣布「它不算公共件」，review 时会被追问。
   */
  'AquariumPrompt',
  'BODY_OUTPUT',
  'BODY_TEXTAREA',
  'CARD',
  'CARD_BODY',
  'CodeEditor',
  'DevToolboxLoader',
  'ImageLightbox',
  'LiquidDropzone',
  'META',
  'META_MONO',
  'PreviewButton',
  'PreviewModal',
  'PromptInput',
  'PromptInputDemo',
  'SECTION_LABEL',
  'ShortcutGuideModal',
  'Sonner',
  'Toaster',
  'ToolIcon',
  'Tooltip',
]

/* 允许冷灰类名的文件：每一处都要写明理由 */
export const COLOR_ALLOWLISTED_FILES = [
  // 水族箱背景动效是装饰性插画，冷色调本身就是画面的一部分，不属于结构性颜色。
  'src/components/ui/aquarium-prompt.tsx',
]

/*
 * 规则 1 只管 @/components/ui 下的公共件。全仓扫会把 SHORTCUT_STORAGE_KEY、
 * LAB_NODES 这类恰好首字母大写的常量、以及工具页内部组件全当成待登记组件；
 * layout 骨架也不在这里核对 —— 它们不是从 @/components/ui 取的。
 * 公共件目录内部同样分不清「导出的是组件还是常量」，所以那里的每个 PascalCase
 * 导出都必须登记或进白名单，逼后来者想清楚它是不是公共件。
 */
const PUBLIC_COMPONENT_DIRS = ['src/components/ui/']

/*
 * 常量模块：只导出数值 / 对象，没有组件。抽取器分不清 `export const A = 8`
 * 与 `export const Card = () =>`，所以按文件整体豁免（只允许 .ts 常量模块，组件都在 tsx）。
 */
const CONSTANT_MODULES = ['src/components/ui/tooltipPosition.ts']

/* 设计系统展示页自身只在做颜色合规示例，不参与颜色规则 */
const COLOR_SKIP_DIRS = ['src/components/design-system/']
/* 公共件实现本身与展示页都允许直接引用 shadcn 原语文件 */
const DEEP_IMPORT_SKIP_DIRS = ['src/components/ui/', 'src/components/design-system/']

/* ------------------------------------------------------------------ */
/* 工具函数                                                              */
/* ------------------------------------------------------------------ */

/** 路径统一成正斜杠 + 仓库相对路径，测试里传 'src/a.tsx' 也能跑 */
export function normalizePath(filename) {
  return filename.replace(/\\/g, '/')
}

function inDir(file, dirs) {
  return dirs.some((dir) => file.startsWith(dir))
}

/**
 * 剥掉 // 与块注释，换行原样保留，保证后续行号不变；字符串内容原样保留。
 * 手写状态机而不是一条正则：JS 字符串里常常有 "//"（URL），
 * 简单正则会把它后面的代码误当成注释吃掉。
 *
 * { jsxText: true } 额外剥掉 JSX 里「自己独占一行」的纯文本节点 —— 页脚
 * 「禁用：… tool-button-* 等旧拼接类」这类说明文字会误伤。只处理夹在标签之间的
 * 独立文本行，表达式里的字符串（真类名都在那里）不受影响。
 */
export function stripComments(source, { jsxText = false } = {}) {
  let out = ''
  let i = 0
  let quote = null
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (!quote && jsxText && ch === '\n') {
      out += ch
      /*
       * 整行夹在标签之间（上一行以 > 收尾、下一行以 < 开头）且是「散文」→ 视为 JSX 文本。
       * 必须排除带代码标点的行：`( window.confirm("x") )` 或裸的 <span … /> 恰好也长得像
       * 「夹在两个标签之间」，按旧写法会被整行抹掉，真正的违规就漏报了。
       */
      const rest = source.slice(i + 1)
      const line = rest.split('\n')[0]
      const lineStart = i + 1
      const beforeLine = source.slice(0, lineStart)
      const nextSig = rest.slice(line.length).match(/^\s*(.)/)?.[1]
      const prevSig = beforeLine.replace(/\n$/, '').match(/(.)\s*$/)?.[1]
      const looksLikeCode = /[{}()=<>;\/]|=>|\b(?:const|let|return|function)\b/.test(line)
      if (line.trim() && !looksLikeCode && prevSig === '>' && nextSig === '<') {
        out += line.replace(/[^\n]/g, '')
        i = lineStart + line.length
        continue
      }
      i++
      continue
    }
    if (quote) {
      out += ch
      if (ch === '\\') {
        out += next ?? ''
        i += 2
        continue
      }
      // 单/双引号里不会出现裸换行；出现了说明是撇号（「工具's」）被误当成开引号，
      // 及时复位，否则后面整段代码都会被当成字符串、注释扫不到
      if (ch === '\n' && quote !== '`') {
        quote = null
        i++
        continue
      }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      out += ch
      i++
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? source.length : end + 2
      out += source.slice(i, stop).replace(/[^\n]/g, '')
      i = stop
      continue
    }
    out += ch
    i++
  }
  return out
}

/** 逐行定位某个索引所在的行号 / 列号（1 起），报告里给人看的 */
function lineColAt(source, index) {
  const before = source.slice(0, index)
  const line = before.split('\n').length
  const col = index - before.lastIndexOf('\n')
  return { line, col }
}

/* ------------------------------------------------------------------ */
/* 规则 1：registry 完整性                                               */
/* ------------------------------------------------------------------ */

/**
 * 从源码里抽取「对外导出的 PascalCase 符号」。
 * 覆盖：export function / export const / export default function / export class、
 * `export { A, B as C }`（只看值导出，`type` 开头的整条跳过）、
 * 以及 `const A = …\nexport { A }` 这种先声明后导出的写法。
 */
export function extractExportedSymbols(source) {
  const symbols = new Set()

  // 声明式导出。^\s* 是为了容忍缩进；函数名后必须是 ( 或 <，避免把 `export const X =` 之外的东西误收
  const decl = /^[ \t]*export\s+(?:default\s+)?(?:async\s+)?(?:function\s*\*?|const|class)\s+([A-Z][A-Za-z0-9_$]*)/gm
  for (const match of source.matchAll(decl)) symbols.add(match[1])

  // 聚合导出：export { A, B as C, type D }。type 行内规格也一并跳过
  const agg = /^[ \t]*export\s+(type\s+)?\{([^}]*)\}/gm
  for (const match of source.matchAll(agg)) {
    if (match[1]) continue
    for (const rawSpec of match[2].split(',')) {
      const spec = rawSpec.trim()
      if (!spec || /^type\s/.test(spec)) continue
      const asMatch = spec.match(/\bas\s+([A-Za-z0-9_$]+)$/)
      const name = (asMatch ? asMatch[1] : spec.split(/\s+/)[0]).replace(/^default$/, '')
      if (/^[A-Z][A-Za-z0-9_$]*$/.test(name)) symbols.add(name)
    }
  }

  // `export default X` / `export { X as default }`：顺着标识符找它的声明名。
  // 不这样跟的话，`const Foo = forwardRef(…); export default Foo` 这类组件能完全绕过登记检查
  const defaults = [
    ...source.matchAll(/^[ \t]*export\s+default\s+([A-Z][A-Za-z0-9_$]*)\s*(?:$|[;\n])/gm),
  ]
  for (const match of defaults) {
    const ident = match[1]
    const local = new RegExp(`(?:function|const|class)\\s+([A-Z][A-Za-z0-9_$]*)\\b[^\\n]*?\\bas\\s+${ident}\\b|called\\s+([A-Z][A-Za-z0-9_$]*)`, 'm').exec(source)
    symbols.add(local?.[1] ?? local?.[2] ?? ident)
  }

  // 先声明、后 `export { X }`：把同名声明也视为导出
  const exportedValues = [...symbols]
  for (const name of exportedValues) {
    const declared = new RegExp(`^[ \\t]*(?:function|const|class)\\s+${name}\\b`, 'm')
    if (declared.test(source) || new RegExp(`\\bas\\s+${name}\\b`).test(source)) symbols.add(name)
  }

  // toText 这类小写导出是工具函数，不归组件门禁管
  return [...symbols].filter((name) => /^[A-Z]/.test(name)).sort()
}

/** 收集 src/components/ui 下所有 tsx 文件（相对路径、排好序） */
export function collectUiSourceFiles(rootDir = process.cwd()) {
  const base = path.join(rootDir, 'src/components/ui')
  const out = []
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name)
      if (fs.statSync(full).isDirectory()) walk(full)
      else if (name.endsWith('.tsx')) out.push(full)
    }
  }
  walk(base)
  return out
}

/**
 * 汇总所有公共件的导出符号（去重）。
 * 只认桶文件 index.ts 和各 tsx 的导出语句，不认组件内部定义的私有子组件。
 */
export function loadUiExports(rootDir = process.cwd()) {
  const symbols = new Set()
  for (const file of collectUiSourceFiles(rootDir)) {
    const source = fs.readFileSync(file, 'utf8')
    for (const name of extractExportedSymbols(source)) symbols.add(name)
  }
  const indexFile = path.join(rootDir, 'src/components/ui/index.ts')
  if (fs.existsSync(indexFile)) {
    for (const name of extractExportedSymbols(fs.readFileSync(indexFile, 'utf8'))) symbols.add(name)
  }
  return [...symbols].sort()
}

/**
 * registry 条目 name 对符号的覆盖判断。
 * 条目 name 可能写成「ToolCard / ToolCardHeader / ...」，按 / 与空白拆成词后必须整词相等。
 * 不用前缀匹配：那样 BTN 会借 "BTN_ACTIVE" 混过去、ConfirmDialog 会借 "ConfirmDialogHost" 混过去，
 * 新组件只要和老名字共享前缀就永远不用登记。多导出条目就得把每个名字都写全。
 */
export function registryEntryCovers(entryName, symbol) {
  const words = entryName.split(/[/·,，、\s]+/).filter(Boolean)
  return words.includes(symbol)
}

/** 完整性检查：返回每个「未登记且未豁免」的符号 */
export function checkRegistryCompleteness(exports, registryNames, allowlist = ALLOWLISTED_EXPORTS) {
  const allowed = new Set(allowlist)
  const missing = []
  const coveredSymbols = new Set()
  for (const symbol of exports) {
    if (allowed.has(symbol) || allowed.has(`type ${symbol}`)) continue
    if (registryNames.some((name) => registryEntryCovers(name, symbol))) coveredSymbols.add(symbol)
    else missing.push(symbol)
  }
  return {
    missing,
    counts: {
      total: exports.length,
      covered: coveredSymbols.size,
      allowlisted: exports.length - coveredSymbols.size - missing.length,
      missing: missing.length,
    },
  }
}

/* ------------------------------------------------------------------ */
/* 规则 2-5：源码扫描                                                    */
/* ------------------------------------------------------------------ */

/*
 * 冷灰类名。/g（不是 \b）作前置：前面是字母说明它是更长单词的一部分（translate / blueprint），
 * 前面是 - 或 : 则说明是工具前缀（bg-slate-500、hover:text-blue-600），这两种都要能被找到。
 * 数字是必需的，后面不能再接字母或数字（slate-500/50 的 /50 不参与匹配）。
 */
const COLD_COLOR = /(^|[^A-Za-z0-9*])((?:[a-z-]+:)*(?:slate|zinc|sky|gray|blue)-\d{1,3})(?![\w-])/g

/* DS_BANNED 里的两个硬编码主色 */
const BANNED_HEX = [
  { pattern: /#2563EB/gi, hint: '#2563EB 硬编码主色，改用 cobalt 令牌' },
  { pattern: /#0b4757/gi, hint: '#0b4757 硬编码主色，改用 cobalt / cobalt-deep 令牌' },
]

const DEPRECATED_CLASSES = ['tool-button-', 'tool-input', 'tool-textarea', 'tool-label', 'tool-chip']

/**
 * 找出某个未登记符号「以什么形式被导出」的那一行。
 * 声明式导出看同一行；聚合导出（`export { A, B }`、先声明后导出的 `const A` + `export { A }`）
 * 要跳到真正声明的地方，否则 useMemo 之类引用同名符号的地方会先被 regular 正则撞上。
 */
function locateMissingExport(source, symbol) {
  const oneLine = (re) => {
    const match = re.exec(source)
    return match ? lineColAt(source, match.index) : null
  }
  const declared = oneLine(new RegExp(`^[ \\t]*export\\b[^\\n]*\\b(?:function|const|class)\\s+${symbol}\\b`, 'm'))
  if (declared) return declared
  const afterDeclaration = oneLine(new RegExp(`^[ \\t]*(?:function|const|class)\\s+${symbol}\\b`, 'm'))
  if (afterDeclaration && new RegExp(`export\\s*\\{[^}]*\\b${symbol}\\b`).test(source)) return afterDeclaration
  return oneLine(new RegExp(`^[ \\t]*export\\b[^\\n]*\\b${symbol}\\b`, 'm')) ?? { line: 1, col: 1 }
}

/**
 * 扫描单个源码文件，返回违规列表。
 * 不读文件系统，只看 filename 与 source，测试可以直接构造样本。
 */
export function checkSource(filename, rawSource, registryNames = []) {
  const file = normalizePath(filename)
  const violations = []
  /*
   * 规则 2-5 先剥掉注释再扫：registry.ts 和页脚里成天写着「禁止 <select>」「tool-button-*」，
   * 那是规则说明本身，不是违规。剥注释时保留换行，行号才对得上。
   * 规则 1 的导出抽取也走剥完注释的源码（注释里举例写的 `export function Foo()` 不能算导出）。
   */
  let source = stripComments(rawSource, { jsxText: /\.tsx$/.test(file) })
  /*
   * registry.ts 本身还导出 DS_BANNED —— 禁用写法表就是逐条写着「<select」「tool-button-」，
   * 那是规则的源头。把这一个数组初始化块整段抹掉（保留换行），而不是放行整个文件。
   */
  if (file === 'src/components/design-system/registry.ts') {
    const start = source.indexOf('export const DS_BANNED')
    const end = start === -1 ? -1 : source.indexOf('\n]', start)
    if (end !== -1) {
      const block = source.slice(start, end)
      source = source.slice(0, start) + block.replace(/[^\n]/g, '') + source.slice(end)
    }
  }
  const push = (rule, index, message) => {
    const { line, col } = lineColAt(source, index)
    violations.push({ rule, file, line, col, message })
  }

  // 规则 2：原生控件。<select 用正则而不是找字面量：registry 的 summary 里写着
  // 「禁止新增原生 <select>」这类字符串，那是说明不是控件；真正的 JSX 标签后面紧跟空白、> 或 /
  const nativeSelect = /<select(?=[\s>/])/g
  for (const match of source.matchAll(nativeSelect)) {
    push('native-control', match.index, '禁止原生 <select>，用 @/components/ui 的 Select / confirmAction')
  }
  const windowConfirm = /window\.confirm\(/g
  for (const match of source.matchAll(windowConfirm)) {
    push('native-control', match.index, '禁止 window.confirm，用 @/components/ui 的 Select / confirmAction')
  }

  // 规则 3：冷灰 / 散乱主色
  if (!inDir(file, COLOR_SKIP_DIRS) && !COLOR_ALLOWLISTED_FILES.includes(file)) {
    for (const match of source.matchAll(COLD_COLOR)) {
      // +1 跳过前置的边界字符（空白 / 引号），否则所有命中都报在同一列
      const index = match.index + match[1].length
      push('cold-color', index, `散乱色阶类名 ${match[2]}，改用冷白玻璃语义令牌（text-ink / bg-wash / bg-glass / border-line / cobalt / jade / danger / ochre / plum）`)
    }
    for (const hex of BANNED_HEX) {
      for (const match of source.matchAll(hex.pattern)) push('cold-color', match.index, hex.hint)
    }
  }

  // 规则 4：已废弃的拼接类与已收编的旧设置包装件
  for (const cls of DEPRECATED_CLASSES) {
    let from = 0
    while (true) {
      const index = source.indexOf(cls, from)
      if (index === -1) break
      push('deprecated-class', index, `已废弃的样式类 ${cls}，改用 @/components/ui 的组件或 BTN 常量`)
      from = index + cls.length
    }
  }
  const legacySettingRe = /\b(?:SettingButton|SettingSwitch|SettingInput)\b/g
  for (const match of source.matchAll(legacySettingRe)) {
    push('deprecated-class', match.index, `已收编的旧设置控件 ${match[0]}，改用 @/components/ui 的 Button / Switch / Input`)
  }
  if (!inDir(file, DEEP_IMPORT_SKIP_DIRS)) {
    const legacyBtnRe = /\b(?:BTN|buttonClass)\b/g
    for (const match of source.matchAll(legacyBtnRe)) {
      push('deprecated-class', match.index, `已收编的旧按钮样式 ${match[0]}，改用 @/components/ui 的 Button`)
    }
  }

  // 规则 5：深层 import 绕过桶文件。匹配里带上了 import 关键字，
  // 所以只认语句本身；文档字符串里举例写的「import '@/components/ui/shadcn/x'」不触发
  if (!inDir(file, DEEP_IMPORT_SKIP_DIRS)) {
    const deepImport = /(?:^|[^\w$])import\s*\(?\s*['"]@\/components\/ui\/shadcn\/|(?:^|[^\w$])require\s*\(\s*['"]@\/components\/ui\/shadcn\/|(?<=\bfrom\s)['"]@\/components\/ui\/shadcn\//gm
    for (const match of source.matchAll(deepImport)) {
      push('deep-import', match.index, '禁止直接引用 @/components/ui/shadcn/*，改从 @/components/ui 导入（缺符号就先在 index.ts 补再导出）')
    }
  }

  // 规则 1：公共件目录里导出的组件必须已登记。桶文件只按它再导出的名字判，
  // 否则每个符号都会在「实现文件 + index.ts」两处各报一次
  if (
    inDir(file, PUBLIC_COMPONENT_DIRS) &&
    file !== 'src/components/ui/index.ts' &&
    !CONSTANT_MODULES.includes(file)
  ) {
    const { missing } = checkRegistryCompleteness(extractExportedSymbols(source), registryNames)
    for (const symbol of missing) {
      const at = locateMissingExport(source, symbol)
      violations.push({
        rule: 'registry',
        file,
        ...at,
        message: `组件 ${symbol} 未登记：请登记到 src/components/design-system/registry.ts 并在对应分组渲染`,
      })
    }
  }

  return violations.sort((a, b) => a.line - b.line || a.col - b.col)
}

/* ------------------------------------------------------------------ */
/* 仓库扫描 + 汇总                                                       */
/* ------------------------------------------------------------------ */

function walkSource(rootDir) {
  const out = []
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name)
      if (fs.statSync(full).isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(full)
    }
  }
  walk(path.join(rootDir, 'src'))
  return out
}

/** 只取 registry 的 name 字段：不 import 该文件，避免把 lucide 图标拖进纯 Node 进程 */
export function loadRegistryNames(rootDir = process.cwd()) {
  const file = path.join(rootDir, 'src/components/design-system/registry.ts')
  const source = fs.readFileSync(file, 'utf8')
  // 去掉注释再取 name，防止注释里类似 name: '…' 的示例被算进来
  const bare = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const names = []
  const re = /\bname:\s*(['"])(.*?)\1/g
  for (const match of bare.matchAll(re)) names.push(match[2])
  return names
}

/* 标准控件标签列表：高度应走 size / inputSize 档位，而非在 className 里手写 h-* 覆写 */
const SIZED_CONTROL_TAG_RE = /<(Button|Input|Select|InlineConfirm|Switch|TactileSwitch)(?=[\s>/])/g
const HEIGHT_CLASS_RE = /(?:^|[\s"'`])(!?h-(?:\d+(?:\.\d+)?|\[[^\]]+\]))(?=[\s"'`]|$)/

/**
 * 扫描单个文件里对标准控件手写 `h-*` / `!h-*` 高度覆写的 JSX 标签（用于渐进收编统计）。
 * 跳过公共件实现目录与设计系统展示页，避免把原语自身定义和演示用例算进来。
 */
export function findControlHeightOverrides(filename, rawSource) {
  const file = normalizePath(filename)
  if (inDir(file, DEEP_IMPORT_SKIP_DIRS)) return []
  const source = stripComments(rawSource, { jsxText: /\.tsx$/.test(file) })
  const hits = []
  for (const match of source.matchAll(SIZED_CONTROL_TAG_RE)) {
    const tagName = match[1]
    // 从开标签起点向后找结束符 `>`，跳过嵌套花括号与字符串，避免截断在箭头函数 `=>` 上
    let i = match.index + match[0].length
    let depth = 0
    let quote = null
    while (i < source.length) {
      const ch = source[i]
      if (quote) {
        if (ch === '\\') { i += 2; continue }
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
      } else if (ch === '{') {
        depth++
      } else if (ch === '}') {
        if (depth > 0) depth--
      } else if (ch === '>' && depth === 0) {
        break
      }
      i++
    }
    const openTag = source.slice(match.index, i + 1)
    const classMatch = /\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\})/.exec(openTag)
    const classBody = classMatch ? (classMatch[1] ?? classMatch[2] ?? classMatch[3] ?? '') : ''
    const hMatch = HEIGHT_CLASS_RE.exec(classBody)
    if (hMatch) {
      const { line, col } = lineColAt(source, match.index)
      hits.push({ file, line, col, component: tagName, token: hMatch[1] })
    }
  }
  return hits
}

/** 「待后续收编」的统计：业务代码里手写 h-* 覆写标准控件高度的条数（信息项，不参与退出码） */
export function countControlHeightOverrides(rootDir = process.cwd()) {
  let count = 0
  for (const file of walkSource(rootDir)) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')
    count += findControlHeightOverrides(rel, fs.readFileSync(file, 'utf8')).length
  }
  return count
}

/** 「待后续收编」的统计：老设置页专用件条数（信息项，不参与退出码） */
export function countSettingsLeftovers(rootDir = process.cwd()) {
  const dir = path.join(rootDir, 'src/components/settings')
  if (!fs.existsSync(dir)) return 0
  let count = 0
  const re = /\b(?:SettingButton|SettingSwitch|SettingInput)\b/g
  for (const file of walkSource(rootDir)) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')
    if (!rel.startsWith('src/components/settings/')) continue
    count += (fs.readFileSync(file, 'utf8').match(re) ?? []).length
  }
  return count
}

const RULE_LABELS = {
  registry: '未登记 registry',
  'native-control': '原生控件',
  'cold-color': '冷灰 / 散乱主色',
  'deprecated-class': '废弃样式类',
  'deep-import': '深层 import',
}

export function formatReport(violations) {
  const lines = []
  const byFile = new Map()
  for (const v of violations) {
    if (!byFile.has(v.file)) byFile.set(v.file, [])
    byFile.get(v.file).push(v)
  }
  for (const [file, list] of byFile) {
    lines.push(`\n${file}`)
    for (const v of list) lines.push(`  ${v.line}:${v.col}  [${RULE_LABELS[v.rule] ?? v.rule}] ${v.message}`)
  }
  return lines.join('\n')
}

function main() {
  const rootDir = process.cwd()
  const registryNames = loadRegistryNames(rootDir)
  const uiExports = loadUiExports(rootDir)
  const { counts } = checkRegistryCompleteness(uiExports, registryNames)

  const violations = []
  for (const file of walkSource(rootDir)) {
    const rel = path.relative(rootDir, file).replace(/\\/g, '/')
    violations.push(...checkSource(rel, fs.readFileSync(file, 'utf8'), registryNames))
  }

  if (violations.length > 0) {
    console.log(formatReport(violations))
    console.log('')
  } else {
    console.log('未发现违规。')
  }

  const leftovers = countSettingsLeftovers(rootDir)
  const heightOverrides = countControlHeightOverrides(rootDir)
  console.log(
    `registry：覆盖 ${counts.covered} / 豁免 ${counts.allowlisted} / 缺失 ${counts.missing}（共 ${counts.total} 个公共件导出）；` +
      `违规 ${violations.length} 处；待后续收编：${leftovers} 处 SettingButton|SettingSwitch|SettingInput，${heightOverrides} 处控件手写高度覆写`,
  )
  if (violations.length > 0) process.exitCode = 1
}

/* 被测试 import 时不执行扫描；只有 `node scripts/check-ui.mjs` 才会跑 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
