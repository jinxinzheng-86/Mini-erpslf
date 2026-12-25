export interface PurchaseLineInput {
  itemId: string
  quantity: string
  unitCost: string
}

export interface PurchaseDraftInput {
  documentNo: string
  businessDate: number
  remarks?: string | null
  lines: PurchaseLineInput[]
}

export interface PurchaseResult {
  id: string
  documentNo: string
  status: 'draft' | 'confirmed'
}
