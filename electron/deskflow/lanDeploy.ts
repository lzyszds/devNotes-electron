/*
 * 子机局域网一键部署服务（主机预缓存安装包 + 本地 HTTP 分发 + 开机自启脚本）。
 *
 * 解决两个痛点：
 * 1. 子机无需访问 GitHub 或配置代理：主机先利用本机网络/镜像下载好 MSI/DMG 缓存到
 *    userData/deskflow-core/dist/，子机通过千兆局域网秒速拉取；
 * 2. 开机自动接管键鼠（含登录输密码界面）：
 *    - Windows 侧拉取官方 MSI，用 `msiexec /a` 纯文件解包绕开 MSI Custom Action 的 1603 失败，
 *      提取包含 deskflow-daemon.exe 与 deskflow-core.exe 的完整运行时到 C:\ProgramData\Deskflow\runtime，
 *      注册 LocalSystem 系统服务（Deskflow），并预写入 systemprofile 下的 `[daemon]` 启动指令：
 *      开机未进桌面（Winlogon 锁屏/密码界面）、桌面会话及 UAC 提权弹窗均可直接接管键鼠；
 *    - macOS 侧安装到 /Applications/Deskflow.app，写入 /Library/Deskflow/Deskflow.conf，
 *      注册同时覆盖 LoginWindow 与 Aqua 的 LaunchAgent（注：FileVault 冷开机预启动界面除外）。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import http, { type Server as HttpServer } from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { buildDeskflowSettingsIni, sanitizeScreenName } from './configBuilder'
import { DESKFLOW_VERSION, deskflowDir, getLocalIpv4List } from './core'
import type {
  DeskflowConfig,
  DeskflowDeployState,
  DeskflowDeployTarget,
  DeskflowDeployTargetInfo,
} from './types'

const RELEASE_HOST = `https://github.com/deskflow/deskflow/releases/download/v${DESKFLOW_VERSION}`
const RELEASE_MIRRORS = ['', 'https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/']
const DEFAULT_DEPLOY_PORT = 24802

export const DEPLOY_TARGETS: Record<
  DeskflowDeployTarget,
  { label: string; os: 'windows' | 'macos'; asset: string }
> = {
  'win-x64': {
    label: 'Windows (x64)',
    os: 'windows',
    asset: `deskflow-${DESKFLOW_VERSION}-win-x64.msi`,
  },
  'win-arm64': {
    label: 'Windows (ARM64)',
    os: 'windows',
    asset: `deskflow-${DESKFLOW_VERSION}-win-arm64.msi`,
  },
  'macos-arm64': {
    label: 'macOS (Apple Silicon)',
    os: 'macos',
    asset: `deskflow-${DESKFLOW_VERSION}-macos-arm64.dmg`,
  },
  'macos-x86_64': {
    label: 'macOS (Intel)',
    os: 'macos',
    asset: `deskflow-${DESKFLOW_VERSION}-macos-x86_64.dmg`,
  },
}

let deployServer: HttpServer | null = null
let deployPort = DEFAULT_DEPLOY_PORT
let downloadingTarget: DeskflowDeployTarget | null = null
let downloadPct = 0
let downloadStage = ''
let lastError = ''
let configGetter: (() => DeskflowConfig) | null = null
const listeners = new Set<(state: DeskflowDeployState) => void>()

export function setDeployConfigGetter(fn: () => DeskflowConfig): void {
  configGetter = fn
}

export function subscribeDeployState(cb: (state: DeskflowDeployState) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function emitDeployState(): void {
  const snap = getDeployState()
  for (const cb of listeners) cb(snap)
}

function distDir(): string {
  return path.join(deskflowDir(), 'dist')
}

function packagePath(target: DeskflowDeployTarget): string {
  return path.join(distDir(), DEPLOY_TARGETS[target].asset)
}

export function getCachedDeployPackagePath(target: DeskflowDeployTarget): string | null {
  const file = packagePath(target)
  return existsSync(file) && statSync(file).size > 1024 * 1024 ? file : null
}

export function getDeployState(): DeskflowDeployState {
  const targets = (Object.keys(DEPLOY_TARGETS) as DeskflowDeployTarget[]).map((id): DeskflowDeployTargetInfo => {
    const meta = DEPLOY_TARGETS[id]
    const file = packagePath(id)
    const cached = existsSync(file)
    const sizeBytes = cached ? statSync(file).size : 0
    return {
      id,
      label: meta.label,
      os: meta.os,
      asset: meta.asset,
      cached,
      sizeBytes,
    }
  })

  return {
    serverRunning: Boolean(deployServer),
    port: deployPort,
    localIps: getLocalIpv4List(),
    downloadingTarget,
    downloadPct,
    downloadStage,
    lastError,
    targets,
  }
}

/* ---------------- 主机侧安装包预下载与校验 ---------------- */

