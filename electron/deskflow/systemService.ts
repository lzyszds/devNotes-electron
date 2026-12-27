/*
 * 旧版系统常驻服务检测与一键卸载 + Windows 提权 PowerShell 辅助。
 *
 * 新版对等架构统一采用应用内子进程托管 deskflow-core，不再默认安装系统服务；
 * 保留检测与卸载能力，用于在用户升级后如检测到旧版 LaunchAgent / Windows Service，
 * 在界面提示一键卸载，避免旧服务占着端口或与新进程冲突。
 */
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DeskflowLegacyServiceInfo } from './types'

export const WIN_SERVICE_NAME = 'Deskflow'
export const WIN_RUNTIME_DIR = 'C:\\ProgramData\\Deskflow\\runtime'
export const MAC_PLIST_LABEL = 'com.devnotes.deskflow-client'
export const MAC_PLIST_PATH = `/Library/LaunchAgents/${MAC_PLIST_LABEL}.plist`
export const MAC_CONF_PATH = '/Library/Deskflow/Deskflow.conf'

let serviceBusy = false
let serviceError = ''

function isSystemServiceSupported(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32'
}

function findMacServicePid(): number | null {
  const ps = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 2500 })
  if (ps.status !== 0 || !ps.stdout) return null
  for (const line of ps.stdout.split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/)
    if (!m) continue
    const pid = Number(m[1])
    const cmd = m[2]
    if (/deskflow-core/i.test(cmd) && cmd.includes(MAC_CONF_PATH)) {
      return pid
    }
  }
  return null
}

function queryWinServiceStatus(): { installed: boolean; running: boolean } {
  const res = spawnSync('sc.exe', ['query', WIN_SERVICE_NAME], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 3000,
  })
  if (res.status !== 0) {
    return { installed: false, running: false }
  }
  const out = `${res.stdout || ''}\n${res.stderr || ''}`
  const running = /STATE\s*:\s*4\s+RUNNING/i.test(out) || /\bRUNNING\b/i.test(out)
  return { installed: true, running }
}

/** 一次性检测本机是否存在旧版 devNotes Deskflow 系统常驻服务（不再做周期轮询） */
export function inspectLegacySystemService(): DeskflowLegacyServiceInfo {
  if (!isSystemServiceSupported()) {
    return { installed: false, running: false, busy: false, error: '' }
  }
  if (process.platform === 'darwin') {
    const installed = existsSync(MAC_PLIST_PATH)
    const running = installed ? Boolean(findMacServicePid()) : false
    return { installed, running, busy: serviceBusy, error: serviceError }
  }
  const { installed, running } = queryWinServiceStatus()
  return { installed, running, busy: serviceBusy, error: serviceError }
}

