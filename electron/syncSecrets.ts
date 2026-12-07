/**
 * 同步口令（sync token）与端到端加密口令的主进程侧存储。
 *
 * 为什么放主进程：
 * 1. 渲染层拿到的 config 对象会被 JSON.stringify 进 electron-store（明文字段）、
 *    会被贴进 issue、会被截图；口令只要进了那个对象，就迟早泄漏一次。
 * 2. Electron 44 里 safeStorage 已弃用，所以这里不依赖它：口令落在系统钥匙串
 *    （macOS `security` / Linux `secret-tool`），落盘形态不是项目里的明文 JSON。
 *
 * 落盘形态：钥匙串里存的是 `AES-256-GCM(口令, 本机密钥)` 的密文，本机密钥
 * （32 字节随机）放在 userData 的 sync-machine.key（chmod 600）。
 * 这一层看似多余（`security` 本身也会加密），但它保证即使有人导出了钥匙串条目
 * 或把 userData 目录整个打包，单独拿到其中一样也解不出口令；
 * 而且口令永远不会以明文出现在 `keys.json`、备份、日志或截图里。
 *
 * 安全边界：挡不住同一用户下的恶意程序（那要硬件密钥）。目标只有一个 ——
 * 口令不再以明文形态出现在仓库、日志、配置文件和截图里。
 */
import { execFile } from 'child_process'
import { promisify } from 'util'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { mainLog } from './debugLog'

const execFileAsync = promisify(execFile)

const KEYCHAIN_SERVICE = 'devnotes-sync'
const KEYCHAIN_ACCOUNT = 'sync-v1'

export interface SyncSecrets {
  workerToken: string
  encryptionPassword: string
}

let memoryCache: SyncSecrets = { workerToken: '', encryptionPassword: '' }
let remembered = false

export function keychainAvailable(): boolean {
  return process.platform === 'darwin' || process.platform === 'linux'
}

function machineKeyPath(): string {
  return path.join(app.getPath('userData'), 'sync-machine.key')
}

function readMachineKey(): Buffer | null {
  try {
    const buf = fs.readFileSync(machineKeyPath())
    return buf.length === 32 ? buf : null
  } catch {
    return null
  }
}

function ensureMachineKey(): Buffer {
  const existing = readMachineKey()
  if (existing) return existing
  const key = crypto.randomBytes(32)
  fs.writeFileSync(machineKeyPath(), key, { mode: 0o600 })
  return key
}

function seal(plain: string): string {
  const key = ensureMachineKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}

function unseal(payload: string): string | null {
  const key = readMachineKey()
  if (!key) return null
  try {
    const raw = Buffer.from(payload, 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    /* 换了机器 / 换过 machine key：旧密文作废，让用户重填即可 */
    return null
  }
}

async function keychainRead(): Promise<string> {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w']]
      : ['secret-tool', ['lookup', 'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT]]
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: 5000 })
    return stdout.trim()
  } catch {
    /* 钥匙串里没有这条（或用户点了「不允许」）：按未记住处理 */
    return ''
  }
}

/**
 * 写入钥匙串。
 *
 * 口令一律从 stdin 喂进去，不用 `-w <值>`：命令行参数会出现在 `ps` 输出里，
 * 等于换个地方再泄漏一次。
 *
 * 写完必须回读比对：`security add-generic-password -w`（值走 stdin）会连问两次
 * ——「password data for new item」和「retype password for new item」—— 只喂一行时
 * 第二次读到 EOF，security 打印 passwords don't match 后**照样以 0 退出**，条目压根
 * 没建。早先就是只喂一行 + 只看退出码，于是每次都「写入成功」，重启后口令还是没了。
 * 喂两行是兼容性最好的做法：将来若只问一次，多出来那行被忽略，无害。
 */
