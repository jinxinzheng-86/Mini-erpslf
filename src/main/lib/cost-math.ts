/** Fixed-point inventory arithmetic. All persisted integers must be JS-safe. */
export const QUANTITY_SCALE = 10_000n
export const MONEY_SCALE = 100n
export const UNIT_COST_SCALE = 1_000_000n
export const MAX_STORED = BigInt(Number.MAX_SAFE_INTEGER)

export function storedInteger(value: bigint): number {
  if (value < 0n || value > MAX_STORED) throw new Error("数值超出支持范围")
  return Number(value)
}

/** Parse a nonnegative decimal string without floating-point multiplication. */
export function parseScaled(text: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) throw new Error("精度无效")
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!match || (match[2]?.length ?? 0) > decimals) throw new Error("小数精度无效")
  const value = BigInt(match[1]!) * 10n ** BigInt(decimals) +
    BigInt((match[2] ?? '').padEnd(decimals, '0') || '0')
  storedInteger(value)
  return value
}

/** Nonnegative integer division, rounding ties upward. */
export function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) throw new Error("除法参数无效")
  return (numerator + denominator / 2n) / denominator
}

/** Value in cents divided by quantity in 1/10000 units, returned in millionths of currency. */
export function averageCostMicros(valueMinor: bigint, quantityScaled: bigint): bigint {
  return divideHalfUp(valueMinor * 100_000_000n, quantityScaled)
}

/** Value is authoritative. The final issue receives the entire remaining value. */
export function allocateIssue(valueMinor: bigint, quantityScaled: bigint, issueScaled: bigint): bigint {
  if (valueMinor < 0n || quantityScaled <= 0n || issueScaled <= 0n || issueScaled > quantityScaled)
    throw new Error("出库数量或余额无效")
  return issueScaled === quantityScaled ? valueMinor : divideHalfUp(valueMinor * issueScaled, quantityScaled)
}

/** Bridge the legacy REAL stock view; tolerate only small binary summation noise. */
export function legacyQuantity(value: number): bigint {
  const scaled = value * 10_000
  const rounded = Math.round(scaled)
  if (!Number.isFinite(scaled) || !Number.isSafeInteger(rounded) || rounded < 0 ||
      Math.abs(scaled - rounded) > 0.00001) throw new Error("历史数量需要人工核对")
  return BigInt(rounded)
}
