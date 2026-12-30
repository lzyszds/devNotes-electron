import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { coreAssets, DESKFLOW_VERSION } from '../electron/coreAssets.ts'
import { deskflowAssetName, resolveSelectedBinary } from '../electron/deskflow/coreSelection.ts'

test('手动与自动安装使用同一份适配当前架构的 Deskflow 安装包', () => {
  for (const [os, arch, suffix] of [
    ['darwin', 'arm64', 'macos-arm64.dmg'], ['darwin', 'x64', 'macos-x86_64.dmg'],
    ['win32', 'arm64', 'win-arm64-portable.zip'], ['win32', 'x64', 'win-x64-portable.zip'],
  ]) {
    const name = deskflowAssetName(DESKFLOW_VERSION, os, arch)
    assert.equal(name, `deskflow-${DESKFLOW_VERSION}-${suffix}`)
    assert.ok(coreAssets[name])
  }
  assert.equal(deskflowAssetName(DESKFLOW_VERSION, 'linux', 'x64'), null)
  assert.equal(deskflowAssetName(DESKFLOW_VERSION, 'win32', 'ia32'), null)
})

test('指定应用或核心文件，拒绝缺失文件、安装包与非核心程序', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'deskflow manual '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = path.join(root, 'Deskflow.app')
  const core = path.join(app, 'Contents', 'MacOS', 'deskflow-core')
  mkdirSync(path.dirname(core), { recursive: true })
  assert.throws(() => resolveSelectedBinary(app, 'darwin'), /未找到/)
  writeFileSync(core, 'test', { mode: 0o755 })
  assert.equal(resolveSelectedBinary(app, 'darwin'), core)
  assert.equal(resolveSelectedBinary(core, 'darwin'), core)
  const exe = path.join(root, 'deskflow-core.exe')
  writeFileSync(exe, 'test', { mode: 0o755 })
  assert.equal(resolveSelectedBinary(exe, 'win32'), exe)
  assert.throws(() => resolveSelectedBinary('deskflow.exe', 'win32'), /deskflow-core.exe/)
  assert.throws(() => resolveSelectedBinary('deskflow.dmg', 'darwin'), /打开 DMG/)
  assert.throws(() => resolveSelectedBinary('deskflow.zip', 'win32'), /解压/)
  assert.throws(() => resolveSelectedBinary('/Volumes/Deskflow 1.27/Deskflow.app', 'darwin'), /推出镜像/)
})
