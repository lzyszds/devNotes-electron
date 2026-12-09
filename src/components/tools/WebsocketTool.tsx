import { useEffect, useRef, useState } from "react";
import { handleTextareaKeyDown } from "../../utils/textareaIndent";
import { useToolDirty } from "../../utils/toolDirtyBus";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  History,
  Play,
  Square,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useToolHistory } from "../../hooks/useToolHistory";
import { useHistoryContextMenu } from "../../hooks/useHistoryContextMenu";
import {
  BODY_TEXTAREA,
  BTN_ACTIVE,
  Button,
  Input,
  ToolBadge,
  ToolCard,
  ToolCardFooter,
  ToolCardHeader,
  ToolEmpty,
  ToolHistoryOverlay,
  ToolShell,
  CopyButton,
  PreviewButton,
  iconButtonClass,
} from "../ui";
import Tooltip from "../ui/Tooltip";

type MessageLog = {
  id: number;
  type: "system" | "sent" | "received" | "error";
  text: string;
  time: string;
};

const READY_STATE_LABELS = ["已断开", "连接中", "已连接", "正在关闭"];

/** 日志保留条数上限：日志是倒序展示的，超过就丢最旧的（见 appendLog） */
const MAX_LOGS = 300;

/** 每条日志的配色：接收绿、发送蓝、错误红、系统灰 */
const LOG_TONES: Record<MessageLog["type"], string> = {
  received: "bg-emerald-50/70 text-emerald-900",
  sent: "bg-notion-150 text-notion-ink",
  error: "bg-rose-50/70 text-rose-900",
  system: "bg-notion-50 text-notion-muted border border-notion-300",
};

