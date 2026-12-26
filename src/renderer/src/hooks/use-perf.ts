import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import type { PerfReport } from '@shared/api'

/** 计时日志只做诊断，发送失败不影响页面。 */
export function reportPerf(entry: PerfReport): void {
  try {
    void window.api.perf.report(entry).catch(() => undefined)
  } catch {
    // preload 尚未就绪或窗口正在关闭时忽略。
  }
}

/** 首次进入页面后报告从挂载到数据可用的耗时。 */
export function usePageLoadTiming(name: string, ready: boolean, detail?: string): void {
  const started = useRef(performance.now())
  const reported = useRef(false)
  useEffect(() => {
    if (!ready || reported.current) return
    reported.current = true
    reportPerf({ kind: 'page-data', name, durationMs: performance.now() - started.current, detail })
  }, [name, ready, detail])
}

let pendingNavigationAt: number | null = null
let pendingNavigationTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 从用户点击链接开始计时，到新路由提交并执行 effect 为止。
 * 只有可识别为页面跳转的链接点击才计时，不把停留在页面上的空闲时间算进去。
 */
export function RouteTiming(): null {
  const location = useLocation()
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!target) return
      pendingNavigationAt = performance.now()
      if (pendingNavigationTimer) clearTimeout(pendingNavigationTimer)
      pendingNavigationTimer = setTimeout(() => { pendingNavigationAt = null }, 5000)
    }
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('click', onClick, true)
      if (pendingNavigationTimer) clearTimeout(pendingNavigationTimer)
    }
  }, [])
  useEffect(() => {
    if (pendingNavigationAt == null) return
    const durationMs = performance.now() - pendingNavigationAt
    pendingNavigationAt = null
    if (pendingNavigationTimer) clearTimeout(pendingNavigationTimer)
    pendingNavigationTimer = null
    reportPerf({ kind: 'page-switch', name: location.pathname, durationMs })
  }, [location.pathname])
  return null
}

export function useAppReadyTiming(ready: boolean): void {
  const reported = useRef(false)
  useEffect(() => {
    if (!ready || reported.current) return
    reported.current = true
    reportPerf({ kind: 'app-ready', name: 'renderer', durationMs: performance.now() })
  }, [ready])
}
