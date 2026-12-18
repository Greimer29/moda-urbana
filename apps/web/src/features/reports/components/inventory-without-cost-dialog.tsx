import { Loader2, Package, Pencil } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useDisplayCurrency } from '@/features/currencies/context/display-currency-context'
import { MaterialFormDialog } from '@/features/materials/components/material-form-dialog'
import { getMaterial } from '@/features/materials/services/material-service'
import type { Material } from '@/features/materials/types'
import { useInventoryReportQuery } from '@/features/reports/hooks/use-inventory-report'
import { reportsQueryKey } from '@/features/reports/hooks/use-reports'
import type { InventoryReportFilterState } from '@/features/reports/inventory-report-search-params'
import { inventoryFiltersToQueryParams } from '@/features/reports/inventory-report-search-params'
import { reportUi } from '@/features/reports/report-ui'
import type { InventoryReportProduct } from '@/features/reports/types/inventory-report'
import { inventoryLineSizeLabel } from '@/features/reports/utils/inventory-line-size'
import { CatalogFormDialog } from '@/features/ventas/components/catalog-form-dialog'
import { catalogProductCode } from '@/features/ventas/components/ventas-order-cart'
import { catalogImageUrl, productSaleUnitAbrev } from '@/features/ventas/constants'
import { getCatalogProduct } from '@/features/ventas/services/catalog-service'
import type { CatalogProduct } from '@/features/ventas/types'
import { materialImageUrl } from '@/features/materials/constants'
import { getApiErrorMessage } from '@/lib/api-error'
import { notify } from '@/lib/notify'
import { cn } from '@/lib/utils'

type InventoryWithoutCostDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  filters: InventoryReportFilterState
}

function formatQty(value: string) {
  const num = Number(value)
  return Number.isInteger(num) ? String(num) : num.toLocaleString('es-VE', { maximumFractionDigits: 3 })
}

function itemKind(product: InventoryReportProduct) {
  return product.kind ?? 'product'
}

