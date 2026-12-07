import { useRef, useState } from "react";
import { Cloud, Loader2, RotateCcw, Upload } from "lucide-react";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui";
import { useNotes } from "../../context/NotesContext";
import { useUiPrefsStore } from "../../store/uiPrefsStore";
import { compressAvatarToDataUrl } from "../../utils/imageCompress";
import { useToast } from "../ui/Toast";

export interface UserAvatarControlProps {
  onOpenCloudSettings: () => void;
}

/**
 * 顶栏右上角头像控件。
 *
 * 规则：
 * - 只有用户已配置并启用 Cloudflare 同步时，才允许上传并展示云端自定义头像（256×256 WebP，
 *   随端到端加密快照存放在云端 KV，跨设备拉取自动同步）；
 * - 若尚未设置云端同步，则不允许上传，头像始终显示默认「本」。
 */
export default function UserAvatarControl({
  onOpenCloudSettings,
}: UserAvatarControlProps) {
  const { cfConfig, triggerCfBackup } = useNotes();
  const { showToast } = useToast();
  const userAvatar = useUiPrefsStore((s) => s.userAvatar);
  const setUserAvatar = useUiPrefsStore((s) => s.setUserAvatar);

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isCloudConfigured = Boolean(
    cfConfig.enabled &&
      cfConfig.workerUrl.trim() &&
      cfConfig.workerToken.trim().length >= 32,
  );

  // 未配置云端时一律显示默认「本」
  const displayAvatar = isCloudConfigured && userAvatar ? userAvatar : "";

  const handlePickFile = () => {
    if (!isCloudConfigured || busy) return;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!isCloudConfigured) {
      showToast("请先配置并开启云端同步后再上传头像", "error");
      return;
    }

    const prevAvatar = userAvatar;
    setBusy(true);
    try {
      const dataUrl = await compressAvatarToDataUrl(file);
      // 先写入 store，保证本次 triggerCfBackup 收集设置时能把新头像一并加密上传
      setUserAvatar(dataUrl);
      const res = await triggerCfBackup();
      if (!res.success) {
        setUserAvatar(prevAvatar);
        showToast(res.message || "头像上传云端失败", "error");
        return;
      }
      showToast("头像已更新并上传至云端", "default");
    } catch (err) {
      setUserAvatar(prevAvatar);
      showToast(
        err instanceof Error ? err.message : "头像处理失败，请重试",
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResetAvatar = async () => {
    if (!isCloudConfigured || !userAvatar || busy) return;
    const prevAvatar = userAvatar;
    setBusy(true);
    try {
      setUserAvatar("");
      const res = await triggerCfBackup();
      if (!res.success) {
        setUserAvatar(prevAvatar);
        showToast(res.message || "云端同步失败，未恢复默认头像", "error");
        return;
      }
      showToast("已恢复默认头像并同步至云端", "default");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="relative w-7 h-7 rounded-full overflow-hidden grid place-items-center bg-notion-char text-white text-[11px] font-semibold select-none ring-1 ring-black/[0.08] hover:ring-cobalt/40 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/50"
          title={
            displayAvatar
              ? "自定义头像（已同步云端）"
              : isCloudConfigured
                ? "点击上传云端头像"
                : "默认头像（未设置云端）"
          }
          aria-label="用户头像"
        >
          {displayAvatar ? (
            <img
              src={displayAvatar}
              alt="用户头像"
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <span>本</span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-64 p-3.5 rounded-2xl">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          onChange={handleFileChange}
          className="hidden"
        />

        <div className="flex items-center gap-3">
          <div className="h-12 w-12 shrink-0 rounded-full overflow-hidden grid place-items-center bg-notion-char text-white text-base font-semibold ring-1 ring-black/[0.08] select-none">
            {displayAvatar ? (
              <img
                src={displayAvatar}
                alt="用户头像预览"
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <span>本</span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-ink truncate">
              {displayAvatar ? "云端自定义头像" : "默认工作区头像"}
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">
              {isCloudConfigured
                ? busy
                  ? "正在压缩并加密上传…"
                  : "已连接 Cloudflare，头像随加密快照云端存储"
                : "当前未设置云端同步，暂不上传，保持默认显示"}
            </p>
          </div>
        </div>

        <div className="mt-3 pt-2.5 border-t border-line-soft flex items-center gap-2">
          {isCloudConfigured ? (
            <>
              <Button
                type="button"
                size="xs"
                className="flex-1"
                disabled={busy}
                onClick={handlePickFile}
              >
                {busy ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Upload />
                )}
                <span>{displayAvatar ? "更换头像" : "上传头像"}</span>
              </Button>
              {userAvatar && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={handleResetAvatar}
                  title="恢复默认「本」头像"
                >
                  <RotateCcw />
                  <span>默认</span>
                </Button>
              )}
            </>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="w-full"
              onClick={() => {
                setOpen(false);
                onOpenCloudSettings();
              }}
            >
              <Cloud />
              <span>去设置云端同步</span>
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
