import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageContainer, PageHeader, SectionCard } from '@/components/page-layout'
import { Link } from 'react-router-dom'
import { Clock3Icon } from 'lucide-react'

interface PendingSpec {
  title: string
  purpose: string
  planned: string[]
  note: string
}

function PendingModulePage({ title, purpose, planned, note }: PendingSpec): React.JSX.Element {
  return (
    <PageContainer className="max-w-4xl">
      <PageHeader title={title} description={purpose} actions={<Badge variant="warning">尚未完成 · 暂未开放</Badge>} />
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-800 dark:text-amber-300">
        <p className="font-medium">本模块尚未接入库存成本闭环，当前版本不提供新建或过账操作。</p>
        <p className="mt-1 text-xs">{note}</p>
      </div>
      <SectionCard title="后续正式开发内容" description="以下仅为本轮产品规划，不是已上线功能。">
        <div className="space-y-3 p-4">
          {planned.map((item, index) => (
            <div key={item} className="flex items-start gap-3 rounded-md border p-3 text-sm">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs text-muted-foreground">{index + 1}</span>
              <span>{item}</span>
            </div>
          ))}
          <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground"><Clock3Icon className="size-3.5" />本版本不会为未完成模块写入库存流水或改动现有成本余额。</div>
        </div>
      </SectionCard>
      <div><Button asChild variant="outline"><Link to="/">返回库存总览</Link></Button></div>
    </PageContainer>
  )
}

export function BomPendingPage(): React.JSX.Element {
  return <PendingModulePage
    title="BOM配方管理"
    purpose="用配方定义产品由哪些物料组成；本版本暂不开放编辑与生产引用。"
    planned={['BOM 头与配方明细：产品、名称、版本、备注，已用版本不可覆盖。', '组成物料与单位用量、损耗率，显示理论材料成本与成本依据版本。', '独立版本快照；组装单引用固定版本，历史成本不被后续改价影响。']}
    note="界面只做未完成说明；旧 BOM 表及历史数据保留，不会被删除或改写。"
  />
}

export function AssemblyPendingPage(): React.JSX.Element {
  return <PendingModulePage
    title="组装生产"
    purpose="目标流程：选择 BOM → 实际领料 → 退料 → 部分完工 → 完工入库 → 成品成本结转。"
    planned={['按 BOM 与计划数量创建组装单，检查可用库存及待初始化成本。', '实际领料、退料按确认时成本结转，记录在制品数量与金额。', '部分完工按明确规则分配成本，最后一次完工结清尾差；成品按加权平均入库。', '取消、冲销、重复确认保护及完整流水追溯。']}
    note="旧订单、计划与生产入库入口属于未完成成本闭环，本版本已关闭，不能用它们代替正式组装。"
  />
}

export function ReturnsPendingPage(): React.JSX.Element {
  return <PendingModulePage
    title="退料与库存调整"
    purpose="用于生产退料、盘盈盘亏和其他库存调整；需先完成对应的成本核算规则。"
    planned={['生产退料关联原领料批次并按原成本恢复在制品/原材料。', '库存调整需填写原因、依据并保存调整前后数量和成本。', '所有调整写入库存流水，已确认记录只能通过反向流水冲销。']}
    note="当前版本只为已确认的采购入库和普通出库提供原成本冲销，不开放会产生未知成本流水的调整入口。"
  />
}
