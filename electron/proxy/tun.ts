/*
 * TUN 增强模式：虚拟网卡生命周期 + 跨平台提权。
 *
 * 为什么需要提权：sing-box 建 utun（macOS）/ wintun（Windows）并改路由表，
 * 非 root 进程做不了。这里不装常驻 privileged helper / 系统服务（体积、签名、
 * 卸载残留都是坑），只做最朴素的方案：
 *
 * - macOS：首次开启 TUN 时弹一次 osascript 管理员授权，把 sing-box 副本
 *   chown root:wheel + chmod u+s,g+x（setuid）。之后内核仍由当前用户直接 exec，
 *   但内核进程会以 root 身份运行 —— 不再反复输密码，也不用服务。
 *   代价是必须清掉 quarantine 扩展属性，否则 Gatekeeper 会拒绝执行 setuid 二进制。
 * - Windows：没有 setuid，TUN 进程必须带管理员 token 拉起。本模块只做「检查 + 引导」，
 *   不实现服务；应用以管理员身份重启后，内核自然就能建 TUN。
 *
 * 两条硬规矩：
 * 1. 提权脚本里的路径一律 shellQuote 转义，用户目录里有空格 / 引号 / $ 也不会跑偏。
 * 2. 「绝不把用户断网」：授权被拒 / 取消 / 内核加载失败一律抛中文错误，
 *    只有整套流程成功后才把 enabled=true 落盘；失败会回滚成 false。
 *
 * 本文件不 import core.ts / index.ts，只依赖 store 与 Node 运行时，避免环形依赖；
 * 「改完配置要重载内核」由调用方通过 registerTunCoreHooks 注入。所有临时状态（内核
 * 路径、重载钩子）放进 createTunManager 的闭包里，不在模块作用域留可变全局，
 * 这样单测里可以并存多个实例。
 */
import { execFileSync } from 'child_process'
import { existsSync, readdirSync, statSync } from 'fs'
import os from 'os'
import path from 'path'
import type Store from 'electron-store'
import { activeProfile, updateProfile } from './store'

/* ---------------- 对外类型 ---------------- */

export interface TunStatus {
  supported: boolean
  /** 内核能否以特权身份创建 TUN：macOS 看 setuid 位，Windows 看管理员 token + wintun.dll */
  privileged: boolean
  /** Profile 里持久化的开关。不代表内核真的起来了，运行时以 ProxyRuntimeState.tunActive 为准 */
  enabled: boolean
}

export interface TunCoreHooks {
  /** 让内核按最新 Profile 重新生成配置；代理未运行时调用方可以做成 no-op */
  reloadCore(): Promise<void> | void
}

export interface TunManager {
  isTunSupported(): boolean
  isTunPrivileged(binaryPath: string): boolean
  ensureTunPrivilege(binaryPath: string): Promise<void>
  /** 退出 / 关闭 TUN 后尽力收回 userData 里被 root 写过属主的文件 */
  cleanupRoutes(binaryPath: string): void
  /** getTunStatus(内核路径)；不传时 macOS 的 privileged 只能给 false（平台级判断不了 setuid） */
  getTunStatus(binaryPath?: string): TunStatus
  /** 开关 TUN：先拿特权 → 落盘 → 重载内核；任一步失败都回滚并抛中文错误 */
  setTunEnabled(enabled: boolean, binaryPath: string): Promise<void>
  registerTunCoreHooks(hooks: TunCoreHooks): void
}

/* ---------------- 平台与权限检查 ---------------- */

const S_ISUID = 0o4000

/** macOS / Windows 有成熟的 TUN 实现；Linux 暂不支持（没有对应的提权策略） */
export function isTunSupportedPlatform(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32'
}

/** Windows 上 wintun.dll 必须和 sing-box.exe 同目录，缺了 TUN 根本起不来 */
function hasWintun(nextToBinary?: string): boolean {
  if (nextToBinary) return existsSync(path.join(path.dirname(nextToBinary), 'wintun.dll'))
  // 拿不到核心路径时看打包后的固定位置 Resources/proxy-core
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  return resources ? existsSync(path.join(resources, 'proxy-core', 'wintun.dll')) : false
}

/**
 * Windows：当前进程是否带管理员 token。
 * `net session` 是最轻的探测（管理员下成功、普通用户下 ACCESS_DENIED），比 powershell 快得多。
 */
