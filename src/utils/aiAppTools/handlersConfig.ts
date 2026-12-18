/*
 * 配置类应用工具：让智聊直接读写应用本地配置（代理 / AI 渠道 / 界面偏好）。
 *
 * 为什么单独成文件：配置读写牵扯多个子系统（electron-store、代理 IPC、uiPrefs），
 * 混进 handlers.ts 会把那份「查数工具」搅成泥。这里只做「调用现成入口 + 裁剪结果」，
 * 不重写任何业务逻辑 —— 所有写入都走平台层 / 代理 IPC / store，界面才能当场刷新。
 *
 * 安全约定：
 * - 读：密钥只回「是否已设置 + 掩码」，订阅地址不出现，原文永不出现在对话里；
 * - 写：API Key / Base URL、删节点、删规则、停代理都必须 args.confirm === true，
 *   和释放内存 / 结束进程的既有约定一致 —— 模型要先向用户确认再调用。
 */
import { getProxyWorkbench } from '../../platform/proxyWorkbench'
import { activeProfileOf, useProxyStore } from '../../components/proxy/useProxyStore'
import { useUiPrefsStore } from '../../store/uiPrefsStore'
import {
  AI_PRESETS,
  AI_RECOMMENDED_PRESET_ID,
  aiChannelLabel,
  loadAiChannel,
  saveAiChannel,
  switchAiChannel,
} from '../aiChannel'
import { setZoom, ZOOM_MAX, ZOOM_MIN } from '../editorZoom'
import { asBool, asNumber, asString, failResult, okResult } from './helpers'
import type {
  PolicyGroup,
  ProxyNode,
  ProxyProfile,
  ProxyRouteMode,
  ProxyRule,
  RuleType,
} from '../../components/proxy/proxyTypes'
import type { AiAppToolDefinition } from './types'

const RULE_TYPES: RuleType[] = [
  'DOMAIN',
  'DOMAIN-SUFFIX',
  'DOMAIN-KEYWORD',
  'DOMAIN-REGEX',
  'IP-CIDR',
  'PROCESS-NAME',
  'RULE-SET',
  'FINAL',
]

const GROUP_TYPES: PolicyGroup['type'][] = ['selector', 'urltest', 'fallback']

/** 读配置时的列表上限：大订阅动辄几百个节点，整份塞回模型只会烧 token */
const LIMIT = { nodes: 80, members: 200, rules: 50, groups: 30 } as const

const BUILTIN_TARGETS = ['DIRECT', 'REJECT']

/* ---------------- 通用小工具 ---------------- */

