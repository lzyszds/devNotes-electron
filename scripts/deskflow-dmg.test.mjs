import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { withDeskflowDmg } from '../electron/deskflow/macDmg.ts'

test('macOS 挂载：区分取消、同意、复制失败和普通镜像错误', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'deskflow-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = path.join(root, 'source')
  const dmg = path.join(root, 'test.dmg')
  mkdirSync(source)
  writeFileSync(path.join(source, 'sample'), 'fixture')
  execFileSync('/usr/bin/hdiutil', ['create', '-quiet', '-srcfolder', source, '-fs', 'HFS+', '-format', 'UDZO', dmg])
  let mount
  const check = dir => {
    mount = dir
    assert.equal(readFileSync(path.join(dir, 'sample'), 'utf8'), 'fixture')
  }
  assert.equal(await withDeskflowDmg(dmg, assert.fail, check), true)
  assert.equal(existsSync(mount), false)

  const spec = path.join(root, 'license.json')
  const text = 'GNU GENERAL PUBLIC LICENSE Version 2, TEST FIXTURE ONLY. No terms or obligations.'
  writeFileSync(spec, JSON.stringify({ body: [{ lang: 'en-US', text }] }))
  execFileSync(path.resolve('node_modules/.bin/dmg-license'), [spec, dmg])
  const decisions = []
  const confirm = async value => {
    assert.match(value, /TEST FIXTURE/)
    decisions.push(value)
    return decisions.length > 1
  }
  assert.equal(await withDeskflowDmg(dmg, confirm, assert.fail), false)
  assert.equal(await withDeskflowDmg(dmg, confirm, check), true)
  assert.equal(existsSync(mount), false)
  await assert.rejects(withDeskflowDmg(dmg, confirm, dir => {
    check(dir)
    throw new Error('复制失败')
  }), /复制失败/)
  assert.equal(existsSync(mount), false)
  assert.equal(decisions.length, 3)
  await assert.rejects(withDeskflowDmg(path.join(root, 'missing.dmg'), assert.fail, assert.fail), /挂载 Deskflow 镜像失败/)
})
