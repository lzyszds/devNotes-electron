/*
 * 流量统计的渲染层取数。
 *
 * 为什么是轮询而不是订阅推送：统计的粒度是「小时桶」，主进程 5 秒采一次样、每分钟落一次盘，
 * 界面 10 秒刷一次已经绰绰有余；为它单开一条推送通道只会让 IPC 多一份高频事件。
 *
 * 刷新时保留上一帧（dataviz 的「refetch keeps the frame」）：切维度时不要闪骨架屏，
 * 旧数据先以降低不透明度的方式留在原位，新数据到了再换 —— 图表不该因为重取而跳一下。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { buildMockTrafficStats } from '@/platform/proxyWorkbenchMock'
import type { TrafficRange, TrafficStatsSnapshot } from '../proxyTypes'

/** 轮询间隔：比主进程的采样间隔（5s）粗一档，避免界面和采样抢同一份数据 */
const POLL_INTERVAL_MS = 10_000

interface TrafficStatsState {
  data: TrafficStatsSnapshot | null
  /** 首次取数 / 切维度时为 true；有旧数据时图表只是变淡，不卸载 */
  loading: boolean
  error: string | null
}

/**
 * 按维度取流量统计。
 *
 * 浏览器预览 / 移动端没有主进程，window.electronAPI.trafficStats 不存在，
 * 这里给一个能看懂的原因而不是抛错 —— 流量页只是工作台里的一个视图，
 * 缺能力不该把整棵树卸载成白屏。
 */
export function useTrafficStats(range: TrafficRange) {
  const [state, setState] = useState<TrafficStatsState>({ data: null, loading: true, error: null })
  const inFlight = useRef(false)
  const alive = useRef(true)

  const load = useCallback(async (current: TrafficRange) => {
    const get = window.electronAPI?.trafficStats?.get
    if (typeof get !== 'function') {
      if (import.meta.env.DEV) {
        if (alive.current) setState({ data: buildMockTrafficStats(current), loading: false, error: null })
        return
      }
      if (alive.current) setState({ data: null, loading: false, error: '当前环境不支持流量统计' })
      return
    }
    // 上一次还没回来就跳过：主进程卡住时别把请求堆成串
    if (inFlight.current) return
    inFlight.current = true
    try {
      const data = await get(current)
      if (alive.current) setState({ data, loading: false, error: null })
    } catch {
      if (alive.current) setState((prev) => ({ ...prev, loading: false, error: '读取流量统计失败' }))
    } finally {
      inFlight.current = false
    }
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    setState((prev) => ({ ...prev, loading: true }))
    void load(range)
    const timer = window.setInterval(() => void load(range), POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [range, load])

  return { ...state, refresh: () => load(range) }
}
