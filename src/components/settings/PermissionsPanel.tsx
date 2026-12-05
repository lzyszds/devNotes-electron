import { platform } from '../../platform'
import { useCallback, useEffect, useState } from "react";
import {
  Accessibility,
  Check,
  ExternalLink,
  RefreshCw,
  Shield,
} from "lucide-react";
import {
  SettingButton,
  SettingGroup,
  SettingPill,
  SettingRow,
} from "./SettingsPrimitives";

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

  /**
   * 整组都按「注释行」处理：这几条只是承诺与说明，不是可操作项。
   * 复用 SettingRow 的 min-h 会拖出一段空白，所以传 className 收高。
   */
  const noteRowClass = "min-h-0 py-2.5";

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
    <div className="flex flex-col gap-4">
      {!state ? (
        <SettingGroup title="权限状态">
          <div className="px-4 py-6 text-[12.5px] text-[var(--cf-muted)]">
            {platform.native
              ? "正在读取权限状态…"
              : "浏览器环境无法读取桌面系统权限，桌面端打包运行后这里会列出实际授权情况。"}
          </div>
        </SettingGroup>
      ) : (
        <SettingGroup title="权限状态" meta={`当前平台：${state.platform}`}>
          <SettingRow
            settingId="perm-accessibility"
            label="辅助功能 (Accessibility)"
            badge={accessibilityPill}
            description="用于把剪贴板内容自动粘贴到其他应用。拒绝授权也不影响复制与手动粘贴。"
          >
            {supported && !granted && (
              <div className="flex items-center gap-2">
                <SettingButton variant="primary" onClick={() => void request()}>
                  请求授权
                </SettingButton>
                <SettingButton
                  onClick={() =>
                    void platform.native.clipboardOpenAccessibility()
                  }
                >
                  <ExternalLink size={13} />
                  打开系统设置
                </SettingButton>
              </div>
            )}
            {granted && (
              <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--cf-jade)]">
                <Check size={14} />
                已可用
              </span>
            )}
          </SettingRow>

          <SettingRow
            label="刷新权限状态"
            description="在系统设置里刚改过授权时，点这里重新读取一次"
          >
            <SettingButton onClick={() => void refresh()} disabled={loading}>
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              刷新
            </SettingButton>
          </SettingRow>
        </SettingGroup>
      )}

      <SettingGroup title="按需授权">
        <SettingRow
          settingId="perm-privacy"
          className={noteRowClass}
          label={
            <span className="inline-flex items-center gap-2 text-[13px] text-[var(--cf-ink-2)]">
              <Shield size={13} className="text-[var(--cf-muted)]" />
              只读、不扫描、不改系统设置
            </span>
          }
          description="开发环境检查只读取命令的版本与路径；应用不会后台扫描全盘，也不会擅自修改系统设置。用不到的权限可以不授权。"
        />
        <SettingRow
          className={noteRowClass}
          label={
            <span className="inline-flex items-center gap-2 text-[13px] text-[var(--cf-ink-2)]">
              <Accessibility size={13} className="text-[var(--cf-muted)]" />
              辅助功能是唯一敏感项
            </span>
          }
          description="只有「自动粘贴到其他应用」需要它；关掉后其余能力一切照常。"
        />
      </SettingGroup>

      <SettingGroup title="系统通知">
        <SettingRow
          settingId="perm-notification"
          label="系统提醒通知"
          description={
            "定时任务、日历事项、行情巡检、更新就绪等提醒都走系统通知。macOS 要求应用必须 code-signed，未签名的开发版不会弹出通知授权框。若收不到系统横幅，请点下方按钮打开系统设置，确认 Electron（开发模式下显示为 Electron）已允许通知，且未开启专注/勿扰模式。"
          }
          badge={<SettingPill>需系统开启</SettingPill>}
        >
          <SettingButton variant="secondary" onClick={() => void openNotificationSettings()}>
            <ExternalLink size={13} />
            打开系统通知设置
          </SettingButton>
        </SettingRow>
      </SettingGroup>
    </div>
  );
}
