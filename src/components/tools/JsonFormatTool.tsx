import { useMemo, useState } from "react";
import { useToolDirty } from "../../utils/toolDirtyBus";
import {
  Wand2,
  Minimize2,
  ArrowUpDown,
  Trash2,
  Download,
  AlertTriangle,
  History,
  Braces,
  Layers,
  ListTree,
  Type,
} from "lucide-react";
import { useToolHistory } from "../../hooks/useToolHistory";
import { useHistoryContextMenu } from "../../hooks/useHistoryContextMenu";
import {
  BTN_ACTIVE,
  Button,
  CodeEditor,
  Segmented,
  ToolBadge,
  ToolCard,
  ToolCardHeader,
  ToolEmpty,
  SplitPane,
  ToolHistoryOverlay,
  ToolShell,
  CopyButton,
  PreviewButton,
  JsonTreeView,
  iconButtonClass,
} from "../ui";
import Tooltip from "../ui/Tooltip";
import { deepParseNestedJson } from "../ui/JsonTreeView";

/* --- Utility Functions --- */

const sortObjectKeys = (obj: unknown): unknown => {
  if (Array.isArray(obj)) return obj.map(sortObjectKeys);

  if (obj !== null && typeof obj === "object") {
    return Object.keys(obj as Record<string, unknown>)
      .sort()
      .reduce(
        (result, key) => {
          (result as Record<string, unknown>)[key] = sortObjectKeys(
            (obj as Record<string, unknown>)[key],
          );
          return result;
        },
        {} as Record<string, unknown>,
      );
  }

  return obj;
};

/* --- Main Tool Component --- */

