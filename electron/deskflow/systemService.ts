/*
 * 子机系统级常驻服务管理（macOS LaunchAgent + Windows LocalSystem Service）。
 *
 * 为什么必须脱离 devNotes 子进程生命周期：
 * 1. 开机未登录桌面 / 锁屏输入密码界面时，Electron 用户态应用尚未启动，只有系统级守护服务才能接管键鼠；
 * 2. devNotes 自动更新重启、崩溃或用户关闭应用时，系统服务不受影响，避免子机失控；
 * 3. 与 lanDeploy.ts 使用完全一致的服务名、plist Label 与系统配置路径，两种方式部署的子机可互相无缝接管。
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
  closeSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildDeskflowSettingsIni, sanitizeScreenName } from './configBuilder'
import type { DeskflowConfig, DeskflowDeployTarget, DeskflowServiceState } from './types'

export const WIN_SERVICE_NAME = 'Deskflow'
export const WIN_CONF_DIR = 'C:\\ProgramData\\Deskflow'
export const WIN_RUNTIME_DIR = 'C:\\ProgramData\\Deskflow\\runtime'
export const WIN_CONF_PATH = 'C:\\ProgramData\\Deskflow\\Deskflow.conf'
export const WIN_LOG_PATH = 'C:\\ProgramData\\Deskflow\\deskflow-core.log'
export const WIN_DAEMON_LOG_PATH = 'C:\\ProgramData\\Deskflow\\deskflow-daemon.log'
export const WIN_SYS_CONF_PATH = 'C:\\Windows\\System32\\config\\systemprofile\\AppData\\Roaming\\Deskflow\\Deskflow.conf'

export const MAC_PLIST_LABEL = 'com.devnotes.deskflow-client'
export const MAC_PLIST_PATH = `/Library/LaunchAgents/${MAC_PLIST_LABEL}.plist`
export const MAC_CONF_DIR = '/Library/Deskflow'
export const MAC_CONF_PATH = '/Library/Deskflow/Deskflow.conf'
export const MAC_LOG_PATH = '/Library/Deskflow/deskflow-core.log'
export const MAC_APP_PATH = '/Applications/Deskflow.app'
export const MAC_CORE_BIN = '/Applications/Deskflow.app/Contents/MacOS/deskflow-core'

let serviceBusy = false
let serviceError = ''

export function isSystemServiceSupported(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32'
}

export function serviceLogPath(): string {
  if (process.platform === 'win32') return WIN_LOG_PATH
  if (process.platform === 'darwin') return MAC_LOG_PATH
  return ''
}

export function serviceConfPath(): string {
  if (process.platform === 'win32') return WIN_CONF_PATH
  if (process.platform === 'darwin') return MAC_CONF_PATH
  return ''
}

/** 从系统级 Deskflow.conf 解析已落盘的目标主机、屏幕名与端口 */
function parseSystemConfSummary(confPath: string): {
  remoteHost: string
  computerName: string
  port: number
} {
  const empty = { remoteHost: '', computerName: '', port: 24800 }
  if (!confPath || !existsSync(confPath)) return empty
  try {
    const raw = readFileSync(confPath, 'utf8')
    let remoteHost = ''
    let computerName = ''
    let port = 24800
    let section = ''
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue
      const secMatch = trimmed.match(/^\[([^\]]+)\]$/)
      if (secMatch) {
        section = secMatch[1].toLowerCase()
        continue
      }
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      const val = trimmed.slice(eq + 1).trim()
      if (section === 'core' && key === 'computerName') computerName = val
      else if (section === 'core' && key === 'port') port = Number(val) || 24800
      else if (section === 'client' && key === 'remoteHost') remoteHost = val
    }
    return { remoteHost, computerName, port }
  } catch {
    return empty
  }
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

