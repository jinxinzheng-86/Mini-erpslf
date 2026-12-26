import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Skeleton } from '@/components/ui/skeleton'
import { AppShell } from '@/components/layout/app-shell'
import { CommandPalette } from '@/features/command-palette'
import { ItemFormDialog } from '@/features/item-form-dialog'
import { MoveFormDialog } from '@/features/move-form-dialog'
import { SupplierFormDialog } from '@/features/supplier-form-dialog'
import { OnboardingFlow } from '@/pages/onboarding'
import { DashboardPage } from '@/pages/dashboard'
import { ItemsPage } from '@/pages/items'
import { SuppliersPage } from '@/pages/suppliers'
import { LedgerPage } from '@/pages/ledger'
import { SettingsPage } from '@/pages/settings'
import { StockInitializationPage } from '@/pages/stock-initialization'
import { InventoryPage } from '@/pages/inventory'
import { DocumentsPage, PurchasePage, SalesPage } from '@/pages/documents'
import { ReportsPage } from '@/pages/reports'
import { AssemblyPendingPage, BomPendingPage, ReturnsPendingPage } from '@/pages/pending-modules'
import { useLiveUpdates, useSettings } from '@/hooks/use-data'
import { setTheme } from '@/hooks/use-theme'
import { RouteTiming, useAppReadyTiming } from '@/hooks/use-perf'
import { useUiStore } from '@/store/ui'

function AppRoutes(): React.JSX.Element {
  return (
    <>
      <RouteTiming />
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/items" element={<ItemsPage />} />
          <Route path="/bom" element={<BomPendingPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          <Route path="/purchases" element={<PurchasePage />} />
          <Route path="/sales" element={<SalesPage />} />
          <Route path="/assembly" element={<AssemblyPendingPage />} />
          <Route path="/returns" element={<ReturnsPendingPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/stock-initialization" element={<StockInitializationPage />} />
          <Route path="/ledger" element={<LedgerPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </>
  )
}

/** Bridges main-process menu clicks into the router. */
function NavBridge(): null {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { openPalette, openItemForm, openMoveForm, focusSearch, setOpenItem } = useUiStore()

  useEffect(() => {
    return window.api.on.navigate((event) => {
      switch (event.page) {
        case 'item':
          navigate('/items')
          setOpenItem(event.itemId)
          break
        case 'dashboard':
          navigate('/')
          break
        case 'items':
          navigate('/items')
          break
        case 'stock-initialization':
          navigate('/stock-initialization')
          break
        case 'bom':
          navigate('/bom')
          break
        case 'suppliers':
          navigate('/suppliers')
          break
        case 'purchases':
          navigate('/purchases')
          break
        case 'sales':
          navigate('/sales')
          break
        case 'assembly':
          navigate('/assembly')
          break
        case 'returns':
          navigate('/returns')
          break
        case 'inventory':
          navigate('/inventory')
          break
        case 'documents':
          navigate('/documents')
          break
        case 'reports':
          navigate('/reports')
          break
        case 'ledger':
          navigate('/ledger')
          break
        case 'settings':
          navigate('/settings')
          break
        case 'new-item':
          openItemForm()
          break
        case 'new-move':
          openMoveForm()
          break
        case 'palette':
          openPalette()
          break
        case 'search':
          navigate('/items')
          focusSearch()
          break
        default:
          void queryClient.invalidateQueries()
      }
    })
  }, [navigate, openItemForm, openMoveForm, openPalette, focusSearch, setOpenItem, queryClient])

  return null
}

function BootSplash(): React.JSX.Element {
  return (
    <div className="flex h-screen flex-col gap-4 p-8">
      <Skeleton className="h-8 w-48" />
      <div className="grid grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  )
}

export default function App(): React.JSX.Element {
  useLiveUpdates()
  const { data: settings, isLoading } = useSettings()
  const [themeApplied, setThemeApplied] = useState(false)
  useAppReadyTiming(!isLoading && !!settings)

  useEffect(() => {
    if (settings && !themeApplied) {
      setTheme(settings.theme)
      setThemeApplied(true)
    }
  }, [settings, themeApplied])

  return (
    <TooltipProvider>
      {isLoading || !settings ? (
        <BootSplash />
      ) : !settings.onboardingCompletedAt ? (
        <OnboardingFlow />
      ) : (
        <>
          <NavBridge />
          <AppRoutes />
          <CommandPalette />
          <ItemFormDialog />
          <MoveFormDialog />
          <SupplierFormDialog />
        </>
      )}
      <Toaster />
    </TooltipProvider>
  )
}