/** 密钥掩码：只留头 3 位和尾 4 位，够用户辨认是哪把钥匙，又不会落进会话存档 */
function maskSecret(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length <= 8) return '*'.repeat(trimmed.length)
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`
}

function errText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

/** 配置写完后刷一次渲染层状态；失败不影响写入结果（页面没开时 IPC 也可能不可用） */
function refreshProxyUi() {
  void useProxyStore.getState().refresh().catch(() => undefined)
}

function findGroup(profile: ProxyProfile, ref: string): PolicyGroup | undefined {
  const key = ref.trim()
  return (
    profile.policyGroups.find((group) => group.tag === key) ??
    profile.policyGroups.find((group) => group.id === key)
  )
}

function findNode(nodes: ProxyNode[], ref: string): ProxyNode | undefined {
  const key = ref.trim()
  return (
    nodes.find((node) => node.id === key) ??
    nodes.find((node) => `node-${node.id}` === key) ??
    nodes.find((node) => node.name === key)
  )
}

/** 把模型给的引用（节点 id / node-tag / 节点名 / 组 tag / DIRECT / REJECT）归一成出站 tag */
function resolveOutbound(profile: ProxyProfile, nodes: ProxyNode[], ref: string): string | null {
  const key = ref.trim()
  if (!key) return null
  const node = findNode(nodes, key)
  if (node) return `node-${node.id}`
  const group = findGroup(profile, key)
  if (group) return group.tag
  const upper = key.toUpperCase()
  if (BUILTIN_TARGETS.includes(upper)) return upper
  return null
}

function outboundLabel(nodes: ProxyNode[], tag: string): string {
  if (tag.startsWith('node-')) {
    const node = nodes.find((item) => item.id === tag.slice(5))
    if (node) return node.name
  }
  return tag
}

function channelIdsOf(config: Awaited<ReturnType<typeof loadAiChannel>>): string[] {
  return [...new Set([...AI_PRESETS.map((preset) => preset.id), ...Object.keys(config.channels || {})])]
}

function resolveChannelId(
  config: Awaited<ReturnType<typeof loadAiChannel>>,
  ref: string,
): string | undefined {
  const key = ref.trim()
  const ids = channelIdsOf(config)
  return (
    ids.find((id) => id === key) ??
    ids.find((id) => aiChannelLabel(config, id) === key) ??
    ids.find((id) => aiChannelLabel(config, id).toLowerCase() === key.toLowerCase())
  )
}

/* ---------------- 读配置 ---------------- */

async function readAiSection() {
  const config = await loadAiChannel()
  const activeId = config.activeChannel || AI_RECOMMENDED_PRESET_ID
  return {
    activeChannel: activeId,
    activeChannelLabel: aiChannelLabel(config, activeId),
    baseUrl: config.baseUrl,
    model: config.model,
    apiKeySet: Boolean(config.apiKey.trim()),
    apiKeyHint: maskSecret(config.apiKey),
    channels: channelIdsOf(config).map((id) => {
      const item = config.channels?.[id]
      const isActive = id === activeId
      const key = isActive ? config.apiKey : item?.apiKey || ''
      return {
        id,
        label: aiChannelLabel(config, id),
        baseUrl: (isActive ? config.baseUrl : item?.baseUrl) || '',
        model: (isActive ? config.model : item?.model) || '',
        apiKeySet: Boolean(key.trim()),
      }
    }),
  }
}

async function readProxySection() {
  const api = getProxyWorkbench()
  const [state, config] = await Promise.all([api.getState(), api.getConfig()])
  const profile = activeProfileOf(config)
  if (!profile) {
    return { running: state.running, note: '还没有任何代理配置档，请先导入订阅或添加节点' }
  }

  // 只列出当前配置档能用的节点：没勾选的订阅节点不参与分流，列出来只会误导
  const subscribed = new Set(profile.subscriptionIds)
  const usable = config.nodes.filter(
    (node) => node.sourceId === 'local' || subscribed.has(node.sourceId),
  )

  return {
    running: state.running,
    routeMode: state.routeMode,
    localPort: state.localPort,
    autoStart: state.autoStart,
    systemProxy: state.systemProxy,
    tunActive: state.tunActive,
    lastError: state.error,
    activeProfile: { id: profile.id, name: profile.name },
    profiles: config.profiles.map((item) => ({
      id: item.id,
      name: item.name,
      active: item.id === profile.id,
    })),
    groups: profile.policyGroups.slice(0, LIMIT.groups).map((group) => ({
      tag: group.tag,
      id: group.id,
      type: group.type,
      selected: group.selected ?? '',
      members: group.members.slice(0, LIMIT.members),
      membersTotal: group.members.length,
      filterRegex: group.filterRegex,
      url: group.url,
      interval: group.interval,
      tolerance: group.tolerance,
    })),
    groupsTotal: profile.policyGroups.length,
    nodes: usable.slice(0, LIMIT.nodes).map((node) => ({
      id: node.id,
      tag: `node-${node.id}`,
      name: node.name,
      protocol: node.protocol,
      region: node.regionCode,
      address: `${node.server}:${node.port}`,
      source: node.sourceId,
    })),
    nodesTotal: usable.length,
    // 别的配置档 / 未勾选订阅里的节点数量，提醒模型「不是全部节点都在这里」
    hiddenNodes: config.nodes.length - usable.length,
    subscriptions: config.subscriptions.map((sub) => ({
      id: sub.id,
      name: sub.name,
      format: sub.format,
      autoUpdateHours: sub.autoUpdateHours,
      nodeCount: sub.nodeCount,
      lastSyncedAt: sub.lastSyncedAt,
      lastError: sub.lastError,
    })),
    rules: profile.customRules.slice(0, LIMIT.rules).map((rule) => ({
      id: rule.id,
      enabled: rule.enabled,
      type: rule.type,
      value: rule.value,
      target: rule.target,
      noResolve: rule.noResolve === true,
      comment: rule.comment,
    })),
    rulesTotal: profile.customRules.length,
    ruleSets: profile.ruleSets.map((set) => ({
      id: set.id,
      tag: set.tag,
      enabled: set.enabled,
      format: set.format,
      url: set.url,
    })),
  }
}

function readAppSection() {
  const prefs = useUiPrefsStore.getState()
  return {
    theme: prefs.appTheme,
    themes: ['glass', 'macaron'],
    notesZoom: prefs.editorZoom,
    sidebarPct: prefs.workspaceSidebarPct,
    lastToolId: prefs.lastToolId,
    openedToolTabs: prefs.openedToolTabs,
  }
}

const readConfig: AiAppToolDefinition = {
  name: 'read_config',
  label: '读取本地配置',
  description:
    '读取应用本地配置现状。section=ai：当前 AI 渠道（密钥只给「是否已设置 + 掩码」）；' +
    'section=proxy：代理运行状态、配置档、策略组（tag / 成员 / 当前选中 / 匹配正则）、节点、规则；' +
    'section=app：主题、笔记缩放、侧栏宽度。section=all 一次读全。' +
    '修改任何配置前先调用它，策略组 tag、节点 id、规则 id 都要以读到的为准。',
  parameters: {
    type: 'object',
    properties: {
      section: {
        type: 'string',
        enum: ['ai', 'proxy', 'app', 'all'],
        description: '要读取的配置分组；省略时默认 ai',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const section = (asString(args.section) || 'ai').toLowerCase()
    if (!['ai', 'proxy', 'app', 'all'].includes(section)) {
      return failResult('section 只能是 ai / proxy / app / all')
    }

    try {
      if (section === 'ai') {
        const ai = await readAiSection()
        return okResult(ai, `AI 渠道 ${ai.activeChannelLabel} · ${ai.model || '未设模型'}`)
      }
      if (section === 'app') {
        const app = readAppSection()
        return okResult(app, `主题 ${app.theme} · 缩放 ${app.notesZoom}%`)
      }
      if (section === 'proxy') {
        const proxy = await readProxySection()
        return okResult(
          proxy,
          'running' in proxy
            ? `代理${proxy.running ? '运行中' : '未启动'} · ${proxy.nodesTotal} 个可用节点 · ${proxy.rulesTotal} 条自定义规则`
            : String((proxy as { note?: string }).note || '暂无代理配置'),
        )
      }
      const [ai, proxy] = await Promise.all([readAiSection(), readProxySection()])
      const app = readAppSection()
      return okResult({ ai, proxy, app }, '已读取 AI / 代理 / 界面配置')
    } catch (err) {
      return failResult(errText(err, '读取配置失败'))
    }
  },
}

/* ---------------- 修改 AI 渠道 ---------------- */

const updateAiConfig: AiAppToolDefinition = {
  name: 'update_ai_config',
  label: '修改 AI 配置',
  description:
    '修改智聊使用的 OpenAI 兼容渠道：切换 channel、改 baseUrl / apiKey / model。' +
    '密钥不会回显，只能写入或覆盖（传空字符串即清除）。' +
    '改 baseUrl 或 apiKey 必须带 confirm=true，且调用前先向用户说明改什么并取得同意。',
  parameters: {
    type: 'object',
    properties: {
      channel: {
        type: 'string',
        description: '要切换到的渠道 id 或显示名（如 nvidia、openai、自定义渠道名）；省略则只改当前渠道的字段',
      },
      baseUrl: { type: 'string', description: 'OpenAI 兼容接口地址，如 https://api.example.com/v1' },
      apiKey: { type: 'string', description: 'API Key；留空字符串表示清除' },
      model: { type: 'string', description: '模型名，如 gpt-4o-mini' },
      confirm: {
        type: 'boolean',
        description: '修改 baseUrl / apiKey 时必须为 true（先经用户同意）',
      },
    },
    additionalProperties: false,
  },
  async execute(args) {
    try {
      const current = await loadAiChannel()
      const channelRef = asString(args.channel)
      const hasBaseUrl = args.baseUrl !== undefined
      const hasApiKey = args.apiKey !== undefined
      const hasModel = args.model !== undefined
      if (!channelRef && !hasBaseUrl && !hasApiKey && !hasModel) {
        return failResult('没有要修改的字段：请至少给出 channel / baseUrl / apiKey / model 之一')
      }

      let next = current
      if (channelRef) {
        const id = resolveChannelId(current, channelRef)
        if (!id) {
          const available = channelIdsOf(current)
            .map((channelId) => `${channelId}（${aiChannelLabel(current, channelId)}）`)
            .join('、')
          return failResult(`找不到渠道「${channelRef}」；可用渠道：${available}`)
        }
        next = switchAiChannel(current, id)
      }

      const baseUrl = hasBaseUrl ? asString(args.baseUrl) : undefined
      const apiKey = hasApiKey ? asString(args.apiKey) : undefined
      const model = hasModel ? asString(args.model) : undefined
      if (baseUrl !== undefined && baseUrl && !/^https?:\/\//i.test(baseUrl)) {
        return failResult('baseUrl 必须以 http(s):// 开头')
      }

      const endpointChanged = baseUrl !== undefined && baseUrl !== next.baseUrl
      const keyChanged = apiKey !== undefined && apiKey !== next.apiKey
      if ((endpointChanged || keyChanged) && !asBool(args.confirm)) {
        return failResult(
          '修改 Base URL 或 API Key 需要 confirm=true：先向用户说明要改成什么，得到同意后再调用',
        )
      }

      const saved = await saveAiChannel({
        ...next,
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        ...(apiKey !== undefined ? { apiKey } : {}),
        ...(model !== undefined ? { model } : {}),
      })
      const activeId = saved.activeChannel || AI_RECOMMENDED_PRESET_ID
      return okResult(
        {
          ok: true,
          activeChannel: activeId,
          activeChannelLabel: aiChannelLabel(saved, activeId),
          baseUrl: saved.baseUrl,
          model: saved.model,
          apiKeySet: Boolean(saved.apiKey.trim()),
        },
        `AI 渠道已更新：${aiChannelLabel(saved, activeId)} · ${saved.model || '未设模型'}`,
      )
    } catch (err) {
      return failResult(errText(err, '修改 AI 配置失败'))
    }
  },
}

/* ---------------- 修改代理配置 ---------------- */

const manageProxy: AiAppToolDefinition = {
  name: 'manage_proxy',
  label: '调整代理配置',
  description:
    '调整代理配置档：select_node（热切换策略组选中节点）/ update_policy_group（改组类型 / 成员 / 匹配正则）/ ' +
    'add_rule / update_rule / delete_rule / move_rule（自定义规则，顺序即优先级）/ ' +
    'set_route_mode（rule / global / direct）/ set_local_port / add_nodes（分享链接或 Clash YAML）/ ' +
    'remove_node / start / stop。策略组 tag、节点 id、规则 id 先用 read_config(section=proxy) 读取。' +
    '删除节点、删除规则、停止代理必须带 confirm=true。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: [
          'select_node',
          'update_policy_group',
          'add_rule',
          'update_rule',
          'delete_rule',
          'move_rule',
          'set_route_mode',
          'set_local_port',
          'add_nodes',
          'remove_node',
          'start',
          'stop',
        ],
        description: '要执行的操作',
      },
      group: { type: 'string', description: '策略组 tag 或 id' },
      node: {
        type: 'string',
        description: '要选中的节点：节点 id / node-xxx tag / 节点名，也可以是 DIRECT、REJECT 或子策略组 tag',
      },
      groupType: {
        type: 'string',
        enum: ['selector', 'urltest', 'fallback'],
        description: 'update_policy_group：组类型',
      },
      members: {
        type: 'array',
        items: { type: 'string' },
        description:
          'update_policy_group：组成员全量替换（节点引用 / 组 tag / DIRECT / REJECT）。' +
          '成员很多时不要用这个字段，避免把长列表截断',
      },
      filterRegex: {
        type: 'string',
        description: 'update_policy_group：按节点名正则动态匹配成员；空字符串表示清除',
      },
      probeUrl: { type: 'string', description: 'update_policy_group：urltest / fallback 探测地址' },
      interval: { type: 'string', description: 'update_policy_group：探测间隔，如 5m' },
      tolerance: { type: 'number', description: 'update_policy_group：urltest 切换容差（ms）' },
      ruleType: {
        type: 'string',
        enum: [
          'DOMAIN',
          'DOMAIN-SUFFIX',
          'DOMAIN-KEYWORD',
          'DOMAIN-REGEX',
          'IP-CIDR',
          'PROCESS-NAME',
          'RULE-SET',
          'FINAL',
        ],
        description: '规则类型',
      },
      value: { type: 'string', description: '规则值：域名 / 进程名 / 规则集 tag；FINAL 不需要' },
      target: { type: 'string', description: '规则出口：策略组 tag 或 DIRECT / REJECT' },
      noResolve: { type: 'boolean', description: 'IP-CIDR 规则是否不解析域名' },
      comment: { type: 'string', description: '规则备注' },
      enabled: { type: 'boolean', description: '规则是否启用，默认 true' },
      ruleId: { type: 'string', description: 'update_rule / delete_rule / move_rule 需要的规则 id' },
      direction: {
        type: 'string',
        enum: ['up', 'down'],
        description: 'move_rule：上调或下调一位（越靠前优先级越高）',
      },
      mode: {
        type: 'string',
        enum: ['rule', 'global', 'direct'],
        description: 'set_route_mode：分流 / 全局 / 直连',
      },
      port: { type: 'number', description: 'set_local_port：本地混合端口（1024-65535）' },
      links: {
        type: 'string',
        description: 'add_nodes：节点分享链接、Clash YAML 或订阅文本，可多行',
      },
      nodeId: { type: 'string', description: 'remove_node：节点 id 或 node-xxx tag' },
      confirm: {
        type: 'boolean',
        description: '删除节点 / 删除规则 / 停止代理时必须为 true（先经用户同意）',
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
  async execute(args) {
    const action = asString(args.action)
    if (!action) return failResult('缺少 action')

    try {
      const api = getProxyWorkbench()
      const config = await api.getConfig()
      const profile = activeProfileOf(config)
      if (!profile) return failResult('还没有代理配置档，请先导入订阅或添加节点')

      if (action === 'select_node') {
        const groupRef = asString(args.group)
        const nodeRef = asString(args.node)
        if (!groupRef) return failResult('select_node 需要 group（策略组 tag）')
        if (!nodeRef) return failResult('select_node 需要 node（节点 id / tag / 名称）')
        const group = findGroup(profile, groupRef)
        if (!group) {
          return failResult(
            `找不到策略组「${groupRef}」；可用：${profile.policyGroups.map((item) => item.tag).join('、')}`,
          )
        }
        if (group.type !== 'selector') {
          return failResult(
            `「${group.tag}」是${group.type === 'urltest' ? '自动测速' : '故障转移'}组，不能手动选择；请改它的成员或类型`,
          )
        }
        const target = resolveOutbound(profile, config.nodes, nodeRef)
        if (!target) {
          return failResult(`找不到节点「${nodeRef}」；先用 read_config(section=proxy) 查看节点列表`)
        }
        if (group.members.length > 0 && !group.members.includes(target)) {
          const preview = group.members.slice(0, 20).map((tag) => outboundLabel(config.nodes, tag))
          return failResult(
            `「${group.tag}」的成员里没有「${nodeRef}」。可选项（前 20 个）：${preview.join('、')}`,
          )
        }
        const state = await api.selectNode(group.tag, target)
        refreshProxyUi()
        const label = outboundLabel(config.nodes, target)
        return okResult(
          { ok: true, group: group.tag, selected: target, running: state.running },
          state.running
            ? `已将「${group.tag}」切到 ${label}`
            : `已预选「${group.tag}」→ ${label}，启动代理后生效`,
        )
      }

      if (action === 'set_route_mode') {
        const mode = asString(args.mode) as ProxyRouteMode
        if (!['rule', 'global', 'direct'].includes(mode)) {
          return failResult('mode 只能是 rule / global / direct')
        }
        const state = await api.setRouteMode(mode)
        refreshProxyUi()
        const label = { rule: '规则分流', global: '全局代理', direct: '直连' }[mode]
        return okResult({ ok: true, routeMode: state.routeMode }, `出站模式已切到${label}`)
      }

      if (action === 'set_local_port') {
        const port = asNumber(args.port)
        if (port === null || !Number.isInteger(port) || port < 1024 || port > 65535) {
          return failResult('port 需要 1024-65535 之间的整数（低于 1024 需要系统权限）')
        }
        const state = await api.setLocalPort(port)
        refreshProxyUi()
        return okResult({ ok: true, localPort: state.localPort }, `本地端口已改为 ${state.localPort}`)
      }

      if (action === 'update_policy_group') {
        const groupRef = asString(args.group)
        if (!groupRef) return failResult('update_policy_group 需要 group')
        const group = findGroup(profile, groupRef)
        if (!group) return failResult(`找不到策略组「${groupRef}」`)

        const patch: Partial<PolicyGroup> = {}
        if (args.groupType !== undefined) {
          const type = asString(args.groupType) as PolicyGroup['type']
          if (!GROUP_TYPES.includes(type)) return failResult('groupType 只能是 selector / urltest / fallback')
          patch.type = type
        }
        if (args.members !== undefined) {
          if (!Array.isArray(args.members)) return failResult('members 需要字符串数组')
          const resolved: string[] = []
          const failed: string[] = []
          for (const raw of args.members) {
            const tag = resolveOutbound(profile, config.nodes, String(raw))
            if (tag) {
              if (!resolved.includes(tag)) resolved.push(tag)
            } else {
              failed.push(String(raw))
            }
          }
          if (failed.length) {
            return failResult(`这些成员认不出来：${failed.join('、')}（用节点 id / 名称、组 tag 或 DIRECT / REJECT）`)
          }
          patch.members = resolved
        }
        if (args.filterRegex !== undefined) {
          patch.filterRegex = asString(args.filterRegex) || undefined
        }
        if (args.probeUrl !== undefined) {
          patch.url = asString(args.probeUrl) || undefined
        }
        if (args.interval !== undefined) {
          patch.interval = asString(args.interval) || undefined
        }
        if (args.tolerance !== undefined) {
          const tolerance = asNumber(args.tolerance)
          if (tolerance === null || tolerance < 0) return failResult('tolerance 需要非负整数')
          patch.tolerance = tolerance
        }
        if (Object.keys(patch).length === 0) {
          return failResult('没有要修改的字段：groupType / members / filterRegex / probeUrl / interval / tolerance')
        }

        const policyGroups = profile.policyGroups.map((item) =>
          item.id === group.id ? { ...item, ...patch } : item,
        )
        await api.updateProfile(profile.id, { policyGroups })
        refreshProxyUi()
        return okResult(
          { ok: true, group: group.tag, patched: Object.keys(patch) },
          `策略组「${group.tag}」已更新`,
        )
      }

      if (action === 'add_nodes') {
        const links = asString(args.links)
        if (!links) return failResult('add_nodes 需要 links')
        const summary = await api.addNodes(links)
        refreshProxyUi()
        const added = summary.nodes.length - config.nodes.length
        return okResult(
          { ok: true, nodesTotal: summary.nodes.length },
          added > 0 ? `已导入 ${added} 个节点` : '已导入节点',
        )
      }

      if (action === 'remove_node') {
        if (!asBool(args.confirm)) {
          return failResult('删除节点需要 confirm=true：先向用户确认删哪个节点')
        }
        const nodeRef = asString(args.nodeId) || asString(args.node)
        if (!nodeRef) return failResult('remove_node 需要 nodeId')
        const node = findNode(config.nodes, nodeRef)
        if (!node) return failResult(`找不到节点「${nodeRef}」`)
        await api.removeNode(node.id)
        refreshProxyUi()
        return okResult({ ok: true, removed: node.id }, `已删除节点 ${node.name}`)
      }

      if (action === 'start' || action === 'stop') {
        if (action === 'stop' && !asBool(args.confirm)) {
          return failResult('停止代理需要 confirm=true：先向用户确认')
        }
        const state = action === 'start' ? await api.start() : await api.stop()
        refreshProxyUi()
        return okResult(
          { ok: true, running: state.running, error: state.error },
          state.running ? '代理已启动' : '代理已停止',
        )
      }

      /* ---- 规则 ---- */

      const rules = profile.customRules

      if (action === 'add_rule') {
        const type = asString(args.ruleType) as RuleType
        if (!RULE_TYPES.includes(type)) return failResult(`ruleType 只能是 ${RULE_TYPES.join(' / ')}`)
        const value = asString(args.value)
        if (type !== 'FINAL' && !value) return failResult('除 FINAL 外，value 不能为空')
        const target = resolveOutbound(profile, config.nodes, asString(args.target))
        const available = [...profile.policyGroups.map((item) => item.tag), ...BUILTIN_TARGETS]
        if (!target || !available.includes(target)) {
          return failResult(`target 需要是策略组 tag 或 DIRECT / REJECT；可用：${available.join('、')}`)
        }
        const id = `rule-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
        const rule: ProxyRule = {
          id,
          enabled: asBool(args.enabled, true),
          type,
          value,
          target,
        }
        if (type === 'IP-CIDR' && asBool(args.noResolve)) rule.noResolve = true
        const comment = asString(args.comment)
        if (comment) rule.comment = comment
        await api.updateProfile(profile.id, { customRules: [rule, ...rules] })
        refreshProxyUi()
        return okResult({ ok: true, ruleId: id }, `已添加规则 ${type} ${value || '兜底'} → ${target}`)
      }

      if (action === 'update_rule') {
        const ruleId = asString(args.ruleId)
        const rule = rules.find((item) => item.id === ruleId)
        if (!rule) return failResult(`找不到规则「${ruleId}」；先用 read_config(section=proxy) 查看`)
        const next: ProxyRule = { ...rule }
        if (args.ruleType !== undefined) {
          const type = asString(args.ruleType) as RuleType
          if (!RULE_TYPES.includes(type)) return failResult(`ruleType 只能是 ${RULE_TYPES.join(' / ')}`)
          next.type = type
        }
        if (args.value !== undefined) next.value = asString(args.value)
        if (next.type !== 'FINAL' && !next.value) return failResult('除 FINAL 外，value 不能为空')
        if (args.target !== undefined) {
          const target = resolveOutbound(profile, config.nodes, asString(args.target))
          const available = [...profile.policyGroups.map((item) => item.tag), ...BUILTIN_TARGETS]
          if (!target || !available.includes(target)) {
            return failResult(`target 需要是策略组 tag 或 DIRECT / REJECT；可用：${available.join('、')}`)
          }
          next.target = target
        }
        if (args.enabled !== undefined) next.enabled = asBool(args.enabled, true)
        if (args.comment !== undefined) next.comment = asString(args.comment) || undefined
        if (args.noResolve !== undefined) next.noResolve = asBool(args.noResolve)
        if (next.noResolve === false) delete next.noResolve

        const customRules = rules.map((item) => (item.id === ruleId ? next : item))
        await api.updateProfile(profile.id, { customRules })
        refreshProxyUi()
        return okResult({ ok: true, ruleId }, `规则已更新：${next.type} ${next.value || '兜底'} → ${next.target}`)
      }

      if (action === 'delete_rule') {
        if (!asBool(args.confirm)) {
          return failResult('删除规则需要 confirm=true：先向用户确认删哪条规则')
        }
        const ruleId = asString(args.ruleId)
        const rule = rules.find((item) => item.id === ruleId)
        if (!rule) return failResult(`找不到规则「${ruleId}」`)
        await api.updateProfile(profile.id, {
          customRules: rules.filter((item) => item.id !== ruleId),
        })
        refreshProxyUi()
        return okResult({ ok: true, deleted: ruleId }, `已删除规则 ${rule.type} ${rule.value || '兜底'}`)
      }

      if (action === 'move_rule') {
        const ruleId = asString(args.ruleId)
        const direction = asString(args.direction)
        if (direction !== 'up' && direction !== 'down') return failResult('direction 只能是 up / down')
        const index = rules.findIndex((item) => item.id === ruleId)
        if (index < 0) return failResult(`找不到规则「${ruleId}」`)
        const target = index + (direction === 'up' ? -1 : 1)
        if (target < 0 || target >= rules.length) {
          return failResult(direction === 'up' ? '已经是第一条规则' : '已经是最后一条规则')
        }
        const next = [...rules]
        ;[next[index], next[target]] = [next[target], next[index]]
        await api.updateProfile(profile.id, { customRules: next })
        refreshProxyUi()
        return okResult({ ok: true, ruleId, index: target + 1 }, `规则已${direction === 'up' ? '上调' : '下调'}一位`)
      }

      return failResult(`不支持的操作：${action}`)
    } catch (err) {
      return failResult(errText(err, '调整代理配置失败'))
    }
  },
}