/** 探测本机系统常驻服务的安装与运行状态 */
export function inspectSystemService(): { state: DeskflowServiceState; pid: number | null } {
  if (!isSystemServiceSupported()) {
    return {
      state: {
        supported: false,
        installed: false,
        running: false,
        remoteHost: '',
        computerName: '',
        port: 24800,
        busy: false,
        error: '',
      },
      pid: null,
    }
  }

  if (process.platform === 'darwin') {
    const installed = existsSync(MAC_PLIST_PATH)
    const pid = installed ? findMacServicePid() : null
    const summary = parseSystemConfSummary(MAC_CONF_PATH)
    return {
      state: {
        supported: true,
        installed,
        running: Boolean(pid),
        remoteHost: summary.remoteHost,
        computerName: summary.computerName,
        port: summary.port,
        busy: serviceBusy,
        error: serviceError,
      },
      pid,
    }
  }

  // Windows
  const { installed, running } = queryWinServiceStatus()
  const summary = parseSystemConfSummary(WIN_CONF_PATH)
  return {
    state: {
      supported: true,
      installed,
      running,
      remoteHost: summary.remoteHost,
      computerName: summary.computerName,
      port: summary.port,
      busy: serviceBusy,
      error: serviceError,
    },
    pid: null,
  }
}

/* ---------------- 跨平台提权执行辅助 ---------------- */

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

function runWinElevatedPowerShell(scriptBody: string): Promise<{ ok: boolean; stdout: string; error?: string }> {
  return new Promise((resolve) => {
    const stamp = `${process.pid}-${Date.now()}`
    const tmpPs1 = path.join(os.tmpdir(), `devnotes-df-svc-${stamp}.ps1`)
    const tmpResult = path.join(os.tmpdir(), `devnotes-df-svc-${stamp}.result.txt`)

    // UAC 提权后的新窗口无法直接透传 stdout/stderr，统一捕获并落盘到临时结果文件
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
      // UTF-8 with BOM，确保 Windows PowerShell 5.1 正确识别中文字符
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
        resolve({ ok: false, stdout: '', error: resultText.slice(4).trim() || '系统服务操作失败' })
        return
      }
      const rawErr = stderr.trim()
      if (/canceled by the user|被用户取消|1223/i.test(rawErr) || (code !== 0 && !resultText)) {
        resolve({ ok: false, stdout: '', error: '已取消管理员授权（UAC）' })
        return
      }
      resolve({ ok: false, stdout: '', error: rawErr || `系统服务操作失败（退出码 ${code}）` })
    })
  })
}

/* ---------------- 配置内容生成 ---------------- */

function buildClientServiceIni(config: DeskflowConfig): string {
  const clientConfig: DeskflowConfig = {
    ...config,
    role: 'client',
    computerName: sanitizeScreenName(config.computerName),
  }
  const paths =
    process.platform === 'win32'
      ? {
          serverTopologyConfPath: 'C:/ProgramData/Deskflow/deskflow-server.conf',
          tlsCertPath: 'C:/ProgramData/Deskflow/tls/deskflow.pem',
          logFilePath: WIN_LOG_PATH,
        }
      : {
          serverTopologyConfPath: '/Library/Deskflow/deskflow-server.conf',
          tlsCertPath: '/Library/Deskflow/tls/deskflow.pem',
          logFilePath: MAC_LOG_PATH,
        }
  // 系统服务独立运行时可能没有 devNotes 剪贴板通道，保留 Deskflow 原生剪贴板开启
  return buildDeskflowSettingsIni(clientConfig, paths)
}

/* ---------------- 安装 / 同步配置 / 启停 / 卸载 ---------------- */

export interface InstallServiceDeps {
  /** macOS：返回已缓存的 Deskflow.app 路径（如未缓存则由调用方触发安装） */
  ensureMacCoreApp: () => Promise<{ ok: boolean; appPath?: string; error?: string }>
  /** Windows：缓存官方 MSI 安装包并返回路径（提取 deskflow-daemon.exe 所必需） */
  ensureWinMsiPackage: (target: DeskflowDeployTarget) => Promise<{ ok: boolean; msiPath?: string; error?: string }>
  onStateChanged: () => void
  onLog: (level: 'info' | 'warn' | 'error' | 'debug', text: string) => void
}

function buildMacPlistXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${MAC_PLIST_LABEL}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    `    <string>${MAC_CORE_BIN}</string>`,
    '    <string>client</string>',
    '    <string>--new-instance</string>',
    '    <string>--settings</string>',
    `    <string>${MAC_CONF_PATH}</string>`,
    '  </array>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <true/>',
    '  <key>LimitLoadToSessionType</key>',
    '  <array>',
    '    <string>Aqua</string>',
    '    <string>LoginWindow</string>',
    '  </array>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

export async function installOrUpdateSystemService(
  config: DeskflowConfig,
  deps: InstallServiceDeps,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSystemServiceSupported()) {
    return { ok: false, error: '当前操作系统暂不支持一键安装系统常驻服务' }
  }
  if (!config.remoteHost.trim()) {
    return { ok: false, error: '请先填写主机 IP 地址后再安装系统常驻服务' }
  }
  if (serviceBusy) {
    return { ok: false, error: '系统服务正在操作中，请稍候' }
  }

  serviceBusy = true
  serviceError = ''
  deps.onStateChanged()

  try {
    if (process.platform === 'darwin') {
      let sourceAppPath = existsSync(MAC_CORE_BIN) ? MAC_APP_PATH : ''
      if (!sourceAppPath) {
        deps.onLog('info', '正在准备 Deskflow.app 核心以安装系统常驻服务…')
        const ensured = await deps.ensureMacCoreApp()
        if (!ensured.ok || !ensured.appPath) {
          const msg = ensured.error || '未能准备好 Deskflow.app 核心'
          serviceError = msg
          deps.onLog('error', msg)
          return { ok: false, error: msg }
        }
        sourceAppPath = ensured.appPath
      }

      const iniContent = buildClientServiceIni(config)
      const plistContent = buildMacPlistXml()
      const tmpIni = path.join(os.tmpdir(), `devnotes-df-conf-${process.pid}-${Date.now()}.conf`)
      const tmpPlist = path.join(os.tmpdir(), `devnotes-df-plist-${process.pid}-${Date.now()}.plist`)
      writeFileSync(tmpIni, iniContent, 'utf8')
      writeFileSync(tmpPlist, plistContent, 'utf8')

      try {
        const needCopyApp = path.resolve(sourceAppPath) !== path.resolve(MAC_APP_PATH)
        const script = [
          '#!/usr/bin/env bash',
          'set -euo pipefail',
          ...(needCopyApp
            ? [
                `rm -rf "${MAC_APP_PATH}"`,
                `ditto "${sourceAppPath}" "${MAC_APP_PATH}"`,
                `xattr -dr com.apple.quarantine "${MAC_APP_PATH}" || true`,
                `chmod 755 "${MAC_CORE_BIN}"`,
              ]
            : []),
          `mkdir -p "${MAC_CONF_DIR}"`,
          `cp "${tmpIni}" "${MAC_CONF_PATH}"`,
          `chmod 644 "${MAC_CONF_PATH}"`,
          // 日志文件需同时允许 LoginWindow(root) 与桌面 Aqua(普通用户) 写入，且允许 devNotes 读取
          `touch "${MAC_LOG_PATH}"`,
          `chmod 666 "${MAC_LOG_PATH}"`,
          `cp "${tmpPlist}" "${MAC_PLIST_PATH}"`,
          `chmod 644 "${MAC_PLIST_PATH}"`,
          `chown root:wheel "${MAC_PLIST_PATH}"`,
          'CONSOLE_UID="$(stat -f %u /dev/console || true)"',
          'if [ -n "$CONSOLE_UID" ] && [ "$CONSOLE_UID" -ne 0 ]; then',
          `  launchctl bootout "gui/$CONSOLE_UID" "${MAC_PLIST_PATH}" >/dev/null 2>&1 || true`,
          `  launchctl bootstrap "gui/$CONSOLE_UID" "${MAC_PLIST_PATH}"`,
          'fi',
          '',
        ].join('\n')

        deps.onLog('info', '正在请求管理员授权以注册 macOS 系统常驻服务（含锁屏与登录窗口）…')
        const res = await runMacPrivilegedScript(script)
        if (!res.ok) {
          serviceError = res.error || '注册 macOS 系统常驻服务失败'
          deps.onLog('error', serviceError)
          return { ok: false, error: serviceError }
        }
        deps.onLog('info', `已启用 macOS 系统常驻服务，目标主机 ${config.remoteHost}:${config.port}`)
        return { ok: true }
      } finally {
        rmSync(tmpIni, { force: true })
        rmSync(tmpPlist, { force: true })
      }
    }

    // Windows：优先复用已有 deskflow-daemon.exe，否则拉取官方 MSI 解包提取
    const existingRuntimeDaemon = path.join(WIN_RUNTIME_DIR, 'deskflow-daemon.exe')
    const programFilesDir = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Deskflow')
    const systemDaemon = path.join(programFilesDir, 'deskflow-daemon.exe')

    let copyFromDir = ''
    let msiPath = ''
    if (existsSync(existingRuntimeDaemon) && existsSync(path.join(WIN_RUNTIME_DIR, 'deskflow-core.exe'))) {
      copyFromDir = '' // 已就绪，无需重拷
    } else if (existsSync(systemDaemon) && existsSync(path.join(programFilesDir, 'deskflow-core.exe'))) {
      copyFromDir = programFilesDir
    } else {
      const winTarget: DeskflowDeployTarget = process.arch === 'arm64' ? 'win-arm64' : 'win-x64'
      deps.onLog('info', `正在准备官方 MSI 安装包（${winTarget}）以提取系统服务守护进程…`)
      const ensured = await deps.ensureWinMsiPackage(winTarget)
      if (!ensured.ok || !ensured.msiPath) {
        const msg = ensured.error || '下载官方 MSI 安装包失败'
        serviceError = msg
        deps.onLog('error', msg)
        return { ok: false, error: msg }
      }
      msiPath = ensured.msiPath
    }

    const iniContent = buildClientServiceIni(config).replace(/\r?\n/g, '\r\n')
    const tmpIni = path.join(os.tmpdir(), `devnotes-df-conf-${process.pid}-${Date.now()}.conf`)
    writeFileSync(tmpIni, iniContent, 'utf8')

    try {
      const psLines = [
        `$svcName = '${WIN_SERVICE_NAME}'`,
        `$confDir = '${WIN_CONF_DIR}'`,
        `$runtimeDir = '${WIN_RUNTIME_DIR}'`,
        `$confPath = '${WIN_CONF_PATH}'`,
        `$logPath = '${WIN_LOG_PATH}'`,
        `$tmpIni = '${tmpIni.replace(/'/g, "''")}'`,
        'Stop-Service -Name $svcName -Force -ErrorAction SilentlyContinue',
        'Stop-Process -Name "deskflow-daemon", "deskflow-core" -Force -ErrorAction SilentlyContinue',
        'Start-Sleep -Milliseconds 600',
        'New-Item -ItemType Directory -Path $confDir -Force | Out-Null',
      ]

      if (copyFromDir) {
        psLines.push(
          'if (Test-Path $runtimeDir) { Remove-Item $runtimeDir -Recurse -Force }',
          'New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null',
          `Copy-Item -Path '${path.join(copyFromDir, '*').replace(/'/g, "''")}' -Destination $runtimeDir -Recurse -Force`,
        )
      } else if (msiPath) {
        psLines.push(
          '$tmpExtract = Join-Path $env:TEMP ("devnotes-df-ext-" + [guid]::NewGuid().ToString("N"))',
          'New-Item -ItemType Directory -Path $tmpExtract -Force | Out-Null',
          'try {',
          `  $p = Start-Process -FilePath "msiexec.exe" -ArgumentList "/a \`"${msiPath.replace(/"/g, '')}\`" /qn TARGETDIR=\`"$tmpExtract\`"" -Wait -PassThru -NoNewWindow`,
          '  if ($p.ExitCode -ne 0) { throw "MSI 解包失败（退出码 $($p.ExitCode)）" }',
          '  $daemonFound = Get-ChildItem -Path $tmpExtract -Filter "deskflow-daemon.exe" -Recurse -File | Select-Object -First 1',
          '  $coreFound = Get-ChildItem -Path $tmpExtract -Filter "deskflow-core.exe" -Recurse -File | Select-Object -First 1',
          '  if (-not $daemonFound -or -not $coreFound) { throw "MSI 包中未找到 deskflow-daemon.exe 或 deskflow-core.exe" }',
          '  if (Test-Path $runtimeDir) { Remove-Item $runtimeDir -Recurse -Force }',
          '  New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null',
          '  Copy-Item -Path (Join-Path $coreFound.DirectoryName "*") -Destination $runtimeDir -Recurse -Force',
          '} finally {',
          '  Remove-Item $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue',
          '}',
        )
      }

      psLines.push(
        '$portableSettings = Join-Path $runtimeDir "settings\\Deskflow.conf"',
        'if (Test-Path $portableSettings) { Remove-Item $portableSettings -Force -ErrorAction SilentlyContinue }',
        '$coreExe = Join-Path $runtimeDir "deskflow-core.exe"',
        '$daemonExe = Join-Path $runtimeDir "deskflow-daemon.exe"',
        'if (-not (Test-Path $coreExe) -or -not (Test-Path $daemonExe)) { throw "运行时目录缺少 deskflow-daemon.exe 或 deskflow-core.exe" }',
        'try {',
        '  Remove-NetFirewallRule -DisplayName "devNotes-Deskflow-Client" -ErrorAction SilentlyContinue',
        '  New-NetFirewallRule -DisplayName "devNotes-Deskflow-Client" -Direction Inbound -Program $coreExe -Action Allow -Profile Any -ErrorAction Stop | Out-Null',
        '} catch {}',
        'Copy-Item -Path $tmpIni -Destination $confPath -Force',
        'if (-not (Test-Path $logPath)) { New-Item -ItemType File -Path $logPath -Force | Out-Null }',
        `$sysConfDir = '${path.dirname(WIN_SYS_CONF_PATH)}'`,
        'New-Item -ItemType Directory -Path $sysConfDir -Force | Out-Null',
        `$sysConfPath = '${WIN_SYS_CONF_PATH}'`,
        '$confPathPosix = $confPath.Replace("\\", "/")',
        '$daemonIni = "[daemon]`r`nconfigFile=$confPathPosix`r`nelevate=true`r`n"',
        '[System.IO.File]::WriteAllText($sysConfPath, $daemonIni, (New-Object System.Text.UTF8Encoding($false)))',
        '$existingSvc = Get-Service -Name $svcName -ErrorAction SilentlyContinue',
        'if ($existingSvc) {',
        '  & sc.exe config $svcName binPath= $daemonExe start= auto DisplayName= "Deskflow" | Out-Null',
        '} else {',
        '  & sc.exe create $svcName binPath= $daemonExe start= auto DisplayName= "Deskflow" | Out-Null',
        '}',
        '& sc.exe description $svcName "devNotes Deskflow background daemon (enables keyboard/mouse sharing at Windows login screen and UAC prompts)" | Out-Null',
        '& sc.exe failure $svcName reset= 86400 actions= restart/3000/restart/5000/restart/10000 | Out-Null',
        'Start-Service -Name $svcName',
        'Start-Sleep -Milliseconds 1200',
        '$st = (Get-Service -Name $svcName -ErrorAction SilentlyContinue).Status',
        'if ($st -ne "Running") { throw "系统服务启动后状态为 $st" }',
      )

      deps.onLog('info', '正在请求管理员授权（UAC）以注册 Windows 系统服务…')
      const res = await runWinElevatedPowerShell(psLines.join('\r\n'))
      if (!res.ok) {
        serviceError = res.error || '注册 Windows 系统服务失败'
        deps.onLog('error', serviceError)
        return { ok: false, error: serviceError }
      }
      deps.onLog('info', `已启用 Windows 系统服务（Deskflow），目标主机 ${config.remoteHost}:${config.port}`)
      return { ok: true }
    } finally {
      rmSync(tmpIni, { force: true })
    }
  } finally {
    serviceBusy = false
    deps.onStateChanged()
  }
}

