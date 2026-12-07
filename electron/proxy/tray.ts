/*
 * 代理托盘菜单项：纯构建函数，不自己建 Tray、不碰 store。
 *
 * 为什么拆出来：main.ts 的 buildTrayMenuTemplate 已经很挤（内存 / 行情 / 账户 / 草稿纸），
 * 再塞十几行代理菜单会让它难以维护，也难单测。这里只负责「读状态 → 生成菜单项」，
 * 所有读写能力（起停、切模式、切节点、复制命令）都通过 deps 注入：
 * - 文件本身可被单测直接调用，传入假 deps 即可断言菜单结构；
 * - 与 main.ts 只做「展开数组」的弱耦合，不会因为菜单里某个动作反过来 import main.ts
 *   形成环形依赖。
 *
 * 侧效应只允许发生在 click 回调里 —— 构建菜单本身不触发任何 IPC / 网络 / 落盘。
 * 唯一在构建期调用的外部函数是 clipboard.writeText（复制终端命令），包在 try 里，
 * 失败时主进程日志会记一笔，菜单不会因此报错。
 */
import { clipboard } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import type {
  PolicyGroup,
  ProxyConfigSummary,
  ProxyProfile,
  ProxyRouteMode,
  ProxyRuntimeState,
} from './types'

/* ---------------- 依赖契约 ---------------- */

export interface ProxyTrayDeps {
  /** 内核运行时状态（主进程内存里的最新值，首次调用前应为「未运行」的默认值） */
  getRuntimeState(): ProxyRuntimeState
  /** 配置汇总（Profile / 节点），策略组子菜单据此展开 */
  getConfigSummary(): ProxyConfigSummary
  start(): Promise<unknown> | unknown
  stop(): Promise<unknown> | unknown
  setRouteMode(mode: ProxyRouteMode): Promise<unknown> | unknown
  setTunEnabled(enabled: boolean): Promise<unknown> | unknown
  setMitmEnabled(enabled: boolean): Promise<unknown> | unknown
  /** 在策略组 groupTag 下选中具体节点（sing-box 出站 tag） */
  selectNode(groupTag: string, nodeTag: string): Promise<unknown> | unknown
  /**
   * 复制终端代理命令。返回 false 表示不做内置复制（如 Windows 上需要别的格式），
   * 由 deps 自己处理；返回字符串或 undefined 时用内置格式化。
   */
  copyTerminalCommand(port: number): boolean | void
  /** 打开代理工作台整页（订阅、规则、抓包、DNS 等复杂配置都在那里） */
  openWorkbench(): void
}

export interface BuildProxyTrayOptions {
  deps: ProxyTrayDeps
  /** 复制成功后的回调：主进程可借此刷新托盘标题 / 菜单（可选） */
  onMenuDirty?: () => void
  /** 是否在标题里附带实时上下行速度；需要在 deps 外额外喂一份速率 */
  speed?: { up: number; down: number } | null
}

/* ---------------- 小工具 ---------------- */

const MODE_LABEL: Record<ProxyRouteMode, string> = {
  rule: '规则模式',
  global: '全局模式',
  direct: '直连模式',
}

/** 掉 Promise 的地方统一吞掉：菜单点击不能被未处理的 rejection 打断，失败会经状态推送到界面 */
function fire(result: Promise<unknown> | unknown): void {
  if (result && typeof (result as Promise<unknown>).then === 'function') {
    ;(result as Promise<unknown>).catch(() => undefined)
  }
}

function bytesToSpeed(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0'
  const units = ['B', 'K', 'M', 'G']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  // macOS 菜单栏宽度有限：整数 + 单位足够，小数只在 K 以下保留一位
  return `${i === 0 ? Math.round(value) : value >= 100 ? Math.round(value) : value.toFixed(1)}${units[i]}`
}

/** 摘掉策略组 tag 里已有的 emoji（store 的 icon 字段单独给），避免菜单里出现「🚀 🚀 节点选择」 */
function groupDisplayName(group: PolicyGroup): string {
  const name = group.tag.replace(/^[\p{Extended_Pictographic}️\s]+/u, '') || group.tag
  return group.icon && !group.tag.startsWith(group.icon) ? `${group.icon} ${name}` : name
}

/**
 * 组员 → 菜单项。
 * members 里混着三种东西：节点 id、其他策略组 tag、内置 DIRECT / REJECT。
 * 按顺序标注「子策略 / 直连 / 拒绝」。节点名用节点自己的 name（可能重名，但菜单只读）；
 * 每个选项的 value 是 sing-box outbound tag —— selector 节点用 nodeTag，子策略用组 tag。
 */