export default function JsonFormatTool() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [error, setError] = useState("");
  // 原始 JSON 与结果都是本地 state；有内容就不让 Keep-Alive 淘汰
  useToolDirty("json-toolbox", !!(input || output));
  const [viewMode, setViewMode] = useState<"text" | "tree">("text");
  // 默认开启自动递归解析：美化与排序时自动把内嵌的 JSON 字符串解包为真实对象
  const [recursiveParse, setRecursiveParse] = useState(true);
  const [showHistory, setShowHistory] = useState(false);

  const { history, saveHistory, clearHistory, removeHistoryItem } =
    useToolHistory<string>("json-format");

  const openFormatHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      setInput(item.data);
      setShowHistory(false);
    },
    onRemove: removeHistoryItem,
  });

  const parsedOutput = useMemo(() => {
    if (!output) return null;
    try {
      return JSON.parse(output);
    } catch {
      return null;
    }
  }, [output]);

  const formatJson = (recursive = recursiveParse) => {
    if (!input.trim()) return;
    try {
      const parsed = JSON.parse(input);
      const target = recursive ? deepParseNestedJson(parsed) : parsed;
      const formatted = JSON.stringify(target, null, 2);
      setOutput(formatted);
      setError("");
      saveHistory(input, input.slice(0, 30) + "...");
    } catch (err) {
      setError("JSON 格式错误: " + (err as Error).message);
      setOutput("");
    }
  };

  const toggleRecursiveParse = () => {
    const next = !recursiveParse;
    setRecursiveParse(next);
    // 已有输出结果时，切换开关立即按新模式重算处理结果
    if (input.trim() && output) {
      try {
        const parsed = JSON.parse(input);
        const target = next ? deepParseNestedJson(parsed) : parsed;
        setOutput(JSON.stringify(target, null, 2));
        setError("");
      } catch {
        // 输入暂不合法时仅切换开关，不覆盖当前提示
      }
    }
  };

  const compressJson = () => {
    if (!input.trim()) return;
    try {
      const parsed = JSON.parse(input);
      setOutput(JSON.stringify(parsed));
      setError("");
      saveHistory(input, "JSON 压缩记录");
    } catch {
      setError("JSON 格式错误");
    }
  };

  const sortKeys = () => {
    if (!input.trim()) return;
    try {
      const parsed = JSON.parse(input);
      const target = recursiveParse ? deepParseNestedJson(parsed) : parsed;
      const sorted = sortObjectKeys(target);
      setOutput(JSON.stringify(sorted, null, 2));
      setError("");
      saveHistory(input, "JSON 排序记录");
    } catch {
      setError("JSON 格式错误");
    }
  };

  const downloadOutput = () => {
    const blob = new Blob([output], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "formatted.json";
    link.click();
    // 点击是同步触发下载的，下一拍释放即可；不 revoke 的话 Blob 会一直被 blob: URL 钉住
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <ToolShell
      icon={Braces}
      title="JSON 格式化工具"
      subtitle="双翼布局：左侧编辑，右侧即时美化预览"
      badge={output ? <ToolBadge tone="brand">{output.length} 字符</ToolBadge> : undefined}
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowHistory(!showHistory)}
            className={showHistory ? BTN_ACTIVE : undefined}
          >
            <History size={15} />
            <span>历史记录</span>
          </Button>
          <Button variant="default" size="sm" onClick={() => formatJson()}>
            <Wand2 size={15} />
            <span>美化</span>
          </Button>
          <Tooltip content={recursiveParse ? "已开启：美化与排序会自动递归解包内嵌 JSON 字符串" : "已关闭：保持内嵌 JSON 字符串原样不解包"}>
            <Button
              variant="outline"
              size="sm"
              onClick={toggleRecursiveParse}
              className={recursiveParse ? BTN_ACTIVE : undefined}
            >
              <Layers size={15} />
              <span>递归解析</span>
            </Button>
          </Tooltip>
          <Button variant="outline" size="sm" onClick={compressJson}>
            <Minimize2 size={15} />
            <span>压缩</span>
          </Button>
          <Button variant="outline" size="sm" onClick={sortKeys}>
            <ArrowUpDown size={15} />
            <span>排序</span>
          </Button>
          <Tooltip content="清空输入与结果">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setInput("");
                setOutput("");
                setError("");
              }}
              className="w-8 px-0"
            >
              <Trash2 size={15} />
            </Button>
          </Tooltip>
        </>
      }
      scroll={false}
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="历史记录"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            setInput(item.data);
            setShowHistory(false);
          }}
          onItemContextMenu={openFormatHistoryMenu}
        />
      }
    >
      <div className="flex-1 min-h-0 p-3">
        <SplitPane
          storageKey="json-format"
          className="tool-cascade gap-4 h-full"
          paneLabels={["原始", "结果"]}
          left={
          <ToolCard>
            <ToolCardHeader
              title="原始 JSON 输入"
              meta={`${input.length} 字符`}
              actions={
                <>
                  <PreviewButton title="原始 JSON 输入" content={() => input} disabled={!input} />
                  <Tooltip content="清空输入">
                    <button
                      onClick={() => setInput("")}
                      disabled={!input}
                      className={iconButtonClass("danger")}
                    >
                      <Trash2 size={15} />
                    </button>
                  </Tooltip>
                </>
              }
            />

            <CodeEditor
              value={input}
              onChange={setInput}
              placeholder="请在此粘贴 JSON 内容..."
            />
          </ToolCard>

          }
          right={
          <ToolCard>
            <ToolCardHeader
              title="处理结果"
              actions={
                <>
                  <Segmented
                    value={viewMode}
                    onChange={setViewMode}
                    options={[
                      { value: "text", label: "文本", icon: Type },
                      { value: "tree", label: "树形", icon: ListTree },
                    ]}
                  />
                  <PreviewButton title="处理结果" content={() => output} disabled={!output} />
                  <CopyButton value={() => output} disabled={!output} />
                  <Tooltip content="下载结果">
                    <button
                      onClick={downloadOutput}
                      disabled={!output}
                      className={iconButtonClass("brand")}
                    >
                      <Download size={15} />
                    </button>
                  </Tooltip>
                </>
              }
            />

            <div className="flex-1 min-h-0 flex flex-col">
              {error ? (
                <ToolEmpty
                  icon={AlertTriangle}
                  title="解析错误"
                  hint={error}
                  className="flex-1"
                />
              ) : output ? (
                viewMode === "text" ? (
                  /* key 绑输出内容：重新美化一次就重挂载一层外壳（不是重挂编辑器本身），
                     让 fe-rise 重播一遍 —— 用户能看出「这次的结果是新算的」。
                     把 key 放在包一层 div 上而不是 CodeEditor 上：编辑器一旦重挂载，
                     里面滚动容器的滚动位置会归零，改个缩进就把视图弹回顶部太烦人。 */
                  <div
                    key={`${output.length}-${output.slice(0, 24)}`}
                    className="fe-rise flex-1 min-h-0 flex flex-col"
                  >
                    <CodeEditor value={output} readOnly placeholder="格式化结果将在此显示..." />
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4">
                    {parsedOutput ? (
                      <JsonTreeView data={parsedOutput} />
                    ) : (
                      <div className="text-faint text-xs">
                        正在渲染树形结构...
                      </div>
                    )}
                  </div>
                )
              ) : (
                <ToolEmpty icon={Braces} title="等待美化操作" hint="粘贴 JSON 后点击「美化」" className="flex-1" />
              )}
            </div>
          </ToolCard>
          }
        />
      </div>
    </ToolShell>
  );
}
