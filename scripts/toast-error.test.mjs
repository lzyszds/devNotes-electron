import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function evaluate(source, dependencies = {}, globals = {}) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  const exports = {}
  vm.runInNewContext(outputText, {
    exports,
    require: (name) => dependencies[name] ?? require(name),
    ...globals,
  })
  return exports
}

const source = await readFile(new URL('../src/components/modules/market-board/MarketReportWorkbench.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('MarketReportWorkbench.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
let runAnalysis
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'runAnalysis') {
    runAnalysis = node.initializer.getText(ast)
  }
  ts.forEachChild(node, visit)
}
visit(ast)
assert.ok(runAnalysis, '测试必须覆盖真实页面里的 runAnalysis')

async function runResult(api) {
  const calls = []
  const loading = []
  let refreshed = false
  const { run } = evaluate(`export const run = ${runAnalysis}`, {}, {
    selectedStock: 'AAPL',
    watchlist: [],
    window: { electronAPI: { stockReportsRun: api } },
    setRunning: (value) => loading.push(value),
    showToast: (...args) => calls.push(args),
    load: async () => { refreshed = true },
  })
  await run()
  return { calls, loading, refreshed }
}

test('研判 ok:false（缺少 Token / 权限 / 请求失败）始终传 error，不刷新报告', async () => {
  for (const message of ['需要先填 GitHub Token', 'Token 缺少 actions:write 权限', '触发失败（HTTP 500）']) {
    const result = await runResult(async () => ({ ok: false, message }))
    assert.deepEqual(result.calls, [[message, 'error']])
    assert.deepEqual(result.loading, [true, false])
    assert.equal(result.refreshed, false)
  }
})

test('研判成功用普通通知并刷新，异常和不支持环境用 error', async () => {
  const success = await runResult(async () => ({ ok: true }))
  assert.deepEqual(success.calls, [['已触发 AI 研判工作流', undefined]])
  assert.equal(success.refreshed, true)
  const rejected = await runResult(async () => { throw new Error('网络失败') })
  assert.deepEqual(rejected.calls, [['网络失败', 'error']])
  const unsupported = await runResult(undefined)
  assert.deepEqual(unsupported.calls, [['当前环境不可运行研判', 'error']])
})

test('旧 useToast 接口把 error 传给真正的 Sonner store', async (t) => {
  // Sonner 的销毁队列使用浏览器 RAF，Node 测试用定时器代替。
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, value: (callback) => setTimeout(callback, 0) })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'requestAnimationFrame', previous)
    else delete globalThis.requestAnimationFrame
  })
  const { toast } = require('sonner')
  const source = await readFile(new URL('../src/components/ui/Toast.tsx', import.meta.url), 'utf8')
  const { useToast } = evaluate(source, { './sonner': { Toaster: () => null } })
  const message = `toast-error-regression-${Date.now()}`
  useToast().showToast(message, 'error')
  const entry = toast.getToasts().find((item) => item.title === message)
  assert.equal(entry?.type, 'error')
  toast.dismiss(entry.id)
})

test('Toaster 启用 Sonner 状态色，不强制覆盖错误标题、卡片或边框的颜色', async () => {
  const source = await readFile(new URL('../src/components/ui/sonner.tsx', import.meta.url), 'utf8')
  const { Toaster } = evaluate(source)
  const { props } = Toaster({})
  assert.equal(props.richColors, true)
  assert.equal(props.expand, false)
  for (const slot of ['toast', 'title', 'description']) {
    const classes = props.toastOptions.classNames[slot]
    assert.doesNotMatch(classes, /(?:bg-background|text-foreground|text-muted-foreground|border-border)/)
  }
  const css = await readFile(new URL('../src/index.css', import.meta.url), 'utf8')
  const { parse } = require('postcss')
  parse(css).walkRules((rule) => {
    if (!rule.selector.includes('[data-sonner-toast]') || !rule.selector.includes('[data-styled=')) return
    assert.equal(rule.nodes.some((node) => node.prop === 'border-color'), false)
  })
})
