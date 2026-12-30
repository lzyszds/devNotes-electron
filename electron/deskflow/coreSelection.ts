import { accessSync, constants, statSync } from 'node:fs'
import path from 'node:path'

export function deskflowAssetName(version: string, platform = process.platform, arch = process.arch): string | null {
  if (arch !== 'arm64' && arch !== 'x64') return null
  if (platform === 'darwin') return `deskflow-${version}-macos-${arch === 'arm64' ? 'arm64' : 'x86_64'}.dmg`
  if (platform === 'win32') return `deskflow-${version}-win-${arch}-portable.zip`
  return null
}

export function resolveSelectedBinary(selected: string, platform = process.platform): string {
  const mac = platform === 'darwin'
  if (mac && /^\/Volumes\/Deskflow[^/]*\/[^/]+\.app(?:\/|$)/i.test(selected)) {
    throw new Error('请先把 Deskflow.app 拖到「应用程序」，再选择安装后的应用，避免推出镜像后路径失效。')
  }
  if (/\.dmg$/i.test(selected)) throw new Error('请先打开 DMG，将 Deskflow.app 拖到「应用程序」，再选择该应用。')
  if (/\.zip$/i.test(selected)) throw new Error('请先完整解压 ZIP，再选择 deskflow-core.exe。')
  const binary = mac && /\.app$/i.test(selected) ? path.join(selected, 'Contents', 'MacOS', 'deskflow-core') : selected
  const expected = platform === 'win32' ? 'deskflow-core.exe' : 'deskflow-core'
  if (path.basename(binary).toLowerCase() !== expected) {
    throw new Error(mac ? '请选择 Deskflow.app 或 deskflow-core。' : `请选择 ${expected}。`)
  }
  if (!statSync(binary, { throwIfNoEntry: false })?.isFile()) throw new Error(`未找到 ${expected}，请检查安装目录。`)
  try {
    accessSync(binary, constants.X_OK)
  } catch {
    throw new Error(`${expected} 没有执行权限，请检查文件权限。`)
  }
  return binary
}