function memberItems(
  group: PolicyGroup,
  profile: ProxyProfile,
  summary: ProxyConfigSummary,
  selected: string | undefined,
  select: (groupTag: string, tag: string) => void,
): MenuItemConstructorOptions[] {
  const nodeById = new Map(summary.nodes.map((node) => [node.id, node]))
  const groupTags = new Set(profile.policyGroups.map((item) => item.tag))
  const seen = new Set<string>()
  const items: MenuItemConstructorOptions[] = []

  for (const member of group.members) {
    if (seen.has(member)) continue
    seen.add(member)

    if (member === 'DIRECT' || member === 'REJECT') {
      const tag = member
      items.push({
        label: member === 'DIRECT' ? '直连 (DIRECT)' : '拒绝 (REJECT)',
        type: 'radio',
        checked: selected === tag,
        click: () => select(group.tag, tag),
      })
      continue
    }
    if (member !== group.tag && groupTags.has(member)) {
      // 指向另一个策略组的「接力」，菜单里标一下，避免和节点混看
      items.push({
        label: `↳ ${member}`,
        type: 'radio',
        checked: selected === member,
        click: () => select(group.tag, member),
      })
      continue
    }
    const node = nodeById.get(member) ?? nodeById.get(member.replace(/^node-/, ''))
    if (!node) continue // 成员引用了已删除节点：菜单里直接跳过，不显示死项
    items.push({
      label: node.name,
      type: 'radio',
      checked: selected === `node-${node.id}` || selected === node.id || selected === node.name,
      click: () => select(group.tag, `node-${node.id}`),
    })
  }
  return items
}

/* ---------------- 主构建函数 ---------------- */

/**
 * 生成代理相关托盘菜单项，由 main.ts 在 buildTrayMenuTemplate 里原位展开（...buildProxyTrayItems(...)）。
 *
 * 菜单结构：
 *   [标题行] 状态 / 速率（disabled，只读）
 *   开启/关闭代理               ← running 时 label 为「关闭代理」
 *   出站模式 ▸ 规则 / 全局 / 直连（radio）
 *   ——
 *   系统代理（checkbox，disabled 提示「由应用内控制」；实际状态来自 runtime.systemProxy）
 *   TUN 增强模式（checkbox）
 *   MITM 抓包（checkbox）
 *   复制终端代理命令
 *   ——
 *   策略组 ▸ 🚀 节点选择 ▸ 节点 radio …
 */
