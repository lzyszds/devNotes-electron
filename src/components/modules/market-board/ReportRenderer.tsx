import { useMemo } from "react";
import { marked } from "marked";
import {
  BarChart3,
  Briefcase,
  Flame,
  Newspaper,
  Quote,
  Sparkles,
  Target,
  Wallet,
} from "lucide-react";

function stripUnsafe(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/javascript:/gi, "");
}

function md(mdText: string): string {
  return stripUnsafe(
    typeof marked.parse === "function"
      ? (marked.parse(mdText) as string)
      : "",
  );
}

/* ========================= 决策语义 ========================= */
const TONE: Record<string, { label: string; dot: string; bg: string; border: string; text: string }> = {
  buy: { label: "买入", dot: "#22C55E", bg: "#DCFCE7", border: "#86EFAC", text: "#166534" },
  hold: { label: "持有", dot: "#F59E0B", bg: "#FEF3C7", border: "#FCD34D", text: "#92400E" },
  watch: { label: "观望", dot: "#94A3B8", bg: "#F1F5F9", border: "#CBD5E1", text: "#475569" },
  reduce: { label: "减仓", dot: "#F97316", bg: "#FDDEBD", border: "#FB923C", text: "#9A3412" },
  sell: { label: "卖出", dot: "#EF4444", bg: "#FEE2E2", border: "#FCA5A5", text: "#991B1B" },
  neutral: { label: "中性", dot: "#64748B", bg: "#E2E8F0", border: "#CBD5E1", text: "#334155" },
};

function toneOf(text: string): string {
  if (/买入/.test(text)) return "buy";
  if (/持有/.test(text)) return "hold";
  if (/观望/.test(text)) return "watch";
  if (/减仓/.test(text)) return "reduce";
  if (/卖出/.test(text)) return "sell";
  return "neutral";
}

export type SummaryItem = {
  emoji: string;
  name: string;
  code: string;
  decision: string;
  score: number | null;
  direction: string;
};

export type SubSection = { heading: string; body: string };

export type StockCard = {
  name: string;
  code: string;
  emoji: string;
  sections: SubSection[];
};

export type CryptoCard = {
  name: string;
  code: string;
  sections: SubSection[];
};

export type ParsedReport = {
  title: string;
  metaLine: string;
  marketStatus: string;
  summary: SummaryItem[];
  stocks: StockCard[];
  crypto: CryptoCard[];
  generatedAt: string;
  model: string;
}

/* ========================= 解析器 ========================= */

/** 把正文按「---」横线拆成若干块。报告里用 --- 做块分隔，表格内的 --- 不会独占一行，故安全。 */
function splitBlocks(content: string): string[] {
  return content
    .split(/\n\s*---\s*\n/)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
}

