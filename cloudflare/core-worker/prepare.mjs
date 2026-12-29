import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { coreAssets } from '../../electron/coreAssets.ts'

const source = process.argv[2]
if (!source) throw new Error('请指定安装包根目录，每个文件位于 <文件名>.d/<文件名>')
const output = path.join(import.meta.dirname, 'dist')
mkdirSync(output, { recursive: true })
const expected = new Set()
for (const [name, { size, sha256 }] of Object.entries(coreAssets)) {
  const data = readFileSync(path.join(source, `${name}.d`, name))
  if (data.length !== size || createHash('sha256').update(data).digest('hex') !== sha256) {
    throw new Error(`${name} 与官方发行包不一致`)
  }
  // 单个静态资源最多 25 MiB，当前发行包分成两半即可。
  const mid = Math.ceil(size / 2)
  if (mid > 25 * 1024 * 1024) throw new Error(`${name} 分片过大`)
  for (const [i, part] of [data.subarray(0, mid), data.subarray(mid)].entries()) {
    const key = `${sha256}.${i}`
    expected.add(key)
    writeFileSync(path.join(output, key), part)
  }
  console.log('已校验', name, size)
}
if (readdirSync(output).some(key => !expected.has(key))) throw new Error('dist 中有清单外文件，请使用干净的输出目录')