function isWindowsElevated(): boolean {
  try {
    execFileSync('net', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 3000 })
    return true
  } catch {
    return false
  }
}

export function isTunPrivileged(binaryPath: string): boolean {
  try {
    if (process.platform === 'win32') return isWindowsElevated() && hasWintun(binaryPath)
    if (process.platform !== 'darwin') return false
    // statSync 跟随符号链接，拿到的是真实文件的属主与权限位
    const st = statSync(binaryPath)
    return st.uid === 0 && (st.mode & S_ISUID) !== 0
  } catch {
    return false
  }
}

/* ---------------- 运行时切换指引（给托盘 / 渲染层用） ---------------- */

/**
 * 进程级检查，不碰文件系统、不弹系统框。
 * 用于「代理运行中」切换 TUN 前先分类：true 可以在运行中原地热重载；false 则应先停下代理，
 * 落盘 → 以 root 重新拉起。原因：macOS 下 TUN 内核以 root 运行，root 写的 active-config.json
 * 普通用户改不了，原地热重载会写盘失败 —— 停下再启动最稳。
 */
export function isTunFieldActive(): boolean {
  // macOS 的 inbounds[].type === 'tun' 会以 root 拉起内核；Windows 则要求整个进程是管理员
  return process.platform === 'win32' ? isWindowsElevated() : process.getuid?.() === 0
}

/* ---------------- 提权 ---------------- */

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * 执行一条管理员 shell 命令。
 *
 * AppleScript 字符串里再嵌一层 shell 字符串，要两层转义：命令本身的 " 和 \ 先转义给
 * AppleScript，路径则已在拼命令时用 POSIX 单引号包好。用户点「取消」时 osascript
 * 退出码非 0（stderr 带 -128 / User canceled），统一翻成中文错误。
 */
function runAdminShell(cmd: string): void {
  const escaped = cmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  try {
    execFileSync('osascript', ['-e', `do shell script "${escaped}" with administrator privileges`], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    })
  } catch (err) {
    const stderr = String((err as { stderr?: Buffer | string }).stderr ?? '')
    if (/canceled|cancelled|-128/i.test(stderr)) {
      throw new Error('已取消管理员授权，TUN 增强模式未开启')
    }
    throw new Error(`获取 TUN 权限失败：${stderr.trim() || (err instanceof Error ? err.message : String(err))}`)
  }
}

/** 内核所在目录是否可写：chown/chmod 本身要 root 授权，但只读卷（直接从 DMG 运行）连授权都白搭 */
function canPrepareSetuid(binaryPath: string): boolean {
  try {
    const dir = path.dirname(binaryPath)
    statSync(dir)
    execFileSync('/bin/test', ['-w', dir], { stdio: 'ignore', timeout: 1000 })
    return true
  } catch {
    return false
  }
}

/**
 * 首次开启 TUN 时确保内核能建 utun / wintun。已是特权则直接返回，否则走平台各自的提权流程。
 * 抛出的错误都是给界面直接展示的中文；调用方必须捕获后不落盘 enabled=true。
 */
export async function ensureTunPrivilege(binaryPath: string): Promise<void> {
  if (!isTunSupportedPlatform()) {
    throw new Error('当前系统暂不支持 TUN 增强模式')
  }
  if (!existsSync(binaryPath)) {
    throw new Error('找不到内核程序，请先启动一次代理或重新安装应用')
  }

  if (process.platform === 'win32') {
    if (!hasWintun(binaryPath)) {
      throw new Error('缺少 wintun.dll，请重新安装应用后再开启 TUN 增强模式')
    }
    if (!isWindowsElevated()) {
      // 不实现服务：一句话说清楚该怎么办，比默默失败好
      throw new Error(
        'TUN 增强模式需要管理员权限：请关闭 devNotes 后右键「以管理员身份运行」重新启动，再开启 TUN',
      )
    }
    return
  }

  if (isTunPrivileged(binaryPath)) return

  /*
   * setuid 方案只在「内核落在一个用户可写的位置」时成立。打包后的 resources/proxy-core
   * 在 app bundle 里、属主是安装用户，没问题；但开发态从 Resources/app.asar 旁边读二进制
   * 时路径可能只读，chown 拿不到执行。这时不硬闯，给出明确引导。
   */
  if (!canPrepareSetuid(binaryPath)) {
    throw new Error('当前安装位置不允许设置 TUN 权限，请把 devNotes 安装到「应用程序」目录后再开启 TUN 增强模式')
  }

  /*
   * 顺序必须是 xattr → chown → chmod：
   * - chown 会清掉 setuid 位，所以 chmod 必须放最后；
   * - 带 quarantine 的 setuid 程序会被 Gatekeeper 拒绝执行，xattr 放最前顺手清掉。
   * 属主本来就对时 chown/chmod 也是幂等的，不额外区分。
   */
  const cmd = [
    `xattr -c ${shellQuote(binaryPath)} 2>/dev/null || true`,
    `chown root:wheel ${shellQuote(binaryPath)}`,
    `chmod u+s,g+x ${shellQuote(binaryPath)}`,
  ].join(' && ')
  runAdminShell(cmd)

  if (!isTunPrivileged(binaryPath)) {
    // 极少见：企业 MDM / noexec 卷等策略禁止 setuid，授权成功了也起不来
    throw new Error('已授权但 TUN 提权未生效（可能被系统安全策略阻止），TUN 增强模式未开启')
  }
}

