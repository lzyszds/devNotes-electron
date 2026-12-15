/*
 * check:ui 各条规则的单元测试（node --test scripts/check-ui.test.mjs）。
 * 只调用 check-ui.mjs 导出的纯函数，不扫仓库 —— 规则改了这里先红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  ALLOWLISTED_EXPORTS,
  checkRegistryCompleteness,
  checkSource,
  extractExportedSymbols,
  findControlHeightOverrides,
  registryEntryCovers,
  stripComments,
} from './check-ui.mjs'

/*
 * registry.ts 的 name 字段快照。测试进程不引 TS 转译（registry.ts 依赖 lucide 图标），
 * 所以这里手工抄一份；只包含本测试用到的名字，覆盖判定逻辑本身是纯函数。
 */
const REGISTRY_NAMES = [
  'Button',
  'ToolCard / ToolCardHeader / ToolCardFooter / ToolActionBar',
  'Table',
  'DataTable',
  'NoteCard',
  'CountUp',
]

const rulesOf = (violations) => violations.map((v) => v.rule)

test('干净的样本零违规', () => {
  const source = `
    export function NoteCard() {
      return <div className="bg-wash text-ink translate-x-1">你好</div>
    }
  `
  assert.deepEqual(checkSource('src/components/ui/NoteCard.tsx', source, REGISTRY_NAMES), [])
})

test('原生 <select 报错', () => {
  const source = `export function Pick() {\n  return <select value="a" />\n}\n`
  const violations = checkSource('src/components/foo/Bar.tsx', source, REGISTRY_NAMES)
  assert.equal(violations.length, 1)
  assert.equal(violations[0].rule, 'native-control')
  assert.equal(violations[0].line, 2)
  assert.match(violations[0].message, /Select/)
})

test('window.confirm 报错', () => {
  const violations = checkSource('src/a.ts', `if (window.confirm('删吗')) go()\n`, REGISTRY_NAMES)
  assert.deepEqual(rulesOf(violations), ['native-control'])
})

test('冷灰类名 slate-500 报错', () => {
  const source = `export const A = () => <div className="p-2 slate-500 hover:zinc-100" />\n`
  const violations = checkSource('src/a.tsx', source, REGISTRY_NAMES)
  assert.deepEqual(rulesOf(violations), ['cold-color', 'cold-color'])
  assert.match(violations[0].message, /slate-500/)
})

test('带工具前缀的冷灰类名也要报（bg-slate-500 / hover:text-blue-600 / w-* 之后）', () => {
  const source = `const a = 'bg-slate-500'\nconst b = 'hover:text-blue-600'\nconst c = 'w-full sm:bg-zinc-50 '\n`
  assert.deepEqual(rulesOf(checkSource('src/a.ts', source, REGISTRY_NAMES)), ['cold-color', 'cold-color', 'cold-color'])
})

test('translate 不会被当成冷灰类', () => {
  const source = `export const A = () => <div className="translate-x-2 translate-y-0 skeleton bg-blueprint" />\n`
  assert.deepEqual(checkSource('src/a.tsx', source, REGISTRY_NAMES), [])
})

test('未登记的公共件导出报错，已登记的通过', () => {
  const source = `export function NoteCard() { return null }\nexport function BrandNew() { return null }\n`
  const violations = checkSource('src/components/ui/NoteCard.tsx', source, REGISTRY_NAMES)
  assert.deepEqual(rulesOf(violations), ['registry'])
  assert.match(violations[0].message, /BrandNew/)
  assert.match(violations[0].message, /registry\.ts/)
})

test('白名单里的名字不算缺失', () => {
  const allowlist = [...ALLOWLISTED_EXPORTS, 'AllowlistedWidget']
  const exports = ['NoteCard', 'AllowlistedWidget', 'SelectTrigger']
  const { missing, counts } = checkRegistryCompleteness(exports, REGISTRY_NAMES, allowlist)
  assert.deepEqual(missing, [])
  assert.equal(counts.covered, 1)
  assert.equal(counts.allowlisted, 2)
  assert.equal(counts.missing, 0)
})

test('白名单里的 shadcn 子部件在 checkSource 里也放行', () => {
  const source = `export { SelectTrigger }\nexport function SelectTrigger() { return null }\n`
  assert.deepEqual(checkSource('src/components/ui/Select.tsx', source, REGISTRY_NAMES), [])
})