function downloadWithCurl(url: string, destination: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'curl',
      ['-fL', '--retry', '2', '--connect-timeout', '20', '--silent', '--show-error', '-o', destination, url],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
    )
    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `curl 退出码 ${code}`))
    })
  })
}

function downloadWithNode(
  url: string,
  destination: string,
  onProgress?: (pct: number) => void,
  redirects = 0,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      reject(new Error('下载重定向过多'))
      return
    }
    const req = https.get(url, { headers: { 'User-Agent': 'devnotes-deskflow-dist' } }, (res) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        downloadWithNode(new URL(res.headers.location, url).toString(), destination, onProgress, redirects + 1).then(
          resolve,
          reject,
        )
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`HTTP ${status}`))
        return
      }
      const total = Number(res.headers['content-length'] || 0)
      let received = 0
      let lastPct = -1
      const output = createWriteStream(destination)
      res.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (total > 0 && onProgress) {
          const pct = Math.min(99, Math.floor((received / total) * 100))
          if (pct !== lastPct) {
            lastPct = pct
            onProgress(pct)
          }
        }
      })
      res.pipe(output)
      output.on('finish', () => output.close(() => resolve()))
      output.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(180000, () => req.destroy(new Error('下载超时')))
  })
}

async function downloadAsset(
  asset: string,
  destination: string,
  optional = false,
  onProgress?: (pct: number) => void,
): Promise<boolean> {
  const downloaders: Array<(url: string, dest: string) => Promise<void>> = [
    (url, dest) => downloadWithCurl(url, dest),
    (url, dest) => downloadWithNode(url, dest, onProgress),
  ]
  let lastErr: unknown
  for (const fn of downloaders) {
    for (const mirror of RELEASE_MIRRORS) {
      const url = `${mirror}${RELEASE_HOST}/${asset}`
      try {
        await fn(url, destination)
        return true
      } catch (err) {
        lastErr = err
        rmSync(destination, { force: true })
      }
    }
  }
  if (optional) return false
  throw lastErr instanceof Error ? lastErr : new Error('下载子机安装包失败')
}

export async function cacheDeployPackage(
  target: DeskflowDeployTarget,
  force = false,
): Promise<{ ok: boolean; error?: string }> {
  if (!DEPLOY_TARGETS[target]) return { ok: false, error: `未知目标平台：${target}` }
  if (downloadingTarget) return { ok: false, error: '已有安装包正在下载，请稍候' }

  const meta = DEPLOY_TARGETS[target]
  const finalPath = packagePath(target)
  if (!force && existsSync(finalPath) && statSync(finalPath).size > 1024 * 1024) {
    emitDeployState()
    return { ok: true }
  }

  downloadingTarget = target
  downloadPct = 5
  downloadStage = `正在为主机缓存 ${meta.label} 安装包…`
  lastError = ''
  emitDeployState()

  mkdirSync(distDir(), { recursive: true })
  const tempDir = path.join(os.tmpdir(), `devnotes-df-pkg-${process.pid}-${Date.now()}`)
  mkdirSync(tempDir, { recursive: true })
  const tempFile = path.join(tempDir, meta.asset)

  try {
    await downloadAsset(meta.asset, tempFile, false, (pct) => {
      downloadPct = Math.max(5, Math.min(88, Math.round(pct * 0.88)))
      emitDeployState()
    })

    downloadPct = 92
    downloadStage = '正在校验 SHA-256…'
    emitDeployState()

    const sumsFile = path.join(tempDir, 'sums.txt')
    const hasSums = await downloadAsset('sums.txt', sumsFile, true)
    if (hasSums) {
      const expected = readFileSync(sumsFile, 'utf8')
        .split(/\r?\n/)
        .find((line) => line.trim().endsWith(meta.asset))
        ?.trim()
        .split(/\s+/)[0]
      if (expected) {
        const actual = createHash('sha256').update(readFileSync(tempFile)).digest('hex')
        if (actual.toLowerCase() !== expected.toLowerCase()) {
          throw new Error('安装包 SHA-256 校验未通过，已放弃保存')
        }
      }
    }

    rmSync(finalPath, { force: true })
    // 跨盘符 rename 可能报 EXDEV，统一用读写入目标缓存目录
    const data = readFileSync(tempFile)
    mkdirSync(distDir(), { recursive: true })
    await new Promise<void>((resolve, reject) => {
      const ws = createWriteStream(finalPath)
      ws.on('finish', resolve)
      ws.on('error', reject)
      ws.end(data)
    })

    downloadPct = 100
    downloadStage = '缓存完成'
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    lastError = msg
    return { ok: false, error: msg }
  } finally {
    downloadingTarget = null
    downloadPct = 0
    downloadStage = ''
    rmSync(tempDir, { recursive: true, force: true })
    emitDeployState()
  }
}