export async function startSystemService(
  onStateChanged: () => void,
  onLog: (level: 'info' | 'warn' | 'error' | 'debug', text: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSystemServiceSupported()) return { ok: false, error: '当前平台不支持系统服务' }
  if (serviceBusy) return { ok: false, error: '系统服务正在操作中，请稍候' }

  serviceBusy = true
  serviceError = ''
  onStateChanged()

  try {
    if (process.platform === 'darwin') {
      if (!existsSync(MAC_PLIST_PATH)) {
        return { ok: false, error: '系统常驻服务尚未安装' }
      }
      const uid = typeof process.getuid === 'function' ? process.getuid() : 0
      if (uid > 0) {
        // 当前用户的 gui/<uid> 会话拉起 LaunchAgent 无需反复弹管理员密码
        const boot = spawnSync('launchctl', ['bootstrap', `gui/${uid}`, MAC_PLIST_PATH], {
          encoding: 'utf8',
          timeout: 5000,
        })
        if (boot.status === 0 || findMacServicePid()) {
          onLog('info', '已启动 macOS 系统常驻服务')
          return { ok: true }
        }
      }
      const res = await runMacPrivilegedScript(
        [
          '#!/usr/bin/env bash',
          'set -euo pipefail',
          'CONSOLE_UID="$(stat -f %u /dev/console || true)"',
          `launchctl bootout "gui/$CONSOLE_UID" "${MAC_PLIST_PATH}" >/dev/null 2>&1 || true`,
          `launchctl bootstrap "gui/$CONSOLE_UID" "${MAC_PLIST_PATH}"`,
        ].join('\n'),
      )
      if (!res.ok) {
        serviceError = res.error || '启动系统常驻服务失败'
        onLog('error', serviceError)
        return { ok: false, error: serviceError }
      }
      onLog('info', '已启动 macOS 系统常驻服务')
      return { ok: true }
    }

    // Windows
    const res = await runWinElevatedPowerShell(
      [
        `Start-Service -Name '${WIN_SERVICE_NAME}'`,
        'Start-Sleep -Milliseconds 800',
        `$st = (Get-Service -Name '${WIN_SERVICE_NAME}').Status`,
        'if ($st -ne "Running") { throw "系统服务启动失败，当前状态：$st" }',
      ].join('\r\n'),
    )
    if (!res.ok) {
      serviceError = res.error || '启动 Windows 系统服务失败'
      onLog('error', serviceError)
      return { ok: false, error: serviceError }
    }
    onLog('info', '已启动 Windows 系统服务（Deskflow）')
    return { ok: true }
  } finally {
    serviceBusy = false
    onStateChanged()
  }
}

