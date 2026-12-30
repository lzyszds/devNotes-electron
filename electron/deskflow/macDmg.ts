import { execFile } from 'node:child_process'
import { mkdtempSync, rmdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

function attach(dmg: string, mount: string, accepted: boolean) {
  const task = run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg], {
    encoding: 'utf8', timeout: 60_000,
  })
  // 镜像损坏或系统拒绝挂载时，子进程可能在读取标准输入前退出。
  task.child.stdin?.on('error', () => {}).end(accepted ? 'Y\n' : '')
  return task
}

export async function withDeskflowDmg(
  dmg: string,
  confirmLicense: (text: string) => Promise<boolean>,
  copyApp: (mount: string) => void,
): Promise<boolean> {
  const mount = mkdtempSync(path.join(os.tmpdir(), 'devnotes-deskflow-mnt-'))
  let mounted = false
  try {
    try {
      await attach(dmg, mount, false)
    } catch (err) {
      const { stdout = '', stderr = '' } = err as { stdout?: string; stderr?: string }
      // hdiutil 没收到许可答复时会输出协议并取消；普通挂载错误不能当成许可请求。
      if (!/GNU GENERAL PUBLIC LICENSE\s+Version 2,/i.test(stdout) || !/attach cancell?ed/i.test(stderr)) {
        throw err
      }
      if (!await confirmLicense(stdout.trim())) return false
      await attach(dmg, mount, true)
    }
    mounted = true
    copyApp(mount)
    return true
  } catch (err) {
    if (mounted) throw err
    const { stderr, message } = err as Error & { stderr?: string }
    const detail = stderr?.trim().split('\n').pop() || message
    throw new Error(`挂载 Deskflow 镜像失败：${detail}`)
  } finally {
    if (mounted) await run('/usr/bin/hdiutil', ['detach', mount, '-force'], { timeout: 15_000 })
    // 只能删除空挂载点，不能在系统尚未卸载时递归清理卷内容。
    try { rmdirSync(mount) } catch { /* 系统可能已移除挂载点 */ }
  }
}
