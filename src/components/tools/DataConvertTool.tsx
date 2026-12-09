import { useMemo, useState } from "react";
import { useToolDirty } from "../../utils/toolDirtyBus";
import {
  ArrowLeftRight,
  FileCode2,
  FileWarning,
  Replace,
  Shuffle,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  Button,
  CodeEditor,
  CopyButton,
  META,
  PreviewButton,
  SplitPane,
  SpringSegmented,
  ToolBadge,
  ToolCard,
  ToolCardHeader,
  ToolNotice,
  ToolShell,
  type SpringSegmentOption,
} from "../ui";
import { useToast } from "../ui/Toast";
import {
  DATA_FORMATS,
  DATA_SAMPLES,
  guessFormat,
  parseData,
  stringifyData,
  type DataFormat,
} from "../../utils/dataConvert";

const FORMAT_OPTIONS: SpringSegmentOption<DataFormat>[] = DATA_FORMATS.map(
  (item) => ({ value: item.id, label: item.label }),
);

const HINTS: Record<DataFormat, string> = {
  json: "标准 JSON，支持任意嵌套",
  yaml: "缩进结构，适合 K8s、CI 配置",
  toml: "适合 Cargo、pyproject 等配置，顶层必须是对象",
  csv: "第一行为表头，每行转成一个对象；嵌套值会序列化成 JSON",
  env: "KEY=VALUE 每行一个，支持 # 注释和引号",
  query: "完整 URL、?a=1 或 a=1&b=2 都可以；重复键转成数组",
};

export default function DataConvertTool() {
  const { showToast } = useToast();
  const [from, setFrom] = useState<DataFormat>("json");
  const [to, setTo] = useState<DataFormat>("yaml");
  const [input, setInput] = useState("");
  // 待转换原文是本地 state，不落盘
  useToolDirty("data-convert", !!input);

  const result = useMemo(() => {
    if (!input.trim()) return { output: "", error: "" };
    try {
      const value = parseData(input, from);
      return { output: stringifyData(value, to), error: "" };
    } catch (err) {
      return {
        output: "",
        error: err instanceof Error ? err.message : "转换失败",
      };
    }
  }, [input, from, to]);

  /** 交换：输出作为新的输入，格式也对调，方便「改完再转回去」 */
  const swap = () => {
    if (result.error || !result.output) return;
    setInput(result.output);
    setFrom(to);
    setTo(from);
  };

  const autoDetect = () => {
    const guessed = guessFormat(input);
    if (!guessed) {
      showToast("未能识别当前内容格式，请手动选择", "error");
      return;
    }
    const label = DATA_FORMATS.find((item) => item.id === guessed)?.label ?? guessed.toUpperCase();
    if (guessed === from) {
      showToast(`当前已是 ${label} 格式`);
      return;
    }
    setFrom(guessed);
    if (guessed === to) setTo(from);
    showToast(`已识别为 ${label}`);
  };

  const fillSample = () => {
    setInput(DATA_SAMPLES[from]);
  };

  const inputLines = input ? input.split(/\r?\n/).length : 0;
  const outputLines = result.output ? result.output.split(/\r?\n/).length : 0;

  return (
    <ToolShell
      icon={Shuffle}
      title="数据互转"
      scroll={false}
      badge={
        input.trim() ? (
          <ToolBadge tone={result.error ? "amber" : "emerald"}>
            {result.error ? "解析失败" : "已转换"}
          </ToolBadge>
        ) : undefined
      }
      actions={
        <>
          <Button variant="outline" size="sm" onClick={fillSample}>
            <FileCode2 size={13} />
            <span>填入示例</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={autoDetect}
            disabled={!input.trim()}
          >
            <Sparkles size={13} />
            <span>自动识别</span>
          </Button>
        </>
      }
      rail={
        <div className="flex w-full flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-y-2 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <SpringSegmented
                value={from}
                options={FORMAT_OPTIONS}
                onChange={setFrom}
                motion="liquid"
                size="sm"
                ariaLabel="源数据格式"
              />
            </div>
            <div className="flex items-center shrink-0">
              <span className="w-3 mx-1 text-[11.5px] font-semibold text-ink-muted shrink-0">
                转
              </span>
              <SpringSegmented
                value={to}
                options={FORMAT_OPTIONS}
                onChange={setTo}
                motion="liquid"
                size="sm"
                ariaLabel="目标数据格式"
              />
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={swap}
            disabled={!!result.error || !result.output}
            className="shrink-0"
            title="把输出换到左边继续编辑"
          >
            <ArrowLeftRight size={13} />
            <span>交换</span>
          </Button>
        </div>
      }
    >
      <div className="flex-1 min-h-0 flex flex-col gap-2.5 p-4">
        <p className={`${META} shrink-0 truncate`} title={`${from.toUpperCase()}：${HINTS[from]} · ${to.toUpperCase()}：${HINTS[to]}`}>
          {from.toUpperCase()}：{HINTS[from]} · {to.toUpperCase()}：{HINTS[to]}
        </p>

        <SplitPane
          storageKey="data-convert"
          className="tool-cascade flex-1 min-h-0 gap-3.5"
          paneLabels={["输入", "输出"]}
          left={
            <ToolCard>
              <ToolCardHeader
                title="输入"
                meta={input ? `${inputLines} 行 · ${input.length} 字符` : undefined}
                actions={
                  <>
                    <PreviewButton
                      title="输入内容"
                      content={() => input}
                      disabled={!input}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setInput("")}
                      disabled={!input}
                      title="清空输入"
                      aria-label="清空输入"
                    >
                      <Trash2 size={14} />
                    </Button>
                  </>
                }
              />
              <CodeEditor
                value={input}
                onChange={setInput}
                placeholder={`在这里粘贴 ${from.toUpperCase()} 内容，或点击右上角「填入示例」…`}
              />
            </ToolCard>
          }
          right={
            <ToolCard>
              <ToolCardHeader
                title="输出"
                icon={Replace}
                meta={
                  result.output
                    ? `${outputLines} 行 · ${result.output.length} 字符`
                    : undefined
                }
                actions={
                  <>
                    <PreviewButton
                      title="输出结果"
                      content={() => result.output}
                      disabled={!result.output}
                    />
                    <CopyButton
                      value={() => result.output}
                      disabled={!result.output}
                      label="复制输出"
                    />
                  </>
                }
              />
              {result.error ? (
                <div className="p-4">
                  <ToolNotice tone="error" icon={FileWarning}>
                    {result.error}
                  </ToolNotice>
                </div>
              ) : (
                <CodeEditor
                  value={result.output}
                  readOnly
                  placeholder="转换结果会显示在这里"
                />
              )}
            </ToolCard>
          }
        />
      </div>
    </ToolShell>
  );
}
