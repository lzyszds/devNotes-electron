import { platform } from '../../platform'
import { useState, useMemo, useEffect, useRef, useCallback, type DragEvent } from "react";
import { useToolDirty } from "../../utils/toolDirtyBus";
import {
  Languages,
  Download,
  Trash2,
  ChevronDown,
  ChevronRight,
  Loader2,
  AlertTriangle,
  History,
  X,
  Settings2,
  RefreshCw,
  Globe,
  Zap,
  Pencil,
  ArrowLeft,
  Pause,
  FileUp,
  FileJson,
  Minimize2,
} from "lucide-react";
import { useToolHistory } from "../../hooks/useToolHistory";
import { useHistoryContextMenu } from "../../hooks/useHistoryContextMenu";
import { resetGtxCache } from "../../utils/translateFetch";
import {
  extractStrings,
  type TranslationAPI,
} from "../../utils/jsonI18nTranslate";
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  mergeSettings,
  type JsonI18nSettings,
} from "../../utils/jsonI18nSettings";
import {
  getCachedTranslateConfig,
  isProvider,
  isProviderConfigured,
  loadTranslateConfig,
  subscribeTranslateConfig,
  type TranslateApiConfig,
} from "../../utils/translateConfig";
import { openAppSettings } from "../../utils/settingsBus";
import { LANGUAGES, langName } from "../../utils/languages";
import {
  Button,
  Checkbox,
  CodeEditor,
  CopyButton,
  Input,
  Progress,
  Select,
  SpringSegmented,
  StatusShimmerPill,
  Switch,
  ToolCard,
  ToolCardFooter,
  ToolCardHeader,
  ToolEmpty,
  ToolHistoryOverlay,
  ToolNotice,
  ToolShell,
  ToolTag,
  iconButtonClass,
} from "../ui";
import Tooltip from "../ui/Tooltip";
import { useToast } from "../ui/Toast";
import {
  downloadAllI18nZip,
  downloadI18nJson,
  useJsonI18nStore,
  type TranslationMode,
} from "../../store/jsonI18nStore";

type ProxyMode = "system" | "manual" | "direct";

const PROTECTED_TERMS_STORAGE_KEY = "json-i18n-protected-terms";
const DEFAULT_PROTECTED_TERMS = ["QQlink", "QQLink"];

/** 统一控件尺寸：高度、圆角、字号 —— 数值与 ui/ToolKit 里的暖灰阶设计令牌一致 */
const UI = {
  row: "flex flex-wrap items-center gap-2 min-h-9",
  divider: "w-px h-5 bg-line shrink-0 mx-0.5",
  btnActive: "inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[7px] border text-xs font-semibold shrink-0 transition-colors cursor-pointer",
  btnIcon: "inline-flex items-center justify-center h-7 w-7 rounded-lg text-ink-muted transition-colors hover:bg-wash hover:text-ink shrink-0 cursor-pointer",
  select: "shrink-0",
  input:
    "h-8 px-2.5 rounded-[7px] border border-line bg-white text-[13px] text-ink outline-none transition focus:border-cobalt placeholder:text-faint",
  segment: "flex h-7 p-0.5 bg-wash border border-line rounded-lg shrink-0",
  segmentItem: "h-full px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer",
  panel:
    "px-4 md:px-6 py-3 border-b border-line flex items-center gap-2 flex-wrap min-h-[52px]",
  label: "text-[11px] font-semibold text-ink-muted shrink-0",
} as const;

/** 引擎名到中控条缩写标签的映射 */
const API_LABELS: Record<TranslationAPI, string> = {
  gtx: "GTX",
  mymemory: "MyMemory",
  openai: "OpenAI",
  libretranslate: "LibreTranslate",
  tencent: "腾讯云",
  volcengine: "火山翻译",
};

const ToolbarDivider = () => <div className={UI.divider} />;

// Tree View
const JsonTreeView = ({ data }: { data: unknown }) => (
  <div className="font-mono text-[13px] leading-relaxed select-text">
    <TreeNode value={data} path="" isLast={true} />
  </div>
);