/** 从一段正文里抽「### 小标题」块 */
function splitSections(block: string): SubSection[] {
  const lines = block.split("\n");
  const rest = lines.slice(1).join("\n"); // 去掉 ## 大标题行
  const parts = rest.split(/^(###\s+.+)$/m);
  const sections: SubSection[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const heading = (parts[i] || "").replace(/^###\s*/, "").trim();
    const body = (parts[i + 1] || "").trim();
    sections.push({ heading, body });
  }
  return sections;
}

function parseDecisionLine(line: string): { decision: string; direction: string } {
  const m = line.match(/^\*\*[🟢🟡🔴🟠⚪]\s*([^*]+)\*\*\s*\|?\s*(.*)$/u);
  if (!m) return { decision: "", direction: "" };
  return { decision: m[1].trim(), direction: m[2].trim() };
}

function parseSummaryBlock(text: string): SummaryItem[] {
  const idx = text.indexOf("## 📊 分析结果摘要");
  if (idx < 0) return [];
  const out: SummaryItem[] = [];
  const lines = text.slice(idx).split("\n").slice(1);
  for (const line of lines) {
    const m = line.match(/^([🟢🟡🔴🟠⚪🔵])\s*\*\*([^(]*?)\(([^)]+)\)\*\*[:：]\s*(.+)$/u);
    if (!m) continue;
    const parts = m[4].split("|").map((p) => p.trim());
    const decision = parts[0] || "";
    const scoreMatch = m[4].match(/评分\s*(\d+)/);
    const score = scoreMatch ? Number(scoreMatch[1]) : null;
    const direction = parts[2] || "";
    out.push({
      emoji: m[1],
      name: m[2].trim(),
      code: m[3].trim(),
      decision,
      score,
      direction,
    });
  }
  return out;
}

function parseStockBlock(block: string): StockCard {
  const lines = block.split("\n");
  const h0 = lines[0];
  const m = h0.match(/^##\s*([🟢🟡🔴🟠⚪🔵]?)\s*\*?\*?([^(]+?)\(([^)]+)\)\*?\*?/u);
  return {
    name: m ? m[2].trim() : h0.replace(/^##\s*/, "").trim(),
    code: m ? m[3].trim() : "",
    emoji: m ? m[1] : "",
    sections: splitSections(block),
  };
}

function parseCryptoBlock(block: string): CryptoCard[] {
  const out: CryptoCard[] = [];
  const parts = block.split(/^(##\s+.+)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const heading = (parts[i] || "").replace(/^##\s*/, "").trim();
    if (/^₿/.test(heading)) continue;
    const m = heading.match(/^([🟢🟡🔴🟠⚪]?)\s*(.+?)\(([^)]+)\)/u);
    if (!m) continue;
    const body = parts[i + 1] || "";
    out.push({
      name: m[2].trim(),
      code: m[3].trim(),
      sections: splitSections(heading + "\n" + body),
    });
  }
  return out;
}

function extractFooter(content: string): { generatedAt: string; model: string } {
  const g = content.match(/报告生成时间[:：]\s*([^*\n]+)/);
  const mo = content.match(/分析模型[:：]\s*([^*\n]+)/);
  return {
    generatedAt: g ? g[1].trim() : "",
    model: mo ? mo[1].trim() : "",
  };
}

export function parseReport(content: string): ParsedReport {
  const blocks = splitBlocks(content);
  const b0 = blocks[0] || "";
  const titleLine = b0.split("\n").find((l) => /^#\s/.test(l));
  const title = titleLine ? titleLine.replace(/^#\s*/, "").trim() : "";
  const metaLine =
    b0.split("\n").find((l) => l.includes("共分析"))?.trim() || "";
  const marketStatus =
    b0.split("\n")
      .find((l) => l.includes("市场状态"))
      ?.replace(/市场状态[:：]\s*/, "")
      .trim() || "";

  const summary = parseSummaryBlock(b0);

  const stocks: StockCard[] = [];
  let crypto: CryptoCard[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const first = blocks[i].split("\n")[0];
    // 加密货币整段没有 --- 分隔，是「## ₿ 加密货币研判 + 多个 ## 标的」挤在同一块里
    if (/^##\s*₿/.test(first)) {
      crypto = parseCryptoBlock(blocks[i]);
      continue;
    }
    if (/^##\s/.test(first)) stocks.push(parseStockBlock(blocks[i]));
  }

  const { generatedAt, model } = extractFooter(content);

  return { title, metaLine, marketStatus, summary, stocks, crypto, generatedAt, model };
}

/* ========================= 小片段渲染 ========================= */

function SectionPanel({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ElementType;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-4">
      <div className="flex items-center gap-1.5 mb-2">
        <Icon className="w-4 h-4 shrink-0 text-[#64748B]" />
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#475569]">
          {title}
        </span>
      </div>
      <div className="rounded-lg border border-[#E2E8F0] bg-[#F7F8FA]/50 p-3">{children}</div>
    </section>
  );
}

function MarkdownBody({ body }: { body: string }) {
  return (
    <div className="markdown-body select-text text-sm text-[#334155] leading-relaxed">
      {body ? (
        <div
          className="overflow-x-auto border border-[#E2E8F0]/60 rounded p-2"
          dangerouslySetInnerHTML={{ __html: md(body) }}
        />
      ) : (
        <p className="text-xs text-[#94A3B8] italic">暂无内容</p>
      )}
    </div>
  );
}

/** 解析 **标签**：值 与 **- 列表 */
function parseInfo(body: string) {
  const entries: { label: string; value?: string; items?: string[] }[] = [];
  const lines = body.split("\n");
  let current: { label: string; value?: string; items?: string[] } | null = null;
  const flush = () => {
    if (current) entries.push(current);
    current = null;
  };
  for (const line of lines) {
    const kv = line.match(/^\*\*(.+?)\*\*[:：]\s*(.*)$/);
    if (kv) {
      flush();
      current = { label: kv[1].trim(), value: kv[2].trim() };
      continue;
    }
    const list = line.match(/^-\s+(.+)$/);
    if (list) {
      if (current) {
        if (!current.items) current.items = [];
        current.items.push(list[1].trim());
      }
      continue;
    }
    if (line.trim() === "" && current && current.value === undefined && !current.items) {
      flush();
    }
  }
  flush();
  return entries;
}

/** 解析「- 方向：看空」这种破折号键值对（加密货币段落用的格式） */
function parseDashKv(body: string): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (const line of body.split("\n")) {
    const m = line.match(/^-\s*([^：:]+)[：:]\s*(.+)$/);
    if (m) out.push({ label: m[1].trim(), value: m[2].trim() });
  }
  return out;
}

/** 决策徽章 */
function DecisionBadge({ decision }: { decision: string }) {
  const tone = TONE[toneOf(decision)];
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border"
      style={{
        backgroundColor: tone.bg,
        borderColor: tone.border,
        color: tone.text,
      }}
    >
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: tone.dot }}
      />
      {tone.label}
    </span>
  );
}

/** 重要信息速览：舆情/业绩/风险/利好/动态 */
function InfoPanel({ body }: { body: string }) {
  const entries = parseInfo(body);
  return (
    <div className="space-y-2">
      {entries.map((e, i) => {
        const listItems = e.items && e.items.length > 0 ? e.items : null;
        const cleanLabel = e.label.replace(/^[💭📊🚨✨📢⚠️]+/u, "").trim();
        const toneClass =
          /风险/.test(e.label) ? "text-[#EF4444]" :
          /利好/.test(e.label) ? "text-[#10B981]" :
          /业绩/.test(e.label) ? "text-[#0D9488]" :
          /情绪|动态/.test(e.label) ? "text-[#4F46E5]" : "text-[#0F172A]";
        return (
          <div key={i} className="rounded-lg border border-[#E2E8F0] bg-white p-3">
            <div className="flex items-center gap-2 mb-1">
              <span className={`text-xs font-semibold ${toneClass}`}>{cleanLabel}</span>
            </div>
            {listItems ? (
              <ul className="text-sm text-[#334155] leading-relaxed space-y-1.5 pl-2 list-disc">
                {listItems.map((it, j) => (
                  <li key={j} className="flex gap-1.5">
                    <span className="w-1 h-1 mt-1 rounded-full bg-[#94A3B8] shrink-0" />
                    {it}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#334155] leading-relaxed">{e.value}</p>
            )}
          </div>
        );
      })}
      {entries.length === 0 && <MarkdownBody body={body} />}
    </div>
  );
}

/** 核心结论：决策标签 + 一句话决策 + 时效性 + 持仓/操作表 */
function ConclusionPanel({ body }: { body: string }) {
  const lines = body.split("\n");
  let oneLiner = "";
  let timing = "";
  let tableStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/一句话决策/.test(l))
      oneLiner = l.replace(/.*一句话决策[:：]\s*/, "").replace(/^>\s*/, "").trim();
    if (/时效性/.test(l)) timing = l.replace(/.*时效性[:：]\s*/, "").trim();
    if (/^\s*\|/.test(l)) {
      tableStart = i;
      break;
    }
  }
  const tableBody = tableStart >= 0 ? lines.slice(tableStart).join("\n") : "";

  const decisionLine = lines.find((l) => /^\*\*[🟢🟡🔴🟠⚪]/u.test(l)) || "";
  const { decision, direction } = parseDecisionLine(decisionLine);

  return (
    <div className="space-y-3">
      {decision && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <DecisionBadge decision={decision} />
            {direction && <span className="text-xs font-medium text-[#475569]">{direction}</span>}
          </div>
          {timing && (
            <span className="text-[10px] text-[#94A3B8] font-mono bg-[#F1F5F9] px-2 py-0.5 rounded">
              ⏰ {timing}
            </span>
          )}
        </div>
      )}
      {oneLiner && (
        <blockquote className="border-l-[3px] border-[#4F46E5] bg-[#EEF2FF]/50 p-3 rounded-r-lg">
          <p className="text-sm text-[#0F172A] leading-relaxed">
            <Quote className="w-3 h-3 mr-1.5 text-[#4F46E5] shrink-0" /> {oneLiner}
          </p>
        </blockquote>
      )}
      {tableBody && (
        <SectionPanel icon={Briefcase} title="持仓与操作建议">
          <MarkdownBody body={tableBody} />
        </SectionPanel>
      )}
    </div>
  );
}

/** 归因权重条 */
function AttributionPanel({ body }: { body: string }) {
  const weights: { label: string; pct: number }[] = [];
  const strong: { side: "bull" | "bear"; text: string }[] = [];
  const lines = body.split("\n");
  for (const l of lines) {
    const w = l.match(/(技术指标|新闻舆情|基本面|市场环境|资金面|政策面):\s*(\d+)%/);
    if (w) weights.push({ label: w[1], pct: Number(w[2]) });
    if (/最强看多信号/.test(l))
      strong.push({ side: "bull", text: l.replace(/.*最强看多信号[:：]\s*/, "").trim() });
    if (/最强看空信号/.test(l))
      strong.push({ side: "bear", text: l.replace(/.*最强看空信号[:：]\s*/, "").trim() });
  }
  const barColor = (label: string) => {
    if (/技术/.test(label)) return "#3B82F6";
    if (/基本/.test(label)) return "#10B981";
    if (/舆情/.test(label)) return "#F59E0B";
    if (/环境/.test(label)) return "#6366F1";
    if (/资金/.test(label)) return "#0D9488";
    return "#94A3B8";
  };
  return (
    <div className="space-y-3">
      {weights.length && (
        <div className="space-y-1.5">
          {weights.map((w) => (
            <div key={w.label} className="text-xs">
              <div className="flex justify-between mb-1">
                <span className="text-[#475569]">{w.label}</span>
                <span className="text-[#0F172A] font-mono">{w.pct}%</span>
              </div>
              <div className="h-2 w-full rounded-full bg-[#E2E8F0] overflow-hidden">
                <div
                  className="h-full"
                  style={{ backgroundColor: barColor(w.label), width: `${Math.max(w.pct, 4)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {strong.length && (
        <div className="grid gap-2">
          {strong.map((s) => (
            <div
              key={s.text}
              className={`rounded-lg border p-2.5 text-sm ${
                s.side === "bull" ? "border-emerald-100 bg-emerald-50/50" : "border-rose-100 bg-rose-50/50"
              }`}
            >
              <div className="flex items-center gap-1.5 mb-1">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    s.side === "bull" ? "bg-emerald-500" : "bg-rose-500"
                  }`}
                />
                <span className="text-xs font-semibold uppercase tracking-wider">
                  {s.side === "bull" ? "最强看多" : "最强看空"}
                </span>
              </div>
              <p className="text-[#334155] leading-relaxed">{s.text}</p>
            </div>
          ))}
        </div>
      )}
      {!weights.length && !strong.length && <MarkdownBody body={body} />}
    </div>
  );
}

function TableIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0" />
    </svg>
  );
}

/** 通用表格面板 */
function TablePanel({ body, title }: { body: string; title: string }) {
  const hasTable = /\|\s*[-:\s|]+\|/.test(body);
  if (!hasTable) return <MarkdownBody body={body} />;
  return (
    <SectionPanel icon={TableIcon} title={title}>
      <MarkdownBody body={body} />
    </SectionPanel>
  );
}

/** 股票卡片 */
function StockCard({ stock }: { stock: StockCard }) {
  const conclusion = stock.sections.find((s) => /核心结论/.test(s.heading));
  const m = conclusion?.body.match(/^\*\*[🟢🟡🔴🟠⚪]\s*([^*]+)\*\*/u);
  const decisionText = m ? m[1].trim() : "";
  const tone = TONE[toneOf(decisionText)];

  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 mb-5 shadow-sm">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tone.dot }} />
          <span className="font-semibold text-[#0F172A]">{stock.name}</span>
          <span className="font-mono text-xs text-[#64748B]">({stock.code})</span>
          {decisionText && <span className="text-xs font-medium text-[#475569]">· {decisionText}</span>}
        </div>
      </div>

      {stock.sections.map((section, i) => {
        const h = section.heading;
        if (/核心结论/.test(h)) return <ConclusionPanel key={i} body={section.body} />;
        if (/重要信息速览/.test(h)) return <InfoPanel key={i} body={section.body} />;
        if (/当日行情/.test(h)) return <TablePanel key={i} body={section.body} title="当日行情" />;
        if (/数据透视/.test(h)) return <TablePanel key={i} body={section.body} title="数据透视" />;
        if (/盘中决策护栏/.test(h)) return <TablePanel key={i} body={section.body} title="盘中决策护栏" />;
        if (/作战计划/.test(h)) return <TablePanel key={i} body={section.body} title="作战计划" />;
        if (/信号归因分析/.test(h)) return <AttributionPanel key={i} body={section.body} />;
        if (/财务摘要/.test(h)) return <TablePanel key={i} body={section.body} title="财务摘要" />;
        if (/股东回报/.test(h)) return <TablePanel key={i} body={section.body} title="股东回报" />;
        if (/关联板块/.test(h)) {
          const tags = section.body.split(/\s*\/\s*/).filter(Boolean);
          return (
            <SectionPanel key={i} icon={Wallet} title="关联板块">
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span key={t} className="px-2 py-1 rounded border border-[#E2E8F0] bg-[#F1F5F9] text-[10px] text-[#475569] font-medium">
                    {t}
                  </span>
                ))}
              </div>
            </SectionPanel>
          );
        }
        return (
          <SectionPanel key={i} icon={Newspaper} title={h}>
            <MarkdownBody body={section.body} />
          </SectionPanel>
        );
      })}
    </section>
  );
}

