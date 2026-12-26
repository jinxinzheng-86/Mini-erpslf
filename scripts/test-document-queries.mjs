import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase } from '../src/main/db/connection.ts'
import { itemsRepo } from '../src/main/db/items.ts'
import { documentsRepo } from '../src/main/db/documents.ts'
import { reportsRepo } from '../src/main/db/reports.ts'
import { statsRepo } from '../src/main/db/stats.ts'
import { purchaseService } from '../src/main/services/purchase.ts'
import { issueService } from '../src/main/services/issues.ts'

test('只读单据列表、明细、搜索与报表和成本账一致', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stockflow-docs-test-'))
  try {
    openDatabase(dir)
    const created = itemsRepo.create({ code: 'DOC-001', name: '单据测试物料', specification: '规格-D', unit: '个', type: 'RM', openingStock: 0 })
    const itemId = created.item.id
    const p1 = purchaseService.createDraft({ documentNo: 'RK-DOC-001', businessDate: 1000, remarks: '第一次采购', lines: [{ itemId, quantity: '10', unitCost: '100' }] })
    purchaseService.confirm(p1.id)
    const p2 = purchaseService.createDraft({ documentNo: 'RK-DOC-002', businessDate: 2000, remarks: '第二次采购', lines: [{ itemId, quantity: '10', unitCost: '120' }] })
    purchaseService.confirm(p2.id)
    const sale = issueService.createDraft({ documentNo: 'CK-DOC-001', businessDate: 3000, reason: 'sale', remarks: '销售样单', lines: [{ itemId, quantity: '5' }] })
    issueService.confirm(sale.id)

    const purchases = documentsRepo.list({ kind: 'purchase' })
    assert.equal(purchases.total, 2)
    assert.equal(purchases.items[0].documentNo, 'RK-DOC-002')
    assert.equal(purchases.items.reduce((sum, doc) => sum + doc.amountMinor, 0), 220000)
    assert.equal(documentsRepo.list({ kind: 'issue', search: 'CK-DOC-001' }).total, 1)
    assert.equal(documentsRepo.list({ search: 'DOC-001', kind: 'all' }).total, 3)
    assert.equal(documentsRepo.list({ search: '单据测试物料', kind: 'purchase' }).total, 2)
    assert.equal(documentsRepo.list({ kind: 'issue', search: 'RK-DOC' }).total, 0)
    assert.equal(documentsRepo.list({ kind: 'issue', status: 'draft' }).total, 0)

    const detail = documentsRepo.get('purchase', p2.id)
    assert.equal(detail.lines.length, 1)
    assert.equal(detail.lines[0].quantityScaled, 100000)
    assert.equal(detail.lines[0].amountMinor, 120000)
    assert.equal(detail.lines[0].afterQuantityScaled, 200000)
    assert.equal(detail.lines[0].afterValueMinor, 220000)
    assert.equal(detail.lines[0].afterAverageMicros, 110000000)
    assert.equal(detail.lines[0].reversedAt, null)
    const saleDetail = documentsRepo.get('issue', sale.id)
    assert.equal(saleDetail.lines[0].amountMinor, 55000)
    assert.equal(saleDetail.lines[0].afterQuantityScaled, 150000)
    assert.equal(saleDetail.lines[0].afterValueMinor, 165000)

    issueService.reverse(saleDetail.lines[0].moveId, '单据测试冲销')
    const reversed = documentsRepo.get('issue', sale.id)
    assert.ok(reversed.lines[0].reversedAt != null)
    assert.ok(reversed.lines[0].reversalMoveId)
    assert.equal(documentsRepo.get('purchase', 'missing'), null)

    const report = reportsRepo.inventory()
    assert.equal(report.byType[0].type, 'RM')
    assert.equal(report.byType[0].valueMinor, 220000)
    assert.equal(report.topValue[0].valueMinor, 220000)
    assert.ok(report.movements.some((row) => row.category === 'reversal' && row.amountMinor === 55000))
    const overview = statsRepo.overview()
    assert.equal(overview.itemCount, 1)
    assert.equal(overview.inventoryValueMinor, 220000)
    assert.equal(overview.pendingDocumentCount, 0)
    assert.deepEqual(overview.recentDocuments.map((doc) => doc.documentNo), ['CK-DOC-001', 'RK-DOC-002', 'RK-DOC-001'])
  } finally {
    closeDatabase()
    rmSync(dir, { recursive: true, force: true })
  }
})