/**
 * 关闭 TUN 时收回 setuid 与 root 属主的缓存/配置文件。
 *
 * 不做这一步的后果（实测）：二进制一旦带上 setuid，即使用户之后再不用 TUN，每次启动
 * 内核也以 root 运行；root 写出的 cache.db 属主是 root，普通用户进程下次写不进去，
 * 缓存相当于失效，开代理会退化成现下规则集的冷启动（4~6s，正常热启动只要 0.02s）。
 *
 * macOS 15+（实测 27.2）对 setuid 文件有额外保护：连 root 都无法 `chmod u-s` 或
 * `chown`（Operation not permitted），所以「原地去掉 setuid」走不通。这里改为
 * 「删掉这份 setuid 二进制」——mv/rm 只改目录项、不需要文件权限，实测可行。删掉后
 * 下次开代理时 ensureCore 会重新下载一份普通权限的内核（不带 setuid，仍以当前用户运行），
 * 缓存也就回到「当前用户可写」的正常状态。
 *
 * 收回需要 root，复用开 TUN 时已经建立过的一次性授权逻辑（runAdminShell，弹一次授权框）。
 * 失败不抛：关闭 TUN 这个动作本身不能因为收权限失败而失败，缓存自愈仍兜底。
 */
function revokePrivilege(binaryPath: string): void {
  if (process.platform !== 'darwin') return
  if (!isTunPrivileged(binaryPath)) return // 本来就没提权，无需收
  const uid = process.getuid?.()
  if (uid === undefined || uid === 0) return

  const dir = path.dirname(binaryPath)
  /*
   * 优先原地清 setuid（旧系统可行，代价小、不用重新下载内核）；清不掉（新系统 SIP 保护）
   * 就删掉二进制，让下次启动重新下载普通副本。
   */
  const command = [
    `if chmod u-s ${shellQuote(binaryPath)} 2>/dev/null; then`,
    `  chown ${uid} ${shellQuote(binaryPath)} 2>/dev/null || true;`,
    `else`,
    `  rm -f ${shellQuote(binaryPath)}`,
    `fi`,
  ].join(' ')
  try {
    runAdminShell(command)
  } catch {
    // 用户取消授权 / 系统拒绝：保留 setuid，缓存自愈会在下次启动兜底
  }
}

/* ---------------- 清理 ---------------- */

/**
 * 退出 / 关闭 TUN 后的清理。
 *
 * 路由表由 sing-box 的 auto_route 在进程退出时自动还原（core.ts 保证进程被杀），这里
 * 不做 `route delete`：手动删路由反而可能误删用户自己的规则。真正会咬人的是内核所在
 * 目录 —— 以 root 写过 active-config.json / 日志之后，普通用户下次就写不进去了。
 * 只在当前有权限时把 root 属主的文件收回自己；失败静默（退出流程绝不能因清理卡住），
 * 下次 ensureTunPrivilege 的 chown 会顺带修好。
 */
