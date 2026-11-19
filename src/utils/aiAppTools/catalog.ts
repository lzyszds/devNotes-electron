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

export type AppToolGroup = {
  id: AppToolGroupId
  label: string
  toolNames: string[]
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
]

/**
 * 首次使用 / 未持久化过时的默认勾选。
 * 偏向「查数帮规划」：持仓、行情、资讯、定时巡检 + 几个无害本地工具。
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
]

/** 全部已注册工具名（按分组展开，去重） */
export function allCatalogToolNames(): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const g of APP_TOOL_GROUPS) {
    for (const n of g.toolNames) {
      if (seen.has(n)) continue
      seen.add(n)
      names.push(n)
    }
  }
  return names
}