function runMacPrivilegedScript(scriptContent: string): Promise<{ ok: boolean; stdout: string; error?: string }> {
  return new Promise((resolve) => {
    const tmpScript = path.join(os.tmpdir(), `devnotes-df-svc-${process.pid}-${Date.now()}.sh`)
    try {
      writeFileSync(tmpScript, scriptContent, 'utf8')
      chmodSync(tmpScript, 0o700)
    } catch (err) {
      resolve({ ok: false, stdout: '', error: err instanceof Error ? err.message : String(err) })
      return
    }

    const escaped = tmpScript.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    const appleScript = `do shell script "/bin/bash \\"${escaped}\\"" with administrator privileges`
    const child = spawn('osascript', ['-e', appleScript], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.once('error', (err) => {
      rmSync(tmpScript, { force: true })
      resolve({ ok: false, stdout, error: err.message })
    })
    child.once('exit', (code) => {
      rmSync(tmpScript, { force: true })
      if (code === 0) {
        resolve({ ok: true, stdout: stdout.trim() })
        return
      }
      const rawErr = (stderr || stdout || `退出码 ${code}`).trim()
      if (/User canceled|-128/i.test(rawErr)) {
        resolve({ ok: false, stdout, error: '已取消管理员授权' })
        return
      }
      resolve({ ok: false, stdout, error: rawErr })
    })
  })
}

/** Windows UAC 提权执行 PowerShell 脚本，复用于旧服务卸载与防火墙放行规则 */
export function runWinElevatedPowerShell(scriptBody: string): Promise<{ ok: boolean; stdout: string; error?: string }> {
  return new Promise((resolve) => {
    const stamp = `${process.pid}-${Date.now()}`
    const tmpPs1 = path.join(os.tmpdir(), `devnotes-df-uac-${stamp}.ps1`)
    const tmpResult = path.join(os.tmpdir(), `devnotes-df-uac-${stamp}.result.txt`)

    const wrapped = [
      '$ErrorActionPreference = "Stop"',
      '$ProgressPreference = "SilentlyContinue"',
      `$resultPath = '${tmpResult.replace(/'/g, "''")}'`,
      'try {',
      scriptBody,
      '  [System.IO.File]::WriteAllText($resultPath, "OK", (New-Object System.Text.UTF8Encoding($false)))',
      '} catch {',
      '  $errMsg = $_.Exception.Message',
      '  [System.IO.File]::WriteAllText($resultPath, "ERR:" + $errMsg, (New-Object System.Text.UTF8Encoding($false)))',
      '  exit 1',
      '}',
      '',
    ].join('\r\n')

    try {
      // UTF-8 with BOM，确保 Windows PowerShell 5.1 正确识别中文
      writeFileSync(tmpPs1, `\uFEFF${wrapped}`, 'utf8')
    } catch (err) {
      resolve({ ok: false, stdout: '', error: err instanceof Error ? err.message : String(err) })
      return
    }

    const psCmd = `Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${tmpPs1.replace(/'/g, "''")}'`
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stderr = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.once('error', (err) => {
      rmSync(tmpPs1, { force: true })
      rmSync(tmpResult, { force: true })
      resolve({ ok: false, stdout: '', error: err.message })
    })
    child.once('exit', (code) => {
      let resultText = ''
      if (existsSync(tmpResult)) {
        try {
          resultText = readFileSync(tmpResult, 'utf8').trim()
        } catch {
          /* ignore */
        }
      }
      rmSync(tmpPs1, { force: true })
      rmSync(tmpResult, { force: true })

      if (resultText === 'OK') {
        resolve({ ok: true, stdout: '' })
        return
      }
      if (resultText.startsWith('ERR:')) {
        resolve({ ok: false, stdout: '', error: resultText.slice(4).trim() || '提权操作失败' })
        return
      }
      const rawErr = stderr.trim()
      if (/canceled by the user|被用户取消|1223/i.test(rawErr) || (code !== 0 && !resultText)) {
        resolve({ ok: false, stdout: '', error: '已取消管理员授权（UAC）' })
        return
      }
      resolve({ ok: false, stdout: '', error: rawErr || `提权操作失败（退出码 ${code}）` })
    })
  })
}

export async function uninstallLegacySystemService(
  onStateChanged: () => void,
  onLog: (level: 'info' | 'warn' | 'error' | 'debug', text: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSystemServiceSupported()) return { ok: false, error: '当前平台不支持系统服务' }
  if (serviceBusy) return { ok: false, error: '正在卸载旧版系统服务，请稍候' }

  serviceBusy = true
  serviceError = ''
  onStateChanged()

  try {
    if (process.platform === 'darwin') {
      const res = await runMacPrivilegedScript(
        [
          '#!/usr/bin/env bash',
          'set -euo pipefail',
          'CONSOLE_UID="$(stat -f %u /dev/console || true)"',
          'if [ -n "$CONSOLE_UID" ] && [ "$CONSOLE_UID" -ne 0 ]; then',
          `  launchctl bootout "gui/$CONSOLE_UID" "${MAC_PLIST_PATH}" >/dev/null 2>&1 || true`,
          'fi',
          `rm -f "${MAC_PLIST_PATH}"`,
        ].join('\n'),
      )
      if (!res.ok) {
        serviceError = res.error || '卸载旧版 macOS 系统服务失败'
        onLog('error', serviceError)
        return { ok: false, error: serviceError }
      }
      onLog('info', '已卸载旧版 macOS 系统常驻服务')
      return { ok: true }
    }

    const res = await runWinElevatedPowerShell(
      [
        `Stop-Service -Name '${WIN_SERVICE_NAME}' -Force -ErrorAction SilentlyContinue`,
        `& sc.exe delete '${WIN_SERVICE_NAME}' | Out-Null`,
        'Stop-ScheduledTask -TaskName "devNotes-Deskflow-Client" -ErrorAction SilentlyContinue',
        'Unregister-ScheduledTask -TaskName "devNotes-Deskflow-Client" -Confirm:$false -ErrorAction SilentlyContinue',
        'Stop-Process -Name "deskflow-daemon", "deskflow-core" -Force -ErrorAction SilentlyContinue',
      ].join('\r\n'),
    )
    if (!res.ok) {
      serviceError = res.error || '卸载旧版 Windows 系统服务失败'
      onLog('error', serviceError)
      return { ok: false, error: serviceError }
    }
    onLog('info', '已卸载旧版 Windows 系统服务')
    return { ok: true }
  } finally {
    serviceBusy = false
    onStateChanged()
  }
}
