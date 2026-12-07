/*
 * 代理页统一的数值格式化。
 *
 * 原来 Overview / Activity / Mitm / Profiles / Traffic 各写一份 formatBytes，
 * 单位和小数位还不一致（有的只输出 K/M，有的保留两位），同一份流量在不同页
 * 显示成不同数字。这里收敛成一套：B → KB → MB → GB → TB，常规值保留 1~2 位小数，
 * 数值尺度大时用等宽字体对齐即可，不必在字符串里补零。
 */

export function formatBytes(bytes: number): string {
  const value = Math.max(0, bytes)
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`
  if (value < 1024 * 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${(value / 1024 / 1024 / 1024 / 1024).toFixed(2)} TB`
}

/** 速率：每秒字节数，单位带 /s */
export function formatRate(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`
}

/** 运行时长：毫秒 → 「X时Y分 / X分Y秒 / X秒」 */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  if (hours > 0) return `${hours}时${minutes}分`
  if (minutes > 0) return `${minutes}分${seconds}秒`
  return `${seconds}秒`
}

/** 时刻：时间戳 → HH:mm:ss（连接表用） */
export function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