export function InventoryWithoutCostDialog({
  open,
  onOpenChange,
  filters,
}: InventoryWithoutCostDialogProps) {
  const queryClient = useQueryClient()
  const { formatFromUsd } = useDisplayCurrency()
  const [editProduct, setEditProduct] = useState<CatalogProduct | null>(null)
  const [editProductOpen, setEditProductOpen] = useState(false)
  const [editMaterial, setEditMaterial] = useState<Material | null>(null)
  const [editMaterialOpen, setEditMaterialOpen] = useState(false)
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null)
  const [pagination, setPagination] = useState({ filterKey: '', page: 1 })
  const filterKey = JSON.stringify([
    filters.search,
    filters.category,
    filters.activeOnly,
    filters.lowStock,
    filters.hideZero,
    filters.sortBy,
    filters.sortDir,
  ])
  const page = pagination.filterKey === filterKey ? pagination.page : 1

  const queryParams = useMemo(
    () => ({
      ...inventoryFiltersToQueryParams({ ...filters, withoutCost: true, page }),
      per_page: 200,
      without_cost: true,
    }),
    [filters, page]
  )

  const { data, isLoading, isError, error } = useInventoryReportQuery(queryParams)
  const products = data?.products ?? []
  const meta = data?.meta

  useEffect(() => {
    if (meta && page > meta.last_page) {
      setPagination({ filterKey, page: meta.last_page })
    }
  }, [filterKey, meta, page])

  async function handleEdit(item: InventoryReportProduct) {
    const key = `${itemKind(item)}-${item.product_id}`
    setLoadingEditId(key)
    try {
      if (itemKind(item) === 'material') {
        const material = await getMaterial(item.product_id)
        setEditMaterial(material)
        setEditMaterialOpen(true)
      } else {
        const product = await getCatalogProduct(item.product_id)
        setEditProduct(product)
        setEditProductOpen(true)
      }
    } catch (err) {
      notify.error(getApiErrorMessage(err))
    } finally {
      setLoadingEditId(null)
    }
  }

  function invalidateInventory() {
    void queryClient.invalidateQueries({ queryKey: [...reportsQueryKey, 'inventory'] })
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[90vh] w-[min(96vw,1100px)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b border-neutral-200 px-5 py-4">
            <DialogTitle>Ítems sin costo registrado</DialogTitle>
            <p className={cn(reportUi.muted, 'mt-1')}>
              Productos y materiales sin costo. Editá cada uno para completar el costo.
            </p>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-neutral-400">
                <Loader2 className="size-4 animate-spin" />
                Cargando…
              </div>
            ) : isError ? (
              <div className={reportUi.error}>{getApiErrorMessage(error)}</div>
            ) : products.length === 0 ? (
              <div className="px-2 py-12 text-center">
                <Package className="mx-auto mb-3 size-8 text-neutral-300" />
                <p className={reportUi.body}>No hay ítems sin costo con los filtros actuales.</p>
              </div>
            ) : (
              <div className={cn(reportUi.panel, 'overflow-hidden')}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50 text-left">
                        <th className="px-4 py-3 font-medium">Código / Imagen</th>
                        <th className="px-4 py-3 font-medium">Tipo</th>
                        <th className="px-4 py-3 font-medium">Descripción</th>
                        <th className="px-4 py-3 font-medium">Talla</th>
                        <th className="px-4 py-3 font-medium text-right">Cantidad</th>
                        <th className="px-4 py-3 font-medium">Unidad</th>
                        <th className="px-4 py-3 font-medium text-right">Precio</th>
                        <th className="px-4 py-3 font-medium text-right">Costo</th>
                        <th className="px-4 py-3 font-medium text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((product) => {
                        const lineCount = product.lines.length
                        const unitLabel = productSaleUnitAbrev(product.sale_unit)
                        const kind = itemKind(product)
                        const editKey = `${kind}-${product.product_id}`
                        const imageUrl = product.image_path
                          ? kind === 'material'
                            ? materialImageUrl(product.product_id)
                            : catalogImageUrl(product.product_id)
                          : null

                        return product.lines.map((line, lineIndex) => {
                          const isFirstLine = lineIndex === 0
                          const sizeLabel = inventoryLineSizeLabel(line)
                          const rowKey = `${editKey}-${sizeLabel}-${lineIndex}`

                          return (
                            <tr
                              key={rowKey}
                              className={cn(
                                'border-b border-neutral-100',
                                reportUi.rowHover,
                                lineIndex === lineCount - 1 && 'last:border-b-0'
                              )}
                            >
                              {isFirstLine ? (
                                <>
                                  <td className="px-4 py-3 align-top" rowSpan={lineCount}>
                                    <div className="flex items-center gap-3">
                                      <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50">
                                        {imageUrl ? (
                                          <img
                                            src={imageUrl}
                                            alt=""
                                            className="size-full object-cover"
                                          />
                                        ) : (
                                          <Package className="size-4 text-neutral-400" />
                                        )}
                                      </div>
                                      <span className="font-medium tabular-nums text-neutral-900">
                                        {kind === 'material'
                                          ? product.code
                                          : catalogProductCode(product.product_id)}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 align-top" rowSpan={lineCount}>
                                    <span
                                      className={cn(
                                        'inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium',
                                        kind === 'material'
                                          ? 'bg-amber-50 text-amber-800'
                                          : 'bg-sky-50 text-sky-800'
                                      )}
                                    >
                                      {kind === 'material' ? 'Material' : 'Producto'}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 align-top" rowSpan={lineCount}>
                                    <div>
                                      <p className="font-medium text-neutral-900">
                                        {product.description}
                                      </p>
                                      <p className="text-xs text-neutral-500">{product.category}</p>
                                    </div>
                                  </td>
                                </>
                              ) : null}

                              <td className="px-4 py-2.5 tabular-nums text-neutral-800">
                                {sizeLabel}
                              </td>
                              <td className="px-4 py-2.5 text-right font-medium tabular-nums text-neutral-900">
                                {formatQty(line.quantity)}
                              </td>
                              <td className="px-4 py-2.5 text-neutral-700">{unitLabel}</td>

                              {isFirstLine ? (
                                <>
                                  <td
                                    className="px-4 py-3 align-top text-right tabular-nums"
                                    rowSpan={lineCount}
                                  >
                                    {formatFromUsd(Number(product.sale_price_usd))}
                                  </td>
                                  <td
                                    className="px-4 py-3 align-top text-right tabular-nums text-neutral-400"
                                    rowSpan={lineCount}
                                  >
                                    —
                                  </td>
                                  <td className="px-4 py-3 align-top text-right" rowSpan={lineCount}>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className={reportUi.btnGhost}
                                      disabled={loadingEditId === editKey}
                                      onClick={() => void handleEdit(product)}
                                    >
                                      {loadingEditId === editKey ? (
                                        <Loader2 className="size-3.5 animate-spin" />
                                      ) : (
                                        <Pencil className="size-3.5" />
                                      )}
                                      Editar
                                    </Button>
                                  </td>
                                </>
                              ) : null}
                            </tr>
                          )
                        })
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {!isLoading && !isError && meta && meta.last_page > 1 ? (
              <div className="mt-4 flex items-center justify-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={meta.current_page <= 1}
                  onClick={() => setPagination({ filterKey, page: meta.current_page - 1 })}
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
                  onClick={() => setPagination({ filterKey, page: meta.current_page + 1 })}
                >
                  Siguiente
                </Button>
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {editProduct ? (
        <CatalogFormDialog
          open={editProductOpen}
          onOpenChange={(next) => {
            setEditProductOpen(next)
            if (!next) setEditProduct(null)
          }}
          product={editProduct}
          onSaved={() => {
            invalidateInventory()
            notify.success('Producto actualizado.')
          }}
        />
      ) : null}

      {editMaterial ? (
        <MaterialFormDialog
          open={editMaterialOpen}
          onOpenChange={(next) => {
            setEditMaterialOpen(next)
            if (!next) {
              setEditMaterial(null)
              invalidateInventory()
            }
          }}
          material={editMaterial}
        />
      ) : null}
    </>
  )
}
