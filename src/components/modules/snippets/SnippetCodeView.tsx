import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { getCachedCodeBlockTheme, subscribeCodeBlockTheme } from '../../../utils/codeBlockTheme'
import {
  highlightSnippet,
  snippetLanguageLabel,
  type HighlightedCode,
} from '../../../utils/snippetHighlight'

// token 的 fontStyle 是位掩码（shiki 的 FontStyle：Italic 1 / Bold 2 / Underline 4）。
// 不 import 那个枚举：它在 @shikijs/vscode-textmate 里是 const enum，isolatedModules 下取不到。
const ITALIC = 1
const BOLD = 2
const UNDERLINE = 4

function fontStyleClass(style: number | undefined): string {
  if (!style) return ''
  const classes: string[] = []
  if (style & ITALIC) classes.push('italic')
  if (style & BOLD) classes.push('font-bold')
  if (style & UNDERLINE) classes.push('underline')
  return classes.join(' ')
}

/** 高亮算完之前的占位行：用换行占位，行数与原始 code 一致，行号列不会先短一截再长出来 */
function splitLines(code: string): string[] {
  const lines = code.split('\n')
  return lines.length ? lines : ['']
}

/*
 * 只读的代码展示块（带语法高亮 + 行号）。
 *
 * 底色取代码块主题自己的背景色（与笔记里那块一致），不再自造一层浅灰 ——
 * 选了 One Dark Pro 就该看到 One Dark Pro 的底，而不是「浅底 + 彩色字」的拼接感。
 *
 * 排版用 <table>：行号列与代码列天然对齐，一行就是一行，折行只在代码列内部发生，
 * 行号只占第一行的位置（与 VS Code 一致）。用 flex + 两个并排列也能做，但每行内容
 * 与行号要各自维护一份列表，长片段很容易错位；表格让浏览器保证行对齐。
 *
 * 高亮是异步的、还要等语法 chunk：首帧先铺纯文本，解析完再换。两者共用同一套字体、
 * 行高与内边距，换的时候只有颜色在变，不会出现文字跳一下。
 * 复制始终取原始 code，不碰 DOM 里的分片，所以行号与着色结果都进不了剪贴板。
 */
export default function SnippetCodeView({
  code,
  language,
  className = '',
}: {
  code: string
  language: string
  className?: string
}) {
  const [theme, setTheme] = useState(getCachedCodeBlockTheme)

  // 设置面板里换了代码块主题，这里跟着换（与笔记那边同一套订阅）
  useEffect(() => subscribeCodeBlockTheme(setTheme), [])

  // 只用来判断「这条结果对的是不是当前输入」，CRLF 与 LF 在这里没差别
  const key = `${theme}\u0000${language}\u0000${code}`
  /** 高亮结果连同它对应的输入一起存：对不上当前输入就说明还没算完，先铺纯文本 */
  const [resolved, setResolved] = useState<{
    key: string
    value: HighlightedCode | null
  } | null>(null)

  useEffect(() => {
    let alive = true
    void highlightSnippet(code, language, theme).then((value) => {
      if (alive) setResolved({ key, value })
    })
    return () => {
      alive = false
    }
  }, [code, language, theme, key])

  const ready = resolved?.key === key ? resolved.value : null

  const plainLines = useMemo(() => splitLines(code), [code])

  /** 每行的 token 节点。空行（shiki 里是空数组）给一个空串，行高才立得住 */
  const tokenRows = useMemo<ReactNode[] | null>(() => {
    if (!ready) return null
    return ready.lines.map((line, lineIndex) =>
      // token 里可能夹着换行符：行内再切一刀，折行处的行距才不会被撑开
      (line.length ? line : [{ content: '', offset: 0 }]).map((token, tokenIndex) =>
        token.content.split('\n').map((part, partIndex) => (
          <span
            key={`${lineIndex}-${tokenIndex}-${partIndex}`}
            className={fontStyleClass(token.fontStyle)}
            style={{ color: token.color }}
          >
            {partIndex > 0 && '\n'}
            {part}
          </span>
        )),
      ),
    )
  }, [ready])

  // 行号列宽按位数算：三位数时两位数那几行不会挤歪；tabular-nums 保证数字等宽
  const digitCount = String(plainLines.length).length
  const gutterWidth = `${digitCount + 1.5}ch`

  return (
    <div
      data-snippet-code
      /*
       * 深色代码主题有自己的底色，不跟卡片圆角走的话，它会像一块贴上去的直角黑砖：
       * 让背景圆角与描边圆角一致，并内缩 1px，黑底才不会在圆角外侧露出直角。
       */
      className={`max-w-full h-[calc(100%-24px)] overflow-auto rounded-[12px] border ${className}`}
      style={{
        backgroundColor: ready?.bg ?? 'var(--cf-glass-fill)',
        color: ready?.fg ?? 'var(--cf-ink)',
        borderColor: 'rgb(0 0 0 / 0.09)',
        borderRadius: 12,
        backgroundClip: 'padding-box',
      }}
    >
      <table className="w-max min-w-full border-collapse font-mono text-[13px]">
        <tbody>
          {(tokenRows ?? plainLines).map((row, index) => (
            <tr key={index}>
              {/*
               * 行号列：select-none 让它进不了选区与剪贴板；底色由 currentColor 加透明度
               * 混出来，主题一换跟着变，不用另配一套颜色变量。
               */}
              <td
                aria-hidden
                className="select-none align-top text-right tabular-nums py-0.5 pl-3 pr-2.5 text-[12px] opacity-40"
                style={{
                  width: gutterWidth,
                  backgroundColor: 'rgb(0 0 0 / 0.035)',
                  borderRight: '1px solid rgb(0 0 0 / 0.07)',
                }}
              >
                {String(index + 1).padStart(digitCount, '\u2007')}
              </td>
              <td
                className="align-top py-0.5 pl-3 pr-4 whitespace-pre-wrap select-text"
                style={{ overflowWrap: 'anywhere' }}
              >
                {tokenRows ? row : row || '\u200b'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 语言徽标：显示成人们习惯的名字（bash / Nginx …），换算不出来就原样显示 */
export function SnippetLanguageBadge({ language }: { language: string }) {
  return (
    <span className="inline-flex items-center h-5 px-1.5 rounded-md bg-notion-150 border border-notion-300 text-[10px] font-semibold text-notion-muted shrink-0">
      {snippetLanguageLabel(language)}
    </span>
  )
}
