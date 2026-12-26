import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'
import { log } from './log'

export interface PerfTrace {
  dbMs: number
  dbCalls: number
  maxDbMs: number
}

/** 收集同一次 IPC 请求内的数据库耗时，不改动任何业务返回值。 */
export const perfTrace = new AsyncLocalStorage<PerfTrace>()

export function timedDb<T>(label: string, fn: () => T): T {
  const start = performance.now()
  try {
    return fn()
  } finally {
    const ms = performance.now() - start
    const trace = perfTrace.getStore()
    if (trace) {
      trace.dbMs += ms
      trace.dbCalls++
      trace.maxDbMs = Math.max(trace.maxDbMs, ms)
    }
    if (ms >= 50) log.warn('perf', `slow-db ${ms.toFixed(1)}ms ${label}`)
  }
}

export async function measuredIpc<T>(channel: string, fn: () => Promise<T> | T): Promise<T> {
  const started = performance.now()
  const trace: PerfTrace = { dbMs: 0, dbCalls: 0, maxDbMs: 0 }
  let status = 'ok'
  try {
    return await perfTrace.run(trace, fn)
  } catch (error) {
    status = 'error'
    throw error
  } finally {
    const total = performance.now() - started
    log.info('perf', `ipc=${channel} status=${status} total=${total.toFixed(1)}ms db=${trace.dbMs.toFixed(1)}ms queries=${trace.dbCalls} maxDb=${trace.maxDbMs.toFixed(1)}ms`)
  }
}