export async function stopSystemService(
  onStateChanged: () => void,
  onLog: (level: 'info' | 'warn' | 'error' | 'debug', text: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSystemServiceSupported()) return { ok: false, error: '当前平台不支持系统服务' }
  if (serviceBusy) return { ok: false, error: '系统服务正在操作中，请稍候' }

  serviceBusy = true
  serviceError = ''
  onStateChanged()

  try {
    if (process.platform === 'darwin') {
      const uid = typeof process.getuid === 'function' ? process.getuid() : 0
      if (uid > 0 && existsSync(MAC_PLIST_PATH)) {
        const res = spawnSync('launchctl', ['bootout', `gui/${uid}`, MAC_PLIST_PATH], {
          encoding: 'utf8',
          timeout: 5000,
        })
        if (res.status === 0 || !findMacServicePid()) {
          onLog('info', '已暂停 macOS 系统常驻服务（下次重启或手动启动后恢复）')
          return { ok: true }
        }
      }
      const res = await runMacPrivilegedScript(
        [
          '#!/usr/bin/env bash',
          'set -euo pipefail',
          'CONSOLE_UID="$(stat -f %u /dev/console || true)"',
          `launchctl bootout "gui/$CONSOLE_UID" "${MAC_PLIST_PATH}" >/dev/null 2>&1 || true`,
        ].join('\n'),
      )
      if (!res.ok) {
        serviceError = res.error || '停止系统常驻服务失败'
        onLog('error', serviceError)
        return { ok: false, error: serviceError }
      }
      onLog('info', '已暂停 macOS 系统常驻服务')
      return { ok: true }
    }

    // Windows
    const res = await runWinElevatedPowerShell(
      [
        `Stop-Service -Name '${WIN_SERVICE_NAME}' -Force -ErrorAction SilentlyContinue`,
        'Stop-Process -Name "deskflow-daemon", "deskflow-core" -Force -ErrorAction SilentlyContinue',
      ].join('\r\n'),
    )
    if (!res.ok) {
      serviceError = res.error || '停止 Windows 系统服务失败'
      onLog('error', serviceError)
      return { ok: false, error: serviceError }
    }
    onLog('info', '已暂停 Windows 系统服务（Deskflow）')
    return { ok: true }
  } finally {
    serviceBusy = false
    onStateChanged()
  }
}

