import type { ItemType } from './types'

export interface InitializationRow {
  code: string
  name: string
  category: string
  specification: string
  notes: string
  unit: string
  type: ItemType | null
  sourceRow: number
  count: string | null
  unitCost: string | null
  candidateAmount: string | null
}

export interface InitializationEdit {
  code: string
  type: ItemType | null
  unit: string
  adjustment: string
  /** Explicit total in currency, or null to use the source cost. */
  amountOverride: string | null
  basis: string
}

export interface InitializationPreview {
  token: string
  fileName: string
  rows: InitializationRow[]
  problems: string[]
}

export interface InitializationReview {
  count: number
  quantityScaled: string
  amountMinor: string
  pendingCount: number
  errors: string[]
  warnings: string[]
  lines: { code: string; finalQuantity: string; amount: string | null }[]
}

export interface InitializationResult extends InitializationReview {
  batchId: string
  backupPath: string
}
