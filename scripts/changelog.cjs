/*
 * 发版时自动往 src/data/changelog.ts 塞一条新版本的更新日志。
 *
 * 为什么要做脚本：更新日志要按版本手工写，「下次记得写」这件事靠人记一定会忘 ——
 * 漏写之后设置页与更新弹窗就缺一个版本，用户看到的是空白。现在把它挂到：
 *   1. npm run build / build:all 里的 bump-version.cjs（本地打包）
 *   2. GitHub Actions 的 release.yml（远程构建，prepare job）
 * 两条路都走同一个入口：node scripts/changelog.cjs --version <x.y.z>。
 *
 * 条目来源是「上一个已发布 tag..HEAD」之间的提交信息（feat / fix / refactor / perf ...），
 * 自动归类成 新增 / 优化 / 修复。提交信息本身就是中文、已经是给人看的文案，直接引用即可。
 *
 * 幂等：版本已存在就什么都不做 —— 重跑 build、CI 重试都不会把同一条塞两遍。
 * 版本号解析不了、范围里没有可用的提交（例如刚打了 tag 就打包）时也会兜底写一条
 * 「版本更新」，保证 changelog.ts 里永远有这个版本，界面不会缺页。
 */
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const CHANGELOG_PATH = path.join(ROOT, 'src', 'data', 'changelog.ts')

/* 提交类型 → 更新日志条目分类。没列出来的（docs / chore / test / ci / build）不进更新日志 */
const TAG_BY_TYPE = {
  feat: 'new',
  fix: 'fix',
  refactor: 'improve',
  perf: 'improve',
  style: 'improve',
  revert: 'fix',
}

const TYPE_PATTERN = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+)$/

function semverParts(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? '').trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function compareVersions(a, b) {
  const pa = semverParts(a)
  const pb = semverParts(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1
  }
  return 0
}

function readChangelogSource() {
  return fs.readFileSync(CHANGELOG_PATH, 'utf8')
}

/** 从 changelog.ts 里解析出已记录的版本号（按文件里的顺序） */
function existingVersions(source) {
  return [...source.matchAll(/^\s{4}version:\s*'([^']+)'/gm)].map((match) => match[1])
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

/**
 * 上一个已发布 tag：所有 tag 里版本号小于当前版本的最大者。
 * 不能直接用 git describe --abbrev=0 —— 当前版本可能已经打过 tag，那样会拿到自己、范围为空。
 */
function previousTag(version) {
  const tags = git(['tag', '--sort=-v:refname']).split('\n').map((line) => line.trim()).filter(Boolean)
  const older = tags.filter((tag) => semverParts(tag) && compareVersions(tag, version) < 0)
  return older[0] ?? null
}

/** 把一句话整理成更新日志条目：去掉结尾标点，压成单行 */
function tidySubject(subject) {
  return subject
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[。.!！]+$/, '')
}

function entriesFromCommits(version) {
  const prev = previousTag(version)
  const range = prev ? `${prev}..HEAD` : 'HEAD'
  const raw = git(['log', range, '--pretty=format:%s%x09%h', '--no-merges'])
  const entries = []
  const seen = new Set()
  for (const line of raw.split('\n')) {
    const [subject, hash] = line.split('\t')
    if (!subject) continue
    const match = TYPE_PATTERN.exec(subject.trim())
    if (!match) continue
    const tag = TAG_BY_TYPE[match[1].toLowerCase()]
    if (!tag) continue
    const text = tidySubject(match[3])
    // 同一条修复 / 功能在一条分支上反复出现时只保留一条
    if (!text || seen.has(text)) continue
    seen.add(text)
    entries.push({ tag, text, hash })
  }
  return { prev, entries }
}

function formatRelease(release) {
  const lines = []
  lines.push(`  {`)
  lines.push(`    version: '${release.version}',`)
  lines.push(`    date: '${release.date}',`)
  lines.push(`    summary: '${release.summary.replace(/'/g, "\\'")}',`)
  lines.push(`    entries: [`)
  for (const entry of release.entries) {
    lines.push(`      { tag: '${entry.tag}', text: '${entry.text.replace(/'/g, "\\'")}' },`)
  }
  lines.push(`    ],`)
  lines.push(`  },`)
  return lines.join('\n')
}

/**
 * 把一条新版本记录写进 changelog.ts。
 * 返回 { changed, version, reason } —— changed=false 时 reason 说明为什么没动。
 */
function addChangelogEntry(version, options = {}) {
  const normalized = String(version ?? '').trim().replace(/^v/i, '')
  if (!semverParts(normalized)) {
    return { changed: false, version: normalized, reason: '版本号不是 x.y.z 形式' }
  }
  const source = readChangelogSource()
  if (existingVersions(source).includes(normalized)) {
    return { changed: false, version: normalized, reason: '该版本的更新日志已存在，跳过' }
  }

  const { prev, entries } = entriesFromCommits(normalized)
  const finalEntries = entries.length
    ? entries.map(({ tag, text }) => ({ tag, text }))
    : [{ tag: 'improve', text: '版本更新' }]

  const date = options.date || new Date().toISOString().slice(0, 10)
  const summary = options.summary || (prev ? `自 ${prev} 以来的更新` : '版本更新')
  const release = { version: normalized, date, summary, entries: finalEntries }

  // 按语义版本降序插入：比当前大的放前面，保持「最新的在最前」的约定
  const marker = /export const CHANGELOG: ChangelogRelease\[\] = \[\n/.exec(source)
  if (!marker) {
    throw new Error('changelog.ts 里找不到 CHANGELOG 数组声明，无法写入更新日志')
  }
  const listStart = marker.index + marker[0].length
  const versions = existingVersions(source)
  const newer = versions.findIndex((item) => compareVersions(item, normalized) < 0)
  const formatted = formatRelease(release)

  let insertAt
  if (newer === -1) {
    // 没有比它新的：插在数组开头（数组第一个元素之前）
    insertAt = listStart
  } else {
    // 找到第 newer 个条目的起始偏移，插在它前面
    const re = /^ {2}\{/gm
    re.lastIndex = listStart
    let count = 0
    let match
    insertAt = listStart
    while ((match = re.exec(source))) {
      if (count === newer) {
        insertAt = match.index
        break
      }
      count += 1
    }
  }

  const next = source.slice(0, insertAt) + formatted + '\n' + source.slice(insertAt)
  fs.writeFileSync(CHANGELOG_PATH, next)
  return { changed: true, version: normalized, prev, entries: finalEntries }
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (key === '--version' || key === '-v') args.version = argv[++i]
    else if (key === '--date') args.date = argv[++i]
    else if (key === '--summary') args.summary = argv[++i]
  }
  return args
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2))
  if (!args.version) {
    console.error('用法：node scripts/changelog.cjs --version <x.y.z> [--date YYYY-MM-DD] [--summary "..."]')
    process.exit(1)
  }
  const result = addChangelogEntry(args.version, { date: args.date, summary: args.summary })
  if (!result.changed) {
    console.log(`[changelog] ${result.version}：${result.reason}`)
    process.exit(0)
  }
  console.log(
    `[changelog] 已为 v${result.version} 写入 ${result.entries.length} 条更新日志` +
      (result.prev ? `（范围 ${result.prev}..HEAD）` : '（无历史 tag，取全部提交）'),
  )
}

module.exports = {
  addChangelogEntry,
  compareVersions,
  entriesFromCommits,
  existingVersions,
  formatRelease,
  previousTag,
  semverParts,
  tidySubject,
  TYPE_PATTERN,
  TAG_BY_TYPE,
}
