/*
 * 版本更新日志弹窗。
 *
 * 数据源是 src/data/changelog.ts（随源码发布的内置记录）。入口有两处：
 * - 设置 → 通用与保存 → 关于与在线更新 里的「更新日志」按钮；
 * - 检查更新发现新版本 / 下载完成时，可在结果行上查看该版本写了什么。
 *
 * 只服务这一个弹窗，跟着模块目录放，不进 @/components/ui 组件库；
 * 外壳直接用 AppDialog（固定顶栏 + 滚动正文 + 关闭键 / Esc / 遮罩都由原语托管）。
 */
import { History } from "lucide-react";
import { useEffect, useState } from "react";
import { AppDialog } from "@/components/ui/AppDialog";
import { platform } from "@/platform";
import {
  CHANGELOG,
  releasesAfter,
  type ChangelogRelease,
  type ChangelogTag,
} from "@/data/changelog";

export interface ChangelogDialogProps {
  open: boolean;
  onClose: () => void;
  /**
   * 指定要强调的版本（例如「检查更新发现的新版本」）。
   * 不传时按当前应用版本高亮，并把更新日志里比当前版本更新的条目放在最前面提醒。
   */
  highlightVersion?: string | null;
}

const TAG_META: Record<
  ChangelogTag,
  { label: string; className: string }
> = {
  new: { label: "新增", className: "bg-cobalt-wash text-cobalt border-transparent" },
  improve: { label: "优化", className: "bg-ochre-wash text-ochre border-transparent" },
  fix: { label: "修复", className: "bg-jade-wash text-jade border-transparent" },
};

/** 去掉可能带上的 v 前缀，比较时口径统一 */
function bareVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

function versionLabel(release: ChangelogRelease): string {
  return `v${release.version}`;
}

export default function ChangelogDialog({
  open,
  onClose,
  highlightVersion,
}: ChangelogDialogProps) {
  const [appVersion, setAppVersion] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void platform.native
      .getAppVersion()
      .then((version) => {
        if (alive) setAppVersion(String(version ?? "").trim());
      })
      .catch(() => {
        if (alive) setAppVersion("");
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const highlighted = bareVersion(highlightVersion ?? appVersion);
  /*
   * 指定 highlightVersion（检查更新发现的新版本）时只把那一条放最前面提醒；
   * 否则按当前安装版本，把比它更新的记录全部置顶。两者都可能为空 —— 此时保持原顺序。
   */
  const newer = highlightVersion
    ? []
    : highlighted
      ? releasesAfter(highlighted)
      : [];
  const newerVersions = new Set(newer.map((item) => item.version));
  const ordered = [...newer, ...CHANGELOG.filter((item) => !newerVersions.has(item.version))];

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title="更新日志"
      titleIcon={
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-cobalt-wash text-cobalt">
          <History size={16} />
        </span>
      }
      subtitle={
        highlightVersion
          ? `v${bareVersion(highlightVersion)} 的更新内容`
          : appVersion
            ? `当前版本 v${bareVersion(appVersion)}`
            : "按版本查看每个版本的新增、优化与修复"
      }
      width={640}
      height={620}
      dialogName="changelog"
      footerStatus={
        highlighted && newer.length > 0
          ? `有 ${newer.length} 个比当前版本更新的版本`
          : undefined
      }
      footerActions={
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 cursor-pointer items-center rounded-[9px] border border-line bg-sheet px-4 text-[13px] font-semibold text-ink transition-colors hover:bg-wash"
        >
          关闭
        </button>
      }
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 md:px-7">
        {ordered.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-ink-muted">暂无更新记录</p>
        ) : (
          <div className="space-y-4">
            {ordered.map((release) => {
              const isCurrent = highlighted === release.version;
              const isNewer = newerVersions.has(release.version);
              return (
                <section
                  key={release.version}
                  className={`rounded-2xl border p-4 ${
                    isCurrent || isNewer
                      ? "border-cobalt/30 bg-cobalt-wash/40"
                      : "border-line-soft bg-sheet/80"
                  }`}
                >
                  <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[14px] font-bold text-ink">
                        {versionLabel(release)}
                      </h3>
                      {isCurrent && (
                        <span className="inline-flex h-5 items-center rounded-full border border-transparent bg-cobalt-wash px-2 text-[10.5px] font-semibold text-cobalt">
                          当前版本
                        </span>
                      )}
                      {isNewer && (
                        <span className="inline-flex h-5 items-center rounded-full border border-transparent bg-ochre-wash px-2 text-[10.5px] font-semibold text-ochre">
                          新版本
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11.5px] text-ink-muted">
                      {release.date}
                    </span>
                  </header>
                  <p className="mb-2.5 text-[12.5px] leading-relaxed text-ink-muted">
                    {release.summary}
                  </p>
                  <ul className="space-y-1.5">
                    {release.entries.map((entry, index) => {
                      const meta = TAG_META[entry.tag];
                      return (
                        <li
                          key={index}
                          className="flex items-start gap-2 text-[13px] leading-[1.65] text-ink"
                        >
                          <span
                            className={`mt-0.5 inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-[10.5px] font-semibold ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                          <span className="min-w-0 break-words">{entry.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </AppDialog>
  );
}
