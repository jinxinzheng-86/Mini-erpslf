import { useState } from 'react'
import { ArrowDownUpIcon, ArrowRightIcon, BoxesIcon, ScrollTextIcon, SettingsIcon, ShoppingCartIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { qk } from '@/lib/query-keys'
import { useAppMutation } from '@/hooks/use-data'

/**
 * One screen, two fields. The point is not to collect settings — it is to explain the
 * four things this app does and the order they happen in, because the workbook's six
 * sheets gave no hint about which came first.
 */
export function OnboardingFlow(): React.JSX.Element {
  const [companyName, setCompanyName] = useState('')
  const [defaultUnit, setDefaultUnit] = useState("个")

  const complete = useAppMutation(
    (payload: { companyName?: string; defaultUnit?: string }) => window.api.settings.completeOnboarding(payload),
    { invalidate: [qk.settings] }
  )

  const steps = [
    { icon: BoxesIcon, title: "物料档案", body: "新建物料，维护编码、规格型号、单位和补货点。" },
    { icon: ShoppingCartIcon, title: "采购入库", body: "填写采购数量和单价，增加库存并更新加权平均成本。" },
    { icon: ArrowDownUpIcon, title: "普通出库", body: "按当前库存成本结转出库，库存不足时拒绝操作。" },
    { icon: ScrollTextIcon, title: "库存与流水", body: "在库存首页查看数量与金额，在库存流水查询和冲销。" },
    { icon: SettingsIcon, title: "备份", body: "在设置与备份中手动备份或恢复数据库。" }
  ]

  return (
    <div className="flex h-screen items-center justify-center overflow-y-auto bg-background p-6">
      <div className="w-full max-w-lg space-y-6">
        <div className="space-y-1.5 text-center">
          <h1 className="text-2xl font-semibold">StockFlow</h1>
          <p className="text-sm text-muted-foreground">
            本地库存数量与成本管理工具。
          </p>
        </div>

        <div className="space-y-3">
          {steps.map((step, index) => (
            <div key={step.title} className="flex gap-3 rounded-lg border p-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
                <step.icon className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {index + 1}. {step.title}
                </p>
                <p className="text-xs text-muted-foreground">{step.body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-3 rounded-lg border p-4">
          <div className="space-y-1.5">
            <Label htmlFor="onboardCompany">公司名称</Label>
            <Input
              id="onboardCompany"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="选填，显示在打印报表上"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="onboardUnit">默认单位</Label>
            <Input
              id="onboardUnit"
              value={defaultUnit}
              onChange={(e) => setDefaultUnit(e.target.value)}
              placeholder="个"
            />
          </div>
        </div>

        <Button
          className="w-full gap-1.5"
          disabled={complete.isPending}
          onClick={() =>
            complete.mutate({
              companyName: companyName.trim() || undefined,
              defaultUnit: defaultUnit.trim() || "个"
            })
          }
        >
          开始使用
          <ArrowRightIcon className="size-4" />
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          数据保存在本机文件中，无需账号或云服务。使用前请先在「设置与备份」中了解备份位置。
        </p>
      </div>
    </div>
  )
}
