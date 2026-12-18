import ProductoCatalogoNoEncontradoException from '#exceptions/producto_catalogo_no_encontrado_exception'
import CatalogProduct from '#models/catalog_product'
import ProductInventoryMovement, {
  type ProductMovementType,
} from '#models/product_inventory_movement'
import CatalogProductStockService from '#services/catalog_product_stock_service'
import { formatCatalogProductCode } from '#utils/catalog_product_code'
import { nowInAppZone } from '#utils/app_timezone'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'

const STOCK_ACTUAL_SQL =
  'COALESCE((SELECT SUM(quantity) FROM inventory_movements WHERE material_id = materials.id), 0)'

const MATERIAL_CATEGORY_LABELS: Record<string, string> = {
  FABRIC: 'Telas',
  THREAD: 'Hilos',
  BUTTON: 'Botones',
  ELASTIC: 'Elásticas',
  LABEL: 'Etiquetas',
  BAG: 'Envolturas',
  OTHER: 'Otro',
}

export type InventoryItemKind = 'product' | 'material'

export type InventoryReportSizeLine = {
  size: string | null
  talla: string | null
  quantity: string
}

export type InventoryReportProduct = {
  kind: InventoryItemKind
  product_id: number
  code: string
  image_path: string | null
  description: string
  sale_price_usd: string
  cost_usd: string | null
  sale_unit: string
  category: string
  stock_source: 'manual' | 'formula'
  low_stock: boolean
  has_sizes: boolean
  total_quantity: string
  lines: InventoryReportSizeLine[]
}

export type InventoryReportFilters = {
  search?: string
  category?: string
  active?: boolean
  low_stock?: boolean
  hide_zero?: boolean
  without_cost?: boolean
  sort_by?: 'id' | 'name' | 'sale_price' | 'quantity'
  sort_dir?: 'asc' | 'desc'
  page?: number
  per_page?: number
  export?: boolean
}

export type InventoryReportSummary = {
  valued_inventory_usd: string
  without_cost_count: number
  valued_items_count: number
}

export type InventoryMovementsFilters = {
  from?: string
  to?: string
  month?: string
  types?: ProductMovementType[]
  page?: number
  per_page?: number
  export?: boolean
}

export type InventoryMovementRow = {
  id: number
  type: ProductMovementType
  quantity: string
  note: string | null
  created_at: string
  order_id: number | null
  order_code: string | null
  sale_id: number | null
  purchase_id: number | null
}

export type InventoryProductSummary = {
  product_id: number
  code: string
  description: string
  image_path: string | null
  stock_quantity: string
  sale_price_usd: string
  cost_usd: string | null
  sale_unit: string
  stock_source: 'manual' | 'formula'
  movements_unavailable: boolean
}

export default class InventoryReportService {
  private stockService = new CatalogProductStockService()

  async listarSnapshot(filters: InventoryReportFilters = {}) {
    const products = await this.fetchProducts(filters)
    const stockMap = await this.stockService.calcularStockForProducts(products)
    const sizesByProduct = await this.loadSizeLinesByProductId(
      products.map((item) => Number(item.id))
    )
    const materials = await this.fetchMaterials(filters)

    let groups: InventoryReportProduct[] = []

    for (const product of products) {
      const productId = Number(product.id)
      const stock = stockMap.get(productId) ?? {
        quantity: Number(product.stockQuantity),
        source: product.formulaId ? ('formula' as const) : ('manual' as const),
      }
      const minimumStock = Number(product.minimumStock ?? 0)
      const productLowStock = stock.quantity < minimumStock
      const sizeLines = sizesByProduct.get(productId) ?? []
      const hasSizes = sizeLines.length > 0

      let lines: InventoryReportSizeLine[] = hasSizes
        ? sizeLines
        : [this.unsizedLine(stock.quantity)]

      if (filters.hide_zero) {
        lines = lines.filter((line) => Number(line.quantity) > 0)
      }

      if (lines.length === 0) {
        continue
      }

      if (filters.low_stock && !productLowStock) {
        continue
      }

      groups.push({
        kind: 'product',
        product_id: productId,
        code: formatCatalogProductCode(productId),
        image_path: product.imagePath,
        description: product.name,
        sale_price_usd: product.salePriceUsd,
        cost_usd: product.costUsd,
        sale_unit: product.saleUnit,
        category: product.category,
        stock_source: stock.source,
        low_stock: productLowStock,
        has_sizes: hasSizes,
        total_quantity: stock.quantity.toFixed(3),
        lines,
      })
    }

    groups.push(...materials)

    const summary = this.buildSummary(groups)

    if (filters.without_cost) {
      groups = groups.filter((item) => !this.hasRegisteredCost(item.cost_usd))
    }

    groups = this.sortProducts(groups, filters.sort_by ?? 'id', filters.sort_dir ?? 'asc')

    const page = filters.page ?? 1
    const perPage = filters.export ? groups.length || 1 : Math.min(filters.per_page ?? 30, 200)
    const total = groups.length
    const lastPage = Math.max(1, Math.ceil(total / perPage))
    const currentPage = filters.export ? 1 : Math.min(page, lastPage)
    const offset = (currentPage - 1) * perPage
    const data = filters.export ? groups : groups.slice(offset, offset + perPage)

    return {
      products: data,
      summary,
      meta: {
        total,
        per_page: perPage,
        current_page: currentPage,
        last_page: lastPage,
      },
    }
  }

