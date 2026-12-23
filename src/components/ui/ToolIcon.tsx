import React from 'react'
import {
  FileText,
  Braces,
  GitCompare,
  GitBranch,
  Languages,
  Radio,
  QrCode,
  ArrowLeftRight,
  Clock,
  Regex,
  Lock,
  FileCode,
  FileCode2,
  Binary,
  Network,
  StickyNote,
  FileImage,
  Link2,
  ShieldCheck,
  Wrench,
  ArrowUpFromLine,
  Activity,
  Fingerprint,
  Shuffle,
  Gauge,
  ChartNoAxesCombined,
  Cpu,
  PenTool,
  Bot,
  Palette,
  CalendarDays,
  Globe2,
  LayoutDashboard,
  MousePointerClick,
  Share2,
  ClipboardList,
  type LucideProps,
} from 'lucide-react'

export interface ToolIconProps extends LucideProps {
  toolId: string
}

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  'calendar': CalendarDays,
  'overview': LayoutDashboard,
  'ai-chat': Bot,
  'markdown-notes': FileText,
  'json-format': Braces,
  'git-graph': GitBranch,
  'json-diff': GitCompare,
  'json-i18n': Languages,
  'text-translate': Languages,
  'websocket': Radio,
  'qr-code': QrCode,
  'share': Share2,
  'lan-transfer': ArrowUpFromLine,
  'deskflow': MousePointerClick,
  'mobile-clipboard': ClipboardList,
  'net-probe': Activity,
  'file-hash': Fingerprint,
  'data-convert': Shuffle,
  'image-convert': FileImage,
  'en-decode': ArrowLeftRight,
  'timestamp': Clock,
  'regexp': Regex,
  'signature': ShieldCheck,
  'password': Lock,
  'base64': FileCode,
  'url': Link2,
  'bitwise': Binary,
  'snippets': FileCode2,
  'port-killer': Network,
  'scratchpad': StickyNote,
  'speed-test': Gauge,
  'sys-inspector': Cpu,
  'sys-suite': Cpu,
  'market-board': ChartNoAxesCombined,
  'git-workbench': GitBranch,
  'network-proxy': Globe2,
  'color-palette': Palette,
  'ip-geo': Globe2,
  'design-system': Palette,
  "tool": PenTool
}

/**
 * 统一的工具专属图标渲染组件，告别原先字符串/字面量截取的粗糙表现。
 */
export default function ToolIcon({ toolId, className = 'w-4 h-4', ...rest }: ToolIconProps) {
  const IconComponent = ICON_MAP[toolId] || Wrench
  return <IconComponent className={className} {...rest} />
}
