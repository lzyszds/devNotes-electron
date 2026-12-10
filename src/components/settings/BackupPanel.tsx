import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Copy,
  Loader2,
  RotateCcw,
  Server,
} from "lucide-react";
import { useNotes } from "../../context/NotesContext";
import {
  DEFAULT_SERVER_URL,
  type CloudflareSyncConfig,
} from "../../utils/cloudflareSync";
import { CLOUDFLARE_WORKER_SCRIPT } from "../../utils/cfWorkerScript";
import { useToast } from "../ui/Toast";
import { confirmAction } from "../ui/ConfirmDialog";
import { Button, FloatingInput, FloatingPasswordInput, Switch } from "../ui";
import {
  SegmentedControl,
  SettingFeedback,
  SettingsHeaderSlot,
  SettingGroup,
  SettingPill,
  SettingRow,
} from "./SettingsPrimitives";
import { loadSyncSecrets } from "../../utils/syncSecrets";

/** Cloudflare 控制台里该去哪里找 SYNC_TOKEN（口令的唯一正本在 Worker 变量里，客户端不保存它） */
const DASHBOARD_WORKERS_URL = "https://dash.cloudflare.com/?to=/:account/workers-and-pages";

/** 口令找回提示：记住口令开关关掉、钥匙串里没存时，用户只能回控制台抄一遍 */
function SyncTokenRecoverTip() {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-[10px] border border-line-soft bg-wash/75 px-3.5 py-2.5 text-[12px] leading-[1.65] text-ink-muted">
      <div className="font-medium text-ink">忘了口令？去 Cloudflare 里找：</div>
      <ol className="mt-1 list-decimal pl-4 space-y-0.5">
        <li>
          打开{" "}
          <a
            href={DASHBOARD_WORKERS_URL}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-cobalt underline decoration-cobalt/40 underline-offset-2 hover:decoration-cobalt"
          >
            Cloudflare 控制台 → Workers &amp; Pages
          </a>
          ，点开上面填的 Worker
        </li>
        <li>
          Settings → Variables and Secrets → 找到{" "}
          <code className="px-1 py-0.5 rounded bg-white/85 border border-line-soft font-mono text-[11px] text-ink">
            SYNC_TOKEN
          </code>
          ，点铅笔图标：值是明文，可以查看和复制
        </li>
        <li>改过 SYNC_TOKEN 后，这里也要填新值，两边必须一致</li>
      </ol>
      <p className="mt-1.5 text-[11.5px] text-ink-muted">
        首次填好后保存一次即可：之后「在本机记住口令」会把口令存进系统钥匙串，下次不用再找
      </p>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(DASHBOARD_WORKERS_URL);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          } catch {
            /* 剪贴板不可用：上面的链接本身可以点 */
          }
        }}
        className="inline-flex items-center gap-1 mt-1.5 text-[11.5px] font-medium text-cobalt underline decoration-cobalt/40 underline-offset-2 hover:decoration-cobalt cursor-pointer"
      >
        {copied ? <Check size={11} className="text-jade" /> : <Copy size={11} />}
        {copied ? "链接已复制" : "复制控制台链接"}
      </button>
    </div>
  );
}

/**
 * 全局设置 · 备份与恢复（纯 Cloudflare 版）
 *
 * 只保留一件事：把加密后的笔记与设置推到「你自己的」Cloudflare Worker + KV，
 * 再从云端拉回来 / 覆盖回本地。
 *
 * 与旧版的区别：
 * - 没有本地 ZIP 打包还原（导出整个 userData 太容易连明文凭据一起带走）；
 * - 没有 Cloudflare API Token / Account ID / KV 直连表单 —— 客户端不再持有任何
 *   账号级凭据，控制台里创建 Worker 与 KV 即可；
 * - 没有本地多版本快照库 —— 备份以云端为准，避免又存一份明文整库。
 */
