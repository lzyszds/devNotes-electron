import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UnifiedStageShell } from '@/components/ui/unified'
import type { CSSProperties } from "react";
import { useNotes } from "../../context/NotesContext";
import { createEagerLazy } from "../../utils/eagerLazy";
/*
 * 两个编辑器内核各自 lazy：Cherry 与 Milkdown 是两套完全独立的重依赖，
 * 以前都静态 import，用户常态只用一种内核，却要把两套都下载解析执行
 * （NotesTool 单 chunk 一度 6MB）。拆开后首进笔记只加载当前内核那一半，
 * 切内核时才异步取另一半。
 */
const CherryMarkdownEditor = createEagerLazy(
  () => import("./CherryMarkdownEditor"),
  "CherryMarkdownEditor",
);
const MilkdownMarkdownEditor = createEagerLazy(
  () => import("./MilkdownMarkdownEditor"),
  "MilkdownMarkdownEditor",
);

/** 供路由预加载中心联动预取当前笔记内核，保证进入笔记页零空白 */
export function preloadNotesEditorKernel(): Promise<void> {
  const mode = getEditorMode();
  return mode === "milkdown"
    ? MilkdownMarkdownEditor.preload()
    : CherryMarkdownEditor.preload();
}

export function isNotesEditorKernelLoaded(): boolean {
  const mode = getEditorMode();
  return mode === "milkdown"
    ? MilkdownMarkdownEditor.isLoaded()
    : CherryMarkdownEditor.isLoaded();
}
import {
  getEditorMode,
  setEditorMode,
  subscribeEditorMode,
} from "../../utils/editorModeBus";
import type { EditorMode } from "./EditorModeSwitch";
import EditorModeSwitch from "./EditorModeSwitch";
import EditorZoom from "./markdown/EditorZoom";
import MarkdownStatusBar from "./markdown/MarkdownStatusBar";
import AiReviewPanel from "./markdown/AiReviewPanel";
import { applyAiReview } from "../../utils/aiReview";
import {
  persistViewMode,
  readViewMode,
  VIEW_MODE_LABEL,
  type EditorViewMode,
} from "./markdown/ViewModeSwitch";
import { Minimize2, TriangleAlert, X } from "lucide-react";
import Tooltip from "../ui/Tooltip";
import DevToolboxLoader from "../ui/DevToolboxLoader";
import { computeDocStats } from "../../utils/markdownStats";
import {
  publishDocStats,
  requestReadingJump,
  subscribeReadingPosition,
  type ReadingPosition,
} from "../../utils/editorBus";
import { useIsMobile } from "../../hooks/useIsMobile";
import {
  getZoom,
  resetZoom,
  stepZoom,
  subscribeZoom,
  ZOOM_STEP,
} from "../../utils/editorZoom";
import { useUiPrefsStore } from "../../store/uiPrefsStore";
import {
  captureBlockBookmark,
  createBookmarkId,
  isBookmarkResolvable,
} from "../../utils/readingBookmark";
import BookmarkNoteDialog from "./markdown/BookmarkNoteDialog";
import type { ReadingBookmark } from "../../utils/notesStore";
import { useToast } from "../ui/Toast";
import { markAppSplashReady, setAppSplashProgress } from "../../utils/splash";

/** 滚动超过这个距离才值得把「返回顶部」露出来 */
const BACK_TO_TOP_THRESHOLD = 120;

/** 底部状态栏左端显示当前用的是哪套内核 */
const ENGINE_LABEL: Record<EditorMode, string> = {
  cherry: "Cherry 双栏",
  milkdown: "Milkdown 所见即所得",
};

/** 所见即所得是无条件单栏内核，没有视图三态可言 */
const SINGLE_COLUMN_LABEL = "单栏内核";

