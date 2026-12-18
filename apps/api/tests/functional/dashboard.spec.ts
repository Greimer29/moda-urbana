import Purchase from '#models/purchase'
import Material from '#models/material'
import InventoryMovement from '#models/inventory_movement'
import Machine from '#models/machine'
import MachineExpense from '#models/machine_expense'
import Expense from '#models/expense'
import Supplier from '#models/supplier'
import User from '#models/user'
import Customer from '#models/customer'
import CatalogProduct from '#models/catalog_product'
import Formula from '#models/formula'
import FormulaMaterial from '#models/formula_material'
import Order from '#models/order'
import OrderLine from '#models/order_line'
import SalesShift from '#models/sales_shift'
import Currency from '#models/currency'
import testUtils from '@adonisjs/core/services/test_utils'
import { resetTestDatabase } from '#tests/helpers/reset_test_database'
import { nowInAppZone, todayIsoDate } from '#utils/app_timezone'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'

const TEST_EMAIL = 'test-dashboard@hebra.local'
const TEST_PASSWORD = 'password123'

async function seedAdminUser() {
  await User.updateOrCreate(
    { email: TEST_EMAIL },
    {
      password: TEST_PASSWORD,
      name: 'Admin Test',
      role: 'ADMIN',
      active: true,
    }
  )
}

async function openShiftFor(user: User) {
  return SalesShift.create({
    openedAt: DateTime.now(),
    closedAt: null,
    openedByUserId: Number(user.id),
    closedByUserId: null,
    status: 'OPEN',
    notes: null,
  })
}