export default function WebsocketTool() {
  const [url, setUrl] = useState("wss://echo.websocket.events");
  const [message, setMessage] = useState("");
  const [logs, setLogs] = useState<MessageLog[]>([]);

  /*
   * 收到新日志就贴底（列表是倒序的，最新在顶部，所以 scrollTop = 0）。
   * 原来挂了个 ref 却从没用过 —— 长连接刷屏时用户得一直手动往上拖。
   * 只在「有新日志」时动，用户自己滚动不会被抢。
   */
  useEffect(() => {
    const newest = logs[0]?.id ?? 0;
    if (newest === lastLogIdRef.current) return;
    lastLogIdRef.current = newest;
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
  }, [logs]);
  const [status, setStatus] = useState<number>(WebSocket.CLOSED);
  const [showHistory, setShowHistory] = useState(false);
  // 连接中、已连上、有消息日志、或地址/消息被改过：任何一种都不该被 LRU 淘汰
  useToolDirty(
    'websocket',
    status === WebSocket.OPEN || status === WebSocket.CONNECTING || logs.length > 0 || !!message || url !== "wss://echo.websocket.events",
  );

  const socketRef = useRef<WebSocket | null>(null);
  const logIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastLogIdRef = useRef(0);

  const { history, saveHistory, clearHistory, removeHistoryItem } =
    useToolHistory<string>("websocket");
  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      setUrl(item.data);
      setShowHistory(false);
    },
    onRemove: removeHistoryItem,
  });

  const appendLog = (type: MessageLog["type"], text: string) => {
    logIdRef.current += 1;
    /*
     * 单条日志长度与总条数都设上限：高频推送（服务端每秒几十条）时，
     * 日志数组原本只增不减，长连接挂一天就是几十万条 DOM 文本常驻内存 +
     * 每次 push 都整体 map 重渲。保留最近 300 条，足够回看上下文。
     */
    const body = text.length > 20000 ? `${text.slice(0, 20000)}…（已截断，共 ${text.length} 字符）` : text;
    setLogs((prev) => [
      {
        id: logIdRef.current,
        type,
        text: body,
        time: new Date().toLocaleTimeString("zh-CN"),
      },
      ...prev.slice(0, MAX_LOGS - 1),
    ]);
  };

  const connect = () => {
    if (!url.trim()) {
      appendLog("error", "请输入有效的 WebSocket 地址");
      return;
    }

    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) return;

    try {
      const socket = new WebSocket(url.trim());
      socketRef.current = socket;
      setStatus(WebSocket.CONNECTING);
      appendLog("system", `正在发起连接: ${url.trim()}`);

      socket.onopen = () => {
        setStatus(WebSocket.OPEN);
        appendLog("system", "连接已成功建立");
        saveHistory(url.trim(), url.trim());
      };

      socket.onmessage = (event) => {
        appendLog(
          "received",
          typeof event.data === "string" ? event.data : "[收到二进制/非文本消息]",
        );
      };

      socket.onerror = () => {
        appendLog("error", "发生通信或连接错误");
      };

      socket.onclose = (event) => {
        setStatus(WebSocket.CLOSED);
        appendLog("system", `连接已关闭 ${event.code ? `(代码: ${event.code})` : ""}`);
        socketRef.current = null;
      };
    } catch (error) {
      appendLog("error", `连接失败: ${(error as Error).message}`);
      setStatus(WebSocket.CLOSED);
    }
  };

  const disconnect = () => {
    socketRef.current?.close();
  };

  const sendMessage = () => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (!message.trim()) return;
    socket.send(message);
    appendLog("sent", message);
    setMessage("");
  };

  useEffect(() => {
    return () => {
      if (socketRef.current && socketRef.current.readyState < WebSocket.CLOSING) {
        socketRef.current.close();
      }
    };
  }, []);

  const connected = status === WebSocket.OPEN;

  return (
    <ToolShell
      icon={connected ? Wifi : WifiOff}
      iconTone={connected ? "brand" : "muted"}
      title="WS 调试终端"
      subtitle="实时 Socket 状态监控"
      badge={
        <ToolBadge tone={connected ? "emerald" : "amber"} pulse={connected}>
          {READY_STATE_LABELS[status]}
        </ToolBadge>
      }
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowHistory(!showHistory)}
            className={showHistory ? BTN_ACTIVE : undefined}
          >
            <History size={15} />
            <span>服务器历史</span>
          </Button>
          {status === WebSocket.CLOSED ? (
            <Button variant="default" size="sm" onClick={connect}>
              <Play size={15} />
              <span>建立连接</span>
            </Button>
          ) : (
            <Button
              variant="destructive"
              size="sm"
              onClick={disconnect}
            >
              <Square size={15} />
              <span>断开连接</span>
            </Button>
          )}
        </>
      }
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="已保存的节点"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            setUrl(item.data);
            setShowHistory(false);
          }}
          onItemContextMenu={openHistoryMenu}
          emptyText="暂无地址"
        />
      }
    >
      <div className="tool-cascade flex-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_400px] gap-4 min-h-[520px]">
        {/* ---------------- 左：连接与消息 ---------------- */}
        <div className="flex flex-col gap-4 min-h-0">
          <ToolCard fill={false}>
            <ToolCardHeader title="服务器地址" meta="Endpoint" />

            <div className="p-4">
              <div className="relative group">
                <Terminal
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-notion-faint group-focus-within:text-notion-ink transition-colors pointer-events-none"
                  size={15}
                />
                <Input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="wss://example.com/path"
                  disabled={status !== WebSocket.CLOSED}
                  className="pl-9 font-mono"
                />
              </div>
            </div>
          </ToolCard>

          <ToolCard>
            <ToolCardHeader
              title="消息编辑器"
              meta={
                connected ? (
                  <span className="text-emerald-600">已就绪</span>
                ) : (
                  "请先连接服务器"
                )
              }
            />

            <div className="flex-1 min-h-0 p-4 flex flex-col">
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => handleTextareaKeyDown(e, setMessage)}
                placeholder="输入要发送的消息 (文本或 JSON 字符串)…"
                disabled={!connected}
                className={BODY_TEXTAREA}
              />
            </div>

            <ToolCardFooter>
              <span className="font-mono">{message.length} 字符</span>
              <Button
                variant="default"
                size="xs"
                onClick={sendMessage}
                disabled={!connected || !message.trim()}
                className="h-6"
              >
                <span>发送数据</span>
                <ArrowUpRight size={14} />
              </Button>
            </ToolCardFooter>
          </ToolCard>
        </div>

        {/* ---------------- 右：通信控制台 ---------------- */}
        <ToolCard className="max-h-[720px]">
          <ToolCardHeader
            title={
              <span className="flex items-center gap-2">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    connected ? "bg-emerald-500 animate-pulse" : "bg-notion-faint"
                  }`}
                />
                通信控制台
              </span>
            }
            actions={
              <>
                {/* 日志在列表里有滚动裁切，预览弹窗看时间序全文 */}
                <PreviewButton
                  title="通信日志"
                  content={() =>
                    logs
                      .map((log) => `[${log.time}] ${log.type.toUpperCase()} ${log.text}`)
                      .join("\n")
                  }
                  disabled={logs.length === 0}
                  source={`${logs.length} 条`}
                />
                <CopyButton
                  value={() =>
                    logs
                      .map((log) => `[${log.time}] ${log.type.toUpperCase()} ${log.text}`)
                      .join("\n")
                  }
                  disabled={logs.length === 0}
                  size={14}
                  label="复制日志"
                />
                <Tooltip content="清空日志">
                  <button
                    onClick={() => setLogs([])}
                    disabled={logs.length === 0}
                    className={iconButtonClass("danger")}
                  >
                    <Trash2 size={14} />
                  </button>
                </Tooltip>
              </>
            }
          />

          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {logs.length === 0 ? (
              <ToolEmpty
                icon={Wifi}
                title="暂无数据流量"
                hint="建立连接以监控消息"
                className="h-full"
              />
            ) : (
              logs.map((log) => (
                <div key={log.id} className={`rounded-xl px-3 py-2.5 ${LOG_TONES[log.type]}`}>
                  <div className="mb-1 flex items-center justify-between gap-3 opacity-60">
                    <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                      {log.type === "received" && <CheckCircle2 size={11} />}
                      {log.type === "sent" && <ArrowUpRight size={11} />}
                      {log.type === "error" && <AlertCircle size={11} />}
                      {log.type === "received" ? "接收" : log.type === "sent" ? "发送" : "系统"}
                    </span>
                    <span className="text-[10px] font-mono">{log.time}</span>
                  </div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed">
                    {log.text}
                  </pre>
                </div>
              ))
            )}
          </div>
        </ToolCard>
      </div>
    </ToolShell>
  );
}