/** 加密货币板块 */
function CryptoPanel({ crypto }: { crypto: CryptoCard[] }) {
  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 mb-6 shadow-sm">
      <div className="flex items-center gap-2 mb-3">
        <Sparkles className="w-4 h-4 text-[#F59E0B]" />
        <span className="font-semibold text-[#0F172A]">加密货币研判</span>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {crypto.map((c) => (
          <section key={c.code} className="rounded-lg border border-[#E2E8F0] bg-[#F7F8FA]/50 p-3.5">
            <div className="flex items-center gap-2 mb-2">
              <span className="w-2 h-2 rounded-full shrink-0 bg-[#94A3B8]" />
              <span className="font-semibold text-[#0F172A]">{c.name}</span>
              <span className="ml-auto font-mono text-xs text-[#64748B]">({c.code})</span>
            </div>
            {c.sections.map((s, i) => {
              const h = s.heading;
              if (/一句话结论/.test(h)) {
                return (
                  <div key={i} className="mb-2 p-2 rounded border border-[#E2E8F0] bg-white text-sm text-[#334155]">
                    {s.body.replace(/^>\s*/, "")}
                  </div>
                );
              }
              if (/核心结论/.test(h)) {
                const items = parseDashKv(s.body);
                return (
                  <div key={i} className="space-y-1.5 mb-2">
                    {items.map((e, j) => (
                      <div key={j} className="flex justify-between gap-3 text-sm">
                        <span className="text-[#475569] shrink-0">{e.label}</span>
                        <span className={`text-right ${/风险/.test(e.label) ? "text-[#B45309]" : "text-[#0F172A]"}`}>{e.value}</span>
                      </div>
                    ))}
                  </div>
                );
              }
              if (/关键价位/.test(h)) {
                const items = parseDashKv(s.body);
                return (
                  <SectionPanel key={i} icon={Target} title="关键价位">
                    <div className="space-y-2">
                      {items.map((e, j) => (
                        <div key={j} className="text-sm">
                          <div className="text-[11px] text-[#64748B] mb-0.5">{e.label}</div>
                          <div className="text-[#0F172A] leading-relaxed">{e.value}</div>
                        </div>
                      ))}
                    </div>
                  </SectionPanel>
                );
              }
              if (/策略/.test(h)) {
                const items = parseDashKv(s.body);
                if (!items.length) {
                  return (
                    <SectionPanel key={i} icon={Flame} title="策略">
                      <MarkdownBody body={s.body} />
                    </SectionPanel>
                  );
                }
                return (
                  <SectionPanel key={i} icon={Flame} title="策略">
                    <div className="space-y-2">
                      {items.map((e, j) => (
                        <div key={j} className="text-sm">
                          <div className="text-[11px] text-[#64748B] mb-0.5">{e.label}</div>
                          <div className="text-[#0F172A] leading-relaxed">{e.value}</div>
                        </div>
                      ))}
                    </div>
                  </SectionPanel>
                );
              }
              return (
                <SectionPanel key={i} icon={Newspaper} title={h}>
                  <MarkdownBody body={s.body} />
                </SectionPanel>
              );
            })}
          </section>
        ))}
      </div>
    </section>
  );
}

