#!/usr/bin/env node
/*
 * 把 sing-box 核心预下载到 resources/proxy-core/<platform>-<arch>/。
 *
 * 发行版不再内置内核：app 首次使用代理时会自行下载（electron/proxy/core.ts），
 * 之后常驻 userData 缓存，升级内核版本才重新下载。这里只剩两个用途：
 *   1. 开发态离线兜底 —— 仓库里的这份副本会被 app 在未打包时优先使用；
 *   2. 手动预取 / 排查下载链路。
 * 产物目录已在 .gitignore 中，不要提交。
 *
 * 用法：
 *   node scripts/fetch-singbox.mjs                 # 当前运行平台
 *   node scripts/fetch-singbox.mjs --all           # 所有受支持平台
 *   node scripts/fetch-singbox.mjs --target=darwin-arm64,win32-x64
 *   node scripts/fetch-singbox.mjs --force         # 忽略已有文件重新下载
 */
import { coreAssets, SING_BOX_VERSION as VERSION } from '../electron/coreAssets.ts'
import { downloadReleaseAsset } from '../electron/coreDownload.ts'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/*
 * 内核版本。1.11 起迁移到新版 DNS / route 规则字段（旧 geoip/geosite 字段移除、
 * FakeIP 与 TUN 配置结构变化），代理工作台按 1.11+ 的配置结构编写，不要降回 1.10。
 *
 * 固定 1.14.2 而不是 1.14.8：1.14.8 官方二进制把 rule_set 的 http_client / download_detour
 * 都当未知字段，规则集下载会退回默认出站 → 整份配置启动失败（实测该版本的 bug）。
 */
const TARGETS = {
  'darwin-arm64': { asset: 'darwin-arm64', exe: 'sing-box', kind: 'tar.gz' },
  'darwin-x64': { asset: 'darwin-amd64', exe: 'sing-box', kind: 'tar.gz' },
  'win32-x64': { asset: 'windows-amd64', exe: 'sing-box.exe', kind: 'zip' },
  'linux-x64': { asset: 'linux-amd64', exe: 'sing-box', kind: 'tar.gz' },
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(scriptDir, '..')
const outputRoot = path.join(projectRoot, 'resources', 'proxy-core')

const args = process.argv.slice(2)
const force = args.includes('--force')
const all = args.includes('--all')
const targetArg = args.find((arg) => arg.startsWith('--target='))
const requested = targetArg
  ? targetArg.slice('--target='.length).split(',').map((item) => item.trim()).filter(Boolean)
  : all
    ? Object.keys(TARGETS)
    : [`${process.platform}-${process.arch}`]

for (const target of requested) {
  if (!TARGETS[target]) {
    console.error(`[sing-box] 未知目标平台：${target}，可选：${Object.keys(TARGETS).join(', ')}`)
    process.exit(1)
  }
}

function archiveName(target) {
  return `sing-box-${VERSION}-${TARGETS[target].asset}.${TARGETS[target].kind}`
}

function extract(archivePath, target, extractDir) {
  mkdirSync(extractDir, { recursive: true })
  const args = TARGETS[target].kind === 'zip'
    ? ['-xf', archivePath, '-C', extractDir]
    : ['-xzf', archivePath, '-C', extractDir]
  const result = spawnSync('tar', args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`解压失败：${result.stderr || result.error?.message || '未知错误'}`)
}

function findExecutable(directory, exe) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      const nested = findExecutable(fullPath, exe)
      if (nested) return nested
    } else if (entry.name === exe) {
      return fullPath
    }
  }
  return null
}

async function fetchTarget(target) {
  const info = TARGETS[target]
  const directory = path.join(outputRoot, target)
  const output = path.join(directory, info.exe)
  if (existsSync(output) && !force) {
    console.log(`[sing-box] ${target} 已存在，跳过（--force 可强制重下）`)
    return
  }

  mkdirSync(directory, { recursive: true })
  const tempDir = path.join(os.tmpdir(), `devnotes-singbox-${process.pid}-${Date.now()}`)
  mkdirSync(tempDir, { recursive: true })
  const archivePath = path.join(tempDir, archiveName(target))
  const extractDir = path.join(tempDir, 'extract')

  try {
    console.log(`[sing-box] 准备 ${target}（v${VERSION}）`)
    const name = archiveName(target)
    await downloadReleaseAsset(
      { name, ...coreAssets[name] },
      archivePath,
      fetch,
      (_, stage) => process.stdout.write(`\r[sing-box] ${stage}`),
      (message) => console.warn(`\n[sing-box] ${message}`),
    )
    process.stdout.write('\n')

    extract(archivePath, target, extractDir)
    const executable = findExecutable(extractDir, info.exe)
    if (!executable) throw new Error(`压缩包中未找到 ${info.exe}`)

    rmSync(output, { force: true })
    writeFileSync(output, readFileSync(executable), { mode: 0o755 })
    if (process.platform !== 'win32') chmodSync(output, 0o755)
    const size = (statSync(output).size / 1024 / 1024).toFixed(1)
    console.log(`[sing-box] ${target} 就绪 → ${path.relative(projectRoot, output)}（${size} MB）`)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

for (const target of requested) {
  await fetchTarget(target)
}