export function cleanupRoutes(binaryPath: string): void {
  if (process.platform !== 'darwin') return
  const uid = process.getuid?.()
  if (uid === undefined || uid === 0) return

  const dir = path.dirname(binaryPath)
  if (!existsSync(dir)) return
  try {
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name)
      try {
        const st = statSync(file)
        if (st.uid !== 0) continue
        // 有权限时就是 no-op；没权限抛 EPERM 被内层 catch 吞掉
        execFileSync('/bin/chmod', ['u-s', file], { stdio: 'ignore', timeout: 2000 })
        execFileSync('/usr/sbin/chown', [String(uid), file], { stdio: 'ignore', timeout: 2000 })
      } catch {
        /* 单个文件失败不影响其他文件 */
      }
    }
  } catch {
    /* 目录不可读时交给下次提权流程修复 */
  }
}

/* ---------------- 管理器 ---------------- */

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 目录级工厂：把 store 与重载钩子绑在一起，对外只暴露开关。
 * index.ts 创建一次，IPC / 托盘共用同一个实例（开关串行执行，避免并发重载）。
 */
export function createTunManager(store: Store): TunManager {
  let hooks: TunCoreHooks | null = null
  // 串行化：托盘连点或渲染层 + 托盘同时切换时，两次 reload 不能交错
  let queue: Promise<void> = Promise.resolve()

  const getTunStatus = (binaryPath?: string): TunStatus => {
    const profile = activeProfile(store)
    const supported = isTunSupportedPlatform()
    let privileged = false
    if (supported) {
      privileged = binaryPath
        ? isTunPrivileged(binaryPath)
        : process.platform === 'win32'
          ? isWindowsElevated() && hasWintun()
          : false
    }
    return { supported, privileged, enabled: Boolean(profile?.tun?.enabled) }
  }

  const apply = async (enabled: boolean, binaryPath: string): Promise<void> => {
    const profile = activeProfile(store)
    if (!profile) throw new Error('还没有代理配置，请先在代理页创建配置')
    if (Boolean(profile.tun.enabled) === enabled) return

    // 关闭永远放行：即便内核当前没起，也要把开关落盘，界面和配置保持一致
    if (!enabled) {
      updateProfile(store, profile.id, { tun: { ...profile.tun, enabled: false } })
      /*
       * 顺序很关键：先收回 setuid，再 reloadCore。
       * 若先重载，新内核仍是 setuid → 还是以 root 启动、cache.db 又被写成 root 属主，
       * 这次修缓存就等于白做。收回 setuid 需要一次 root 授权，失败也没关系——下面
       * reloadCore 仍能起来（只是这次还是 root），下次启动由 repairCacheFileOwnership 兜底。
       */
      revokePrivilege(binaryPath)
      try {
        await hooks?.reloadCore()
      } catch (err) {
        // 还原失败时把开关退回，避免「界面关了、内核还开着 TUN」
        updateProfile(store, profile.id, { tun: { ...profile.tun, enabled: true } })
        throw new Error(`关闭 TUN 失败：${describeError(err)}`)
      }
      return
    }

    if (!isTunSupportedPlatform()) throw new Error('当前系统暂不支持 TUN 增强模式')

    // 第一步：先拿特权。被拒 / 取消直接抛，此时 Profile 还没动过
    await ensureTunPrivilege(binaryPath)

    /*
     * 第二步：落盘 enabled=true（configBuilder 据此生成 TUN inbound）并重载内核。
     * 失败就回滚成 false 再重载一次 —— 绝不留下「界面写着开着、内核却起不来」的半开状态。
     */
    updateProfile(store, profile.id, { tun: { ...profile.tun, enabled: true } })
    try {
      await hooks?.reloadCore()
    } catch (err) {
      updateProfile(store, profile.id, { tun: { ...profile.tun, enabled: false } })
      try {
        await hooks?.reloadCore()
      } catch {
        /* 回滚重载失败时保留原始错误，下一次操作会再试 */
      }
      throw new Error(`开启 TUN 失败：${describeError(err)}`)
    }
  }

  return {
    isTunSupported: isTunSupportedPlatform,
    isTunPrivileged,
    ensureTunPrivilege,
    cleanupRoutes,
    getTunStatus,

    setTunEnabled(enabled: boolean, binaryPath: string): Promise<void> {
      const run = queue.then(() => apply(enabled, binaryPath))
      // 队列自身吞掉错误防 unhandled rejection；调用方拿到的仍是同一个 Promise
      queue = run.catch(() => undefined)
      return run
    },

    registerTunCoreHooks(next: TunCoreHooks) {
      hooks = next
    },
  }
}