/* ---------------- 子机一键部署脚本生成（纯函数，便于单测） ---------------- */

export interface DeployScriptParams {
  serverIp: string
  deployPort: number
  deskflowPort: number
  tlsEnabled: boolean
  target: DeskflowDeployTarget
  /** 若留空，脚本运行时自动取子机本机主机名 */
  clientScreenName?: string
}

/**
 * 生成 Windows 子机 PowerShell 一键安装脚本：
 * 1. 纯局域网从主机下载已缓存的官方 MSI，通过 `msiexec /a` 管理解包提取完整运行时（含 deskflow-daemon.exe，绕开 MSI 安装器 1603）；
 * 2. 写入系统级客户端配置 C:\ProgramData\Deskflow\Deskflow.conf 与 SYSTEM 账户的 daemon 配置（[daemon] command / elevate=true）；
 * 3. 注册开机自启的 Deskflow 系统服务（LocalSystem + 失败自动重启），在进入桌面前（Winlogon 密码/锁屏界面）与 UAC 弹窗中均可直接控制。
 */
export function buildWindowsInstallScript(params: DeployScriptParams): string {
  const pkgUrl = `http://${params.serverIp}:${params.deployPort}/pkg/${params.target}`
  const fixedName = params.clientScreenName ? sanitizeScreenName(params.clientScreenName, '') : ''
  const sampleIni = buildDeskflowSettingsIni(
    {
      role: 'client',
      computerName: '__CLIENT_NAME__',
      port: params.deskflowPort,
      bindInterface: '',
      remoteHost: params.serverIp,
      peers: [],
      enableClipboard: true,
      clipboardSizeKb: 3072,
      tlsEnabled: params.tlsEnabled,
      preventSleep: true,
      relativeMouseMoves: false,
      enableSwitchDelay: false,
      switchDelayMs: 250,
      invertYScroll: false,
      invertXScroll: false,
      languageSync: true,
      customBinaryPath: '',
    },
    {
      serverTopologyConfPath: 'C:/ProgramData/Deskflow/deskflow-server.conf',
      tlsCertPath: 'C:/ProgramData/Deskflow/tls/deskflow.pem',
      logFilePath: 'C:/ProgramData/Deskflow/deskflow-core.log',
    },
  )
  const sampleIniCrLf = sampleIni.replace(/\r?\n/g, '\r\n').trimEnd()

  return [
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    'Write-Host "[devNotes] 开始从局域网主机部署 Deskflow 子机（系统服务模式 · 支持登录输密码界面）..." -ForegroundColor Cyan',
    '',
    '# 校验管理员权限：写入 ProgramData、配置防火墙及注册 Windows 系统服务必须提权',
    '$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    'if (-not $isAdmin) {',
    '  Write-Error "请使用【以管理员身份运行】的 PowerShell 执行此命令。"; exit 1',
    '}',
    '',
    '# 部署前清理旧版计划任务、已有 Deskflow 服务与残留进程，释放 DLL 文件锁',
    '$legacyTaskName = "devNotes-Deskflow-Client"',
    '$svcName = "Deskflow"',
    'Stop-ScheduledTask -TaskName $legacyTaskName -ErrorAction SilentlyContinue',
    'Unregister-ScheduledTask -TaskName $legacyTaskName -Confirm:$false -ErrorAction SilentlyContinue',
    'Stop-Service -Name $svcName -Force -ErrorAction SilentlyContinue',
    'Stop-Process -Name "deskflow-daemon", "deskflow-core", "deskflow" -Force -ErrorAction SilentlyContinue',
    'Start-Sleep -Milliseconds 600',
    '',
    `$pkgUrl = "${pkgUrl}"`,
    '$msiPath = Join-Path $env:TEMP "devnotes-deskflow.msi"',
    'Write-Host "[1/4] 正在从局域网拉取官方 MSI 安装包：$pkgUrl"',
    'Invoke-WebRequest -Uri $pkgUrl -OutFile $msiPath -UseBasicParsing',
    '',
    'Write-Host "[2/4] 正在解包提取 Deskflow 核心与系统守护进程（msiexec /a，不触发 1603）..."',
    '$confDir = "C:\\ProgramData\\Deskflow"',
    '$runtimeDir = Join-Path $confDir "runtime"',
    '$tmpExtract = Join-Path $env:TEMP ("devnotes-deskflow-ext-" + [guid]::NewGuid().ToString("N"))',
    'New-Item -ItemType Directory -Path $tmpExtract -Force | Out-Null',
    'try {',
    '  $extractProc = Start-Process -FilePath "msiexec.exe" -ArgumentList "/a `"$msiPath`" /qn TARGETDIR=`"$tmpExtract`"" -Wait -PassThru -NoNewWindow',
    '  if ($extractProc.ExitCode -ne 0) {',
    '    Write-Error "MSI 解包失败（退出码 $($extractProc.ExitCode)），请检查主机缓存包是否完整"; exit 1',
    '  }',
    '  $daemonFound = Get-ChildItem -Path $tmpExtract -Filter "deskflow-daemon.exe" -Recurse -File | Select-Object -First 1',
    '  $coreFound = Get-ChildItem -Path $tmpExtract -Filter "deskflow-core.exe" -Recurse -File | Select-Object -First 1',
    '  if (-not $daemonFound -or -not $coreFound) {',
    '    Write-Error "MSI 包中未找到 deskflow-daemon.exe 或 deskflow-core.exe，请先在主机重新缓存 Windows 安装包"; exit 1',
    '  }',
    '  if (Test-Path $runtimeDir) {',
    '    Remove-Item $runtimeDir -Recurse -Force',
    '  }',
    '  New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null',
    '  Copy-Item -Path (Join-Path $coreFound.DirectoryName "*") -Destination $runtimeDir -Recurse -Force',
    '  # 移除可能存在的便携 settings/Deskflow.conf，保证 daemon 统一读取系统级配置',
    '  $portableSettings = Join-Path $runtimeDir "settings\\Deskflow.conf"',
    '  if (Test-Path $portableSettings) {',
    '    Remove-Item $portableSettings -Force -ErrorAction SilentlyContinue',
    '  }',
    '} finally {',
    '  Remove-Item $msiPath -Force -ErrorAction SilentlyContinue',
    '  Remove-Item $tmpExtract -Recurse -Force -ErrorAction SilentlyContinue',
    '}',
    '$coreExe = Join-Path $runtimeDir "deskflow-core.exe"',
    '$daemonExe = Join-Path $runtimeDir "deskflow-daemon.exe"',
    'if (-not (Test-Path $coreExe) -or -not (Test-Path $daemonExe)) {',
    '  Write-Error "部署目录缺少核心可执行文件：$runtimeDir"; exit 1',
    '}',
    'try {',
    '  Remove-NetFirewallRule -DisplayName "devNotes-Deskflow-Client" -ErrorAction SilentlyContinue',
    '  New-NetFirewallRule -DisplayName "devNotes-Deskflow-Client" -Direction Inbound -Program $coreExe -Action Allow -Profile Any -ErrorAction Stop | Out-Null',
    '} catch {}',
    '',
    'Write-Host "[3/4] 写入系统级客户端配置与 Daemon 开机配置..."',
    `$clientName = "${fixedName}"`,
    'if ([string]::IsNullOrWhiteSpace($clientName)) { $clientName = ($env:COMPUTERNAME -replace "[^a-zA-Z0-9._-]", "-") }',
    'New-Item -ItemType Directory -Path $confDir -Force | Out-Null',
    '$confPath = Join-Path $confDir "Deskflow.conf"',
    `$iniTemplate = @'\r\n${sampleIniCrLf}\r\n'@`,
    '$iniContent = $iniTemplate.Replace("__CLIENT_NAME__", $clientName)',
    '[System.IO.File]::WriteAllText($confPath, $iniContent, (New-Object System.Text.UTF8Encoding($false)))',
    '',
    '# 写入 LocalSystem 账户的 Deskflow.conf，让 deskflow-daemon 开机即自动拉起客户端（含 Winlogon 锁屏/密码界面）',
    '# Deskflow 1.27.0 的 daemon 只认 configFile=，不再读旧版的 command=；它读该路径的 [core] coreMode',
    '# 来决定 client/server 并由 watchdog 拉起 deskflow-core.exe。',
    '$sysConfDir = "C:\\Windows\\System32\\config\\systemprofile\\AppData\\Roaming\\Deskflow"',
    'New-Item -ItemType Directory -Path $sysConfDir -Force | Out-Null',
    '$sysConfPath = Join-Path $sysConfDir "Deskflow.conf"',
    '$confPathPosix = $confPath.Replace("\\", "/")',
    '$daemonIni = "[daemon]`r`nconfigFile=$confPathPosix`r`nelevate=true`r`n"',
    '[System.IO.File]::WriteAllText($sysConfPath, $daemonIni, (New-Object System.Text.UTF8Encoding($false)))',
    '',
    'Write-Host "[4/4] 注册并启动 Deskflow Windows 系统服务（开机自动运行）..."',
    '$existingSvc = Get-Service -Name $svcName -ErrorAction SilentlyContinue',
    'if ($existingSvc) {',
    '  & sc.exe config $svcName binPath= $daemonExe start= auto DisplayName= "Deskflow" | Out-Null',
    '} else {',
    '  & sc.exe create $svcName binPath= $daemonExe start= auto DisplayName= "Deskflow" | Out-Null',
    '}',
    '& sc.exe description $svcName "devNotes Deskflow background daemon (enables keyboard/mouse sharing at Windows login screen and UAC prompts)" | Out-Null',
    '& sc.exe failure $svcName reset= 86400 actions= restart/3000/restart/5000/restart/10000 | Out-Null',
    'Start-Service -Name $svcName',
    'Start-Sleep -Seconds 2',
    '$svcRunning = (Get-Service -Name $svcName -ErrorAction SilentlyContinue).Status -eq "Running"',
    '$coreRunning = [bool](Get-Process -Name "deskflow-core" -ErrorAction SilentlyContinue)',
    'if ($svcRunning -and $coreRunning) {',
    `  Write-Host "部署完成！子机屏幕名：$clientName，已通过系统服务连向主机 ${params.serverIp}:${params.deskflowPort}（重启后在 Windows 密码界面即可直接控制）。" -ForegroundColor Green`,
    '} else {',
    '  Write-Warning "服务状态：$((Get-Service -Name $svcName -ErrorAction SilentlyContinue).Status)，core 运行：$coreRunning"',
    '  $daemonLog = "C:\\ProgramData\\Deskflow\\deskflow-daemon.log"',
    '  if (Test-Path $daemonLog) {',
    '    Write-Host "--- deskflow-daemon.log 最近日志 ---" -ForegroundColor Yellow',
    '    Get-Content -Path $daemonLog -Tail 20',
    '  }',
    '}',
    '',
  ].join('\r\n')
}

/**
 * 生成 macOS 子机 sudo 一键安装脚本：
 * 1. 纯局域网从主机下载已缓存的 DMG，拷入 /Applications/Deskflow.app 并清除隔离属性；
 * 2. 写入系统级 /Library/Deskflow/Deskflow.conf；
 * 3. 注册 /Library/LaunchAgents/com.devnotes.deskflow-client.plist（同时包含 LoginWindow 与 Aqua 会话，
 *    支持登录窗口与锁屏界面；注意开启 FileVault 的冷开机预启动阶段除外）。
 */
export function buildMacInstallScript(params: DeployScriptParams): string {
  const pkgUrl = `http://${params.serverIp}:${params.deployPort}/pkg/${params.target}`
  const fixedName = params.clientScreenName ? sanitizeScreenName(params.clientScreenName, '') : ''
  const sampleIni = buildDeskflowSettingsIni(
    {
      role: 'client',
      computerName: '__CLIENT_NAME__',
      port: params.deskflowPort,
      bindInterface: '',
      remoteHost: params.serverIp,
      peers: [],
      enableClipboard: true,
      clipboardSizeKb: 3072,
      tlsEnabled: params.tlsEnabled,
      preventSleep: true,
      relativeMouseMoves: false,
      enableSwitchDelay: false,
      switchDelayMs: 250,
      invertYScroll: false,
      invertXScroll: false,
      languageSync: true,
      customBinaryPath: '',
    },
    {
      serverTopologyConfPath: '/Library/Deskflow/deskflow-server.conf',
      tlsCertPath: '/Library/Deskflow/tls/deskflow.pem',
      logFilePath: '/Library/Deskflow/deskflow-core.log',
    },
  )

  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    'if [ "$(id -u)" -ne 0 ]; then',
    '  echo "请使用 sudo 运行此脚本" >&2; exit 1',
    'fi',
    '',
    `PKG_URL="${pkgUrl}"`,
    'TMP_DIR="$(mktemp -d)"',
    'DMG_FILE="$TMP_DIR/deskflow.dmg"',
    'MNT_DIR="$TMP_DIR/mnt"',
    'cleanup() { hdiutil detach "$MNT_DIR" -force >/dev/null 2>&1 || true; rm -rf "$TMP_DIR"; }',
    'trap cleanup EXIT',
    '',
    'echo "[1/4] 正在从局域网主机拉取安装包：$PKG_URL"',
    'curl -fsSL "$PKG_URL" -o "$DMG_FILE"',
    '',
    'echo "[2/4] 正在安装到 /Applications/Deskflow.app..."',
    'mkdir -p "$MNT_DIR"',
    'hdiutil attach -nobrowse -readonly -mountpoint "$MNT_DIR" "$DMG_FILE" >/dev/null',
    'rm -rf /Applications/Deskflow.app',
    'ditto "$MNT_DIR/Deskflow.app" /Applications/Deskflow.app',
    'xattr -dr com.apple.quarantine /Applications/Deskflow.app || true',
    '',
    'echo "[3/4] 写入系统级配置 /Library/Deskflow/Deskflow.conf..."',
    `CLIENT_NAME="${fixedName}"`,
    'if [ -z "$CLIENT_NAME" ]; then',
    '  CLIENT_NAME="$(scutil --get LocalHostName 2>/dev/null || hostname -s)"',
    'fi',
    'mkdir -p /Library/Deskflow',
    'cat <<EOF | sed "s/__CLIENT_NAME__/$CLIENT_NAME/g" > /Library/Deskflow/Deskflow.conf',
    sampleIni.trimEnd(),
    'EOF',
    'touch /Library/Deskflow/deskflow-core.log && chmod 666 /Library/Deskflow/deskflow-core.log',
    '',
    'echo "[4/4] 注册开机与登录窗口 LaunchAgent..."',
    'PLIST="/Library/LaunchAgents/com.devnotes.deskflow-client.plist"',
    'cat <<\'PLISTEOF\' > "$PLIST"',
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    '  <string>com.devnotes.deskflow-client</string>',
    '  <key>ProgramArguments</key>',
    '  <array>',
    '    <string>/Applications/Deskflow.app/Contents/MacOS/deskflow-core</string>',
    '    <string>client</string>',
    '    <string>--new-instance</string>',
    '    <string>--settings</string>',
    '    <string>/Library/Deskflow/Deskflow.conf</string>',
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
    'PLISTEOF',
    'chmod 644 "$PLIST"',
    'chown root:wheel "$PLIST"',
    '',
    '# 立即在当前登录用户会话拉起',
    'CONSOLE_UID="$(stat -f %u /dev/console || true)"',
    'if [ -n "$CONSOLE_UID" ] && [ "$CONSOLE_UID" -ne 0 ]; then',
    '  launchctl bootout "gui/$CONSOLE_UID" "$PLIST" >/dev/null 2>&1 || true',
    '  launchctl bootstrap "gui/$CONSOLE_UID" "$PLIST" || true',
    'fi',
    '',
    `echo "部署完成！子机屏幕名：$CLIENT_NAME，已连向主机 ${params.serverIp}:${params.deskflowPort}"`,
    'echo "提示：首次使用请在【系统设置 -> 隐私与安全性 -> 辅助功能】中勾选 deskflow-core（或 Deskflow）。"',
    '',
  ].join('\n')
}

