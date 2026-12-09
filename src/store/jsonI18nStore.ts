import { create } from "zustand";
import { platform } from "../platform";
import {
  DEFAULT_TEXT_CONCURRENCY,
  extractStrings,
  translateMultiLang,
  type LangTranslateResult,
  type TranslationAPI,
} from "../utils/jsonI18nTranslate";
import {
  isProvider,
  isProviderConfigured,
  providerLabel,
  type TranslateApiConfig,
} from "../utils/translateConfig";
import type { JsonI18nSettings } from "../utils/jsonI18nSettings";
import { setToolBusy } from "../utils/toolTabs";
import { bundleZip, downloadBlob, type BundleEntry } from "../utils/zipBundle";

export type TranslationMode = "full" | "path" | "key-mapping";

export interface KeyMapping {
  original: string;
  translated: string;
}

export interface LangResultState extends LangTranslateResult {
  progress?: { current: number; total: number };
  translating?: boolean;
}

export type JsonI18nView = "edit" | "results" | "detail";

interface PersistedSnapshot {
  input: string;
  sourceFileName: string;
  sourceLang: string;
  targetLangs: string[];
  translationMode: TranslationMode;
  jsonPath: string;
  keyMappings: KeyMapping[];
  translationApi: TranslationAPI;
  textConcurrency: number;
  langResults: Record<string, LangResultState>;
  view: JsonI18nView;
  detailLang: string | null;
}

const SESSION_STORAGE_KEY = "devnotes-json-i18n-session-v1";
/** 防止超大 JSON 翻译结果撑爆 localStorage 配额（限制 1.5MB） */
const MAX_PERSIST_CHARS = 1_500_000;

function loadSnapshot(): Partial<PersistedSnapshot> {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedSnapshot>;
    // 页面刚恢复时不会有残留的在途请求，把上次意外关闭前遗留的 translating 标志归位
    if (parsed.langResults && typeof parsed.langResults === "object") {
      const cleaned: Record<string, LangResultState> = {};
      for (const [lang, state] of Object.entries(parsed.langResults)) {
        if (state && typeof state === "object") {
          cleaned[lang] = { ...state, translating: false };
        }
      }
      parsed.langResults = cleaned;
    }
    return parsed;
  } catch {
    return {};
  }
}

let persistTimer: number | null = null;

function schedulePersist(snapshot: PersistedSnapshot) {
  if (persistTimer !== null) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const serialized = JSON.stringify(snapshot);
      if (serialized.length <= MAX_PERSIST_CHARS) {
        window.localStorage.setItem(SESSION_STORAGE_KEY, serialized);
      } else {
        // 结果过大时至少保住源输入和配置，不丢用户上下文
        const lite: PersistedSnapshot = { ...snapshot, langResults: {}, view: "edit", detailLang: null };
        const liteStr = JSON.stringify(lite);
        if (liteStr.length <= MAX_PERSIST_CHARS) {
          window.localStorage.setItem(SESSION_STORAGE_KEY, liteStr);
        }
      }
    } catch {
      // 忽略配额或隐私模式异常
    }
  }, 300);
}

/** 根据导入的源文件名生成下载文件名（如 zh-CN.json → zh-CN.en.json） */
export function buildI18nDownloadName(lang: string, sourceFileName: string): string {
  const base = sourceFileName.trim().replace(/\.json$/i, "");
  return base ? `${base}.${lang}.json` : `i18n_${lang}.json`;
}

export function downloadI18nJson(lang: string, data: unknown, sourceFileName = "") {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  downloadBlob(blob, buildI18nDownloadName(lang, sourceFileName));
}

/** 把所有已完成语言的翻译结果打包成一个 .zip 压缩包一次性下载 */
export async function downloadAllI18nZip(
  langResults: Record<string, LangResultState>,
  sourceFileName = "",
): Promise<number> {
  const entries: BundleEntry[] = [];
  for (const [lang, result] of Object.entries(langResults)) {
    if (!result?.data) continue;
    const blob = new Blob([JSON.stringify(result.data, null, 2)], {
      type: "application/json",
    });
    entries.push({
      name: buildI18nDownloadName(lang, sourceFileName),
      blob,
    });
  }
  if (entries.length === 0) return 0;
  const zipBlob = await bundleZip(entries);
  const base = sourceFileName.trim().replace(/\.json$/i, "") || "i18n";
  downloadBlob(zipBlob, `${base}-translations.zip`);
  return entries.length;
}

