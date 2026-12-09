import { platform } from '../../platform'
import { useCallback, useContext, useEffect, useState } from "react";
import { Download, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "../ui";
import {
  SettingFeedback,
  SettingGroup,
  SettingPill,
  SettingRow,
  SettingsChromeContext,
} from "./SettingsPrimitives";

/*
 * 形状与 electron/resources.ts 的 ResourceStatus / ResourceProgress 一致，这里照抄
 * 而不是 import：渲染层的类型图不该牵进主进程模块（那份文件 import 了 electron 与 fs）。
 */
type ResourceState = "ready" | "missing" | "downloading" | "error";

interface ResourceStatus {
  id: string;
  name: string;
  description: string;
  version: string;
  state: ResourceState;
  path: string;
  sizeBytes?: number;
  error?: string;
  redownloadBlocked?: string;
}

interface ResourceProgress {
  id: string;
  percent?: number;
  message?: string;
}

const STATE_PILL: Record<
  ResourceState,
  { tone: "green" | "neutral" | "amber" | "red"; text: string }
> = {
  ready: { tone: "green", text: "已就绪" },
  missing: { tone: "neutral", text: "未下载" },
  downloading: { tone: "amber", text: "下载中" },
  error: { tone: "red", text: "下载失败" },
};

/** 字节数给人看的写法；内核几十 MB，KB 级精度没有意义 */
function formatSize(bytes?: number): string | null {
  if (bytes === undefined) return null;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/**
 * 全局设置 · 资源下载。
 *
 * 只做两件事：把「本机还缺哪些插件」如实列出来，并给一个手动补齐的入口。
 * 刻意不做「自动下载」—— 用户装完应用不该在后台被拉几十 MB，缺什么由他自己点。
 *
 * 面板切走时并不卸载（设置弹窗按 visitedSections 保活），所以每次切回来都重读一次：
 * 用户很可能刚在别处开过代理，内核状态已经变了。
 */
export default function ResourcesPanel() {
  const { active } = useContext(SettingsChromeContext);
  const [items, setItems] = useState<ResourceStatus[] | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<Record<string, ResourceProgress>>({});
  const [notice, setNotice] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await platform.native.resourcesList();
      setItems(list ?? []);
      setUnsupported(false);
    } catch {
      // Web / 移动端没有这项能力：整组按「此平台没有该状态」展示，别让面板抛穿成空屏
      setUnsupported(true);
      setItems(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  // 进度订阅只挂一次：面板被切走时下载仍在主进程跑，回来时进度不能丢
  useEffect(() => {
    try {
      return platform.native.onResourcesProgress((next) => {
        setProgress((prev) => ({ ...prev, [next.id]: next }));
      });
    } catch {
      return undefined;
    }
  }, []);

  const handleDownload = async (item: ResourceStatus, force: boolean) => {
    setNotice(null);
    setProgress((prev) => ({
      ...prev,
      [item.id]: { id: item.id, message: "正在准备下载…" },
    }));
    try {
      const result = await platform.native.resourcesDownload(item.id, force);
      if (result?.ok) {
        setNotice({ tone: "ok", text: `${item.name} 已下载到本机` });
      } else {
        setNotice({ tone: "err", text: result?.error || "下载失败" });
      }
    } catch (err) {
      setNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "下载失败",
      });
    } finally {
      setProgress((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      void refresh();
    }
  };

  if (unsupported) {
    return (
      <div className="flex flex-col gap-4">
        <SettingGroup title="可下载资源">
          <div className="px-4 py-6 text-[12.5px] text-ink-muted">
            当前环境无法管理本机插件（只有桌面端打包版支持），切回桌面端后这里会列出实际安装情况。
          </div>
        </SettingGroup>
      </div>
    );
  }

  const missingCount = (items ?? []).filter(
    (item) => item.state === "missing" || item.state === "error"
  ).length;

  return (
    <div className="flex flex-col gap-4">
      {/*
        完成/失败结论放这里而不是只靠进度条：进度条跑完并不等于可用（校验、解压都可能失败），
        而下载是后台任务，用户可能已经切走 —— 需要一个不抢焦点也能被读到的结论。
      */}
      {notice && <SettingFeedback tone={notice.tone}>{notice.text}</SettingFeedback>}

      <SettingGroup
        title="可下载资源"
        meta={
          items === null
            ? "读取中…"
            : missingCount > 0
            ? `${missingCount} 项待下载`
            : "全部就绪"
        }
      >
        {(items ?? []).map((item) => {
          const running = progress[item.id];
          const pill = STATE_PILL[running ? "downloading" : item.state];
          const size = formatSize(item.sizeBytes);
          return (
            <SettingRow
              key={item.id}
              settingId={`resource-${item.id}`}
              label={
                <span className="inline-flex items-center gap-2">
                  {item.name}
                  <SettingPill tone={pill.tone}>{pill.text}</SettingPill>
                  <span className="font-mono text-[11.5px] font-normal text-ink-muted">
                    v{item.version}
                  </span>
                </span>
              }
              description={item.description}
              stack
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-[11.5px] text-ink-muted">
                  <span className="shrink-0">安装位置</span>
                  <span className="font-mono break-all select-text">
                    {item.path}
                  </span>
                  {size && <span className="shrink-0">· {size}</span>}
                </div>

                {running && (
                  <div className="flex flex-col gap-1.5">
                    {/*
                      用原生 <progress>：无障碍语义（role=progressbar、值的播报）由浏览器
                      提供，手搓 div 版本要自己补 aria。百分比未知时不传 value，
                      浏览器自动进入不确定态 —— 镜像回退与校验阶段本来就没有百分比可报。
                      不加 tabindex、不抢焦点：它不是可交互控件。
                    */}
                    <progress
                      className="w-full h-1.5 appearance-none rounded-full bg-wash [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-ink [&::-moz-progress-bar]:bg-ink"
                      max={100}
                      {...(running.percent !== undefined
                        ? { value: running.percent }
                        : {})}
                      aria-label={`${item.name} 下载进度`}
                    />
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-ink-muted">
                      <span className="truncate">
                        {running.message || "下载中…"}
                      </span>
                      {running.percent !== undefined && (
                        <span className="font-mono shrink-0">
                          {running.percent}%
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {item.error && !running && (
                  <p className="text-[11.5px] text-danger break-all">
                    {item.error}
                  </p>
                )}

                {item.redownloadBlocked && !running && (
                  <p className="text-[11.5px] text-ochre">
                    {item.redownloadBlocked}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  {running ? (
                    <Button variant="outline" size="sm" disabled>
                      <Loader2 size={13} className="animate-spin" />
                      下载中
                    </Button>
                  ) : item.state === "ready" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={Boolean(item.redownloadBlocked)}
                      onClick={() => void handleDownload(item, true)}
                    >
                      <RotateCcw size={13} />
                      重新下载
                    </Button>
                  ) : (
                    <Button
                      variant="default"
                      size="sm"
                      onClick={() => void handleDownload(item, false)}
                    >
                      <Download size={13} />
                      {item.state === "error" ? "重试" : "下载"}
                    </Button>
                  )}
                </div>
              </div>
            </SettingRow>
          );
        })}

        {items !== null && items.length === 0 && (
          <div className="px-4 py-6 text-[12.5px] text-ink-muted">
            当前版本没有需要下载的资源。
          </div>
        )}
      </SettingGroup>

      <SettingGroup title="说明">
        <SettingRow
          className="min-h-0 py-2.5"
          label="只在点「下载」时才联网"
          description="应用不会在后台自动拉取任何资源。缺少的资源在使用对应功能时才会报错，届时回到这里补齐即可。"
        />
        <SettingRow
          className="min-h-0 py-2.5"
          label="重新下载不会动正在使用的文件"
          description="资源正在被某个功能占用时（例如此刻代理核心正在运行），「重新下载」会保持禁用，避免把正在跑的二进制换掉。"
        >
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            刷新
          </Button>
        </SettingRow>
      </SettingGroup>
    </div>
  );
}