/* ---------------- 局域网 HTTP 分发服务 ---------------- */

export async function startDeployServer(): Promise<{ ok: boolean; port: number; error?: string }> {
  if (deployServer) {
    return { ok: true, port: deployPort }
  }

  const server = http.createServer((req, res) => {
    try {
      const parsed = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
      const pathname = parsed.pathname

      // 1. 流式下发已缓存安装包
      if (pathname.startsWith('/pkg/')) {
        const target = pathname.slice('/pkg/'.length) as DeskflowDeployTarget
        if (!DEPLOY_TARGETS[target]) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Unknown target')
          return
        }
        const file = packagePath(target)
        if (!existsSync(file)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end(`Package ${target} is not cached on host yet.`)
          return
        }
        const st = statSync(file)
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(st.size),
          'Content-Disposition': `attachment; filename="${DEPLOY_TARGETS[target].asset}"`,
        })
        createReadStream(file).pipe(res)
        return
      }

      const cfg = configGetter?.()
      const ips = getLocalIpv4List()
      // 优先取客户端请求到达的 Host IP，保证多网卡时脚本里写回的也是子机能连通的那张网卡
      const hostFromHeader = (req.headers.host || '').split(':')[0]
      const serverIp =
        hostFromHeader && hostFromHeader !== 'localhost' && hostFromHeader !== '127.0.0.1'
          ? hostFromHeader
          : ips[0] || '127.0.0.1'
      const clientScreenName = parsed.searchParams.get('name') || undefined

      // 2. Windows PowerShell 一键安装脚本
      if (pathname === '/install.ps1') {
        const targetParam = (parsed.searchParams.get('target') || 'win-x64') as DeskflowDeployTarget
        const target: DeskflowDeployTarget = targetParam === 'win-arm64' ? 'win-arm64' : 'win-x64'
        if (!existsSync(packagePath(target))) {
          const meta = DEPLOY_TARGETS[target]
          const notCachedScript = [
            '$ErrorActionPreference = "Stop"',
            `Write-Error "主机尚未缓存 ${meta.label} 安装包（${meta.asset}），请先在主机 devNotes 的「子机局域网部署」弹窗中点击「主机预下载安装包」。"`,
            'exit 1',
            '',
          ].join('\r\n')
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end(notCachedScript)
          return
        }
        const script = buildWindowsInstallScript({
          serverIp,
          deployPort,
          deskflowPort: cfg?.port || 24800,
          tlsEnabled: Boolean(cfg?.tlsEnabled),
          target,
          clientScreenName,
        })
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(script)
        return
      }

      // 3. macOS Bash 一键安装脚本
      if (pathname === '/install.sh') {
        const targetParam = (parsed.searchParams.get('target') || 'macos-arm64') as DeskflowDeployTarget
        const target: DeskflowDeployTarget = targetParam === 'macos-x86_64' ? 'macos-x86_64' : 'macos-arm64'
        if (!existsSync(packagePath(target))) {
          const meta = DEPLOY_TARGETS[target]
          const notCachedScript = [
            '#!/usr/bin/env bash',
            `echo "主机尚未缓存 ${meta.label} 安装包（${meta.asset}），请先在主机 devNotes 的「子机局域网部署」弹窗中点击「主机预下载安装包」。" >&2`,
            'exit 1',
            '',
          ].join('\n')
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end(notCachedScript)
          return
        }
        const script = buildMacInstallScript({
          serverIp,
          deployPort,
          deskflowPort: cfg?.port || 24800,
          tlsEnabled: Boolean(cfg?.tlsEnabled),
          target,
          clientScreenName,
        })
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(script)
        return
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('devNotes Deskflow LAN Deploy Server')
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(err instanceof Error ? err.message : 'Internal error')
    }
  })

  return new Promise((resolve) => {
    const tryListen = (port: number) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE' && port === DEFAULT_DEPLOY_PORT) {
          tryListen(0)
          return
        }
        lastError = `启动局域网分发服务失败：${err.message}`
        emitDeployState()
        resolve({ ok: false, port: 0, error: lastError })
      })
      server.listen(port, '0.0.0.0', () => {
        const addr = server.address()
        deployPort = typeof addr === 'object' && addr ? addr.port : DEFAULT_DEPLOY_PORT
        deployServer = server
        lastError = ''
        emitDeployState()
        resolve({ ok: true, port: deployPort })
      })
    }
    tryListen(DEFAULT_DEPLOY_PORT)
  })
}

export async function stopDeployServer(): Promise<void> {
  if (!deployServer) return
  const srv = deployServer
  deployServer = null
  await new Promise<void>((resolve) => {
    srv.close(() => resolve())
  })
  emitDeployState()
}