const TreeNode = ({
  value,
  path,
  isLast,
  label,
}: {
  value: unknown;
  path: string;
  isLast: boolean;
  label?: string;
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const isObject = value !== null && typeof value === "object";
  const isArray = Array.isArray(value);
  const isEmpty =
    isObject &&
    (isArray ? value.length === 0 : Object.keys(value as object).length === 0);

  const renderValue = (val: unknown) => {
    if (val === null)
      return <span className="text-danger  font-bold italic">null</span>;
    if (typeof val === "string")
      return <span className="text-jade ">"{val}"</span>;
    if (typeof val === "number")
      return <span className="text-cobalt  font-bold">{val}</span>;
    if (typeof val === "boolean")
      return (
        <span className="text-ochre  font-bold">{val.toString()}</span>
      );
    return null;
  };

  if (!isObject) {
    return (
      <div className="flex items-start py-0.5">
        {label && (
          <span className="text-ink font-bold mr-2">"{label}":</span>
        )}
        {renderValue(value)}
        {!isLast && <span className="text-faint">,</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div
        className="flex items-center py-0.5 cursor-pointer hover:bg-wash rounded px-1 -ml-1"
        onClick={() => !isEmpty && setIsExpanded(!isExpanded)}
      >
        <div className="w-4 h-4 flex items-center justify-center mr-1 text-faint">
          {!isEmpty &&
            (isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
        </div>
        {label && (
          <span className="text-ink font-bold mr-2">"{label}":</span>
        )}
        <span className="text-ink-muted font-bold">
          {isArray ? "[" : "{"}
          {!isExpanded && !isEmpty && (
            <span className="mx-1 text-faint text-[10px]">...</span>
          )}
          {!isExpanded && (isArray ? "]" : "}")}
        </span>
      </div>
      {isExpanded && !isEmpty && (
        <div className="ml-4 border-l border-line pl-4">
          {isArray
            ? (value as unknown[]).map((item, i) => (
              <TreeNode
                key={i}
                value={item}
                path={`${path}[${i}]`}
                isLast={i === (value as unknown[]).length - 1}
              />
            ))
            : Object.entries(value as Record<string, unknown>).map(
              ([key, val], i, arr) => (
                <TreeNode
                  key={key}
                  value={val}
                  label={key}
                  path={path ? `${path}.${key}` : key}
                  isLast={i === arr.length - 1}
                />
              )
            )}
        </div>
      )}
      {isExpanded && (
        <div className="py-0.5">
          <span className="text-ink-muted font-bold ml-5">
            {isArray ? "]" : "}"}
            {!isLast && ","}
          </span>
        </div>
      )}
    </div>
  );
};

export default function JsonI18nTool() {
  const { showToast } = useToast();

  // 核心工作区与后台翻译状态全部托管在全局持久化 Store，切走或卸载均不中断、不丢失
  const input = useJsonI18nStore((s) => s.input);
  const sourceFileName = useJsonI18nStore((s) => s.sourceFileName);
  const error = useJsonI18nStore((s) => s.error);
  const sourceLang = useJsonI18nStore((s) => s.sourceLang);
  const targetLangs = useJsonI18nStore((s) => s.targetLangs);
  const isTranslating = useJsonI18nStore((s) => s.isTranslating);
  const stopping = useJsonI18nStore((s) => s.stopping);
  const overlayMinimized = useJsonI18nStore((s) => s.overlayMinimized);
  const translationMode = useJsonI18nStore((s) => s.translationMode);
  const translationApi = useJsonI18nStore((s) => s.translationApi);
  const jsonPath = useJsonI18nStore((s) => s.jsonPath);
  const keyMappings = useJsonI18nStore((s) => s.keyMappings);
  const view = useJsonI18nStore((s) => s.view);
  const detailLang = useJsonI18nStore((s) => s.detailLang);
  const progress = useJsonI18nStore((s) => s.progress);
  const textConcurrency = useJsonI18nStore((s) => s.textConcurrency);
  const langResults = useJsonI18nStore((s) => s.langResults);

  const setInput = useJsonI18nStore((s) => s.setInput);
  const importFileContent = useJsonI18nStore((s) => s.importFileContent);
  const clearSourceFileName = useJsonI18nStore((s) => s.clearSourceFileName);
  const setError = useJsonI18nStore((s) => s.setError);
  const setSourceLang = useJsonI18nStore((s) => s.setSourceLang);
  const setTargetLangs = useJsonI18nStore((s) => s.setTargetLangs);
  const toggleTargetLang = useJsonI18nStore((s) => s.toggleTargetLang);
  const setTranslationMode = useJsonI18nStore((s) => s.setTranslationMode);
  const setJsonPath = useJsonI18nStore((s) => s.setJsonPath);
  const addKeyMappingStore = useJsonI18nStore((s) => s.addKeyMapping);
  const removeKeyMapping = useJsonI18nStore((s) => s.removeKeyMapping);
  const setTranslationApi = useJsonI18nStore((s) => s.setTranslationApi);
  const setTextConcurrency = useJsonI18nStore((s) => s.setTextConcurrency);
  const setView = useJsonI18nStore((s) => s.setView);
  const setDetailLang = useJsonI18nStore((s) => s.setDetailLang);
  const setOverlayMinimized = useJsonI18nStore((s) => s.setOverlayMinimized);
  const clearResults = useJsonI18nStore((s) => s.clearResults);
  const clearWorkspace = useJsonI18nStore((s) => s.clearWorkspace);
  const requestStop = useJsonI18nStore((s) => s.requestStop);
  const startTranslation = useJsonI18nStore((s) => s.startTranslation);

  // 仅与当前视图交互相关的轻量本地 UI 状态
  const [translateConfig, setTranslateConfig] = useState<TranslateApiConfig>(
    getCachedTranslateConfig(),
  );
  const [newMappingOriginal, setNewMappingOriginal] = useState("");
  const [newMappingTranslated, setNewMappingTranslated] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showSourceDropdown, setShowSourceDropdown] = useState(false);
  const [showTargetDropdown, setShowTargetDropdown] = useState(false);
  const [proxyMode, setProxyMode] = useState<ProxyMode>("system");
  const [proxyUrl, setProxyUrl] = useState("127.0.0.1:7890");
  const [proxyStatus, setProxyStatus] = useState("");
  const [testingProxy, setTestingProxy] = useState(false);
  const [protectedTerms, setProtectedTerms] = useState<string[]>(DEFAULT_PROTECTED_TERMS);
  const [newProtectedTerm, setNewProtectedTerm] = useState("");
  const [settings, setSettings] = useState<JsonI18nSettings>(DEFAULT_SETTINGS);
  const [draggingFile, setDraggingFile] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useToolDirty(
    "json-toolbox",
    !!input || !!jsonPath || keyMappings.length > 0 || isTranslating,
  );

  const { history, saveHistory, clearHistory, removeHistoryItem } = useToolHistory<string>(
    "json-i18n",
  );
  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      setInput(item.data, true);
      setShowHistory(false);
    },
    onRemove: removeHistoryItem,
  });

  useEffect(() => {
    platform.proxy.get?.().then((config) => {
      if (config) {
        setProxyMode(config.mode);
        if (config.url) setProxyUrl(config.url);
      }
    });
    platform.store.get?.(PROTECTED_TERMS_STORAGE_KEY).then((saved) => {
      if (Array.isArray(saved) && saved.length > 0) {
        setProtectedTerms(saved);
      }
    });
    platform.store.get?.(SETTINGS_STORAGE_KEY).then((saved) => {
      if (saved && typeof saved === "object") {
        setSettings(mergeSettings(saved as Partial<JsonI18nSettings>));
      }
    });
    loadTranslateConfig().then(setTranslateConfig);
    return subscribeTranslateConfig(setTranslateConfig);
  }, []);

  const updateSettings = useCallback(async (patch: Partial<JsonI18nSettings>) => {
    setSettings((prev) => {
      const next = mergeSettings({ ...prev, ...patch });
      platform.store.set?.(SETTINGS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  /** 读取本地 .json 文件并导入到源 JSON 编辑器 */
  const handleImportJsonFile = useCallback(
    async (file: File) => {
      if (isTranslating) {
        showToast("后台正在翻译中，请先暂停或等待完成再导入新文件", "error");
        return;
      }
      if (!/\.json$/i.test(file.name) && file.type !== "application/json" && file.type !== "text/plain") {
        showToast("请选择 .json 文件", "error");
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        showToast("文件超过 10 MB，请拆分后再导入", "error");
        return;
      }
      try {
        const text = await file.text();
        importFileContent(file.name, text);
        try {
          const parsed = JSON.parse(text);
          const count = extractStrings(parsed).filter(
            (item) => typeof item.value === "string" && item.value.trim(),
          ).length;
          showToast(`已导入 ${file.name}（检测到 ${count} 条可翻译文本）`);
        } catch (parseErr) {
          setError(`已导入 ${file.name}，但 JSON 语法有误：${(parseErr as Error).message}`);
          showToast("文件已载入，但包含 JSON 语法错误", "error");
        }
      } catch (err) {
        showToast("读取文件失败：" + (err instanceof Error ? err.message : String(err)), "error");
      }
    },
    [importFileContent, isTranslating, setError, showToast],
  );

  const handleDropJsonFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingFile(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleImportJsonFile(file);
  };

  const downloadLangData = (lang: string, data: unknown) => {
    downloadI18nJson(lang, data, sourceFileName);
  };

  const saveProtectedTerms = async (terms: string[]) => {
    setProtectedTerms(terms);
    await platform.store.set?.(PROTECTED_TERMS_STORAGE_KEY, terms);
  };

  const addProtectedTerm = () => {
    const term = newProtectedTerm.trim();
    if (!term || protectedTerms.includes(term)) return;
    const next = [...protectedTerms, term];
    saveProtectedTerms(next);
    setNewProtectedTerm("");
  };

  const removeProtectedTerm = (term: string) => {
    saveProtectedTerms(protectedTerms.filter((t) => t !== term));
  };

  const saveProxyConfig = async () => {
    if (!platform.proxy.set) {
      setProxyStatus("仅 Electron 环境支持代理配置");
      return;
    }
    await platform.proxy.set({
      mode: proxyMode,
      url: proxyMode === "manual" ? proxyUrl : undefined,
    });
    resetGtxCache();
    setProxyStatus("代理配置已保存");
  };

  const testProxyConnection = async () => {
    const api = platform.native;
    if (!api?.testProxy || !api?.setProxyConfig) {
      setProxyStatus("仅 Electron 环境支持代理测试");
      return;
    }
    setTestingProxy(true);
    setProxyStatus("正在测试...");
    try {
      await api.setProxyConfig({
        mode: proxyMode,
        url: proxyMode === "manual" ? proxyUrl : undefined,
      });
      resetGtxCache();
      const result = await api.testProxy();
      setProxyStatus(
        result.ok
          ? `连接成功 (${result.proxy})`
          : `连接失败: ${result.error || `HTTP ${result.status}`}`,
      );
    } catch (err) {
      setProxyStatus("测试失败: " + (err as Error).message);
    } finally {
      setTestingProxy(false);
    }
  };

  const parsedJson = useMemo(() => {
    if (!input.trim()) return null;
    try {
      return JSON.parse(input);
    } catch {
      return null;
    }
  }, [input]);

  const extractedStrings = useMemo(() => {
    if (!parsedJson) return [];
    return extractStrings(parsedJson);
  }, [parsedJson]);

  const addKeyMapping = () => {
    if (newMappingOriginal && newMappingTranslated) {
      addKeyMappingStore(newMappingOriginal, newMappingTranslated);
      setNewMappingOriginal("");
      setNewMappingTranslated("");
    }
  };

  const translateJson = () => {
    void startTranslation({
      translateConfig,
      protectedTerms,
      settings,
      onSaveHistory: (src, title) => saveHistory(src, title),
    });
  };

  const downloadLangResult = (lang: string) => {
    const result = langResults[lang];
    if (!result?.data) return;
    downloadLangData(lang, result.data);
  };

  const downloadAll = async () => {
    if (exportingZip) return;
    setExportingZip(true);
    try {
      const count = await downloadAllI18nZip(langResults, sourceFileName);
      if (count === 0) {
        showToast("没有可导出的翻译结果", "error");
      } else {
        showToast(`已打包导出 ${count} 种语言 ZIP`);
      }
    } catch (err) {
      showToast("打包 ZIP 失败：" + (err instanceof Error ? err.message : String(err)), "error");
    } finally {
      setExportingZip(false);
    }
  };

  const hasResults = Object.keys(langResults).length > 0;
  const doneLangs = Object.values(langResults).filter((r) => !r.translating);
  const totalTranslated = doneLangs.reduce(
    (sum, r) => sum + r.translatedCount,
    0,
  );
  const overallPct =
    progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <ToolShell
      icon={Languages}
      title="JSON 多语言翻译"
      badge={
        isTranslating ? (
          <StatusShimmerPill
            text={`后台翻译中 ${overallPct}%`}
            color="var(--cf-cobalt)"
            busy
            title="点击展开实时进度"
            onClick={() => setOverlayMinimized(false)}
          />
        ) : hasResults ? (
          <StatusShimmerPill
            text={`${doneLangs.length} 种语言 · ${totalTranslated} 条`}
            color="var(--cf-jade)"
            title="点击查看翻译结果"
            onClick={() => setView("results")}
          />
        ) : undefined
      }
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={isTranslating}
          >
            <FileUp size={14} />
            <span>导入文件</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowHistory(!showHistory)}
            className={showHistory ? "border-cobalt/40 bg-cobalt-wash text-cobalt-deep" : undefined}
          >
            <History size={14} />
            <span>历史</span>
          </Button>
          <Tooltip content="清空工作区">
            <Button
              variant="destructive"
              size="sm"
              onClick={clearWorkspace}
              className="w-8 px-0"
            >
              <Trash2 size={14} />
            </Button>
          </Tooltip>
        </>
      }
      scroll={false}
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="翻译历史"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            setInput(item.data, true);
            setShowHistory(false);
            setView("edit");
            setDetailLang(null);
          }}
          onItemContextMenu={openHistoryMenu}
          renderItemTitle={(item) => item.title || "无标题"}
        />
      }
    >
      <div className="flex-1 flex flex-col min-h-0 relative">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImportJsonFile(file);
            e.target.value = "";
          }}
        />

        {/* 单行中控条：只留高频操作，其余全部收进设置弹窗 */}
        <div className="p-3 shrink-0">
          <div className="bg-sheet border border-line rounded-[14px] shadow-xs px-3 min-h-12 py-1.5 flex items-center gap-2.5 flex-wrap">
            <SpringSegmented
              value={translationMode}
              onChange={(m) => setTranslationMode(m as TranslationMode)}
              motion="liquid"
              size="sm"
              ariaLabel="翻译模式"
              options={[
                { value: "full", label: "全文" },
                { value: "path", label: "JSONPath" },
                { value: "key-mapping", label: "键名映射" },
              ]}
            />

            <ToolbarDivider />

            {translationMode === "path" && (
              <>
                <Input
                  type="text"
                  value={jsonPath}
                  onChange={(e) => setJsonPath(e.target.value)}
                  placeholder="JSONPath"
                  aria-label="JSONPath 过滤表达式"
                  className="h-8 w-36 font-mono text-xs"
                />
                <ToolbarDivider />
              </>
            )}

            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowSourceDropdown(!showSourceDropdown)}
                className="relative z-20"
              >
                <Globe size={14} className="text-ink-muted" />
                {langName(sourceLang)}
                <ChevronDown size={14} className="text-ink-muted" />
              </Button>
              {showSourceDropdown && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowSourceDropdown(false)} />
                  <div className="absolute top-full left-0 mt-1 bg-sheet rounded-[10px] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] border border-line py-1 z-20 w-36 max-h-60 overflow-y-auto">
                    {LANGUAGES.map((lang) => (
                      <button
                        key={lang.code}
                        onClick={() => {
                          setSourceLang(lang.code);
                          setShowSourceDropdown(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs text-ink hover:bg-wash ${sourceLang === lang.code
                          ? "bg-wash font-semibold"
                          : ""
                          }`}
                      >
                        {lang.name}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <span className="text-faint text-xs shrink-0">→</span>

            <div className="relative">
              <button
                onClick={() => setShowTargetDropdown(!showTargetDropdown)}
                className={`${UI.btnActive} relative z-20 border-cobalt bg-cobalt text-white hover:bg-cobalt`}
              >
                <Languages size={14} />
                {targetLangs.length === 0 ? "选择语言" : `${targetLangs.length} 种`}
                <ChevronDown size={14} className="text-white/70" />
              </button>
              {showTargetDropdown && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowTargetDropdown(false)} />
                  <div className="absolute top-full left-0 mt-1 bg-sheet rounded-[10px] shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] border border-line py-2 z-20 w-48 max-h-72 overflow-y-auto">
                    <div className="px-3 pb-2 mb-1 border-b border-line flex gap-2">
                      <button
                        onClick={() =>
                          setTargetLangs(LANGUAGES.map((l) => l.code).filter((c) => c !== sourceLang))
                        }
                        className="text-[11px] font-semibold text-ink hover:underline"
                      >
                        全选
                      </button>
                      <button
                        onClick={() => setTargetLangs([])}
                        className="text-[11px] font-semibold text-ink-muted hover:underline"
                      >
                        清空
                      </button>
                    </div>
                    {LANGUAGES.filter((l) => l.code !== sourceLang).map((lang) => {
                      const selected = targetLangs.includes(lang.code);
                      return (
                        <button
                          key={lang.code}
                          onClick={() => toggleTargetLang(lang.code)}
                          className={`w-full text-left px-3 py-2 text-xs text-ink hover:bg-wash flex items-center gap-2 ${selected
                            ? "bg-wash font-semibold"
                            : ""
                            }`}
                        >
                          <Checkbox
                            size="sm"
                            checked={selected}
                            tabIndex={-1}
                            className="pointer-events-none"
                          />
                          <span>{lang.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="ml-auto flex items-center gap-1.5 flex-wrap justify-end">
              {translationMode === "key-mapping" && keyMappings.length > 0 && (
                <ToolTag tone="brand">{keyMappings.length} 条映射</ToolTag>
              )}
              {isProvider(translationApi) && !isProviderConfigured(translateConfig) ? (
                <Tooltip content="打开设置填写接口">
                  <button
                    onClick={() => openAppSettings("translate-api")}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-ochre/20 bg-ochre-wash text-xs font-semibold text-ochre transition shrink-0 cursor-pointer"
                  >
                    <AlertTriangle size={14} />
                    未配置接口
                  </button>
                </Tooltip>
              ) : (
                <span className={UI.label}>
                  {API_LABELS[translationApi]} · {textConcurrency} workers
                </span>
              )}
              <Tooltip content="引擎、保护词、代理等设置">
                <button
                  onClick={() => setShowSettingsModal(true)}
                  className={iconButtonClass("neutral")}
                >
                  <Settings2 size={15} />
                </button>
              </Tooltip>
            </div>
          </div>
        </div>

        {/* 视图机：编辑 / 结果列表 / 单语言详情 */}
        {view === "edit" ? (
          <div
            className="flex-1 min-h-0 overflow-hidden px-3 pb-3 flex flex-col gap-3 relative"
            onDragOver={(e) => {
              if (!e.dataTransfer?.types?.includes("Files")) return;
              e.preventDefault();
              if (!draggingFile) setDraggingFile(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setDraggingFile(false);
            }}
            onDrop={handleDropJsonFile}
          >
            {error && (
              <ToolNotice tone="warn" icon={AlertTriangle} className="shrink-0">
                <p className="whitespace-pre-line">{error}</p>
              </ToolNotice>
            )}

            <ToolCard className={`flex-1 min-h-0 relative transition-colors ${draggingFile ? "ring-2 ring-cobalt border-cobalt" : ""}`}>
              <ToolCardHeader
                title="源 JSON"
                meta={
                  extractedStrings.length > 0
                    ? `${extractedStrings.length} 项 · ${targetLangs.length} 语言`
                    : "支持粘贴或拖入 .json 文件"
                }
                actions={
                  <div className="flex items-center gap-1.5">
                    {sourceFileName && (
                      <ToolTag tone="brand" className="max-w-[180px]">
                        <FileJson size={11} className="shrink-0" />
                        <span className="truncate">{sourceFileName}</span>
                        <button
                          type="button"
                          onClick={clearSourceFileName}
                          className="ml-0.5 hover:text-danger cursor-pointer"
                          title="清除文件来源标记"
                        >
                          <X size={10} />
                        </button>
                      </ToolTag>
                    )}
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isTranslating}
                    >
                      <FileUp size={12} />
                      <span>选择 JSON 文件</span>
                    </Button>
                    {hasResults && !isTranslating && (
                      <Button variant="outline" size="xs" onClick={() => setView("results")}>
                        查看结果
                      </Button>
                    )}
                    {input && (
                      <Tooltip content="清空输入">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            setInput("", true);
                            clearResults();
                          }}
                          disabled={isTranslating}
                          aria-label="清空输入"
                        >
                          <Trash2 size={14} />
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                }
              />

              <CodeEditor
                value={input}
                onChange={(next) => {
                  setInput(next);
                  if (error) setError("");
                }}
                placeholder='粘贴 JSON 或直接把 .json 文件拖入此处，例如 {"name": "张三", "description": "示例"}'
              />

              {draggingFile && (
                <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 rounded-[14px] bg-cobalt-wash/85 backdrop-blur-[2px] border-2 border-dashed border-cobalt">
                  <FileJson size={28} className="text-cobalt" />
                  <p className="text-xs font-semibold text-cobalt-deep">松手导入 JSON 文件</p>
                </div>
              )}

              <ToolCardFooter>
                <span>{input.length} 字符</span>
                <span>
                  {extractedStrings.length > 0
                    ? `可翻译 ${extractedStrings.length} 条 · 切走工具不会中断后台翻译`
                    : "等待有效 JSON"}
                </span>
              </ToolCardFooter>
            </ToolCard>
          </div>
        ) : view === "results" ? (
          <div className="flex-1 min-h-0 overflow-hidden px-3 pb-3">
            <ToolCard className="h-full">
              <ToolCardHeader
                title="翻译结果"
                meta={`${targetLangs.length} 种语言 · 共 ${totalTranslated} 条`}
                actions={
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setView("edit");
                        setDetailLang(null);
                      }}
                    >
                      <Pencil size={12} />
                      <span>返回编辑</span>
                    </Button>
                    <Button
                      variant="default"
                      size="xs"
                      onClick={() => void downloadAll()}
                      disabled={exportingZip || doneLangs.length === 0}
                    >
                      {exportingZip ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Download size={12} />
                      )}
                      <span>{exportingZip ? "打包中…" : "导出 ZIP 压缩包"}</span>
                    </Button>
                  </div>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5 tool-cascade">
                {targetLangs.map((lang) => {
                  const result = langResults[lang];
                  if (!result) return null;
                  const pct = result.progress
                    ? Math.round((result.progress.current / result.progress.total) * 100)
                    : 100;
                  const done = !result.translating;

                  return (
                    <button
                      key={lang}
                      onClick={() => {
                        if (!done || result.data == null) return;
                        setDetailLang(lang);
                        setView("detail");
                      }}
                      className={`w-full flex items-center gap-3 rounded-[11px] px-3.5 h-12 text-left transition-colors ${done && result.data != null
                        ? "hover:bg-wash cursor-pointer"
                        : "cursor-default"
                        }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${result.translating
                          ? "bg-cobalt animate-pulse"
                          : result.translatedCount > 0
                            ? "bg-jade"
                            : "bg-ochre"
                          }`}
                      />
                      <span className="text-[13px] font-semibold text-ink w-20 shrink-0 truncate">
                        {langName(lang)}
                      </span>
                      <span className="text-[11px] font-mono text-ink-muted shrink-0">{lang}</span>
                      <div className="flex-1 min-w-0">
                        {result.translating && result.progress ? (
                          <div className="flex items-center gap-2 justify-end">
                            <div className="w-24">
                              <Progress value={pct} />
                            </div>
                            <span className="text-[11px] font-mono text-ink-muted shrink-0 tabular-nums">
                              {pct}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-ink-muted truncate block text-right">
                            {result.translatedCount}/{result.totalCount} 条
                            {result.apiUsed ? ` · ${result.apiUsed}` : ""}
                          </span>
                        )}
                      </div>
                      {done && result.data != null && (
                        <ChevronRight size={14} className="text-faint shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </ToolCard>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-hidden px-3 pb-3">
            <ToolCard className="h-full">
              <ToolCardHeader
                title={detailLang ? langName(detailLang) : ""}
                sublabel={detailLang}
                meta={
                  detailLang && langResults[detailLang]
                    ? `${langResults[detailLang].translatedCount}/${langResults[detailLang].totalCount} 条`
                    : undefined
                }
                actions={
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="xs" onClick={() => setView("results")}>
                      <ArrowLeft size={12} />
                      <span>返回列表</span>
                    </Button>
                    {detailLang && langResults[detailLang]?.data != null && (
                      <>
                        <CopyButton
                          value={() => JSON.stringify(langResults[detailLang].data, null, 2)}
                          label="复制该语言 JSON"
                        />
                        <Button
                          variant="default"
                          size="xs"
                          onClick={() => downloadLangResult(detailLang)}
                        >
                          <Download size={12} />
                          <span>下载</span>
                        </Button>
                      </>
                    )}
                  </div>
                }
              />

              <div className="flex-1 min-h-0 overflow-y-auto p-4">
                {detailLang && langResults[detailLang]?.data != null ? (
                  <JsonTreeView data={langResults[detailLang].data} />
                ) : (
                  <ToolEmpty icon={Languages} title="该语言暂无结果" />
                )}
              </div>
            </ToolCard>
          </div>
        )}

        {/* 底部操作条 */}
        <div className="px-4 md:px-6 h-12 border-t border-line bg-sheet shrink-0 flex items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <span className="text-[11px] text-ink-muted flex items-center gap-1.5 shrink-0">
              <Zap size={12} className="text-ochre" />
              {textConcurrency} workers · 3 语言并行
            </span>
            {hasResults && !isTranslating && (
              <span className="text-[11px] font-medium text-jade shrink-0">
                共 {totalTranslated} 条
              </span>
            )}
            {isTranslating && progress.total > 0 && (
              <button
                type="button"
                onClick={() => setOverlayMinimized(false)}
                className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity"
                title="点击展开翻译进度"
              >
                <div className="w-28">
                  <Progress value={overallPct} />
                </div>
                <span className="text-[11px] font-mono text-ink-muted tabular-nums">
                  {progress.current}/{progress.total}
                </span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isTranslating && overlayMinimized && (
              <Button
                variant="outline"
                size="sm"
                onClick={requestStop}
                disabled={stopping}
              >
                <Pause size={13} />
                <span>{stopping ? "暂停中" : "暂停"}</span>
              </Button>
            )}
            <Button
              variant="default"
              size="sm"
              onClick={isTranslating ? () => setOverlayMinimized(false) : translateJson}
              disabled={!isTranslating && (!input.trim() || targetLangs.length === 0)}
            >
              {isTranslating ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>后台翻译中 {progress.current}/{progress.total}</span>
                </>
              ) : view === "edit" ? (
                <>
                  <Languages size={14} />
                  <span>开始翻译{targetLangs.length > 0 && ` · ${targetLangs.length} 语言`}</span>
                </>
              ) : (
                <>
                  <RefreshCw size={14} />
                  <span>重新翻译{targetLangs.length > 0 && ` · ${targetLangs.length} 语言`}</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {/* 翻译中：覆盖层展示实时进度，支持「后台运行」或「暂停」 */}
        {isTranslating && !overlayMinimized && (
          <div
            className="absolute inset-0 z-40 bg-glass-strong backdrop-blur-sm flex items-center justify-center p-6"
            style={{ animation: "overlay-fade-in 200ms ease-out both" }}
          >
            <div className="w-full max-w-[440px] rounded-[16px] border border-line bg-sheet shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                  <span className="flex gap-0.5">
                    {[0, 1, 2].map((i) => (
                      <span
                        key={i}
                        className="w-1 h-3 rounded-full bg-cobalt animate-pulse"
                        style={{ animationDelay: `${i * 150}ms` }}
                      />
                    ))}
                  </span>
                  正在并发翻译
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setOverlayMinimized(true)}
                    title="收起面板，任务继续在后台执行"
                  >
                    <Minimize2 size={12} />
                    <span>后台运行</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={requestStop}
                    disabled={stopping}
                  >
                    {stopping ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        <span>正在暂停</span>
                      </>
                    ) : (
                      <>
                        <Pause size={12} />
                        <span>暂停</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              <div className="flex items-end justify-between gap-3 mb-2">
                <span className="text-[26px] font-bold leading-none text-ink tabular-nums">
                  {overallPct}
                  <span className="text-[13px] font-semibold text-ink-muted ml-0.5">%</span>
                </span>
                <span className="text-[11px] text-ink-muted tabular-nums">
                  {progress.current}/{progress.total} 条 · {textConcurrency} workers
                </span>
              </div>
              <Progress value={Math.max(2, overallPct)} className="mb-4" />

              <div className="flex flex-col gap-2 max-h-48 overflow-y-auto">
                {targetLangs.map((lang) => {
                  const r = langResults[lang];
                  const pct =
                    r?.progress && r.progress.total > 0
                      ? Math.round((r.progress.current / r.progress.total) * 100)
                      : 0;
                  const done = !!r && !r.translating;
                  return (
                    <div key={lang} className="flex items-center gap-2.5">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${done ? "bg-jade" : "bg-cobalt animate-pulse"
                          }`}
                      />
                      <span className="text-[12px] font-medium text-ink w-16 shrink-0 truncate">
                        {langName(lang)}
                      </span>
                      <div className="flex-1 h-1.5 rounded-full bg-wash overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ease-out ${done ? "bg-jade" : "bg-cobalt"
                            }`}
                          style={{ width: `${done ? 100 : Math.max(2, pct)}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-ink-muted tabular-nums w-8 text-right shrink-0">
                        {done ? "100" : pct}%
                      </span>
                    </div>
                  );
                })}
              </div>

              <p className="mt-4 pt-3 border-t border-line-soft text-[11px] text-ink-muted">
                可随时切换到其他工具工作，翻译任务将在后台持久化继续执行并自动保存进度。
              </p>
            </div>
          </div>
        )}

        {/* 专用设置弹窗：引擎与并发 / 翻译行为 / 键名映射 / 保护词 / 代理 */}
        {showSettingsModal && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-black/25 backdrop-blur-[1px]"
              onClick={() => setShowSettingsModal(false)}
            />
            <div className="relative w-full max-w-[560px] max-h-[82vh] bg-white rounded-xl border border-line shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)] flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-5 h-12 border-b border-line bg-glass-fill shrink-0">
                <span className="flex items-center gap-2 text-xs font-bold text-ink">
                  <Settings2 size={14} className="text-ink-muted" />
                  翻译设置
                </span>
                <button
                  onClick={() => setShowSettingsModal(false)}
                  className={iconButtonClass("neutral")}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {/* 引擎与并发 */}
                <section className="space-y-2.5">
                  <p className={UI.label}>引擎与并发</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Select<TranslationAPI>
                      value={translationApi}
                      onChange={setTranslationApi}
                      options={[
                        { value: "gtx", label: "GTX（免费）" },
                        { value: "mymemory", label: "MyMemory（免费）" },
                        { value: "openai", label: "OpenAI 兼容" },
                        { value: "libretranslate", label: "LibreTranslate" },
                      ]}
                    />
                    <Select
                      value={textConcurrency}
                      onChange={setTextConcurrency}
                      title="并发 Worker 数"
                      options={[6, 12, 20, 30].map((n) => ({ value: n, label: `${n} workers` }))}
                    />
                    {/* 先把本层设置弹窗关掉再开全局设置：全局设置是 z-[60]，
                        比本弹窗（z-[70]）低一层，不关的话新窗口会开在下面、还被这层遮罩挡着 */}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setShowSettingsModal(false)
                        openAppSettings("translate-api")
                      }}
                    >
                      接口配置…
                    </Button>
                  </div>
                  {isProvider(translationApi) && !isProviderConfigured(translateConfig) && (
                    <p className="text-[11px] text-ochre ">
                      当前引擎需要先在「接口配置」里填写密钥 / 地址，否则翻译会失败。
                    </p>
                  )}
                </section>

                {/* 翻译行为 */}
                <section className="space-y-2.5">
                  <p className={UI.label}>翻译行为</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                    <Switch
                      size="sm"
                      label="自动下载"
                      description="全部完成后自动下载所有语言 JSON"
                      checked={settings.autoDownload}
                      onChange={(v) => updateSettings({ autoDownload: v })}
                    />
                    <Switch
                      size="sm"
                      label="桌面通知"
                      description="翻译完成后弹出系统通知"
                      checked={settings.notifyOnComplete}
                      onChange={(v) => updateSettings({ notifyOnComplete: v })}
                    />
                    <Switch
                      size="sm"
                      label="保存历史"
                      description="成功后自动保存到翻译历史"
                      checked={settings.autoSaveHistory}
                      onChange={(v) => updateSettings({ autoSaveHistory: v })}
                    />
                    <Switch
                      size="sm"
                      label="滚动到结果"
                      description="完成后自动滚动到翻译结果区域"
                      checked={settings.scrollToResults}
                      onChange={(v) => updateSettings({ scrollToResults: v })}
                    />
                  </div>
                </section>

                {/* 键名映射 */}
                <section className="space-y-2.5">
                  <p className={UI.label}>键名映射（键名映射模式下生效）</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      type="text"
                      value={newMappingOriginal}
                      onChange={(e) => setNewMappingOriginal(e.target.value)}
                      placeholder="原键名"
                      className={`${UI.input} w-28`}
                    />
                    <span className="text-faint text-xs shrink-0">→</span>
                    <input
                      type="text"
                      value={newMappingTranslated}
                      onChange={(e) => setNewMappingTranslated(e.target.value)}
                      placeholder="目标键名"
                      className={`${UI.input} w-28`}
                    />
                    <Button variant="default" size="sm" onClick={addKeyMapping}>
                      添加
                    </Button>
                  </div>
                  {keyMappings.length > 0 ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {keyMappings.map((m, i) => (
                        <span
                          key={i}
                          className="h-7 inline-flex items-center gap-1 px-2 bg-wash border border-line text-ink rounded-md text-xs font-medium"
                        >
                          {m.original} → {m.translated}
                          <Tooltip content="删除键名映射">
                            <button onClick={() => removeKeyMapping(i)} className="hover:text-danger">
                              <X size={12} />
                            </button>
                          </Tooltip>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-ink-muted">
                      仅翻译与映射键名匹配的字段，例如 original → translated。
                    </p>
                  )}
                </section>

                {/* 保护词 */}
                <section className="space-y-2.5">
                  <p className={UI.label}>保护词（不参与翻译的原文）</p>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {protectedTerms.map((term) => (
                      <span
                        key={term}
                        className="h-7 inline-flex items-center gap-1 px-2 bg-white  border border-ochre/20  text-ochre  rounded-lg text-xs font-mono"
                      >
                        {term}
                        <Tooltip content="删除保护词">
                          <button
                            onClick={() => removeProtectedTerm(term)}
                            className="text-ochre hover:text-danger"
                          >
                            <X size={12} />
                          </button>
                        </Tooltip>
                      </span>
                    ))}
                    <input
                      type="text"
                      value={newProtectedTerm}
                      onChange={(e) => setNewProtectedTerm(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && addProtectedTerm()}
                      placeholder="品牌名"
                      className={`${UI.input} w-32 font-mono`}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={addProtectedTerm}
                    >
                      添加
                    </Button>
                  </div>
                  {protectedTerms.length === 0 && (
                    <p className="text-[11px] text-ink-muted">
                      暂无保护词；默认留有 {DEFAULT_PROTECTED_TERMS.join("、")}。
                    </p>
                  )}
                </section>

                {/* 代理 */}
                <section className="space-y-2.5">
                  <p className={UI.label}>代理（仅 Electron 环境生效）</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    {(["system", "manual", "direct"] as const).map((mode) => (
                      <Button
                        key={mode}
                        variant="outline"
                        size="sm"
                        onClick={() => setProxyMode(mode)}
                        className={proxyMode === mode ? "border-cobalt/40 bg-cobalt-wash text-cobalt-deep" : undefined}
                      >
                        {mode === "system" ? "系统" : mode === "manual" ? "手动" : "直连"}
                      </Button>
                    ))}
                    {proxyMode === "manual" && (
                      <input
                        type="text"
                        value={proxyUrl}
                        onChange={(e) => setProxyUrl(e.target.value)}
                        placeholder="127.0.0.1:7890"
                        className={`${UI.input} w-40 font-mono`}
                      />
                    )}
                    <Button variant="default" size="sm" onClick={saveProxyConfig}>
                      保存
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={testProxyConnection}
                      disabled={testingProxy}
                    >
                      {testingProxy && <Loader2 size={12} className="animate-spin" />}
                      测试
                    </Button>
                    {proxyStatus && (
                      <span
                        className={`text-[11px] font-medium ${proxyStatus.includes("成功")
                          ? "text-jade "
                          : "text-ink-muted"
                          }`}
                      >
                        {proxyStatus}
                      </span>
                    )}
                  </div>
                </section>
              </div>

              <div className="px-5 py-3 border-t border-line bg-glass-fill flex justify-end shrink-0">
                <Button variant="default" size="sm" onClick={() => setShowSettingsModal(false)}>
                  完成
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  );
}
