/**
 * 可下载资源（插件 / 内核）的清单与生命周期。
 *
 * 为什么单独一个模块而不是塞进 proxy：这些资源是「应用跑起来要用的外部二进制」，
 * 与代理功能本身无关 —— 以后加规则集、字体、离线模型都走同一套：登记一个描述符，
 * 界面自动多出一行。代理那边只管用，不该知道「还有哪些东西没下载」。
 *
 * 只依赖 electron/proxy/core.ts 的既有导出，不改它：下载与校验的逻辑仍然只有一份，
 * 这里做的是把「能不能用 / 在哪 / 多大 / 进度」翻译成渲染层能直接画的形状。
 */
import { existsSync, rmSync, statSync } from 'fs'
import {
  CORE_VERSION,
  coreBinary,
  coreDir,
  ensureCore,
  isCoreReady,
  isProxyRunning,
  subscribeLog,
} from './proxy/core'

/** 渲染层看到的资源状态；downloading / error 只在本次运行的内存里出现 */
export type ResourceState = 'ready' | 'missing' | 'downloading' | 'error'

export interface ResourceProgress {
  id: string
  /** 0-100；拿不到百分比时留空，界面按不确定进度画 */
  percent?: number
  message?: string
}

export interface ResourceStatus {
  id: string
  name: string
  description: string
  /** 期望版本（与本地不一致时 core 会在下次使用时重下） */
  version: string
  state: ResourceState
  /** 落盘路径；未下载时也给出，让用户知道会装到哪 */
  path: string
  /** 已下载时的字节数 */
  sizeBytes?: number
  error?: string
  /** 资源正被占用、此刻不能重新下载的原因；为空表示可以随时重下 */
  redownloadBlocked?: string
}

/**
 * 一个可下载资源的描述符。
 *
 * 新增插件只需要往 RESOURCES 里加一项：实现 path / isReady / ensure 三个函数，
 * 界面与 IPC 都不用动。进度走 onProgress 回调，下载器自己决定能报多细。
 */
export interface ResourceDescriptor {
  id: string
  name: string
  description: string
  version: () => string
  path: () => string
  /** 不触发下载的「现在能不能直接用」判断 */
  isReady: () => boolean
  /** 真正的下载 / 安装，返回最终路径 */
  ensure: (onProgress: (progress: Omit<ResourceProgress, 'id'>) => void) => Promise<string>
  /** 现在为什么不能重新下载（资源正在被使用）；null 表示可以随时重下。只判断，不动文件 */
  redownloadBlocked: () => string | null
  /**
   * 重新下载前的清理。返回非空字符串表示清理失败，调用方据此中止并把原因给用户
   * —— 绝不能为了重下把正在跑的东西换掉。
   */
  prepareRedownload: () => string | null
}

/** 代理核心在跑时重下会替换掉正在被系统代理指向的可执行文件，必须先让用户停掉 */
const CORE_IN_USE = '代理核心正在运行，请先停止代理再重新下载'

const singBox: ResourceDescriptor = {
  id: 'sing-box',
  name: 'sing-box 代理内核',
  description:
    '代理功能使用的本地内核。发行版不内置，首次开启代理时下载一次，之后常驻本机缓存。',
  version: () => CORE_VERSION,
  path: () => coreBinary(),
  isReady: () => isCoreReady(),
  ensure: async (onProgress) => {
    /*
     * core.ts 只把下载进度写进它自己的日志环（每 20% 一条），没有回调。
     * 订阅日志比复制一份下载器可靠得多：镜像回退、校验、解压这些阶段都在
     * core.ts 里，这里只负责把「内核下载 60%」翻译成百分比。
     *
     * 只认百分比数字、不认具体文案：core.ts 的日志措辞随时会变，
     * 绑死字符串等于给自己埋一个下次升级才炸的雷。
     */
    const unsubscribe = subscribeLog((entry) => {
      const match = /(\d{1,3})\s*%/.exec(entry.message)
      if (!match) return
      onProgress({
        percent: Math.min(100, Math.max(0, Number(match[1]))),
        message: entry.message,
      })
    })
    try {
      const binary = await ensureCore()
      onProgress({ percent: 100, message: '下载完成' })
      return binary
    } finally {
      unsubscribe()
    }
  },
  redownloadBlocked: () => (isProxyRunning() ? CORE_IN_USE : null),
  prepareRedownload: () => {
    if (isProxyRunning()) return CORE_IN_USE
    try {
      rmSync(coreBinary(), { force: true })
    } catch {
      return '本机内核文件无法删除（可能被占用或权限不足）'
    }
    /*
     * 只删二进制、不动版本戳：core.ts 的 ensureCore 先看「文件在不在」，文件没了
     * 就一定会重新下载并重写戳。这里刻意不去拼 core.ts 私有的 .core-version 路径 ——
     * 复制一个内部常量，等于把两个模块绑死在一个没人保证同步的字符串上。
     */
    return null
  },
}

const RESOURCES: ResourceDescriptor[] = [singBox]

/** 运行期状态：只有「正在下」和「上次失败」需要记住，进程重启自然清零 */
const running = new Map<string, Omit<ResourceProgress, 'id'>>()
const failures = new Map<string, string>()

function findResource(id: string): ResourceDescriptor | undefined {
  return RESOURCES.find((item) => item.id === id)
}

function sizeOf(file: string): number | undefined {
  try {
    return existsSync(file) ? statSync(file).size : undefined
  } catch {
    return undefined
  }
}

export function listResources(): ResourceStatus[] {
  return RESOURCES.map((resource) => {
    const path = resource.path()
    const progress = running.get(resource.id)
    const failure = failures.get(resource.id)
    const ready = resource.isReady()
    const blocked = ready ? resource.redownloadBlocked() : null
    const sizeBytes = sizeOf(path)
    return {
      id: resource.id,
      name: resource.name,
      description: resource.description,
      version: resource.version(),
      state: progress ? 'downloading' : failure ? 'error' : ready ? 'ready' : 'missing',
      path,
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(failure ? { error: failure } : {}),
      ...(blocked ? { redownloadBlocked: blocked } : {}),
    }
  })
}

/**
 * 下载（或重新下载）一个资源。
 *
 * force=true 时先清掉本机副本再下；清不掉（资源在用 / 无权限）就拒绝并说明原因，
 * 绝不半途动文件。
 */
export async function downloadResource(
  id: string,
  force: boolean,
  onProgress: (progress: ResourceProgress) => void,
): Promise<{ ok: boolean; error?: string }> {
  const resource = findResource(id)
  if (!resource) return { ok: false, error: `未知资源：${id}` }
  if (running.has(id)) return { ok: false, error: '该资源正在下载中' }

  if (force) {
    const blocked = resource.prepareRedownload()
    if (blocked) return { ok: false, error: blocked }
  }

  failures.delete(id)
  running.set(id, {})
  const emit = (progress: Omit<ResourceProgress, 'id'>) => {
    running.set(id, progress)
    onProgress({ id, ...progress })
  }
  try {
    emit({ message: '正在准备下载…' })
    await resource.ensure(emit)
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    failures.set(id, message)
    return { ok: false, error: message }
  } finally {
    running.delete(id)
  }
}
