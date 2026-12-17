import { Download, Loader2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useActiveCategoriesQuery } from '@/features/categories/hooks/use-categories'
import { useDisplayCurrency } from '@/features/currencies/context/display-currency-context'
import { InventoryReportFilters } from '@/features/reports/components/inventory-report-filters'
import { InventoryReportTable } from '@/features/reports/components/inventory-report-table'
import { InventoryWithoutCostDialog } from '@/features/reports/components/inventory-without-cost-dialog'
import { useInventoryReportQuery } from '@/features/reports/hooks/use-inventory-report'
import {
  applyInventoryFiltersToSearchParams,
  inventoryFilterSummary,
  inventoryFiltersToQueryParams,
  parseInventoryFiltersFromSearchParams,
} from '@/features/reports/inventory-report-search-params'
import { reportUi } from '@/features/reports/report-ui'
import { getInventoryReport } from '@/features/reports/services/inventory-report-service'
import { getApiErrorMessage } from '@/lib/api-error'
import { cn } from '@/lib/utils'

export function InventoryReportPanel() {
  const { formatFromUsd } = useDisplayCurrency()
  const [searchParams, setSearchParams] = useSearchParams()
  const [exporting, setExporting] = useState(false)
  const [withoutCostOpen, setWithoutCostOpen] = useState(false)

  const filters = useMemo(
    () => parseInventoryFiltersFromSearchParams(searchParams),
    [searchParams]
  )

  const queryParams = useMemo(
    () => inventoryFiltersToQueryParams({ ...filters, withoutCost: false }),
    [filters]
  )

  const { data, isLoading, isError, error } = useInventoryReportQuery(queryParams)
  const { data: categories = [] } = useActiveCategoriesQuery()

  const syncFilters = useCallback(
    (nextFilters: typeof filters) => {
      const params = applyInventoryFiltersToSearchParams(new URLSearchParams(searchParams), {
        ...nextFilters,
        withoutCost: false,
      })
      params.set('vista', 'inventario')
      setSearchParams(params, { replace: true })
    },
    [searchParams, setSearchParams]
  )

  async function handleExport() {
    setExporting(true)
    try {
      const exportData = await getInventoryReport({ ...queryParams, export: true, page: 1 })
      const valuedLabel = exportData.summary
        ? `Valorizado: ${formatFromUsd(Number(exportData.summary.valued_inventory_usd))}`
        : null
      const withoutCostLabel =
        exportData.summary && exportData.summary.without_cost_count > 0
          ? `Sin costo: ${exportData.summary.without_cost_count}`
          : null
      const summaryParts = [
        inventoryFilterSummary({ ...filters, withoutCost: false }),
        valuedLabel,
        withoutCostLabel,
      ].filter(Boolean)

      const { exportInventorySnapshotExcel } = await import(
        '@/features/reports/utils/export-inventory-excel'
      )
      await exportInventorySnapshotExcel(
        exportData.products,
        summaryParts.join(' · '),
        (amount) => formatFromUsd(Number(amount ?? 0))
      )
    } finally {
      setExporting(false)
    }
  }

  const meta = data?.meta
  const summary = data?.summary
  const withoutCostCount = summary?.without_cost_count ?? 0

  return (
    <div className="space-y-5 md:space-y-6">
      <InventoryReportFilters
        filters={{ ...filters, withoutCost: false }}
        categories={categories}
        onFiltersChange={syncFilters}
      />

      {summary ? (
        <div className={cn(reportUi.metricCard, 'relative cursor-default pb-12')}>
          <p className={reportUi.chip}>Inventario valorizado</p>
          <p className="mt-3 text-2xl font-semibold tracking-tight text-neutral-900">
            {formatFromUsd(Number(summary.valued_inventory_usd))}
          </p>
          <p className={cn(reportUi.muted, 'mt-1')}>
            {summary.valued_items_count} ítem
            {summary.valued_items_count === 1 ? '' : 's'} con costo × existencia
          </p>

          {withoutCostCount > 0 ? (
            <button
              type="button"
              className="absolute bottom-4 left-5 text-left text-sm font-medium text-amber-700 underline-offset-2 hover:underline"
              onClick={() => setWithoutCostOpen(true)}
            >
              {withoutCostCount} sin costo registrado →
            </button>
          ) : (
            <p className="absolute bottom-4 left-5 text-sm text-neutral-400">
              Todos los ítems tienen costo
            </p>
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={reportUi.muted}>
          {meta ? `${meta.total} ítems · Página ${meta.current_page} de ${meta.last_page}` : ' '}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={reportUi.btnGhost}
          disabled={exporting || isLoading}
          onClick={() => void handleExport()}
        >
          {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          Exportar Excel
        </Button>
      </div>

      {isLoading ? (
        <div
          className={cn(
            reportUi.panel,
            'flex items-center justify-center gap-2 py-20 text-sm text-neutral-400'
          )}
        >
          <Loader2 className="size-4 animate-spin" />
          Cargando inventario…
        </div>
      ) : isError ? (
        <div className={reportUi.error}>{getApiErrorMessage(error)}</div>
      ) : (
        <>
          <InventoryReportTable products={data?.products ?? []} />

          {meta && meta.last_page > 1 ? (
            <div className="flex items-center justify-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={meta.current_page <= 1}
                onClick={() => syncFilters({ ...filters, page: meta.current_page - 1 })}
              >
                Anterior
              </Button>
              <span className={reportUi.muted}>
                Página {meta.current_page} de {meta.last_page}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={meta.current_page >= meta.last_page}
                onClick={() => syncFilters({ ...filters, page: meta.current_page + 1 })}
              >
                Siguiente
              </Button>
            </div>
          ) : null}
        </>
      )}

      <InventoryWithoutCostDialog
        open={withoutCostOpen}
        onOpenChange={setWithoutCostOpen}
        filters={filters}
      />
    </div>
  )
}