/* ---------------- 修改界面偏好 ---------------- */

const updateAppPrefs: AiAppToolDefinition = {
  name: 'update_app_prefs',
  label: '修改界面偏好',
  description:
    '修改界面外观：theme=glass（毛玻璃）或 macaron（马卡龙）；notesZoom=笔记编辑器缩放（50-200）；' +
    'sidebarPct=左侧工作区栏宽度百分比（15-42）。',
  parameters: {
    type: 'object',
    properties: {
      theme: { type: 'string', enum: ['glass', 'macaron'], description: '外观主题' },
      notesZoom: { type: 'number', description: '笔记编辑器缩放百分比，50-200' },
      sidebarPct: { type: 'number', description: '左侧工作区栏宽度百分比，15-42' },
    },
    additionalProperties: false,
  },
  async execute(args) {
    const prefs = useUiPrefsStore.getState()
    const changes: string[] = []

    const theme = asString(args.theme)
    if (theme) {
      if (theme !== 'glass' && theme !== 'macaron') {
        return failResult('theme 只能是 glass / macaron')
      }
      prefs.setAppTheme(theme)
      changes.push(`主题 ${theme}`)
    }

    const zoom = asNumber(args.notesZoom)
    if (zoom !== null) {
      if (zoom < ZOOM_MIN || zoom > ZOOM_MAX) {
        return failResult(`notesZoom 需要在 ${ZOOM_MIN}-${ZOOM_MAX} 之间`)
      }
      // setZoom 发给订阅者的是夹取后的实际值；界面若已挂载会即时生效
      const applied = setZoom(zoom)
      changes.push(`笔记缩放 ${applied}%`)
    }

    const sidebarPct = asNumber(args.sidebarPct)
    if (sidebarPct !== null) {
      if (sidebarPct < 15 || sidebarPct > 42) {
        return failResult('sidebarPct 需要在 15-42 之间')
      }
      prefs.setWorkspaceSidebarPct(sidebarPct)
      changes.push(`侧栏宽度 ${sidebarPct}%`)
    }

    if (!changes.length) return failResult('没有要修改的偏好：theme / notesZoom / sidebarPct')
    return okResult({ ok: true, changes }, `已更新：${changes.join('、')}`)
  },
}

export const CONFIG_TOOL_HANDLERS: AiAppToolDefinition[] = [
  readConfig,
  updateAiConfig,
  manageProxy,
  updateAppPrefs,
]
