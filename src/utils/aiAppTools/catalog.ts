/*
 * 应用工具分组与默认勾选。
 *
 * 勾选状态落在 uiPrefsStore；这里只定「有哪些、怎么分组、默认开哪些」。
 * 默认不开破坏性 / 耗时长的（释放内存、杀进程相关靠 confirm，但仍默认关；
 * 测速动辄一分钟也不默认开）。
 */

export type AppToolGroupId =
  | 'ai'
  | 'market'
  | 'automation'
  | 'info'
  | 'dev'
  | 'system'
  | 'network'
  | 'config'

export type AppToolGroup = {
  id: AppToolGroupId
  label: string
  toolNames: string[]
  /** 会改动本地配置 / 数据；输入台的「全选」会跳过这类工具 */
  mutating?: boolean
}

/** 输入台勾选面板的分组顺序 */
export const APP_TOOL_GROUPS: AppToolGroup[] = [
  {
    id: 'ai',
    label: 'AI 智能研判',
    toolNames: ['ai_judgment'],
  },
  {
    id: 'market',
    label: '行情与资产',
    toolNames: ['market_portfolio', 'market_quotes', 'market_news', 'run_market_digest'],
  },
  {
    id: 'automation',
    label: '定时与预警',
    toolNames: ['manage_timed_tasks', 'manage_market_alerts'],
  },
  {
    id: 'info',
    label: '生活信息',
    toolNames: ['get_weather', 'calendar_today', 'lookup_ip', 'generate_qr'],
  },
  {
    id: 'dev',
    label: '开发工具',
    toolNames: ['json_toolbox', 'websocket_test', 'lan_transfer'],
  },
  {
    id: 'system',
    label: '电脑状态',
    toolNames: ['analyze_memory', 'memory_release', 'ports_inspect'],
  },
  {
    id: 'network',
    label: '网络',
    toolNames: ['net_probe', 'speed_test'],
  },
  /*
   * 配置类工具会直接改本地配置（AI 渠道密钥、代理策略、主题）。
   * 按用户 2026-12 的决定：read_config 默认勾选、也进「全选」，写入类三个默认不开，
   * 「全选」同样跳过 —— 全选是一次点击，不该顺手把改配置的权限全批出去。
   */
  {
    id: 'config',
    label: '本地配置',
    toolNames: ['read_config', 'update_ai_config', 'manage_proxy', 'update_app_prefs'],
    mutating: true,
  },
]

/**
 * 首次使用 / 未持久化过时的默认勾选。
 * 偏向「查数帮规划」：持仓、行情、资讯、定时巡检 + 几个无害本地工具；
 * read_config 只读本地配置，默认开 —— 用户问「我的代理/模型怎么配的」时 AI 能直接查。
 */
export const DEFAULT_ENABLED_APP_TOOLS: string[] = [
  'ai_judgment',
  'market_portfolio',
  'market_quotes',
  'market_news',
  'run_market_digest',
  'manage_timed_tasks',
  'manage_market_alerts',
  'json_toolbox',
  'get_weather',
  'calendar_today',
  'analyze_memory',
  'read_config',
]

function collectToolNames(includeMutating: boolean): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const g of APP_TOOL_GROUPS) {
    if (!includeMutating && g.mutating) continue
    for (const n of g.toolNames) {
      if (seen.has(n)) continue
      seen.add(n)
      names.push(n)
    }
  }
  return names
}

/** 全部已注册工具名（按分组展开，去重），含写入类；只用于展示计数 */
export function allCatalogToolNames(): string[] {
  return collectToolNames(true)
}

/** 输入台「全选」用的清单：跳过 mutating 分组，避免一次点击把改配置的权限全批出去 */
export function safeCatalogToolNames(): string[] {
  return collectToolNames(false)
}
