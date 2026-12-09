import { platform } from '../../platform'
import { useCallback, useEffect, useState } from "react";
import {
  Accessibility,
  Check,
  ExternalLink,
  RefreshCw,
  Shield,
} from "lucide-react";
import { Button } from "../ui";
import { SettingPill } from "./SettingsPrimitives";

type PermissionState = {
  accessibilitySupported: boolean;
  accessibility: boolean;
  pasteAvailable: boolean;
  platform: string;
};

/**
 * 全局设置 · 系统权限。
 *
 * 面板只做三件事：把系统里「这台机器到底给了哪些权限」照实列出来、
 * 缺的时候给一条直达系统设置的路径、并说明应用不会越界做什么。
 * 状态每次进入都重新读一次 —— 用户很可能刚刚在系统设置里点完授权再回来。
 */
export default function PermissionsPanel() {
  const [state, setState] = useState<PermissionState | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setState((await platform.native.permissionsGet()) ?? null);
    } catch {
      // Web / 移动端没有这项能力：当作「此平台没有该状态」展示，不要让面板抛穿成空屏
      setState(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** 打开 macOS 系统设置的「通知」面板 */
  const openNotificationSettings = () => {
    void platform.shell
      .openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension')
      .catch(() => {});
  };

  const request = async () => {
    await platform.native.permissionsRequestAccessibility();
    await refresh();
  };

  const supported = state?.accessibilitySupported ?? false;
  const granted = state?.accessibility ?? false;

  const accessibilityPill = !state ? (
    <SettingPill>读取中…</SettingPill>
  ) : !supported ? (
    <SettingPill>系统不需要</SettingPill>
  ) : granted ? (
    <SettingPill tone="green">
      <Check size={11} />
      已授权
    </SettingPill>
  ) : (
    <SettingPill tone="amber">未授权</SettingPill>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* 左侧 6 列：辅助功能权限 */}
      <div
        data-setting-id="perm-accessibility"
        className="lg:col-span-6 p-4 rounded-2xl sb-well flex flex-col justify-between gap-4"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
                {state ? `当前平台：${state.platform}` : "桌面权限状态"}
              </div>
              <h3 className="text-[13.5px] font-bold text-ink mt-0.5">
                辅助功能 (Accessibility)
              </h3>
            </div>
            {state ? accessibilityPill : <SettingPill>检测中</SettingPill>}
          </div>

          {!state ? (
            <p className="text-[12px] text-ink-muted leading-relaxed">
              {platform.native
                ? "正在读取权限状态…"
                : "浏览器环境无法读取桌面系统权限，桌面端打包运行后这里会列出实际授权情况。"}
            </p>
          ) : (
            <p className="text-[12px] text-ink-muted leading-relaxed">
              用于把剪贴板内容自动粘贴到其他应用。拒绝授权也不影响复制与手动粘贴；辅助功能是唯一敏感项，关掉后其余能力一切照常。
            </p>
          )}

          <div
            data-setting-id="perm-privacy"
            className="p-3 rounded-xl bg-sheet/80 border border-line-soft text-[11.5px] text-ink-muted leading-relaxed flex items-start gap-2"
          >
            <Shield size={13} className="text-ink-muted shrink-0 mt-0.5" />
            <span>
              <strong className="text-ink font-semibold">按需授权 · 只读不扫描：</strong>
              应用不会后台扫描全盘，也不会擅自修改系统设置，用不到的权限可以不授权。
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line-soft">
          {state && (
            <Button
              variant="default"
              size="sm"
              onClick={() => void refresh()}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              刷新权限状态
            </Button>
          )}
          {state && supported && !granted && (
            <>
              <Button variant="outline" size="sm" onClick={() => void request()}>
                请求授权
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void platform.native.clipboardOpenAccessibility()
                }
              >
                <ExternalLink size={13} />
                打开系统设置
              </Button>
            </>
          )}
          {state && granted && (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-jade ml-1">
              <Check size={14} />
              已可用
            </span>
          )}
        </div>
      </div>

      {/* 右侧 6 列：系统通知 */}
      <div
        data-setting-id="perm-notification"
        className="lg:col-span-6 p-4 rounded-2xl sb-well flex flex-col justify-between gap-4"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10.5px] font-mono font-bold text-ink-muted tracking-wider">
                系统通知
              </div>
              <h3 className="text-[13.5px] font-bold text-ink mt-0.5">
                系统提醒通知
              </h3>
            </div>
            <SettingPill tone="amber">需系统开启</SettingPill>
          </div>

          <p className="text-[12px] text-ink-muted leading-relaxed">
            定时任务、日历事项、行情巡检、更新就绪等提醒均走系统通知。macOS 要求应用必须 code-signed，未签名的开发版不会弹出授权框。
          </p>

          <div className="p-3 rounded-xl bg-sheet/80 border border-line-soft text-[11.5px] text-ink-muted leading-relaxed flex items-start gap-2">
            <Accessibility size={13} className="text-ink-muted shrink-0 mt-0.5" />
            <span>
              若收不到系统横幅，请点下方按钮打开系统设置，确认 Electron 已允许通知，且未开启专注 / 勿扰模式。
            </span>
          </div>
        </div>

        <div className="pt-2 border-t border-line-soft">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void openNotificationSettings()}
          >
            <ExternalLink size={13} />
            打开系统通知设置
          </Button>
        </div>
      </div>
    </div>
  );
}
