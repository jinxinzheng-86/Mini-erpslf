export type IssueReason = 'sale' | 'issue' | 'other' | 'adjustment' | 'return'
export interface IssueDraftInput {
  documentNo: string
  businessDate: number
  reason: IssueReason
  remarks?: string | null
  lines: { itemId: string; quantity: string }[]
}
export interface IssueResult {
  id: string
  documentNo: string
  status: 'draft' | 'confirmed'
}