/* 模块级暂停标记：脱离 React 组件生命周期，切走或卸载都不会丢失控制权 */
let stopRequested = false;

export interface StartTranslationParams {
  translateConfig: TranslateApiConfig;
  protectedTerms: string[];
  settings: JsonI18nSettings;
  onSaveHistory?: (input: string, title: string) => void;
}

interface JsonI18nStoreState {
  input: string;
  sourceFileName: string;
  error: string;
  sourceLang: string;
  targetLangs: string[];
  translationMode: TranslationMode;
  jsonPath: string;
  keyMappings: KeyMapping[];
  translationApi: TranslationAPI;
  textConcurrency: number;
  view: JsonI18nView;
  detailLang: string | null;

  /* 后台翻译任务运行态 */
  isTranslating: boolean;
  stopping: boolean;
  /** 允许用户把翻译进度弹层收起，边跑后台边看页面或切去其他工具 */
  overlayMinimized: boolean;
  progress: { current: number; total: number };
  langResults: Record<string, LangResultState>;

  /* Actions */
  setInput: (input: string, clearFileName?: boolean) => void;
  importFileContent: (fileName: string, content: string) => void;
  clearSourceFileName: () => void;
  setError: (error: string) => void;
  setSourceLang: (lang: string) => void;
  setTargetLangs: (langs: string[] | ((prev: string[]) => string[])) => void;
  toggleTargetLang: (code: string) => void;
  setTranslationMode: (mode: TranslationMode) => void;
  setJsonPath: (path: string) => void;
  addKeyMapping: (original: string, translated: string) => void;
  removeKeyMapping: (index: number) => void;
  setTranslationApi: (api: TranslationAPI) => void;
  setTextConcurrency: (n: number) => void;
  setView: (view: JsonI18nView) => void;
  setDetailLang: (lang: string | null) => void;
  setOverlayMinimized: (minimized: boolean) => void;
  clearResults: () => void;
  clearWorkspace: () => void;
  requestStop: () => void;
  startTranslation: (params: StartTranslationParams) => Promise<void>;
}

const initial = loadSnapshot();

function extractSnapshot(s: JsonI18nStoreState): PersistedSnapshot {
  return {
    input: s.input,
    sourceFileName: s.sourceFileName,
    sourceLang: s.sourceLang,
    targetLangs: s.targetLangs,
    translationMode: s.translationMode,
    jsonPath: s.jsonPath,
    keyMappings: s.keyMappings,
    translationApi: s.translationApi,
    textConcurrency: s.textConcurrency,
    langResults: s.langResults,
    view: s.view,
    detailLang: s.detailLang,
  };
}

/**
 * JSON 多语言翻译的全局持久化 Store 与后台任务执行器。
 *
 * 翻译任务、进度与结果都住在这里而不是组件 useState 中：
 * 即使切去其他工具或组件被卸载重挂，并发请求依然在后台继续推进并实时落盘，
 * 切回来时直接无缝衔接当前进度或查看已完成结果。
 */