export function buildProxyTrayItems(options: BuildProxyTrayOptions): MenuItemConstructorOptions[] {
  const { deps, speed } = options
  const state = deps.getRuntimeState()
  const summary = deps.getConfigSummary()
  const profile = summary.profiles.find((item) => item.id === summary.activeProfileId) ?? summary.profiles[0]

  /* 1. 标题行：一眼看出「开没开 / 什么模式 / TUN」 */
  const headerParts: string[] = [
    state.running ? `代理：运行中 · ${MODE_LABEL[state.routeMode]}` : '代理：已停止',
  ]
  if (state.tunActive) headerParts.push('TUN 已开启')
  else if (profile?.tun.enabled) headerParts.push('TUN 待生效')
  if (state.systemProxy) headerParts.push('系统代理')
  const header = headerParts.join(' · ')

  // 标题行本身可点：点到就是打开工作台，一眼看状态、顺手进详情
  const items: MenuItemConstructorOptions[] = [{ label: header, click: () => deps.openWorkbench() }]

  // 状态行下方挂一行网速（菜单栏标题模式用不上时由主进程决定是否传 speed）
  if (speed && state.running) {
    items.push({ label: `↑ ${bytesToSpeed(speed.up)}/s  ↓ ${bytesToSpeed(speed.down)}/s`, enabled: false })
  }

  if (state.busy) {
    items.push({ label: `处理中：${state.busyText || '请稍候…'}`, enabled: false })
  } else if (state.error) {
    // 错误只在菜单顶部露一行，完整日志交给代理工作台
    items.push({ label: `⚠️ ${state.error.slice(0, 80)}`, enabled: false })
  }

  /* 2. 一键开关：busy 时禁用防连点（内核重启期间再点会叠加操作） */
  items.push({
    label: state.running ? '关闭代理' : '开启代理',
    enabled: !state.busy && (state.running || state.coreReady),
    click: () => fire(state.running ? deps.stop() : deps.start()),
  })

  /* 3. 出站模式 */
  const makeMode = (mode: ProxyRouteMode): MenuItemConstructorOptions => ({
    label: MODE_LABEL[mode],
    type: 'radio',
    checked: state.routeMode === mode,
    click: () => fire(deps.setRouteMode(mode)),
  })
  items.push({ label: '出站模式', submenu: [makeMode('rule'), makeMode('global'), makeMode('direct')] })

  items.push({ type: 'separator' })

  /* 4. 接管方式开关 */
  items.push({
    label: '系统代理',
    type: 'checkbox',
    // 系统代理的开关在代理页里还有 MITM / Bypass 等参数，托盘里只跟随不直接改
    checked: state.systemProxy,
    enabled: false,
  })
  items.push({
    label: 'TUN 增强模式',
    type: 'checkbox',
    checked: Boolean(state.tunActive || profile?.tun.enabled),
    enabled: !state.busy && (state.running || state.coreReady),
    click: () => {
      // 以配置里的开关为准取反：tunActive 是内核回显，可能因为启动失败滞后
      const next = !(profile?.tun.enabled ?? state.tunActive)
      fire(deps.setTunEnabled(next))
    },
  })
  items.push({
    label: 'MITM 抓包',
    type: 'checkbox',
    checked: Boolean(state.mitmActive || profile?.mitm.enabled),
    enabled: !state.busy,
    click: () => {
      const next = !(profile?.mitm.enabled ?? state.mitmActive)
      fire(deps.setMitmEnabled(next))
    },
  })

  /* 5. 复制终端代理命令：端口取 localPort（与 mixed 入站一致） */
  items.push({
    label: '复制终端代理命令',
    enabled: state.running,
    click: () => {
      const handled = deps.copyTerminalCommand(state.localPort)
      if (handled === false) return
      try {
        clipboard.writeText(terminalCommand(state.localPort))
        options.onMenuDirty?.()
      } catch {
        /* 剪贴板被占用时静默，下一次点击会再试 */
      }
    },
  })

  /*
   * 6. 策略组快捷切换：只列 selector（urltest / fallback 是自动的，托盘里不给手选）。
   * 内核没跑时 Clash API 连不上，切换必然失败 —— 直接把整组禁用并提示，
   * 而不是让用户点下去再弹一个 "Clash API 不可用" 的报错。
   */
  const selectors = (profile?.policyGroups ?? []).filter((group) => group.type === 'selector')
  if (selectors.length > 0) {
    items.push({ type: 'separator' })
    const canSwitch = state.running && !state.busy
    const groupItems = selectors.map((group) => {
      const members = memberItems(group, profile!, summary, group.selected, (groupTag, tag) => {
        if (!canSwitch) return
        fire(deps.selectNode(groupTag, tag))
      })
      const submenu = members.length > 0
        ? members.map((m) => ({ ...m, enabled: canSwitch && m.enabled !== false }))
        : [{ label: '（暂无可用节点）', enabled: false }]
      return {
        label: groupDisplayName(group),
        submenu,
      } satisfies MenuItemConstructorOptions
    })
    items.push({
      label: canSwitch ? '策略组' : '策略组（代理未运行）',
      submenu: groupItems,
    })
  }

  /* 7. 打开工作台：订阅 / 规则 / DNS / 抓包 / 日志这些复杂配置不在托盘里铺 */
  items.push({ type: 'separator' }, {
    label: '打开代理工作台…',
    click: () => deps.openWorkbench(),
  })

  return items
}

/**
 * 终端代理命令文本。macOS / Linux 用 export，Windows 用 `set`（cmd / PowerShell 都认）。
 * 端口来自 mixed 入站，HTTP 与 SOCKS5 同端口，所以三组环境变量可以同时配。
 */
export function terminalCommand(port: number): string {
  if (process.platform === 'win32') {
    // cmd 与 PowerShell 通用的写法：current session 生效，不污染系统环境变量
    return [
      `set https_proxy=http://127.0.0.1:${port}`,
      `set http_proxy=http://127.0.0.1:${port}`,
      `set all_proxy=socks5://127.0.0.1:${port}`,
    ].join(' & ')
  }
  return `export https_proxy=http://127.0.0.1:${port} http_proxy=http://127.0.0.1:${port} all_proxy=socks5://127.0.0.1:${port}`
}