export default function BackupPanel() {
  const {
    aliveCount,
    cfConfig,
    cfSyncStatus,
    cfSyncMessage,
    updateCfConfig,
    triggerCfTest,
    triggerCfBackup,
    triggerCfPull,
    syncSecretsInfo,
    setSyncRemember,
    dismissLegacyCredentialNotice,
  } = useNotes();

  const [formConfig, setFormConfig] = useState<CloudflareSyncConfig>(cfConfig);
  const [remember, setRememberState] = useState(syncSecretsInfo.remembered);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isOperating, setIsOperating] = useState(false);
  const [copied, setCopied] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    setFormConfig(cfConfig);
  }, [cfConfig]);

  useEffect(() => {
    setRememberState(syncSecretsInfo.remembered);
  }, [syncSecretsInfo.remembered]);

  /*
   * 「记住口令」默认开启。
   *
   * 以前是默认关：口令只活在本次运行里，重启就得回 Cloudflare 控制台翻 SYNC_TOKEN，
   * 用户实际就是每次都在忘。钥匙串可用时默认写进去（用户仍可随时关掉，关掉会清钥匙串）。
   * 只处理「还没存过」的情况：存过就尊重现有选择；系统没有钥匙串时保持 false。
   */
  const rememberDefaultAppliedRef = useRef(false);
  const rememberTouchedRef = useRef(false);
  useEffect(() => {
    if (!rememberDefaultAppliedRef.current) {
      if (!syncSecretsInfo.available || syncSecretsInfo.remembered) return;
      rememberDefaultAppliedRef.current = true;
    }
    // 只用「用户还没亲手改过」的默认值；改过就别用状态再覆盖他的选择
    if (!rememberTouchedRef.current) setRememberState(true);
  }, [syncSecretsInfo.available, syncSecretsInfo.remembered]);

  const isConfigured = Boolean(
    cfConfig.enabled && cfConfig.workerUrl && cfConfig.workerToken
  );

  const handleCopyWorkerScript = async () => {
    try {
      await navigator.clipboard.writeText(CLOUDFLARE_WORKER_SCRIPT);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("复制失败，请手动全选脚本", "error");
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      /* 口令可能还只在表单里（用户刚粘上没保存），所以用表单态测，而不是已保存的配置 */
      setTestResult(await triggerCfTest(formConfig));
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "测试失败",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveConfig = async () => {
    await updateCfConfig(formConfig, remember);
    // 记住口令默认开启后，用户可能先填 Worker/口令就保存；此前没存过口令的话，
    // 主进程还是「本次运行有效」，这里补一次「记住」把它落到钥匙串
    if (remember && !syncSecretsInfo.remembered) {
      await setSyncRemember(true);
    }
    /*
     * 回读主进程的真实状态再报结果。
     *
     * 钥匙串写入可能静默失败（钥匙串被锁、访问被拒、系统根本没有钥匙串），而界面
     * 早先只看「用户勾了记住」就报「已写入本机钥匙串」—— 用户以为存好了，重启照样
     * 得重填，正是反馈里说的那个症状。现在以主进程回读为准，失败就明说。
     */
    const actual = remember ? await loadSyncSecrets() : null;
    if (remember && !actual?.remembered) {
      setTestResult({
        ok: false,
        message:
          "配置已保存，但口令没能写进系统钥匙串（钥匙串被锁定或拒绝了访问），重启后需要重新填写",
      });
      return;
    }
    setTestResult({
      ok: true,
      message: remember
        ? "配置已保存，口令已写入本机钥匙串"
        : "配置已保存（口令仅在本次运行有效）",
    });
  };

  const runOperation = async (task: () => Promise<unknown>) => {
    setIsOperating(true);
    try {
      await task();
    } finally {
      setIsOperating(false);
    }
  };

  const handleBackup = () => runOperation(() => triggerCfBackup());

  const handlePullMerge = () => runOperation(() => triggerCfPull("merge"));

  const handlePullOverwrite = () => {
    void confirmAction({
      title: "确认用云端备份覆盖本地全部笔记？",
      description: "警告：将用云端备份完全覆盖本地全部笔记，本地未同步内容将丢失。",
      confirmLabel: "覆盖本地",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      void runOperation(() => triggerCfPull("overwrite"));
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 旧凭据泄漏提醒：只提示一次，用户确认后收起 */}
      {syncSecretsInfo.legacyDropped.length > 0 && (
        <div className="p-3.5 rounded-[10px] border border-[#FDE68A] bg-ochre-wash flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-ochre shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 text-[12px] leading-relaxed text-[#92400E]">
            <div className="font-semibold text-[13px]">
              已清理旧版明文保存的 Cloudflare 凭据
            </div>
            <p className="mt-1">
              检测到配置里存有{" "}
              <span className="font-mono">
                {syncSecretsInfo.legacyDropped.join(" / ")}
              </span>
              ，已从本机配置中删除。这些值曾在开源仓库中暴露过，
              <strong>请立刻到 Cloudflare 控制台把它们 Revoke 掉</strong>
              ，再按下方步骤重新部署 Worker。
            </p>
          </div>
          <button
            type="button"
            onClick={dismissLegacyCredentialNotice}
            className="text-[12px] text-[#92400E] hover:text-[#78350F] font-semibold shrink-0 cursor-pointer"
          >
            知道了
          </button>
        </div>
      )}

      {/* 连接状态 + 手动操作 */}
      <SettingGroup
        title="同步状态"
        meta={
          cfConfig.lastSyncTime
            ? `上次备份 ${new Date(cfConfig.lastSyncTime).toLocaleString()}`
            : "暂无备份记录"
        }
      >
        <SettingRow
          settingId="backup-actions"
          label={
            <span className="inline-flex items-center gap-2">
              {isConfigured ? "云端备份已就绪" : "尚未配置云端备份"}
              <SettingPill tone={isConfigured ? "green" : "neutral"}>
                {isConfigured ? "加密上传" : "未启用"}
              </SettingPill>
            </span>
          }
          description={
            isConfigured
              ? "笔记与设置在本机加密后存进你自己的 Cloudflare KV，云端只见到密文"
              : "填好 Worker 地址与同步口令并保存后即可启用"
          }
        >
          <div className="flex items-center gap-2">
            <span className="hidden sm:flex flex-col items-end leading-tight mr-1">
              <span className="text-[13.5px] font-semibold font-mono text-ink">
                {aliveCount}
              </span>
              <span className="text-[11px] text-ink-muted">篇本地文档</span>
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={isOperating || !isConfigured}
              onClick={() => void handleBackup()}
            >
              {isOperating ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <CloudUpload size={13} />
              )}
              立即备份
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={isOperating || !isConfigured}
              onClick={() => void handlePullMerge()}
            >
              <CloudDownload size={13} />
              拉取并合并
            </Button>
          </div>
        </SettingRow>

        <SettingRow
          label={
            <span className="inline-flex items-center gap-2">
              <RotateCcw size={13} className="text-danger" />
              以云端覆盖本地
            </span>
          }
          description="清空本地笔记并对齐云端版本，执行前请确认云端已是最新备份；不可撤销"
        >
          <Button
            variant="destructive"
            size="sm"
            disabled={isOperating || !isConfigured}
            onClick={handlePullOverwrite}
          >
            覆盖本地
          </Button>
        </SettingRow>

        {cfSyncMessage && (
          <SettingRow
            label="最近一次同步结果"
            description={cfSyncMessage}
            badge={
              <SettingPill
                tone={
                  cfSyncStatus === "error"
                    ? "red"
                    : cfSyncStatus === "success"
                    ? "green"
                    : "amber"
                }
              >
                {cfSyncStatus === "error"
                  ? "失败"
                  : cfSyncStatus === "success"
                  ? "成功"
                  : "进行中"}
              </SettingPill>
            }
          />
        )}
      </SettingGroup>

      {/* ================= 接入设置 ================= */}
      <SettingGroup
        title="接入设置"
        meta={
          syncSecretsInfo.available
            ? "口令可写入系统钥匙串"
            : "当前系统无钥匙串"
        }
      >
        <SettingRow
          settingId="backup-worker"
          label="开启云端备份"
          description="允许本机与你自己部署的 Cloudflare Worker 通信"
        >
          <Switch
            ariaLabel="开启云端备份"
            checked={Boolean(formConfig.enabled)}
            onChange={(checked) =>
              setFormConfig((prev) => ({ ...prev, enabled: checked }))
            }
          />
        </SettingRow>

        <SettingRow
          stack
          label="Worker 地址"
          description="部署在你账号下的 Worker 域名，结尾通常带 .workers.dev"
        >
          <FloatingInput
            mono
            label="Worker 地址"
            value={formConfig.workerUrl}
            onChange={(val) =>
              setFormConfig((prev) => ({
                ...prev,
                workerUrl: val.trim(),
              }))
            }
            placeholder="https://devnotes-sync.<你的子域>.workers.dev"
            spellCheck={false}
            aria-label="Worker 地址"
          />
        </SettingRow>

        <SettingRow
          stack
          label="同步口令"
          badge={
            <span className="text-[11.5px] font-normal text-ink-muted">
              Worker 的 SYNC_TOKEN
            </span>
          }
          description="部署 Worker 时在 Variables and Secrets 里配置的同一个口令（建议随机 64 位）"
        >
          <SyncTokenRecoverTip />
          <FloatingPasswordInput
            label="同步口令（SYNC_TOKEN）"
            value={formConfig.workerToken}
            onChange={(val) =>
              setFormConfig((prev) => ({
                ...prev,
                workerToken: val.trim(),
              }))
            }
            placeholder="部署 Worker 时生成的随机口令（≥32 位）"
            autoComplete="off"
            spellCheck={false}
            aria-label="同步口令"
          />
        </SettingRow>

        <SettingRow
          label="在本机记住口令"
          description="存进系统钥匙串，明文配置文件与日志里都不出现"
          disabled={!syncSecretsInfo.available}
        >
          <Switch
            ariaLabel="在本机记住口令"
            checked={remember}
            disabled={!syncSecretsInfo.available}
            onChange={(checked) => {
              rememberTouchedRef.current = true;
              setRememberState(checked);
              void setSyncRemember(checked);
            }}
          />
        </SettingRow>

        <SettingRow
          label="同步 AI / 翻译 API 密钥"
          description="默认关闭，密钥只留在本机。开启后用同一把同步口令派生密钥单独加密再上云"
        >
          <Switch
            ariaLabel="同步 AI / 翻译 API 密钥"
            checked={Boolean(formConfig.syncApiKeys)}
            onChange={(checked) =>
              setFormConfig((prev) => ({ ...prev, syncApiKeys: checked }))
            }
          />
        </SettingRow>

        <SettingRow
          stack
          label="备用加密口令"
          description="留空则沿用同步口令。笔记与设置离开本机前用 AES-256-GCM 加密，Worker 和 KV 只见到密文，两端口令必须一致"
        >
          <FloatingPasswordInput
            label="备用加密口令（留空沿用同步口令）"
            value={formConfig.encryptionPassword || ""}
            onChange={(encryptionPassword) =>
              setFormConfig((prev) => ({
                ...prev,
                encryptionPassword,
              }))
            }
            placeholder="输入独立加密口令"
            autoComplete="off"
            spellCheck={false}
            aria-label="备用加密口令"
          />
        </SettingRow>
      </SettingGroup>

      {/* ================= 自动化策略 ================= */}
      <SettingGroup title="自动化">
        <SettingRow
          settingId="backup-auto"
          label="周期性自动备份"
          description="按固定间隔把最新内容加密推送到 Cloudflare"
        >
          <Switch
            ariaLabel="周期性自动备份"
            checked={Boolean(cfConfig.autoBackupEnabled)}
            onChange={(checked) =>
              void updateCfConfig({ autoBackupEnabled: checked })
            }
          />
        </SettingRow>

        <SettingRow sub label="备份频率" disabled={!cfConfig.autoBackupEnabled}>
          <SegmentedControl
            value={cfConfig.autoBackupIntervalMinutes || 10}
            options={[5, 10, 15, 30, 60].map((mins) => ({
              value: mins,
              label: `${mins} 分钟`,
            }))}
            onChange={(mins) =>
              void updateCfConfig({ autoBackupIntervalMinutes: mins })
            }
          />
        </SettingRow>

        <SettingRow
          label="停止编辑后自动上传"
          description="停止编辑 3 秒后静默推送一次，避免手动忘记备份"
        >
          <Switch
            ariaLabel="停止编辑后自动上传"
            checked={Boolean(cfConfig.autoSync)}
            onChange={(checked) => void updateCfConfig({ autoSync: checked })}
          />
        </SettingRow>

        <SettingRow
          label="启动时自动拉取合并"
          description="每次打开 devNotes 先与云端合流，换机器接着用"
        >
          <Switch
            ariaLabel="启动时自动拉取合并"
            checked={Boolean(cfConfig.autoSyncOnStartup)}
            onChange={(checked) =>
              void updateCfConfig({ autoSyncOnStartup: checked })
            }
          />
        </SettingRow>
      </SettingGroup>

      {/* ================= 部署指引 ================= */}
      <SettingGroup title="部署自己的 Worker" meta="整个过程约 3 分钟">
        <details className="group" data-setting-id="backup-deploy">
          <summary className="px-4 py-3 flex items-center gap-2 text-[13px] font-medium text-ink cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden hover:bg-wash transition-colors">
            <ChevronRight
              size={14}
              className="text-ink-muted transition-transform group-open:rotate-90 shrink-0"
            />
            <Server size={14} className="text-ink-muted shrink-0" />
            <span className="flex-1 min-w-0">为什么这套方案不会再泄漏</span>
            <SettingPill>展开步骤</SettingPill>
          </summary>

          <div className="px-4 pb-4 pt-1 flex flex-col gap-3.5 border-t border-line-soft">
            <p className="text-[12px] leading-relaxed text-ink-muted mt-3">
              客户端只保存「Worker 地址 + 同步口令」，
              <strong className="text-ink">
                不再保存 Cloudflare API Token
              </strong>
              ； 笔记在本地加密后上传，Worker 与 KV
              只看得到密文。仓库开源也拿不到账号凭据，
              抓到的密文没有口令也解不开。
            </p>

            <ol className="text-[12px] text-ink-2 leading-relaxed space-y-2 list-decimal list-inside marker:text-faint">
              <li>
                Workers &amp; Pages → Create application → Start with Hello
                World，命名如 <span className="font-mono">devnotes-sync</span>
                ，Deploy。
              </li>
              <li>
                进入 Worker → Edit Code，全选删掉模板，粘贴下面的脚本，Deploy。
              </li>
              <li>
                Workers KV（Storage &amp; Databases 下）→ Create
                instance，名字如 <span className="font-mono">devnotes-kv</span>
                。
              </li>
              <li>
                Worker → Bindings → Add binding → KV namespace，变量名必须是{" "}
                <span className="font-mono">SYNC_KV</span>。
              </li>
              <li>
                Worker → Settings → Variables and Secrets 添加{" "}
                <strong>Secret</strong> 类型{" "}
                <span className="font-mono">SYNC_TOKEN</span>（建议用随机 64
                位），把值填回上面的「同步口令」。
              </li>
              <li>
                把 Worker 地址填回上面「Worker
                地址」，点「测试连接」。浏览器打开{" "}
                <span className="font-mono">/health</span> 看到{" "}
                <span className="font-mono">storage: true</span> 才说明 KV
                绑好了。
              </li>
            </ol>

            <div className="relative">
              <div className="flex items-center justify-between gap-3 pb-1.5">
                <span className="text-[11.5px] text-ink-muted">
                  Worker 网关脚本（与仓库 cloudflare/sync-worker 同源）
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopyWorkerScript()}
                  className="shrink-0"
                >
                  {copied ? (
                    <>
                      <Check size={13} className="text-jade" />
                      <span className="text-jade font-semibold">
                        已复制
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy size={13} />
                      复制脚本
                    </>
                  )}
                </Button>
              </div>
              <pre className="p-3.5 rounded-[10px] border border-line-soft bg-wash/85 text-ink-2 font-mono text-[11px] leading-5 max-h-56 overflow-y-auto overscroll-contain select-text">
                {CLOUDFLARE_WORKER_SCRIPT}
              </pre>
            </div>

            {DEFAULT_SERVER_URL ? null : (
              <p className="text-[11.5px] text-ink-muted">
                说明：旧版预置的第三方服务器地址已移除，必须填写你自己部署的
                Worker。
              </p>
            )}
          </div>
        </details>
      </SettingGroup>

      {/*
        测试/保存结论放在面板里而不是顶栏：SettingsHeaderSlot 的 status 在窄窗口
        会整段隐藏，而「口令没写进钥匙串」这类结论丢了就等于骗用户。
      */}
      {testResult && (
        <SettingFeedback tone={testResult.ok ? "ok" : "err"}>
          {testResult.message}
        </SettingFeedback>
      )}

      <SettingsHeaderSlot
        status={
          remember
            ? "口令保存在系统钥匙串，随保存一起生效"
            : "口令仅本次运行有效，重启后需重新填写"
        }
      >
        <Button
          variant="outline"
          size="sm"
          disabled={isTesting}
          onClick={() => void handleTestConnection()}
        >
          {isTesting && <Loader2 size={13} className="animate-spin" />}
          测试连接
        </Button>
        <Button variant="default" size="sm" onClick={() => void handleSaveConfig()}>
          保存设置
        </Button>
      </SettingsHeaderSlot>
    </div>
  );
}