test('registry 入口里靠 / 分隔的多个名字按整词覆盖', () => {
  assert.ok(registryEntryCovers('ToolCard / ToolCardHeader / ToolActionBar', 'ToolCardHeader'))
  assert.ok(registryEntryCovers('ToolCard / ToolCardHeader', 'ToolCard'))
  assert.ok(registryEntryCovers('DatePicker / TimePicker', 'DatePicker'))
  // 只共享前缀不算：Table 不能借 DataTable、ConfirmDialogHost 不能借 ConfirmDialog 混过去
  assert.ok(!registryEntryCovers('DataTable', 'Table'))
  assert.ok(!registryEntryCovers('ConfirmDialog / confirmAction', 'ConfirmDialogHost'))
})

test('只有默认导出的组件也要追踪到声明名', () => {
  const source = `const BrandNew = forwardRef(function BrandNew(props, ref) { return null })\nexport default BrandNew\n`
  const violations = checkSource('src/components/ui/BrandNew.tsx', source, REGISTRY_NAMES)
  assert.deepEqual(rulesOf(violations), ['registry'])
  assert.match(violations[0].message, /BrandNew/)
})

test('导出抽取覆盖声明式、聚合式与默认导出', () => {
  const source = `
    export function A() {}
    export const B = 1
    export default function C() {}
    const D = () => null
    function E() {}
    export { D, E as F, type G }
    export type { H }
  `
  assert.deepEqual(extractExportedSymbols(source), ['A', 'B', 'C', 'D', 'F'])
})

test('深层 import 只在非公共件目录报错', () => {
  const source = `import { Tabs } from '@/components/ui/shadcn/tabs'\n`
  assert.deepEqual(rulesOf(checkSource('src/pages/ToolPage.tsx', source, REGISTRY_NAMES)), ['deep-import'])
  assert.deepEqual(checkSource('src/components/ui/Some.tsx', source, REGISTRY_NAMES), [])
  assert.deepEqual(checkSource('src/components/design-system/sections/X.tsx', source, REGISTRY_NAMES), [])
})

test('废弃拼接类报错', () => {
  const source = `const cls = 'tool-button-primary px-2'\n`
  assert.deepEqual(rulesOf(checkSource('src/a.ts', source, REGISTRY_NAMES)), ['deprecated-class'])
})

test('注释与 JSX 文本里的禁用写法不报错，且行号不变', () => {
  const source = [
    '/* 禁止 <select> 与 window.confirm( */',
    'export function X() {',
    '  return (',
    '    <p>',
    '      禁用 tool-button-* 这类旧类',
    '    </p>',
    '  )',
    '}',
    '  return <select />',
  ].join('\n')
  const violations = checkSource('src/a.tsx', source, REGISTRY_NAMES)
  assert.deepEqual(rulesOf(violations), ['native-control'])
  assert.equal(violations[0].line, 9)
})

test('剥注释保留原行数', () => {
  const source = 'a\n/* x\ny */\nb // tail\nc\n'
  assert.equal(stripComments(source).split('\n').length, source.split('\n').length)
})

test('非公共件目录禁止使用旧 BTN / buttonClass，公共件内部放行', () => {
  const sample = [
    'import { BTN, buttonClass } from "../ui"',
    'const Demo = () => <button className={BTN.primary + buttonClass("sm")} />',
  ].join('\n')
  assert.deepEqual(
    rulesOf(checkSource('src/components/tools/DemoTool.tsx', sample, REGISTRY_NAMES)),
    ['deprecated-class', 'deprecated-class', 'deprecated-class', 'deprecated-class'],
  )
  assert.deepEqual(
    rulesOf(checkSource('src/components/ui/ToolKit.tsx', sample, REGISTRY_NAMES)),
    [],
  )
})

test('标准控件手写高度覆写检测覆盖多行 JSX 与 !h-* 变体，公共件目录放行', () => {
  const sample = [
    'export function Demo() {',
    '  return (',
    '    <div>',
    '      <Button',
    '        size="xs"',
    '        onClick={() => go()}',
    '        className="h-7 rounded-full"',
    '      >确定</Button>',
    '      <InlineConfirm className="shrink-0 !h-8" onConfirm={() => {}} />',
    '      <Input inputSize="sm" className="bg-sheet" />',
    '    </div>',
    '  )',
    '}',
  ].join('\n')
  const hits = findControlHeightOverrides('src/components/tools/DemoTool.tsx', sample)
  assert.equal(hits.length, 2)
  assert.deepEqual(
    hits.map((h) => [h.component, h.token]),
    [
      ['Button', 'h-7'],
      ['InlineConfirm', '!h-8'],
    ],
  )
  assert.deepEqual(findControlHeightOverrides('src/components/ui/Demo.tsx', sample), [])
})