test.group('Dashboard API', (group) => {
  group.setup(async () => {
    await testUtils.db().migrate()
  })

  group.each.setup(async () => {
    await resetTestDatabase()
    await seedAdminUser()
  })

  test('GET /api/v1/dashboard/summary requires authentication', async ({ client }) => {
    const response = await client.get('/api/v1/dashboard/summary')
    response.assertStatus(401)
  })

  test('GET /api/v1/dashboard/summary returns empty summary', async ({ client, assert }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)

    const response = await client.get('/api/v1/dashboard/summary').loginAs(user)

    response.assertStatus(200)
    response.assertBodyContains({
      data: {
        bajoStock: [],
        purchasesMonth: {
          quantity: 0,
          totalUsd: '0.00',
        },
        machineExpensesMonth: {
          quantity: 0,
          totalAmount: '0.00',
        },
      },
    })

    const body = response.body()
    assert.isArray(body.data.bajoStock)
  })

  test('GET /api/v1/dashboard/summary lists materials below minimum stock', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const material = await Material.create({
      code: '5810',
      name: 'Atlética',
      category: 'FABRIC',
      unit: 'ROL',
      minimumStock: '5',
      active: true,
    })

    await InventoryMovement.create({
      materialId: Number(material.id),
      type: 'MANUAL_ADJUSTMENT',
      quantity: '2',
    })

    const response = await client.get('/api/v1/dashboard/summary').loginAs(user)

    response.assertStatus(200)
    const body = response.body()
    assert.lengthOf(body.data.bajoStock, 1)
    assert.equal(body.data.bajoStock[0].code, '5810')
    assert.equal(body.data.bajoStock[0].stockActual, 2)
  })

  test('GET /api/v1/dashboard/summary sums confirmed purchases of current month', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const supplier = await Supplier.create({ name: 'El Castillo', active: true })
    const mesActual = todayIsoDate()

    await Purchase.create({
      supplierId: supplier.id,
      date: DateTime.fromISO(mesActual),
      invoiceNumber: 'F-100',
      totalBs: '1500.50',
      totalUsd: '1500.50',
      status: 'CONFIRMED',
    })
    await Purchase.create({
      supplierId: supplier.id,
      date: DateTime.fromISO(mesActual),
      invoiceNumber: 'F-101',
      totalBs: '500.00',
      totalUsd: '500.00',
      status: 'CONFIRMED',
    })
    await Purchase.create({
      supplierId: supplier.id,
      date: DateTime.fromISO('2020-01-15'),
      invoiceNumber: 'F-VIEJA',
      totalBs: '9999.00',
      status: 'CONFIRMED',
    })
    await Purchase.create({
      supplierId: supplier.id,
      date: DateTime.fromISO(mesActual),
      totalBs: '300.00',
      status: 'DRAFT',
    })

    const response = await client.get('/api/v1/dashboard/summary').loginAs(user)

    response.assertStatus(200)
    assert.equal(response.body().data.purchasesMonth.quantity, 2)
    assert.equal(response.body().data.purchasesMonth.totalUsd, '2000.50')
  })

  test('GET /api/v1/dashboard/summary sums machine expenses of current month', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const mesActual = todayIsoDate()
    const machine = await Machine.create({
      name: 'Overlock',
      type: 'OVERLOCK',
      status: 'OPERATIONAL',
      active: true,
    })

    await MachineExpense.create({
      machineId: Number(machine.id),
      date: DateTime.fromISO(mesActual),
      category: 'REPAIR',
      description: 'Needles replacement',
      amount: '150.50',
      currencyCode: 'USD',
    })
    await MachineExpense.create({
      machineId: Number(machine.id),
      date: DateTime.fromISO(mesActual),
      category: 'SUPPLY',
      description: 'Machine oil',
      amount: '49.50',
      currencyCode: 'USD',
    })
    await MachineExpense.create({
      machineId: Number(machine.id),
      date: DateTime.fromISO('2020-01-15'),
      category: 'MAINTENANCE',
      description: 'Old service',
      amount: '999.00',
    })

    const response = await client.get('/api/v1/dashboard/summary').loginAs(user)

    response.assertStatus(200)
    assert.equal(response.body().data.machineExpensesMonth.quantity, 2)
    assert.equal(response.body().data.machineExpensesMonth.totalAmount, '200.00')
  })

  test('GET /api/v1/dashboard/daily-product-sales returns products sold today', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const customer = await Customer.create({
      name: 'Cliente Dashboard',
      active: true,
    })
    const product = await CatalogProduct.create({
      name: 'Camisa vendida hoy',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '12.0000',
      costUsd: '5.0000',
      stockQuantity: '8.000',
      active: true,
    })
    const order = await Order.create({
      code: 'PED-DASH-1',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta hoy',
      totalQuantity: 2,
      orderDate: DateTime.fromISO(todayIsoDate()),
      status: 'DELIVERED',
      totalPrice: '24.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: order.id,
      catalogProductId: product.id,
      quantity: '2',
      unitPriceUsd: '12.0000',
      subtotalUsd: '24.0000',
      returnedQuantity: '0',
    })

    const response = await client.get('/api/v1/dashboard/daily-product-sales').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: {
        products: Array<{ id: number; quantity_sold: number; total_usd: string }>
        summary: { productos_vendidos: number; monto_productos_usd: string }
      }
    }

    assert.lengthOf(body.data.products, 1)
    assert.equal(body.data.products[0].id, Number(product.id))
    assert.equal(body.data.products[0].quantity_sold, 2)
    assert.equal(body.data.products[0].total_usd, '24.0000')
    assert.equal(body.data.summary.productos_vendidos, 2)
    assert.equal(body.data.summary.monto_productos_usd, '24.0000')
  })

  test('GET daily-product-sales uses formula stock for catalog products', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const material = await Material.create({
      code: 'MAT-DASH-FORM',
      name: 'Material dashboard',
      category: 'FABRIC',
      unit: 'UND',
      minimumStock: '0',
      lastPurchasePriceUsd: '1.0000',
      active: true,
    })
    await InventoryMovement.create({
      materialId: material.id,
      type: 'MANUAL_ADJUSTMENT',
      quantity: '20',
    })

    const formula = await Formula.create({ name: 'Fórmula dashboard', active: true })
    await FormulaMaterial.create({
      formulaId: Number(formula.id),
      materialId: Number(material.id),
      quantity: '2.000',
    })

    const product = await CatalogProduct.create({
      name: 'Producto fórmula dashboard',
      category: 'Credito',
      saleUnit: 'UND',
      salePriceUsd: '12.0000',
      costUsd: '2.0000',
      formulaId: Number(formula.id),
      stockQuantity: '0.000',
      active: true,
    })

    const response = await client.get('/api/v1/dashboard/daily-product-sales').loginAs(user)

    response.assertStatus(200)
    const item = response
      .body()
      .data.products.find((row: { id: number }) => row.id === Number(product.id))

    assert.isUndefined(item)

    const customer = await Customer.create({ name: 'Cliente fórmula', active: true })
    const order = await Order.create({
      code: 'PED-DASH-FORM',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta fórmula',
      totalQuantity: 2,
      orderDate: DateTime.fromISO(todayIsoDate()),
      status: 'DELIVERED',
      totalPrice: '24.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: order.id,
      catalogProductId: product.id,
      quantity: '2',
      unitPriceUsd: '12.0000',
      subtotalUsd: '24.0000',
      returnedQuantity: '0',
    })

    const afterSale = await client.get('/api/v1/dashboard/daily-product-sales').loginAs(user)

    afterSale.assertStatus(200)
    const soldItem = afterSale
      .body()
      .data.products.find((row: { id: number }) => row.id === Number(product.id))

    assert.exists(soldItem)
    assert.equal(soldItem.quantity_sold, 2)
    assert.equal(soldItem.stock_quantity, '10.000')
  })

  test('GET /api/v1/dashboard/overview subtracts daily expenses from ganancia del dia', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const hoy = todayIsoDate()
    const customer = await Customer.create({
      name: 'Cliente Ganancia',
      active: true,
    })
    const product = await CatalogProduct.create({
      name: 'Producto ganancia',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '12.0000',
      costUsd: '5.0000',
      stockQuantity: '10.000',
      active: true,
    })
    const order = await Order.create({
      code: 'PED-GAN-1',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta hoy',
      totalQuantity: 2,
      orderDate: DateTime.fromISO(todayIsoDate()),
      status: 'DELIVERED',
      totalPrice: '24.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: order.id,
      catalogProductId: product.id,
      quantity: '2',
      unitPriceUsd: '12.0000',
      subtotalUsd: '24.0000',
      returnedQuantity: '0',
    })

    await Expense.create({
      date: DateTime.fromISO(hoy),
      description: 'Transporte',
      amountUsd: '4.0000',
      currencyCode: 'USD',
    })

    const machine = await Machine.create({
      name: 'Overlock ganancia',
      type: 'OVERLOCK',
      status: 'OPERATIONAL',
      active: true,
    })
    await MachineExpense.create({
      machineId: Number(machine.id),
      date: DateTime.fromISO(hoy),
      category: 'REPAIR',
      description: 'Repuesto',
      amount: '6.0000',
      currencyCode: 'USD',
    })

    const response = await client.get('/api/v1/dashboard/overview').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: {
        ventasDelDia: { gastosMontoUsd: string }
        gananciaDelDia: { montoUsd: string; porcentajeSobreVentas: number }
      }
    }

    assert.equal(body.data.ventasDelDia.gastosMontoUsd, '10.0000')
    assert.equal(body.data.gananciaDelDia.montoUsd, '4.0000')
    assert.equal(body.data.gananciaDelDia.porcentajeSobreVentas, 16.67)
  })

  test('GET /api/v1/dashboard/daily-expenses returns expenses for today', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const hoy = todayIsoDate()

    await Expense.create({
      date: DateTime.fromISO(hoy),
      description: 'Transporte',
      amountUsd: '4.0000',
      currencyCode: 'USD',
    })

    const machine = await Machine.create({
      name: 'Overlock gastos',
      type: 'OVERLOCK',
      status: 'OPERATIONAL',
      active: true,
    })
    await MachineExpense.create({
      machineId: Number(machine.id),
      date: DateTime.fromISO(hoy),
      category: 'REPAIR',
      description: 'Repuesto',
      amount: '6.0000',
      currencyCode: 'USD',
    })

    const response = await client.get('/api/v1/dashboard/daily-expenses').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: {
        items: Array<{ kind: string; description: string; amount_usd: string }>
        summary: { gastos_cantidad: number; gastos_monto_usd: string }
      }
    }

    assert.equal(body.data.summary.gastos_cantidad, 2)
    assert.equal(body.data.summary.gastos_monto_usd, '10.0000')
    assert.lengthOf(body.data.items, 2)
  })

  test('GET /api/v1/dashboard/overview converts machine expenses in VES to USD', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const hoy = todayIsoDate()

    await openShiftFor(user)
    await Currency.query().where('code', 'VES').update({ ratePerUsd: '40.0000' })

    const machine = await Machine.create({
      name: 'Overlock VES',
      type: 'OVERLOCK',
      status: 'OPERATIONAL',
      active: true,
    })
    await MachineExpense.create({
      machineId: Number(machine.id),
      date: DateTime.fromISO(hoy),
      category: 'REPAIR',
      description: 'Repuesto en bolívares',
      amount: '4000.0000',
      currencyCode: 'VES',
    })

    const response = await client.get('/api/v1/dashboard/overview').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: {
        ventasDelDia: { gastosMontoUsd: string }
        machineExpensesMonth: { totalAmount: string }
      }
    }

    assert.equal(body.data.ventasDelDia.gastosMontoUsd, '100.0000')
    assert.equal(body.data.machineExpensesMonth.totalAmount, '100.00')
  })

  test('GET /api/v1/dashboard/overview uses open shift for sales of the day', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const hoy = todayIsoDate()
    const ayer = nowInAppZone().minus({ days: 1 }).toISODate()!
    const customer = await Customer.create({ name: 'Cliente Fecha', active: true })
    const product = await CatalogProduct.create({
      name: 'Producto fecha venta',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '10.0000',
      costUsd: '4.0000',
      stockQuantity: '5.000',
      active: true,
    })

    const orderHoy = await Order.create({
      code: 'PED-FECHA-HOY',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta por order_date hoy',
      totalQuantity: 1,
      orderDate: DateTime.fromISO(hoy),
      status: 'DELIVERED',
      totalPrice: '10.0000',
      confirmedAt: DateTime.now().minus({ days: 2 }),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: orderHoy.id,
      catalogProductId: product.id,
      quantity: '1',
      unitPriceUsd: '10.0000',
      subtotalUsd: '10.0000',
      returnedQuantity: '0',
      costUsd: '4.0000',
    })

    const orderAyer = await Order.create({
      code: 'PED-FECHA-AYER',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta por order_date ayer',
      totalQuantity: 1,
      orderDate: DateTime.fromISO(ayer),
      status: 'DELIVERED',
      totalPrice: '10.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: orderAyer.id,
      catalogProductId: product.id,
      quantity: '1',
      unitPriceUsd: '10.0000',
      subtotalUsd: '10.0000',
      returnedQuantity: '0',
      costUsd: '4.0000',
    })

    const response = await client.get('/api/v1/dashboard/overview').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: {
        ventasDelDia: { productosVendidos: number; montoProductosUsd: string }
        gananciaDelDia: { montoUsd: string }
      }
    }

    assert.equal(body.data.ventasDelDia.productosVendidos, 1)
    assert.equal(body.data.ventasDelDia.montoProductosUsd, '10.0000')
    assert.equal(body.data.gananciaDelDia.montoUsd, '6.0000')
  })

  test('GET /api/v1/dashboard/overview uses frozen line cost for ganancia del dia', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const hoy = todayIsoDate()
    const customer = await Customer.create({ name: 'Cliente Costo', active: true })
    const product = await CatalogProduct.create({
      name: 'Producto costo congelado',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '20.0000',
      costUsd: '5.0000',
      stockQuantity: '5.000',
      active: true,
    })

    const order = await Order.create({
      code: 'PED-COSTO-1',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta con costo histórico',
      totalQuantity: 1,
      orderDate: DateTime.fromISO(hoy),
      status: 'DELIVERED',
      totalPrice: '20.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: order.id,
      catalogProductId: product.id,
      quantity: '1',
      unitPriceUsd: '20.0000',
      subtotalUsd: '20.0000',
      returnedQuantity: '0',
      costUsd: '5.0000',
    })

    product.costUsd = '12.0000'
    await product.save()

    const response = await client.get('/api/v1/dashboard/overview').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: { gananciaDelDia: { montoUsd: string } }
    }

    assert.equal(body.data.gananciaDelDia.montoUsd, '15.0000')
  })

  test('GET /api/v1/dashboard/overview matches report sales for same order_date', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const hoy = todayIsoDate()
    const mes = nowInAppZone().toFormat('yyyy-MM')
    const customer = await Customer.create({ name: 'Cliente coherencia', active: true })
    const product = await CatalogProduct.create({
      name: 'Producto coherencia reporte',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '30.0000',
      costUsd: '10.0000',
      stockQuantity: '5.000',
      active: true,
    })

    await Order.create({
      code: 'PED-COH-1',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta coherencia',
      totalQuantity: 2,
      orderDate: DateTime.fromISO(hoy),
      status: 'DELIVERED',
      totalPrice: '60.0000',
      confirmedAt: DateTime.now().minus({ days: 3 }),
      salesShiftId: Number(shift.id),
    }).then(async (order) => {
      await OrderLine.create({
        orderId: order.id,
        catalogProductId: product.id,
        quantity: '2',
        unitPriceUsd: '30.0000',
        subtotalUsd: '60.0000',
        returnedQuantity: '0',
        costUsd: '10.0000',
      })
    })

    const dashboardResponse = await client.get('/api/v1/dashboard/overview').loginAs(user)
    dashboardResponse.assertStatus(200)

    const reportResponse = await client
      .get('/api/v1/reports/account-statement')
      .qs({ month: mes, types: 'sales', display_currency: 'USD' })
      .loginAs(user)

    reportResponse.assertStatus(200)

    const dashboardBody = dashboardResponse.body() as {
      data: {
        ventasDelDia: { montoProductosUsd: string; montoCreditoUsd: string }
      }
    }
    const reportBody = reportResponse.body() as {
      data: { summary: { sales: string } }
    }

    const cashSalesUsd =
      Number(dashboardBody.data.ventasDelDia.montoProductosUsd) -
      Number(dashboardBody.data.ventasDelDia.montoCreditoUsd)

    assert.equal(dashboardBody.data.ventasDelDia.montoProductosUsd, '60.0000')
    assert.equal(reportBody.data.summary.sales, cashSalesUsd.toFixed(2))
  })

  test('GET /api/v1/dashboard/overview report sales match cash-only portion on mixed day', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const hoy = todayIsoDate()
    const customer = await Customer.create({
      name: 'Cliente mixto coherencia',
      creditDays: 30,
      active: true,
    })
    const product = await CatalogProduct.create({
      name: 'Producto mixto coherencia',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '30.0000',
      costUsd: '10.0000',
      stockQuantity: '10.000',
      active: true,
    })

    const cashOrder = await Order.create({
      code: 'PED-COH-CASH',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Contado coherencia',
      totalQuantity: 2,
      orderDate: DateTime.fromISO(hoy),
      status: 'DELIVERED',
      paymentType: 'CASH',
      amountPaidUsd: '60.0000',
      balanceUsd: '0.0000',
      totalPrice: '60.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: cashOrder.id,
      catalogProductId: product.id,
      quantity: '2',
      unitPriceUsd: '30.0000',
      subtotalUsd: '60.0000',
      returnedQuantity: '0',
      costUsd: '10.0000',
    })

    const creditOrder = await Order.create({
      code: 'PED-COH-CRED',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Crédito coherencia',
      totalQuantity: 1,
      orderDate: DateTime.fromISO(hoy),
      status: 'DELIVERED',
      paymentType: 'CREDIT',
      amountPaidUsd: '0.0000',
      balanceUsd: '40.0000',
      creditDueDate: nowInAppZone().plus({ days: 30 }),
      salesShiftId: Number(shift.id),
      totalPrice: '40.0000',
      confirmedAt: DateTime.now(),
    })
    await OrderLine.create({
      orderId: creditOrder.id,
      catalogProductId: product.id,
      quantity: '1',
      unitPriceUsd: '40.0000',
      subtotalUsd: '40.0000',
      returnedQuantity: '0',
      costUsd: '10.0000',
    })

    const dashboardResponse = await client.get('/api/v1/dashboard/overview').loginAs(user)
    dashboardResponse.assertStatus(200)

    const reportResponse = await client
      .get('/api/v1/reports/account-statement')
      .qs({ from: hoy, to: hoy, types: 'sales', display_currency: 'USD' })
      .loginAs(user)

    reportResponse.assertStatus(200)

    const dashboardBody = dashboardResponse.body() as {
      data: {
        ventasDelDia: { montoProductosUsd: string; montoCreditoUsd: string }
      }
    }
    const reportBody = reportResponse.body() as {
      data: { summary: { sales: string } }
    }

    assert.equal(dashboardBody.data.ventasDelDia.montoProductosUsd, '100.0000')
    assert.equal(dashboardBody.data.ventasDelDia.montoCreditoUsd, '40.0000')
    assert.equal(reportBody.data.summary.sales, '60.00')
  })

  test('GET /api/v1/dashboard/overview separates credit sales from net profit and daily credit amount', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const shift = await openShiftFor(user)
    const customer = await Customer.create({
      name: 'Cliente crédito dashboard',
      creditDays: 30,
      active: true,
    })
    const product = await CatalogProduct.create({
      name: 'Producto mixto dashboard',
      category: 'Camisas',
      saleUnit: 'UND',
      salePriceUsd: '50.0000',
      costUsd: '32.0000',
      stockQuantity: '20.000',
      active: true,
    })

    const cashOrder = await Order.create({
      code: 'PED-CASH-DASH',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta contado',
      totalQuantity: 1,
      orderDate: DateTime.fromISO(todayIsoDate()),
      status: 'DELIVERED',
      paymentType: 'CASH',
      amountPaidUsd: '50.0000',
      balanceUsd: '0.0000',
      totalPrice: '50.0000',
      confirmedAt: DateTime.now(),
      salesShiftId: Number(shift.id),
    })
    await OrderLine.create({
      orderId: cashOrder.id,
      catalogProductId: product.id,
      quantity: '1',
      unitPriceUsd: '50.0000',
      costUsd: '32.0000',
      subtotalUsd: '50.0000',
      returnedQuantity: '0',
    })

    const creditOrder = await Order.create({
      code: 'PED-CRED-DASH',
      customerId: customer.id,
      modality: 'CORPORATE',
      description: 'Venta crédito',
      totalQuantity: 1,
      orderDate: DateTime.fromISO(todayIsoDate()),
      status: 'DELIVERED',
      paymentType: 'CREDIT',
      amountPaidUsd: '0.0000',
      balanceUsd: '50.0000',
      creditDueDate: nowInAppZone().plus({ days: 30 }),
      salesShiftId: Number(shift.id),
      totalPrice: '50.0000',
      confirmedAt: DateTime.now(),
    })
    await OrderLine.create({
      orderId: creditOrder.id,
      catalogProductId: product.id,
      quantity: '1',
      unitPriceUsd: '50.0000',
      costUsd: '32.0000',
      subtotalUsd: '50.0000',
      returnedQuantity: '0',
    })

    const response = await client.get('/api/v1/dashboard/overview').loginAs(user)

    response.assertStatus(200)
    const body = response.body() as {
      data: {
        ventasDelDia: {
          montoProductosUsd: string
          montoCreditoUsd: string
          pedidosCredito: number
        }
        gananciaDelDia: {
          montoUsd: string
          gananciaCreditoUsd: string
          porcentajeSobreVentas: number
        }
      }
    }

    assert.equal(body.data.ventasDelDia.montoProductosUsd, '100.0000')
    assert.equal(body.data.ventasDelDia.montoCreditoUsd, '50.0000')
    assert.equal(body.data.ventasDelDia.pedidosCredito, 1)
    assert.equal(body.data.gananciaDelDia.gananciaCreditoUsd, '18.0000')
    assert.equal(body.data.gananciaDelDia.montoUsd, '18.0000')
    assert.equal(body.data.gananciaDelDia.porcentajeSobreVentas, 36)
  })

  test('GET dashboard purchasesMonth uses credit balance instead of invoice total', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const supplier = await Supplier.create({ name: 'Proveedor crédito dashboard', active: true })
    const dueInMonth = nowInAppZone().endOf('month').minus({ days: 1 })

    await Purchase.create({
      supplierId: supplier.id,
      date: nowInAppZone().minus({ days: 40 }),
      invoiceNumber: 'F-CRED-DASH',
      totalUsd: '100.0000',
      totalBs: '3600.00',
      status: 'CONFIRMED',
      isCredit: true,
      creditDueDate: dueInMonth,
      balanceUsd: '35.0000',
      amountPaidUsd: '65.0000',
    })

    const response = await client.get('/api/v1/dashboard/summary').loginAs(user)

    response.assertStatus(200)
    assert.equal(response.body().data.purchasesMonth.quantity, 1)
    assert.equal(response.body().data.purchasesMonth.totalUsd, '35.00')
  })

  test('GET dashboard purchasesMonth matches report purchasesUsd for current month', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)
    const supplier = await Supplier.create({ name: 'Proveedor coherencia dashboard', active: true })
    const mes = nowInAppZone().toFormat('yyyy-MM')
    const mesActual = todayIsoDate()

    await Purchase.create({
      supplierId: supplier.id,
      date: DateTime.fromISO(mesActual),
      invoiceNumber: 'F-CASH-DASH',
      totalUsd: '25.0000',
      totalBs: '900.00',
      status: 'CONFIRMED',
      isCredit: false,
    })

    await Purchase.create({
      supplierId: supplier.id,
      date: nowInAppZone().minus({ days: 20 }),
      invoiceNumber: 'F-CRED-DASH-2',
      totalUsd: '80.0000',
      totalBs: '2880.00',
      status: 'CONFIRMED',
      isCredit: true,
      creditDueDate: nowInAppZone().endOf('month').minus({ days: 2 }),
      balanceUsd: '40.0000',
      amountPaidUsd: '40.0000',
    })

    const dashboardResponse = await client.get('/api/v1/dashboard/summary').loginAs(user)
    const reportResponse = await client
      .get('/api/v1/reports/account-statement')
      .qs({ month: mes, types: 'purchases', display_currency: 'USD' })
      .loginAs(user)

    dashboardResponse.assertStatus(200)
    reportResponse.assertStatus(200)

    const dashboardTotal = dashboardResponse.body().data.purchasesMonth.totalUsd
    const reportTotal = Number(reportResponse.body().data.summary.purchasesUsd).toFixed(2)

    assert.equal(dashboardTotal, reportTotal)
    assert.equal(dashboardTotal, '65.00')
  })

  test('GET dashboard overview daily chart spans the same ISO week as weekly chart', async ({
    client,
    assert,
  }) => {
    const user = await User.findByOrFail('email', TEST_EMAIL)

    const dailyResponse = await client
      .get('/api/v1/dashboard/overview')
      .qs({ chart: 'daily' })
      .loginAs(user)
    const weeklyResponse = await client
      .get('/api/v1/dashboard/overview')
      .qs({ chart: 'weekly' })
      .loginAs(user)

    dailyResponse.assertStatus(200)
    weeklyResponse.assertStatus(200)

    const dailySeries = dailyResponse.body().data.ventasSeries as Array<{ label: string }>
    const weeklySeries = weeklyResponse.body().data.ventasSeries as Array<{ label: string }>

    assert.lengthOf(dailySeries, 7)
    assert.lengthOf(weeklySeries, 8)
    assert.match(dailySeries[0]!.label, /^lun/i)
  })
})
