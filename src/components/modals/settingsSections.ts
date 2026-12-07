import {
  Bot,
  Cloud,
  Download,
  Keyboard,
  Languages,
  ShieldCheck,
  SlidersHorizontal,
  Volume2,
} from "lucide-react";
import type { ComponentType } from "react";

/*
 * 设置分区元数据独立成文件（不依赖 SettingsModal 本体）。
 *
 * DashboardLayout（⌘K 搜索要按分区直达）、settingsSearchIndex 都在首屏同步需要
 * 分区列表；如果它们从 SettingsModal.tsx 取，就会把整个设置弹窗——连带所有设置
 * 面板——拉回首屏包，SettingsModal 的 lazy 等于白做。所以类型/常量单独放这里，
 * 两边都从这里取，弹窗本体的重量真正落在首次打开设置那一刻。
 */

export type SettingsSection =
  | "general"
  | "shortcuts"
  | "resources"
  | "backup"
  | "ai-channel"
  | "translate-api"
  | "speech"
  | "permissions";

export type NavGroupId = "workspace" | "cloud" | "assist";

export interface SectionMeta {
  id: SettingsSection;
  label: string;
  subtitle: string;
  hint: string;
  group: NavGroupId;
  icon: ComponentType<{ className?: string }>;
}

/** 设置分区元数据：⌘K 搜索也要按分区直达，导出共用 */
export const SETTINGS_SECTIONS: SectionMeta[] = [
  {
    id: "general",
    label: "通用与保存",
    subtitle: "文档自动保存、编辑器配色、托盘仪表与版本更新",
    hint: "笔记保存与关于信息",
    group: "workspace",
    icon: SlidersHorizontal,
  },
  {
    id: "shortcuts",
    label: "快捷键",
    subtitle: "全局唤醒与应用内快捷键，点击任意键位框即可录制",
    hint: "全局与应用内键位自定义",
    group: "workspace",
    icon: Keyboard,
  },
  {
    id: "permissions",
    label: "系统权限",
    subtitle: "查看桌面端依赖的操作系统权限状态与引导",
    hint: "系统权限状态与授权引导",
    group: "workspace",
    icon: ShieldCheck,
  },
  {
    id: "resources",
    label: "资源下载",
    subtitle: "按需下载插件与内核到本机，缺失时在这里手动补齐",
    hint: "插件与内核的下载、版本与本地路径",
    group: "workspace",
    icon: Download,
  },
  {
    id: "ai-channel",
    label: "AI 渠道",
    subtitle: "为智聊与 AI 助手配置独立服务商、API Key 与可见模型",
    hint: "项目 AI 的服务商、Key 与模型",
    group: "cloud",
    icon: Bot,
  },
  {
    id: "translate-api",
    label: "翻译接口",
    subtitle: "配置在线翻译引擎、服务商预设与推理延迟优化",
    hint: "在线翻译接口与模型配置",
    group: "cloud",
    icon: Languages,
  },
  {
    id: "backup",
    label: "备份与恢复",
    subtitle: "基于自有 Cloudflare Worker + KV 的端到端加密云备份",
    hint: "Cloudflare 加密备份与还原",
    group: "cloud",
    icon: Cloud,
  },
  {
    id: "speech",
    label: "语音朗读",
    subtitle: "调整译文与笔记朗读的系统音色、语速与音量",
    hint: "朗读音色、语速与音量",
    group: "assist",
    icon: Volume2,
  },
];