export const useJsonI18nStore = create<JsonI18nStoreState>((set, get) => {
  const persistNow = () => schedulePersist(extractSnapshot(get()));

  return {
    input: initial.input ?? "",
    sourceFileName: initial.sourceFileName ?? "",
    error: "",
    sourceLang: initial.sourceLang ?? "zh",
    targetLangs: Array.isArray(initial.targetLangs) && initial.targetLangs.length > 0 ? initial.targetLangs : ["en"],
    translationMode: initial.translationMode ?? "full",
    jsonPath: initial.jsonPath ?? "",
    keyMappings: Array.isArray(initial.keyMappings) ? initial.keyMappings : [],
    translationApi: initial.translationApi ?? "gtx",
    textConcurrency: initial.textConcurrency ?? DEFAULT_TEXT_CONCURRENCY,
    view: initial.view ?? "edit",
    detailLang: initial.detailLang ?? null,

    isTranslating: false,
    stopping: false,
    overlayMinimized: false,
    progress: { current: 0, total: 0 },
    langResults: initial.langResults ?? {},

    setInput: (input, clearFileName = false) => {
      set((s) => ({
        input,
        error: "",
        sourceFileName: clearFileName ? "" : s.sourceFileName,
      }));
      persistNow();
    },

    importFileContent: (fileName, content) => {
      set({
        input: content,
        sourceFileName: fileName,
        error: "",
        langResults: {},
        view: "edit",
        detailLang: null,
      });
      persistNow();
    },

    clearSourceFileName: () => {
      set({ sourceFileName: "" });
      persistNow();
    },

    setError: (error) => set({ error }),

    setSourceLang: (lang) => {
      set((s) => ({
        sourceLang: lang,
        targetLangs: s.targetLangs.filter((c) => c !== lang),
      }));
      persistNow();
    },

    setTargetLangs: (langs) => {
      set((s) => ({
        targetLangs: typeof langs === "function" ? langs(s.targetLangs) : langs,
      }));
      persistNow();
    },

    toggleTargetLang: (code) => {
      const { sourceLang } = get();
      if (code === sourceLang) return;
      set((s) => ({
        targetLangs: s.targetLangs.includes(code)
          ? s.targetLangs.filter((c) => c !== code)
          : [...s.targetLangs, code],
      }));
      persistNow();
    },

    setTranslationMode: (translationMode) => {
      set({ translationMode });
      persistNow();
    },

    setJsonPath: (jsonPath) => {
      set({ jsonPath });
      persistNow();
    },

    addKeyMapping: (original, translated) => {
      if (!original || !translated) return;
      set((s) => ({
        keyMappings: [...s.keyMappings, { original, translated }],
      }));
      persistNow();
    },

    removeKeyMapping: (index) => {
      set((s) => ({
        keyMappings: s.keyMappings.filter((_, i) => i !== index),
      }));
      persistNow();
    },

    setTranslationApi: (translationApi) => {
      set({ translationApi });
      persistNow();
    },

    setTextConcurrency: (textConcurrency) => {
      set({ textConcurrency });
      persistNow();
    },

    setView: (view) => {
      set({ view });
      persistNow();
    },

    setDetailLang: (detailLang) => {
      set({ detailLang });
      persistNow();
    },

    setOverlayMinimized: (overlayMinimized) => set({ overlayMinimized }),

    clearResults: () => {
      set({ langResults: {}, error: "" });
      persistNow();
    },

    clearWorkspace: () => {
      if (get().isTranslating) {
        stopRequested = true;
      }
      set({
        input: "",
        sourceFileName: "",
        error: "",
        langResults: {},
        view: "edit",
        detailLang: null,
        progress: { current: 0, total: 0 },
      });
      persistNow();
    },

    requestStop: () => {
      if (!get().isTranslating) return;
      stopRequested = true;
      set({ stopping: true });
    },

    startTranslation: async ({
      translateConfig,
      protectedTerms,
      settings,
      onSaveHistory,
    }) => {
      const state = get();
      if (state.isTranslating || !state.input.trim() || state.targetLangs.length === 0) {
        return;
      }

      if (isProvider(state.translationApi) && !isProviderConfigured(translateConfig)) {
        set({
          error:
            `尚未配置「${providerLabel(state.translationApi)}」接口。\n\n` +
            "请点击上方「未配置接口」按钮，或从顶栏进入「翻译接口」设置填写后重试。",
        });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(state.input);
      } catch (parseErr) {
        set({ error: "JSON 格式错误: " + (parseErr as Error).message });
        return;
      }

      const stringsToTranslate =
        state.translationMode === "full"
          ? extractStrings(parsed).filter((item) => typeof item.value === "string" && item.value.trim())
          : state.translationMode === "path"
            ? extractStrings(parsed).filter(
                (item) =>
                  item.path.includes(state.jsonPath) &&
                  typeof item.value === "string" &&
                  item.value.trim(),
              )
            : extractStrings(parsed).filter((item) => {
                const matched = state.keyMappings.some((m) => m.original === item.key);
                return matched && typeof item.value === "string" && item.value.trim();
              });

      if (stringsToTranslate.length === 0) {
        set({ error: "未找到可翻译的字符串。请检查 JSON 内容或筛选条件。" });
        return;
      }

      stopRequested = false;
      const totalWork = stringsToTranslate.length * state.targetLangs.length;
      const initialResults: Record<string, LangResultState> = {};
      state.targetLangs.forEach((lang) => {
        initialResults[lang] = {
          lang,
          data: null,
          apiUsed: "",
          translatedCount: 0,
          totalCount: stringsToTranslate.length,
          status: "done",
          translating: true,
          progress: { current: 0, total: stringsToTranslate.length },
        };
      });

      set({
        isTranslating: true,
        stopping: false,
        overlayMinimized: false,
        error: "",
        progress: { current: 0, total: totalWork },
        langResults: initialResults,
      });
      setToolBusy("json-toolbox", true);

      const snapshotInput = state.input;
      const snapshotSourceLang = state.sourceLang;
      const snapshotTargetLangs = [...state.targetLangs];
      const snapshotFileName = state.sourceFileName;
      const snapshotApi = state.translationApi;

      try {
        const results = await translateMultiLang({
          parsed,
          stringsToTranslate,
          sourceLang: snapshotSourceLang,
          targetLangs: snapshotTargetLangs,
          api: snapshotApi,
          providerConfig: translateConfig,
          textConcurrency: state.textConcurrency,
          langConcurrency: Math.min(3, snapshotTargetLangs.length),
          protectedTerms,
          shouldStop: () => stopRequested,
          onLangStart: (lang) => {
            set((s) => ({
              langResults: {
                ...s.langResults,
                [lang]: {
                  ...s.langResults[lang],
                  translating: true,
                  progress: { current: 0, total: stringsToTranslate.length },
                },
              },
            }));
          },
          onLangProgress: (lang, done, total) => {
            set((s) => ({
              langResults: {
                ...s.langResults,
                [lang]: {
                  ...s.langResults[lang],
                  progress: { current: done, total },
                },
              },
            }));
          },
          onLangComplete: (result) => {
            set((s) => ({
              langResults: {
                ...s.langResults,
                [result.lang]: { ...result, translating: false },
              },
            }));
            // 每完成一种语言立刻持久化一次，防止中途异常丢失已翻好的语言
            persistNow();
          },
          onOverallProgress: (done, total) => {
            set({ progress: { current: done, total } });
          },
        });

        const successCount = results.filter((r) => r.translatedCount > 0).length;
        if (successCount === 0) {
          const providerError = results.find((r) => r.error)?.error;
          set({
            error:
              isProvider(snapshotApi) && providerError
                ? `「${providerLabel(snapshotApi)}」翻译失败。\n\n${providerError}`
                : "所有翻译 API 都未能返回有效结果。\n\n" +
                  "建议：配置代理后点击「测试」，或切换到 MyMemory / 自定义接口。",
          });
        } else {
          if (settings.autoSaveHistory && onSaveHistory) {
            const titlePrefix = snapshotFileName ? `[${snapshotFileName}] ` : "";
            onSaveHistory(
              snapshotInput,
              `${titlePrefix}翻译: ${snapshotSourceLang} → ${snapshotTargetLangs.join(",")}`,
            );
          }
          if (settings.autoDownload) {
            const valid = results.filter((r) => r.data != null);
            if (valid.length > 1) {
              const map: Record<string, LangResultState> = {};
              valid.forEach((r) => {
                map[r.lang] = { ...r, translating: false };
              });
              await downloadAllI18nZip(map, snapshotFileName);
            } else if (valid.length === 1) {
              downloadI18nJson(valid[0].lang, valid[0].data, snapshotFileName);
            }
          }
          if (settings.notifyOnComplete) {
            platform.notifications.show?.(
              "JSON 多语言翻译完成",
              `${successCount}/${snapshotTargetLangs.length} 种语言，共 ${results.reduce((sum, r) => sum + r.translatedCount, 0)} 条`,
            );
          }
          // 稍作停留让进度条走满后切到结果列表
          window.setTimeout(() => {
            set({ view: "results" });
            persistNow();
          }, 350);
        }
      } catch (err) {
        set({ error: "翻译过程中出错: " + (err as Error).message });
      } finally {
        stopRequested = false;
        set({ isTranslating: false, stopping: false, overlayMinimized: false });
        setToolBusy("json-toolbox", false);
        persistNow();
      }
    },
  };
});
