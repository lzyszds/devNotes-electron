/*
 * 设计系统展示页 · 数据展示分组。
 *
 * 这一组的共同点是「数据一多就要靠组件兜底」：静态表、虚拟长表、长列表、
 * 摘要卡、历史记录、数字动画。每张卡片给的是活组件而不是代码片段 ——
 * 要看的效果直接在这里试，要抄的导入路径在卡片头部。
 */
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Button, CountUp, JsonTreeView, NoteCard, ToolHistoryOverlay, VirtualList, type NoteVariant } from '@/components/ui'
import { DataTable } from '@/components/ui/data-table'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { HistoryItem } from '@/hooks/useToolHistory'
import { DS_COMPONENTS, type DsComponent } from '../registry'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'

const items = DS_COMPONENTS.filter((item) => item.group === 'data')

/** 按 key 取条目：group 是字面量，找不到时直接抛错，比渲染半张空卡片好排查 */
function itemOf(key: string): DsComponent {
  const found = items.find((item) => item.key === key)
  if (!found) throw new Error(`registry 缺少分组为 data 的条目：${key}`)
  return found
}

export default function DataSection() {
  return (
    <DsSection id="data" title="数据展示" hint="数字、图表、历史与记录类展示件">
      <TableDemo item={itemOf('table')} />
      <DataTableDemo item={itemOf('data-table')} />
      <NoteCardDemo item={itemOf('note-card')} />
      <HistoryDemo item={itemOf('tool-history-overlay')} />
      <CountUpDemo item={itemOf('count-up')} />
      <VirtualListDemo item={itemOf('virtual-list')} />
      <JsonTreeViewDemo item={itemOf('json-tree-view')} />
    </DsSection>
  )
}

/* ------------------------------------------------------------------ */
/* Table：静态骨架                                                      */
/* ------------------------------------------------------------------ */

const TABLE_ROWS = [
  { tool: 'JSON 工作台', runs: 128, last: '今天 09:41' },
  { tool: '图片转换', runs: 46, last: '昨天 18:02' },
  { tool: '正则测试', runs: 17, last: '12-05 14:30' },
]

function TableDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <DsRow label="三列工具使用记录">
          <div className="w-full overflow-x-auto rounded-md border border-line-soft">
            <Table className="text-xs">
              <TableHeader>
                <TableRow className="border-line-soft hover:bg-transparent">
                  <TableHead className="h-8 px-3 text-ink-muted">工具</TableHead>
                  <TableHead className="h-8 px-3 text-right text-ink-muted">使用次数</TableHead>
                  <TableHead className="h-8 px-3 text-ink-muted">最近使用</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {TABLE_ROWS.map((row) => (
                  <TableRow key={row.tool} className="border-line-soft">
                    <TableCell className="px-3 py-2 text-ink">{row.tool}</TableCell>
                    <TableCell className="px-3 py-2 text-right tabular-nums text-ink-2">{row.runs}</TableCell>
                    <TableCell className="px-3 py-2 text-ink-muted">{row.last}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* DataTable：列定义 + 虚拟行                                           */
/* ------------------------------------------------------------------ */

interface HistoryRow {
  id: string
  title: string
  kind: string
  time: string
  size: string
}

/*
 * 12 行而不是 6 行：DataTable 的 maxHeight 是 CSS max-height，行数不够时表会缩到内容高度，
 * 虚拟滚动根本不会出现。行数超过 240px 能放下的量，演示区才会真的滚动。
 */
const DATA_TABLE_ROWS: HistoryRow[] = [
  '翻译：产品发布说明|文本翻译|今天 10:12|2.4 KB',
  '截图转文字|OCR|今天 09:48|18 KB',
  '配置导出 config.json|JSON|昨天 21:05|6.1 KB',
  '签名 PNG 批量导出|签名|昨天 16:33|320 KB',
  '网页正文提取|Markdown|12-06 11:20|47 KB',
  '二维码生成|二维码|12-05 08:59|1.2 KB',
  'PDF 合并|文件处理|12-05 02:14|1.8 MB',
  '颜色调色板导出|颜色|12-04 19:40|0.6 KB',
  'JSON 格式化|JSON|12-04 15:02|9.3 KB',
  '正则匹配结果|正则|12-03 22:31|12 KB',
  '端口占用扫描|系统|12-03 10:07|3.4 KB',
  '快捷键冲突检查|系统|12-02 08:45|0.9 KB',
].map((line, index) => {
  const [title, kind, time, size] = line.split('|')
  return { id: String(index + 1), title, kind, time, size }
})

function DataTableDemo({ item }: { item: DsComponent }) {
  /*
   * 列定义放 useMemo：DataTable 内部 useReactTable 对 columns 做引用比较，
   * 每次渲染新数组会让整表重建。
   */
  const columns = useMemo<ColumnDef<HistoryRow>[]>(
    () => [
      { accessorKey: 'title', header: '标题' },
      { accessorKey: 'kind', header: '类型' },
      { accessorKey: 'size', header: '大小' },
      { accessorKey: 'time', header: '时间' },
    ],
    [],
  )
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <DsRow label={`maxHeight 240px，${DATA_TABLE_ROWS.length} 行虚拟滚动示例`} className="w-full">
          <DataTable
            columns={columns}
            data={DATA_TABLE_ROWS}
            getRowId={(row) => row.id}
            maxHeight={240}
            estimateRowHeight={36}
          />
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* NoteCard：五种语义变体                                               */
/* ------------------------------------------------------------------ */

const NOTE_VARIANTS: { variant: NoteVariant; title: string; body: string }[] = [
  { variant: 'brand', title: '新功能', body: '编辑器已支持 Markdown 大纲跳转。' },
  { variant: 'neutral', title: '说明', body: '历史记录只保留最近 50 条。' },
  { variant: 'warning', title: '注意', body: '批量转换会覆盖同名文件。' },
  { variant: 'danger', title: '风险', body: '导入的配置包含明文密钥。' },
  { variant: 'success', title: '完成', body: '全部 46 张图片已转换完毕。' },
]

function NoteCardDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <DsRow label="variant 取自语义而不是装饰" className="w-full">
          <div className="grid w-full gap-2 sm:grid-cols-2">
            {NOTE_VARIANTS.map((note) => (
              <NoteCard key={note.variant} variant={note.variant} title={note.title}>
                {note.body}
              </NoteCard>
            ))}
          </div>
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* ToolHistoryOverlay：受控抽屉                                         */
/* ------------------------------------------------------------------ */

const HISTORY_ITEMS: HistoryItem<string>[] = [
  { id: 'h1', timestamp: Date.now() - 60_000, data: '你好，世界', title: '你好，世界' },
  { id: 'h2', timestamp: Date.now() - 3_600_000, data: '设计系统', title: '设计系统' },
  { id: 'h3', timestamp: Date.now() - 86_400_000, data: '暖灰阶', title: '暖灰阶' },
]

function HistoryDemo({ item }: { item: DsComponent }) {
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState(HISTORY_ITEMS)
  return (
    <DsItem
      item={item}
      body={() => (
        <>
          <DsRow label="点开看看：列表、搜索、单条删除、清空确认">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
              打开最近记录
            </Button>
            <span className="text-xs text-faint">共 {history.length} 条</span>
          </DsRow>
          <ToolHistoryOverlay<string>
            open={open}
            onClose={() => setOpen(false)}
            title="最近翻译"
            items={history}
            onClear={() => setHistory([])}
            onPick={() => setOpen(false)}
            onDelete={(id) => setHistory((prev) => prev.filter((entry) => entry.id !== id))}
            emptyText="暂无历史记录"
          />
        </>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* CountUp：数字滚动                                                    */
/* ------------------------------------------------------------------ */

const COUNT_STEPS = [0, 312, 1284, 9600, 48230]

function CountUpDemo({ item }: { item: DsComponent }) {
  const [step, setStep] = useState(1)
  const value = COUNT_STEPS[step]
  return (
    <DsItem
      item={item}
      body={() => (
        <DsRow label="千分位格式，点按钮换目标值">
          <div className="flex items-baseline gap-2">
            <CountUp
              value={value}
              format={(n) => Math.round(n).toLocaleString('zh-CN')}
              className="text-xl font-semibold tabular-nums text-ink"
            />
            <span className="text-xs text-ink-muted">次调用</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setStep((prev) => (prev + 1) % COUNT_STEPS.length)}
          >
            换一个数
          </Button>
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* VirtualList：固定行高的长列表                                        */
/* ------------------------------------------------------------------ */

const VIRTUAL_ROWS = Array.from({ length: 200 }, (_, index) => ({
  id: `row-${index + 1}`,
  rank: index + 1,
  name: `第 ${index + 1} 条记录`,
}))

function VirtualListDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <DsRow label="200 行，只渲染可视窗口；行高固定 32px" className="w-full">
          <div className="w-full rounded-md border border-line-soft bg-sheet">
            <VirtualList
              items={VIRTUAL_ROWS}
              rowHeight={32}
              getRowKey={(row) => row.id}
              className="h-[192px]"
              renderRow={(row) => (
                <div className="flex h-full items-center gap-3 border-b border-line-soft px-3 text-xs">
                  <span className="w-10 shrink-0 text-right tabular-nums text-faint">{row.rank}</span>
                  <span className="truncate text-ink-2">{row.name}</span>
                </div>
              )}
            />
          </div>
        </DsRow>
      )}
    />
  )
}

/* ------------------------------------------------------------------ */
/* JsonTreeView：可折叠 JSON 树形视图                                    */
/* ------------------------------------------------------------------ */

const SAMPLE_JSON_TREE = {
  app: 'devNotes',
  version: 2,
  enabled: true,
  endpoints: ['https://example.com/a', 'https://example.com/b'],
  meta: {
    author: 'team',
    deprecated: null,
  },
}

function JsonTreeViewDemo({ item }: { item: DsComponent }) {
  return (
    <DsItem
      item={item}
      stacked
      body={() => (
        <DsRow label="支持逐级折叠、搜索高亮与节点悬停复制" className="w-full">
          <div className="w-full rounded-[11px] border border-line-soft bg-sheet p-3">
            <JsonTreeView data={SAMPLE_JSON_TREE} />
          </div>
        </DsRow>
      )}
    />
  )
}