  private parseRegisteredCost(cost: string | null | undefined): number | null {
    if (cost === null || cost === undefined || String(cost).trim() === '') {
      return null
    }

    const value = Number(cost)
    if (!Number.isFinite(value) || value <= 0) {
      return null
    }

    return value
  }

  private hasRegisteredCost(cost: string | null | undefined): boolean {
    return this.parseRegisteredCost(cost) !== null
  }

  private buildSummary(groups: InventoryReportProduct[]): InventoryReportSummary {
    let valuedInventory = 0
    let valuedItemsCount = 0
    let withoutCostCount = 0

    for (const item of groups) {
      const cost = this.parseRegisteredCost(item.cost_usd)
      if (cost === null) {
        withoutCostCount += 1
        continue
      }

      valuedItemsCount += 1
      valuedInventory += cost * Number(item.total_quantity)
    }

    return {
      valued_inventory_usd: valuedInventory.toFixed(4),
      without_cost_count: withoutCostCount,
      valued_items_count: valuedItemsCount,
    }
  }

  async listarMovimientos(catalogProductId: number, filters: InventoryMovementsFilters = {}) {
    const product = await CatalogProduct.query()
      .where('id', catalogProductId)
      .preload('sizes')
      .first()

    if (!product) {
      throw new ProductoCatalogoNoEncontradoException()
    }

    const stock = await this.stockService.calcularStockDisponible(product)
    const movementsUnavailable = stock.source === 'formula'

    const summary: InventoryProductSummary = {
      product_id: Number(product.id),
      code: formatCatalogProductCode(Number(product.id)),
      description: product.name,
      image_path: product.imagePath,
      stock_quantity: stock.quantity.toFixed(3),
      sale_price_usd: product.salePriceUsd,
      cost_usd: product.costUsd,
      sale_unit: product.saleUnit,
      stock_source: stock.source,
      movements_unavailable: movementsUnavailable,
    }

    if (movementsUnavailable) {
      return {
        product: summary,
        movements: [] as InventoryMovementRow[],
        meta: {
          total: 0,
          per_page: filters.per_page ?? 30,
          current_page: 1,
          last_page: 1,
        },
      }
    }

    const period = this.resolvePeriod(filters)
    const page = filters.page ?? 1
    const perPage = filters.export ? 10_000 : Math.min(filters.per_page ?? 30, 200)

    const query = ProductInventoryMovement.query()
      .where('catalogProductId', catalogProductId)
      .preload('order')
      .preload('purchaseItem', (purchaseItemQuery) => purchaseItemQuery.preload('purchase'))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')

    if (period.from) {
      query.where('createdAt', '>=', DateTime.fromISO(period.from).startOf('day').toSQL()!)
    }

    if (period.to) {
      query.where('createdAt', '<=', DateTime.fromISO(period.to).endOf('day').toSQL()!)
    }

    if (filters.types?.length) {
      query.whereIn('type', filters.types)
    }

    const paginator = await query.paginate(page, perPage)

    const movements: InventoryMovementRow[] = paginator.all().map((mov) => ({
      id: Number(mov.id),
      type: mov.type,
      quantity: mov.quantity,
      note: mov.note,
      created_at: mov.createdAt.toISO()!,
      order_id: mov.orderId ? Number(mov.orderId) : null,
      order_code: mov.order?.code ?? null,
      sale_id: mov.saleId ? Number(mov.saleId) : null,
      purchase_id: mov.purchaseItem?.purchaseId ? Number(mov.purchaseItem.purchaseId) : null,
    }))

    return {
      product: summary,
      movements,
      meta: {
        total: paginator.total,
        per_page: paginator.perPage,
        current_page: paginator.currentPage,
        last_page: paginator.lastPage,
      },
      period,
    }
  }

  private unsizedLine(quantity: number): InventoryReportSizeLine {
    return { size: null, talla: null, quantity: quantity.toFixed(3) }
  }

  private sizeLabel(value: unknown): string | null {
    if (value === null || value === undefined) {
      return null
    }

    const label = String(value).trim()
    return label.length > 0 ? label : null
  }