/* ========================= 主渲染 ========================= */

export default function ReportRenderer({ content }: { content: string }) {
  const report = useMemo(() => parseReport(content), [content]);

  const counts = useMemo(() => {
    const m = report.metaLine.match(/🟢买入:(\d+)\s*🟡观望:(\d+)\s*🔴卖出:(\d+)/u);
    return m ? { buy: Number(m[1]), watch: Number(m[2]), sell: Number(m[3]) } : null;
  }, [report.metaLine]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-y-auto p-5 select-text">
        {/* 顶部：标题与市场状态 */}
        {report.title && (
          <section className="mb-4">
            <h1 className="text-xl font-semibold tracking-tight text-[#0F172A] mb-1">
              {report.title}
            </h1>
            <div className="flex items-center gap-3 text-xs text-[#64748B]">
              {counts && (
                <>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#DCFCE7]/60 text-[#166534] text-[10px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E] shrink-0" /> 买入 {counts.buy}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEF3C7]/60 text-[#92400E] text-[10px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" /> 观望 {counts.watch}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEE2E2]/60 text-[#991B1B] text-[10px] font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444] shrink-0" /> 卖出 {counts.sell}
                  </span>
                </>
              )}
              {report.marketStatus && (
                <span className="ml-auto inline-flex items-center gap-1 rounded bg-[#F1F5F9] px-2.5 py-0.5 text-[10px] text-[#475569] border border-[#E2E8F0]">
                  <NewsPaperIcon className="w-3 h-3 shrink-0" /> {report.marketStatus}
                </span>
              )}
            </div>
          </section>
        )}

        {/* 分析结果摘要 */}
        {report.summary.length > 0 && (
          <SectionPanel icon={BarChart3} title="分析结果摘要">
            <div className="flex flex-wrap gap-2">
              {report.summary.map((s) => {
                const tone = TONE[toneOf(s.decision)];
                return (
                  <a
                    key={s.code}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      s.score != null && s.score <= 40
                        ? "border-rose-200 bg-rose-50/60 text-rose-700 hover:bg-rose-100"
                        : s.score != null && s.score >= 70
                        ? "border-emerald-200 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-100"
                        : "border-[#E2E8F0] bg-[#F1F5F9] text-[#0F172A] hover:bg-[#E2E8F0]"
                    }`}
                    style={{ borderColor: tone.border }}
                  >
                    <span style={{ backgroundColor: tone.dot }} className="w-1.5 h-1.5 rounded-full shrink-0" />
                    <span>{s.emoji} {s.name}</span>
                    <span className="font-mono text-[10px]">{s.code}</span>
                    <span className="text-[10px]">{s.direction}</span>
                  </a>
                );
              })}
            </div>
          </SectionPanel>
        )}

        {/* 各标的详情卡片 */}
        {report.stocks.map((stock) => (
          <StockCard key={stock.code} stock={stock} />
        ))}

        {/* 加密货币 */}
        {report.crypto.length > 0 && <CryptoPanel crypto={report.crypto} />}

        {/* 底部来源 */}
        {(report.generatedAt || report.model) && (
          <section className="mt-6 pt-4 border-t border-[#E2E8F0]">
            <p className="text-[10px] text-[#94A3B8] leading-relaxed">
              {report.generatedAt && `报告生成时间：${report.generatedAt}`}{" "}
              {report.model && `· 分析模型：${report.model}`}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}

function NewsPaperIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}