export default function NotesTool() {
  const {
    ready,
    activeNote,
    handleContentChange,
    handleRename,
    handleSaveReadingBookmark,
    handleDeleteReadingBookmark,
    saveStatus,
    message: saveMessage,
    contentRevision,
    saveNow,
  } = useNotes();
  const { showToast } = useToast();
  const [mode, setMode] = useState<EditorMode>(getEditorMode);
  useEffect(() => subscribeEditorMode(setMode), []);

  /*
   * 真实推进启动遮罩的笔记加载里程碑，直到空库视图或编辑器内核真正就绪才退场。
   *
   * 应用首屏是「概览」，笔记模块只在用户真的切过去时才挂载；此时启动页早已退场，
   * 所以这几个调用在常态下是空操作，保留是为了「冷启动直接深链接到笔记」那条路径。
   */
  useEffect(() => {
    if (!ready) {
      setAppSplashProgress(0.62, "正在读取本地笔记…", 0.84);
      return;
    }
    if (!activeNote) {
      const frame = requestAnimationFrame(() => markAppSplashReady());
      return () => cancelAnimationFrame(frame);
    }
    setAppSplashProgress(
      0.8,
      mode === "cherry" ? "正在启动双栏编辑器…" : "正在启动所见即所得编辑器…",
      0.95,
    );
  }, [ready, activeNote, mode]);

  // 视图三态只有 Cherry 认，但状态放在这里 —— 底部状态栏要显示它
  const [viewMode, setViewMode] = useState<EditorViewMode>(readViewMode);
  // persist 异步灌完后钉回权威值，避免首屏一直停在 hydrate 前的默认双栏/纯编辑
  useEffect(() => {
    const sync = () => setViewMode(readViewMode());
    const unsub = useUiPrefsStore.persist.onFinishHydration(sync);
    if (useUiPrefsStore.persist.hasHydrated()) sync();
    return unsub;
  }, []);
  const [warning, setWarning] = useState("");
  const [showBackToTop, setShowBackToTop] = useState(false);

  // 全屏由宿主统一实现，两个内核共用 —— Cherry 那边本质上只是加一个 fullscreen 类
  const [fullscreen, setFullscreen] = useState(false);
  /*
   * 全屏预览：铺满视口 + 只读 + 整体等比放大。
   *
   * 与上面的 fullscreen 是两件事，不要混：全屏进去仍然能编辑，预览进去只给看。
   * 倍率也不走 utils/editorZoom 那份手动状态 —— 它按预览层宽度现算（见下面 stageWidth），
   * 所以进出预览不会动到用户调好的手动倍率。
   */
  const [previewing, setPreviewing] = useState(false);

  /*
   * 阅读位置：由编辑器上报（滚动容器在它内部，两个内核各有一套），宿主只消费。
   *
   * 上报里带 noteId —— 编辑器是 `key={activeNote.id}` 重建的，切笔记后新编辑器
   * 要过一帧才第一次上报；这中间若还攥着上一篇的容器，记书签会把上一篇的位置
   * 存到这一篇头上，书签校验也会拿错正文去比对。
   */
  const [position, setPosition] = useState<ReadingPosition>({
    noteId: "",
    activeIndex: -1,
    percent: 0,
    heading: "",
    container: null,
  });
  useEffect(() => subscribeReadingPosition(setPosition), []);
  // 只认属于当前这篇的上报；切笔记后编辑器还没报之前按「没有」处理
  const livePosition = position.noteId === activeNote?.id ? position : null;

  /*
   * 待确认的书签。位置在点按钮那一刻就算好了，这里存的是「等用户补备注」的那一条。
   * 不用 window.prompt —— Electron 的渲染进程没实现它（alert/confirm 有），
   * 调用会直接抛异常，按钮点了毫无反应。自己画一个弹窗可控得多。
   */
  const [bookmarkDraft, setBookmarkDraft] = useState<{
    noteId: string;
    captured: ReadingBookmark;
    heading: string;
    percent: number;
  } | null>(null);

  // 编辑器外壳：两个内核各自把滚动容器放在内部，统一从这里往下找
  const rootRef = useRef<HTMLDivElement>(null);

  // 画面缩放。状态收口在 utils/editorZoom，这里只订阅 —— 按钮、快捷键、滚轮三个入口都改它
  const [zoom, setZoom] = useState(getZoom);
  useEffect(() => subscribeZoom(setZoom), []);

  const isMobile = useIsMobile();

  /*
   * 离开笔记模块（切到别的工具、关设置等）前把未保存的正文落盘。
   *
   * 自动保存关着时这是最常用的兜底之一 —— 用户敲完一篇常常直接切到翻译页，
   * 不会再按 ⌘S。写在这里而不是 NotesContext 的生命周期里，是因为只有这个
   * 组件知道「用户已经不在编辑器前了」。
   *
   * 用 ref 存最新的 saveNow：它的身份会随云同步配置变化，直接进依赖会让
   * effect 反复重跑，每次重跑都顺手触发一次保存。
   */
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  useEffect(() => {
    return () => {
      void saveNowRef.current();
    };
  }, []);

  const content = activeNote?.content || "";

  const bookmarks = activeNote?.readingBookmarks;

  /*
   * 某条书签是否还认得回正文。
   *
   * 依赖里带 content / livePosition：正文改了、或切了视图换了滚动容器，都要重算 ——
   * 否则会出现「标题早就改回来了，按钮还是灰的」这种过期判断。
   * 没有容器时一律当作不可用（切笔记的一瞬间就是这种状态）。
   */
  const isBookmarkStale = useCallback(
    (bookmark: { heading: string; offset: number }) =>
      !isBookmarkResolvable(livePosition?.container ?? null, bookmark),
    [livePosition?.container, content],
  );

  /**
   * 记下现在读到哪。
   *
   * 先把位置算出来存进 draft，再让用户补备注 —— 位置在这一刻是准的，
   * 弹窗开着的时候用户若滚动了正文，也不该把备注记到滚动后的位置上。
   */
  /**
   * 块手柄那颗按钮：在光标所在的那一段上记书签。
   *
   * 锚点取在这一块的顶边，于是点哪一段就落在哪一段，而不是落在当前滚到的位置。
   */
  const handleBookmarkBlock = (block: HTMLElement) => {
    const container = livePosition?.container;
    if (!container || !activeNote) return;

    const captured = captureBlockBookmark(container, block, createBookmarkId());
    if (!captured) {
      showToast("这一段在第一个标题之前，请先在正文里记", "error");
      return;
    }

    openBookmarkDraft(activeNote.id, captured);
  };

  /** 把算好的位置交给备注弹窗。两个入口共用 */
  const openBookmarkDraft = (noteId: string, captured: ReadingBookmark) => {
    setBookmarkDraft({
      noteId,
      captured,
      heading: captured.heading,
      percent: captured.percent,
    });
  };

  /** 弹窗确认：把备注并进那条已经算好的书签 */
  const handleConfirmBookmark = (note: string) => {
    const draft = bookmarkDraft;
    setBookmarkDraft(null);
    if (!draft) return;
    handleSaveReadingBookmark(draft.noteId, {
      ...draft.captured,
      ...(note ? { note } : {}),
    });
    showToast(note ? `已记下书签：${note}` : `已记下书签：${draft.heading}`);
  };

  const handleJumpBookmark = (bookmark: {
    heading: string;
    offset: number;
  }) => {
    requestReadingJump(bookmark);
  };

  /**
   * 状态栏显示哪条书签。
   *
   * 优先当前所在章节的那条（正在读的章节有书签，说明用户多半想回这里）；
   * 不在任何书签所在章节时，退回最近记的那条（列表已按时间倒序）。
   */
  const activeBookmark = useMemo(() => {
    if (!bookmarks?.length) return undefined;
    const here = livePosition?.heading?.trim();
    if (here) {
      const matched = bookmarks.find((item) => item.heading.trim() === here);
      if (matched) return matched;
    }
    return bookmarks[0];
  }, [bookmarks, livePosition?.heading]);

  /*
   * 精细化统计（与右键菜单的「当前文档信息」共用同一套口径）。
   *
   * 延迟 300ms 跟随 content：computeDocStats 是几趟全文字符类正则，长文里
   * 每敲一个键都跑一遍是纯浪费 —— 字数从上一个字跳到下一个字，没人看得出
   * 中间的 300ms。状态栏读的始终是「停手后的准确值」。
   * 首次渲染仍然同步算一次，打开文档时数字就是对的。
   */
  const [stats, setStats] = useState(() => computeDocStats(content));
  useEffect(() => {
    const timer = window.setTimeout(() => setStats(computeDocStats(content)), 300);
    return () => window.clearTimeout(timer);
  }, [content]);

  /*
   * 移动端顶栏的「已保存 · N 字」胶囊靠这个总线同步，口径与底部状态栏一致。
   *
   * 必须等上面那次延迟统计落地再发：直接拿 content 现算会在每次按键都重新
   * 推送一次，等于把上面省下的开销搬到总线这一侧。
   */
  useEffect(() => publishDocStats(stats.totalWords), [stats.totalWords]);

  /**
   * 收集编辑器内部真正溢出滚动的容器。
   * 双栏模式下源码区与预览区是两个独立滚动容器，返回顶部时一并归零。
   */
  const collectScrollers = (): HTMLElement[] => {
    const root = rootRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>("*")).filter((el) => {
      if (el.scrollHeight - el.clientHeight < 1) return false;
      const overflowY = getComputedStyle(el).overflowY;
      return overflowY === "auto" || overflowY === "scroll";
    });
  };

  // 滚动事件不冒泡，但能在父节点上捕获；直接用事件目标判断，避免每次滚动都遍历子树
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    setShowBackToTop(false);

    const handleScroll = (e: Event) => {
      const el = e.target as HTMLElement | null;
      if (!el || typeof el.scrollTop !== "number") return;
      setShowBackToTop(el.scrollTop > BACK_TO_TOP_THRESHOLD);
    };

    root.addEventListener("scroll", handleScroll, true);
    return () => root.removeEventListener("scroll", handleScroll, true);
  }, [mode, viewMode, activeNote?.id, ready]);

  const handleBackToTop = () => {
    collectScrollers().forEach((el) =>
      el.scrollTo({ top: 0, behavior: "smooth" }),
    );
    setShowBackToTop(false);
  };

  // 兼容性提醒不常驻，看过即走
  useEffect(() => {
    if (!warning) return;
    const timer = setTimeout(() => setWarning(""), 12000);
    return () => clearTimeout(timer);
  }, [warning]);

  // 切笔记时旧文档的提醒不该跟过来
  useEffect(() => {
    setWarning("");
  }, [activeNote?.id]);


  const handleViewModeChange = (next: EditorViewMode) => {
    setViewMode(next);
    persistViewMode(next);
  };

  const toggleFullscreen = useCallback(() => {
    setFullscreen((prev) => {
      const next = !prev;
      if (next) setPreviewing(false);
      return next;
    });
  }, []);
  const togglePreview = useCallback(() => {
    setPreviewing((prev) => {
      const next = !prev;
      if (next) setFullscreen(false);
      return next;
    });
  }, []);

  /*
   * 缩放的两个快捷入口：⌘= / ⌘- / ⌘0，以及 ⌘+滚轮。
   * 滚轮必须挂非 passive 监听才能 preventDefault —— 否则会连带触发浏览器的整页缩放。
   *
   * 预览态下这两个入口都不改倍率（那会儿倍率是按窗口宽度算出来的，手动调它没有意义），
   * 但 preventDefault 一定要照做：省掉它，⌘+滚轮会漏给 Electron 的整页缩放，
   * 把侧栏、顶栏连同预览一起放大，比不响应更糟。
   */
  useEffect(() => {
    const ZOOM_KEYS = ["=", "+", "-", "_", "0"];
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (!ZOOM_KEYS.includes(event.key)) return;
      event.preventDefault();
      if (previewing) return;
      if (event.key === "=" || event.key === "+") {
        stepZoom(ZOOM_STEP);
      } else if (event.key === "-" || event.key === "_") {
        stepZoom(-ZOOM_STEP);
      } else {
        resetZoom();
      }
    };

    const root = rootRef.current;
    const onWheel = (event: WheelEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      if (previewing) return;
      stepZoom(event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
    };

    window.addEventListener("keydown", onKeyDown);
    root?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      root?.removeEventListener("wheel", onWheel);
    };
  }, [previewing]);

  /*
   * 全屏 / 预览时按 Esc 退出。捕获阶段监听，免得被编辑器内部的 Esc（关浮层等）先吃掉。
   *
   * 两个开关有可能同时开着（先前在全屏，又点了预览），所以一次 Esc 只退最外面那层 ——
   * 预览层压在全屏之上，先退它才符合直觉。
   */
  useEffect(() => {
    if (!fullscreen && !previewing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (previewing) setPreviewing(false);
        else setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [fullscreen, previewing]);

  // 预览态保持正文的真实 CSS 尺寸；版心由 CSS 限宽并居中，避免宽屏把文字放大到溢出。
  const zoomValue = zoom / 100;

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center">
        <DevToolboxLoader title="正在载入文档…" subtitle="编辑器引擎与正文内容初始化中" />
      </div>
    );
  }

  if (!activeNote) {
    return (
      <div className="flex h-full items-center justify-center text-faint text-xs font-medium">
        暂无选中的笔记，请在左侧新建或选择笔记
      </div>
    );
  }

  /*
   * 笔记页自己的控件：编辑器内核切换 + 缩放。
   *
   * 这两件原来摆在应用顶栏，但顶栏是全局的 —— 放页面级的控件会让人以为
   * 它们对所有工具都管用。挪到笔记页自己里面，控件和它作用的对象挨着，
   * 换到别的工具时它们自然也一起消失。
   *
   * 内核切换放工具栏左端：右端紧挨着 Cherry 自己的视图三态（也有一个
   * 「双栏」图标），两组开关并排会看花眼；内核切换用紧凑的图标形态也是这个原因。
   *
   * 缩放放状态栏右端（手机端状态栏不显示，就挂回工具栏右端）：
   * 工具栏那一行横向已经排满，再塞控件就得横向滚动才看得见。
   *
   * 大纲没跟着搬：编辑器的工具栏右端本来就有一颗「大纲」，顶栏那颗是重复的，
   * 删掉即可。
   */
  const toolbarLeading = (
    <EditorModeSwitch value={mode} onChange={setEditorMode} compact />
  )
  const zoomControl = <EditorZoom />
  const toolbarExtra = isMobile ? zoomControl : undefined;

  /*
   * relative 与 fixed 必须互斥：Tailwind 的生成顺序是
   * .static → .fixed → .absolute → .relative → .sticky，
   * 两者同时挂在同一个元素上时 .relative 恒排在后面，全屏类名会被静默吃掉。
   *
   * 预览层取 z-[70]：要盖住设置弹窗与指令面板(60)，但得让 Toast(80)、Tooltip(90)、
   * 快捷键弹窗(100) 仍然浮在它上面 —— 预览只是「看文档」，不是最高优先级的模态。
   * fe-fade 直接复用第 22 节那条进入动画，不做退出动画（与全屏一致）。
   */
  return (
    <div
      ref={rootRef}
      className={`w-full h-full min-h-0 flex flex-col overflow-hidden select-none ${
        previewing
          ? "fe-fade fe-preview fixed inset-0 z-[70]"
          : fullscreen
          ? "fixed inset-0 z-50"
          : "relative"
      }`}
    >
      {/* L3 沉浸阅读页：关闭网格与背景几何星盘，保持纯静纸面与高可读性 */}
      <UnifiedStageShell
        showGrid={false}
        intensity="none"
        className="h-full w-full min-h-0 flex-1 bg-sheet"
      >


      {/* 兼容性提醒条：只在切进所见即所得、且文档含 Cherry 专有语法时出现 */}
      {!previewing && warning && (
        <div className="flex-shrink-0 flex items-start gap-2 px-3 py-2 border-b border-amber-200/70  bg-amber-50/80  text-[11px] leading-relaxed text-amber-700 ">
          <TriangleAlert className="w-3.5 h-3.5 mt-px flex-shrink-0" />
          <span className="min-w-0 flex-1">{warning}</span>
          <Tooltip content="关闭提醒">
            <button
              type="button"
              onClick={() => setWarning("")}
              className="flex-shrink-0 p-0.5 rounded hover:bg-amber-200/50  transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* 编辑器主体：两个内核共享同一份 activeNote.content */}
      {/*
        缩放只作用于**正文**，不含编辑器自己的格式工具栏、右侧大纲与浮出的浮条。
        做法是把倍率作为 CSS 变量放在这一层，由 index.css 施加到正文的滚动容器上
        （见「.milkdown-scroll / .cherry」那两条规则）—— 直接 zoom 这一层会把工具栏一起放大。

        用 CSS zoom 而不是 transform: scale：前者会连带重算内部布局，
        滚动容器高度、正文折行、以及浮层依赖的 getBoundingClientRect 都还在同一套坐标系里；
        transform 只是视觉拉伸，滚动条与坐标全对不上。
      */}
      <div
        className="relative min-h-0 min-w-0 flex-1"
        style={{ "--editor-zoom": zoomValue } as CSSProperties}
      >
        {/* 内核 chunk 加载期间铺纯白，避免编辑器区域底色/边框闪一下 */}
        <Suspense fallback={<div className="h-full w-full bg-sheet" />}>
        {mode === "cherry" ? (
          <CherryMarkdownEditor
            value={activeNote.content}
            contentRevision={contentRevision}
            onChange={handleContentChange}
            title={activeNote.title}
            viewMode={viewMode}
            onViewModeChange={handleViewModeChange}
            onToggleFullscreen={toggleFullscreen}
            preview={previewing}
            onTogglePreview={togglePreview}
            noteId={activeNote.id}
            backToTop={{ visible: showBackToTop, onClick: handleBackToTop }}
            toolbarExtra={toolbarExtra}
            toolbarLeading={toolbarLeading}
            className="h-full"
          />
        ) : (
          /* 不再按 activeNote.id 重建实例：切笔记在内核内通过 replaceAll(value, true)
             复用已有 EditorView 并重置撤销栈，消除整套编辑器销毁/重构带来的停顿与闪白。 */
          <MilkdownMarkdownEditor
            value={activeNote.content}
            contentRevision={contentRevision}
            onChange={handleContentChange}
            onRename={handleRename}
            onWarning={setWarning}
            title={activeNote.title}
            onToggleFullscreen={toggleFullscreen}
            fullscreen={fullscreen}
            preview={previewing}
            onTogglePreview={togglePreview}
            noteId={activeNote.id}
            bookmarks={bookmarks}
            onJumpBookmark={handleJumpBookmark}
            onDeleteBookmark={(bookmark) =>
              handleDeleteReadingBookmark(activeNote.id, bookmark.id)
            }
            isBookmarkStale={isBookmarkStale}
            onBookmarkBlock={handleBookmarkBlock}
            backToTop={{ visible: showBackToTop, onClick: handleBackToTop }}
            toolbarExtra={toolbarExtra}
            toolbarLeading={toolbarLeading}
            className="h-full"
          />
        )}
        </Suspense>
      </div>

      {/* AI 结果窗口：右下角悬浮，可收起；只有生成了结果才出现 */}
      {!previewing && activeNote && mode === "milkdown" && (
        <AiReviewPanel noteId={activeNote.id} onInsert={applyAiReview} />
      )}

      {/* 底部状态栏：保存状态 + 文档统计 + 当前内核/视图，原本是浮在右下角的胶囊。
          移动端保存状态与字数已经收进顶栏胶囊，这里收掉避免重复 */}
      {!previewing && !isMobile && (
        <MarkdownStatusBar
          stats={stats}
          engineLabel={ENGINE_LABEL[mode]}
          viewLabel={
            mode === "cherry" ? VIEW_MODE_LABEL[viewMode] : SINGLE_COLUMN_LABEL
          }
          saveStatus={saveStatus}
          saveMessage={saveMessage}
          onSave={() => void saveNow()}
          bookmark={activeBookmark}
          bookmarkStale={
            activeBookmark ? isBookmarkStale(activeBookmark) : false
          }
          onJumpBookmark={() =>
            activeBookmark && handleJumpBookmark(activeBookmark)
          }
          extra={zoomControl}
        />
      )}

      {/* 预览态把工具条全收掉了，退出入口只留这一颗（以及 Esc）。
          配色刻意与文档条同源（实色 bg-glass-fill / 
          带透明度后缀的 bg-white/70 命中不了 html[data-theme='…'] .bg-white 那批主题覆盖 */}
      {previewing && (
        <div className="absolute right-5 top-4 z-30">
          <Tooltip content="退出预览（Esc）">
            <button
              type="button"
              onClick={togglePreview}
              aria-label="退出预览"
              className="flex items-center gap-1.5 rounded-full border border-line/80 bg-glass-fill px-3 py-1.5 text-[11px] font-medium text-ink-muted shadow-xs transition-colors hover:bg-wash hover:text-cobalt"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              退出预览
            </button>
          </Tooltip>
        </div>
      )}

      {/* 「返回顶部」已经挪进工具栏（见 MarkdownToolbar 的 backToTop），
          原先右下角的浮动按钮在移动端会贴到格式工具条上 */}

      {/* 记书签的备注弹窗。挂在最外层（含弹窗遮罩）—— 预览态下也要能弹出来 */}
      <BookmarkNoteDialog
        draft={bookmarkDraft}
        onConfirm={handleConfirmBookmark}
        onCancel={() => setBookmarkDraft(null)}
      />
      </UnifiedStageShell>
    </div>
  );
}