async function keychainWrite(value: string): Promise<boolean> {
  if (process.platform === 'darwin') {
    try {
      await new Promise<void>((resolve, reject) => {
        const child = execFile('security', [
          'add-generic-password',
          '-U',
          '-a',
          KEYCHAIN_ACCOUNT,
          '-s',
          KEYCHAIN_SERVICE,
          '-w',
        ])
        child.stdin?.end(`${value}\n${value}\n`)
        child.on('error', reject)
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`security exit ${code}`))))
      })
      /* 回读校验：退出码 0 不代表写进去了，读不到原值就当失败，界面才能如实告诉用户 */
      if ((await keychainRead()) !== value) {
        mainLog('sync-secrets', '钥匙串写入后回读不一致，按写入失败处理')
        return false
      }
      return true
    } catch (err) {
      mainLog('sync-secrets', `钥匙串写入失败：${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }
  if (process.platform === 'linux') {
    try {
      await new Promise<void>((resolve, reject) => {
        const child = execFile('secret-tool', [
          'store',
          '--label=devNotes 同步口令',
          'service',
          KEYCHAIN_SERVICE,
          'account',
          KEYCHAIN_ACCOUNT,
        ])
        child.stdin?.end(value)
        child.on('error', reject)
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`secret-tool exit ${code}`))))
      })
      /* 同样回读校验：secret-tool 没有可用钥匙串时也会安静地什么都不写 */
      if ((await keychainRead()) !== value) {
        mainLog('sync-secrets', 'secret-tool 写入后回读不一致，按写入失败处理')
        return false
      }
      return true
    } catch {
      return false
    }
  }
  return false
}

async function keychainDelete(): Promise<void> {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT]]
      : ['secret-tool', ['clear', 'service', KEYCHAIN_SERVICE, 'account', KEYCHAIN_ACCOUNT]]
  try {
    await execFileAsync(cmd, args, { timeout: 5000 })
  } catch {
    // 本来就没有：不报错
  }
}

/** 启动后读一次；读出来的口令只进内存，不回渲染层持久态 */
export async function loadSyncSecrets(): Promise<
  SyncSecrets & { remembered: boolean; available: boolean }
> {
  if (keychainAvailable()) {
    const sealed = await keychainRead()
    const plain = sealed ? unseal(sealed) : null
    if (sealed && !plain) {
      /* 有密文却解不开 = 本机密钥换过（如换机器 / userData 被换）。留一行日志，
         否则「口令每次都要重填」只能靠猜；用户重填一次就会覆盖掉这条坏密文。 */
      mainLog('sync-secrets', '钥匙串里有密文但本机密钥解不开，按未记住处理')
    }
    if (plain) {
      try {
        const parsed = JSON.parse(plain) as Partial<SyncSecrets>
        memoryCache = {
          workerToken: String(parsed.workerToken || ''),
          encryptionPassword: String(parsed.encryptionPassword || ''),
        }
        remembered = Boolean(memoryCache.workerToken)
      } catch {
        /* 旧格式或损坏：忽略，等用户重新填 */
      }
    }
  }
  return { ...memoryCache, remembered, available: keychainAvailable() }
}

/**
 * 口令的三态语义，调用方必须分清：
 * - `remember: true`  → 明确要记住：写钥匙串；
 * - `remember: false` → 明确不要记住：**删钥匙串条目**（用户在开关上亲手关掉）；
 * - `remember` 不传    → 调用方没表态（比如「只是记一下上次备份时间」）：只更新内存，
 *   绝不动钥匙串。
 *
 * 早先渲染层把「没表态」写成了 `false`，于是每次自动备份 / 拉取都顺手把钥匙串条目
 * 删掉 —— 存得再牢也会在下次备份时被清空。
 */
export async function saveSyncSecrets(
  payload: Partial<SyncSecrets> & { remember?: boolean },
): Promise<{ remembered: boolean; available: boolean }> {
  memoryCache = {
    workerToken:
      payload.workerToken !== undefined ? String(payload.workerToken) : memoryCache.workerToken,
    encryptionPassword:
      payload.encryptionPassword !== undefined
        ? String(payload.encryptionPassword)
        : memoryCache.encryptionPassword,
  }
  if (payload.remember === false) {
    await keychainDelete()
    remembered = false
    return { remembered, available: keychainAvailable() }
  }
  if (payload.remember === true || remembered) {
    const ok = await keychainWrite(seal(JSON.stringify(memoryCache)))
    /* 写失败也保住内存里这一份：本次运行照常可用，只是退出后要重填。
       能走到这个分支说明 remember 不是 false（上面已经拦掉了），所以结果只看写没写成。 */
    remembered = ok
    return { remembered, available: keychainAvailable() }
  }
  /* 没说要不要记住、且此前也没记住过：默认不落盘 */
  return { remembered, available: keychainAvailable() }
}

export async function clearSyncSecrets(): Promise<void> {
  memoryCache = { workerToken: '', encryptionPassword: '' }
  await keychainDelete()
  remembered = false
}
