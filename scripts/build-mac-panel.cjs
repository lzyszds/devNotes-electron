// N-API 不依赖 Electron 的 V8 ABI，用 Node headers 编译即可；安装包不能依赖本机残留的 .node。
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

if (process.platform !== 'darwin') process.exit(0)

const root = path.resolve(__dirname, '..')
const nativeDir = path.join(root, 'native')
const nodeGyp = require.resolve('node-gyp/bin/node-gyp.js')

function xcrun(...args) {
  const result = spawnSync('/usr/bin/xcrun', args, { encoding: 'utf8' })
  if (result.status !== 0) throw result.error || new Error(result.stderr.trim())
  return result.stdout.trim()
}

const sdkPath = xcrun('--sdk', 'macosx', '--show-sdk-path')
const clangPath = xcrun('--sdk', 'macosx', '--find', 'clang')
const clangxxPath = xcrun('--sdk', 'macosx', '--find', 'clang++')
const result = spawnSync(process.execPath, [nodeGyp, 'rebuild', '--arch=arm64'], {
  cwd: nativeDir,
  stdio: 'inherit',
  // node-gyp 可能沿用 Command Line Tools 的默认 SDK；固定到 xcode-select 选中的 SDK，避免链接器读取不兼容的系统存根。
  env: {
    ...process.env,
    SDKROOT: sdkPath,
    CC: clangPath,
    CXX: clangxxPath,
    npm_config_python: process.env.npm_config_python || process.env.PYTHON || '/usr/bin/python3',
  },
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

const output = path.join(nativeDir, 'build/Release/nonactivating.node')
if (!fs.existsSync(output)) throw new Error(`未生成剪贴板窗口组件：${output}`)
console.log('[clipboard] 已构建 macOS arm64 不抢焦点组件（与当前安装包架构一致）')