export async function uninstallSystemService(
  onStateChanged: () => void,
  onLog: (level: 'info' | 'warn' | 'error' | 'debug', text: string) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSystemServiceSupported()) return { ok: false, error: '当前平台不支持系统服务' }
  if (serviceBusy) return { ok: false, error: '系统服务正在操作中，请稍候' }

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
        serviceError = res.error || '卸载 macOS 系统常驻服务失败'
        onLog('error', serviceError)
        return { ok: false, error: serviceError }
      }
      onLog('info', '已卸载 macOS 系统常驻服务，已切回应用内托管模式')
      return { ok: true }
    }

    // Windows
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
      serviceError = res.error || '卸载 Windows 系统服务失败'
      onLog('error', serviceError)
      return { ok: false, error: serviceError }
    }
    onLog('info', '已卸载 Windows 系统服务（Deskflow），已切回应用内托管模式')
    return { ok: true }
  } finally {
    serviceBusy = false
    onStateChanged()
  }
}

/* ---------------- 系统服务日志增量读取 ---------------- */

export function readServiceLogDelta(lastOffset: number): {
  nextOffset: number
  lines: string[]
} {
  const file = serviceLogPath()
  if (!file || !existsSync(file)) {
    return { nextOffset: 0, lines: [] }
  }
  try {
    const st = statSync(file)
    const size = st.size
    // 首次接入只读最后 16KB，避免历史大日志刷屏；若文件被轮转/截断则从头读
    let start = lastOffset
    if (lastOffset < 0) {
      start = Math.max(0, size - 16 * 1024)
    } else if (size < lastOffset) {
      start = 0
    }
    if (size <= start) {
      return { nextOffset: size, lines: [] }
    }
    const len = Math.min(size - start, 64 * 1024)
    const buf = Buffer.alloc(len)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, buf, 0, len, start)
    } finally {
      closeSync(fd)
    }
    const text = buf.toString('utf8')
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0)
    return { nextOffset: start + len, lines }
  } catch {
    return { nextOffset: lastOffset, lines: [] }
  }
}