  private async loadSizeLinesByProductId(
    productIds: number[]
  ): Promise<Map<number, InventoryReportSizeLine[]>> {
    const linesByProduct = new Map<number, InventoryReportSizeLine[]>()
    if (productIds.length === 0) {
      return linesByProduct
    }

    const rows = await db
      .from('catalog_product_sizes')
      .select('catalog_product_id', 'size', 'stock_quantity')
      .whereIn('catalog_product_id', productIds)
      .orderBy('size', 'asc')

    for (const row of rows) {
      const productId = Number(row.catalog_product_id ?? row.catalogProductId)
      const label = this.sizeLabel(row.size)
      const quantity = Number(row.stock_quantity ?? row.stockQuantity).toFixed(3)
      const line: InventoryReportSizeLine = { size: label, talla: label, quantity }
      const existing = linesByProduct.get(productId)

      if (existing) {
        existing.push(line)
      } else {
        linesByProduct.set(productId, [line])
      }
    }

    return linesByProduct
  }

  private async fetchProducts(filters: InventoryReportFilters): Promise<CatalogProduct[]> {
    const query = CatalogProduct.query()

    if (filters.active === true) {
      query.where('active', true)
    }

    if (filters.category?.trim()) {
      query.where('category', filters.category.trim())
    }

    if (filters.search?.trim()) {
      const term = `%${filters.search.trim()}%`
      query.where((builder) => {
        builder
          .whereILike('name', term)
          .orWhereILike('brand', term)
          .orWhereILike('reference', term)
          .orWhereILike('productModel', term)

        const numericId = Number(filters.search!.trim())
        if (Number.isInteger(numericId) && numericId > 0) {
          builder.orWhere('id', numericId)
        }
      })
    }

    return query.orderBy('id', 'asc')
  }

  private async fetchMaterials(filters: InventoryReportFilters): Promise<InventoryReportProduct[]> {
    const query = db
      .from('materials')
      .select('materials.*')
      .select(db.raw(`${STOCK_ACTUAL_SQL} as stock_actual`))

    if (filters.active === true) {
      query.where('materials.active', true)
    }

    if (filters.category?.trim()) {
      query.where('materials.category', filters.category.trim())
    }

    if (filters.search?.trim()) {
      const term = `%${filters.search.trim()}%`
      query.where((builder) => {
        builder
          .whereILike('materials.name', term)
          .orWhereILike('materials.code', term)
          .orWhereILike('materials.description', term)
      })
    }

    const rows = await query.orderBy('materials.id', 'asc')
    const items: InventoryReportProduct[] = []

    for (const row of rows) {
      const quantity = Number(row.stock_actual ?? 0)
      const minimumStock = Number(row.minimum_stock ?? row.minimumStock ?? 0)
      const lowStock = quantity < minimumStock

      if (filters.hide_zero && quantity <= 0) {
        continue
      }

      if (filters.low_stock && !lowStock) {
        continue
      }

      const category = String(row.category ?? '')
      items.push({
        kind: 'material',
        product_id: Number(row.id),
        code: String(row.code ?? ''),
        image_path: row.image_path ?? row.imagePath ?? null,
        description: String(row.name ?? ''),
        sale_price_usd: String(row.sale_price_usd ?? row.salePriceUsd ?? '0'),
        cost_usd: (() => {
          const raw =
            row.last_purchase_price_usd ??
            row.lastPurchasePriceUsd ??
            row.reference_cost_usd ??
            row.referenceCostUsd ??
            null
          return raw === null || raw === undefined || String(raw).trim() === '' ? null : String(raw)
        })(),
        sale_unit: String(row.unit ?? 'UND'),
        category: MATERIAL_CATEGORY_LABELS[category] ?? category,
        stock_source: 'manual',
        low_stock: lowStock,
        has_sizes: false,
        total_quantity: quantity.toFixed(3),
        lines: [this.unsizedLine(quantity)],
      })
    }

    return items
  }

  private sortProducts(
    products: InventoryReportProduct[],
    sortBy: InventoryReportFilters['sort_by'],
    sortDir: InventoryReportFilters['sort_dir']
  ) {
    const dir = sortDir === 'desc' ? -1 : 1

    return [...products].sort((a, b) => {
      switch (sortBy) {
        case 'name':
          return a.description.localeCompare(b.description, 'es') * dir
        case 'sale_price':
          return (Number(a.sale_price_usd) - Number(b.sale_price_usd)) * dir
        case 'quantity':
          return (Number(a.total_quantity) - Number(b.total_quantity)) * dir
        case 'id':
        default: {
          const kindRank = (kind: InventoryItemKind) => (kind === 'product' ? 0 : 1)
          const kindDiff = kindRank(a.kind) - kindRank(b.kind)
          if (kindDiff !== 0) return kindDiff * dir
          return (a.product_id - b.product_id) * dir
        }
      }
    })
  }

  private resolvePeriod(filters: { from?: string; to?: string; month?: string }) {
    if (filters.month) {
      const start = DateTime.fromISO(`${filters.month}-01`)
      return {
        from: start.startOf('month').toISODate()!,
        to: start.endOf('month').toISODate()!,
      }
    }

    const now = nowInAppZone()

    return {
      from: filters.from ?? now.startOf('month').toISODate()!,
      to: filters.to ?? now.endOf('month').toISODate()!,
    }
  }
}
