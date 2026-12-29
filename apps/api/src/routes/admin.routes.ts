import { Router } from 'express'
import { z } from 'zod'
import {
  findPriceTable,
  PERSONAL_PRICES_FOLLOW,
  PRICE_ADJUSTMENT_MAX_PERCENT,
  PRICE_ADJUSTMENT_MIN_PERCENT,
  PRICE_TABLES,
  type PriceAdjustmentDTO,
  type PriceAdjustmentItemDTO,
  type PriceTable,
} from '@prodelphusplus/shared'
import { Prisma } from '../../generated/prisma/client.js'
import { prisma } from '../lib/prisma.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'

/** Painel do ADM — ações que mexem no sistema inteiro de uma vez. */
export const adminRouter = Router()

adminRouter.use(requireAuth, requireRole('ADMIN'))

const ADJUSTMENT_INCLUDE = {
  createdBy: { select: { name: true } },
  undoneBy: { select: { name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.PriceAdjustmentInclude

type AdjustmentRow = Prisma.PriceAdjustmentGetPayload<{ include: typeof ADJUSTMENT_INCLUDE }>

function toPriceAdjustmentDTO(a: AdjustmentRow, undoableId: string | undefined): PriceAdjustmentDTO {
  return {
    id: a.id,
    priceTable: a.priceTable,
    percent: Number(a.percent),
    productCount: a.productCount,
    createdAt: a.createdAt.toISOString(),
    createdByName: a.createdBy?.name ?? null,
    undoneAt: a.undoneAt?.toISOString() ?? null,
    undoneByName: a.undoneBy?.name ?? null,
    skippedCount: a.skippedCount,
    // Reajuste anterior a esta guarda de preços não tem itens: não dá pra desfazer.
    canUndo: a.id === undoableId && a._count.items > 0,
  }
}

/** Faz reajustes e desfazimentos entrarem em fila, um de cada vez. */
function lockAdjustments(tx: Prisma.TransactionClient) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('price_adjustments'))`
}

/** Nome da coluna no SQL. Vem de PRICE_TABLES, nunca da requisição. */
function sqlColumn(table: PriceTable) {
  return Prisma.raw(`"${table.column}"`)
}

/** Histórico de reajustes de uma tabela (cada tabela tem o seu bloco na tela). */
adminRouter.get(
  '/price-adjustments',
  asyncHandler(async (req, res) => {
    const table = findPriceTable(z.string().parse(req.query.priceTable))
    if (!table) throw new HttpError(400, 'Tabela de preço desconhecida')
    const rows = await prisma.priceAdjustment.findMany({
      where: { priceTable: table.key },
      orderBy: { createdAt: 'desc' },
      include: ADJUSTMENT_INCLUDE,
    })
    const undoableId = rows.find((a) => !a.undoneAt)?.id
    res.json({ adjustments: rows.map((a) => toPriceAdjustmentDTO(a, undoableId)) })
  }),
)

/** Preços de cada produto antes e depois de um reajuste. */
adminRouter.get(
  '/price-adjustments/:id/items',
  asyncHandler(async (req, res) => {
    const items = await prisma.priceAdjustmentItem.findMany({
      where: { adjustmentId: z.string().parse(req.params.id) },
      orderBy: [{ name: 'asc' }, { sku: 'asc' }],
    })
    const dtos: PriceAdjustmentItemDTO[] = items.map((i) => ({
      name: i.name,
      sku: i.sku,
      before: Number(i.before),
      after: Number(i.after),
      restored: i.restored,
    }))
    res.json({ items: dtos })
  }),
)

/**
 * Desfaz o último reajuste ativo de uma tabela, devolvendo os preços exatos de
 * antes. Produto cujo preço mudou depois (edição manual) fica como está. O
 * registro não é apagado: guarda quem desfez e quando.
 */
adminRouter.post(
  '/price-adjustments/:id/undo',
  asyncHandler(async (req, res) => {
    const id = z.string().parse(req.params.id)
    const adjustment = await prisma.$transaction(async (tx) => {
      await lockAdjustments(tx)
      const target = await tx.priceAdjustment.findUnique({ where: { id }, include: ADJUSTMENT_INCLUDE })
      if (!target) throw new HttpError(404, 'Reajuste não encontrado')
      if (target.undoneAt) throw new HttpError(409, 'Este reajuste já foi desfeito')
      const table = findPriceTable(target.priceTable)
      if (!table || target._count.items === 0) throw new HttpError(409, 'Este reajuste não pode ser desfeito')
      const latest = await tx.priceAdjustment.findFirst({
        where: { priceTable: target.priceTable, undoneAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
      if (latest?.id !== id) throw new HttpError(409, 'Desfaça antes os reajustes mais novos desta tabela')

      const column = sqlColumn(table)
      const now = new Date()
      // Um comando só: devolve o preço onde ele ainda é o que o reajuste deixou.
      const restored = await tx.$queryRaw<{ id: string }[]>`
        UPDATE products AS p
        SET ${column} = i."before", "updatedById" = ${req.user!.id}, "updatedAt" = ${now}
        FROM price_adjustment_items AS i
        WHERE i."adjustmentId" = ${id} AND i."productId" = p.id AND p.${column} = i."after"
        RETURNING i.id`
      await tx.$executeRaw`
        UPDATE personal_prices AS p
        SET "priceUSD" = i."before", "updatedAt" = ${now}
        FROM personal_price_adjustment_items AS i
        WHERE i."adjustmentId" = ${id} AND i."userId" = p."userId" AND i."productId" = p."productId" AND p."priceUSD" = i."after"`
      const restoredIds = restored.map((r) => r.id)
      await tx.priceAdjustmentItem.updateMany({ where: { adjustmentId: id, id: { in: restoredIds } }, data: { restored: true } })
      const skipped = await tx.priceAdjustmentItem.updateMany({
        where: { adjustmentId: id, id: { notIn: restoredIds } },
        data: { restored: false },
      })
      return tx.priceAdjustment.update({
        where: { id },
        data: { undoneAt: now, undoneById: req.user!.id, skippedCount: skipped.count },
        include: ADJUSTMENT_INCLUDE,
      })
    })
    res.json({ adjustment: toPriceAdjustmentDTO(adjustment, undefined) })
  }),
)

/** Linhas usadas como exemplo na prévia do reajuste — as que a equipe conhece de cor. */
const SAMPLE_PRODUCTS = ['THOR', 'LARS', 'MMT']

/**
 * Prévia do reajuste: quantos produtos têm preço na tabela (a mesma contagem
 * que o reajuste vai usar, inativos inclusive) e alguns exemplos, pra quem
 * confirma ver antes o tamanho do que vai mudar.
 */
adminRouter.get(
  '/price-adjustments/preview',
  asyncHandler(async (req, res) => {
    const table = findPriceTable(z.string().parse(req.query.priceTable))
    if (!table) throw new HttpError(400, 'Tabela de preço desconhecida')
    const where = { [table.column]: { not: null } }
    const [productCount, candidates, fallback] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where: { ...where, active: true, OR: SAMPLE_PRODUCTS.map((name) => ({ name: { startsWith: name, mode: 'insensitive' as const } })) },
      }),
      prisma.product.findMany({ where: { ...where, active: true }, orderBy: { name: 'asc' }, take: SAMPLE_PRODUCTS.length }),
    ])
    // Um de cada linha conhecida — o modelo completo, de preferência o de
    // nome exato ("THOR", não "THOR-P" nem a peça "THOR-0"). Linha sem preço
    // nesta tabela cede o lugar ao primeiro do catálogo em ordem alfabética.
    const samples = SAMPLE_PRODUCTS.map((line) =>
      candidates
        .filter((p) => p.name.toUpperCase().startsWith(line))
        .toSorted(
          (a, b) =>
            Number(b.kind === 'COMPLETE_MODEL') - Number(a.kind === 'COMPLETE_MODEL') ||
            Number(b.name.toUpperCase() === line) - Number(a.name.toUpperCase() === line) ||
            a.name.length - b.name.length,
        )[0],
    ).filter((p) => p !== undefined)
    for (const p of fallback) {
      if (samples.length >= SAMPLE_PRODUCTS.length) break
      if (!samples.some((s) => s.name === p.name)) samples.push(p)
    }
    res.json({
      productCount,
      samples: samples.map((p) => ({ id: p.id, name: p.name, sku: p.sku, price: Number(p[table.column]) })),
    })
  }),
)

const adjustmentSchema = z.object({
  priceTable: z.enum(PRICE_TABLES.map((t) => t.key) as [string, ...string[]]),
  percent: z.coerce
    .number()
    .min(PRICE_ADJUSTMENT_MIN_PERCENT)
    .max(PRICE_ADJUSTMENT_MAX_PERCENT)
    .refine((p) => p !== 0, 'Reajuste de 0% não muda nada')
    // O histórico guarda duas casas decimais; mais que isso não chegaria
    // igual ao registro (tolerância por ponto flutuante: 1.1 * 100 dá 110.00000000000001).
    .refine((p) => Math.abs(Math.round(p * 100) - p * 100) < 1e-6, 'Use no máximo duas casas decimais'),
})

/**
 * Reajusta todos os preços de uma tabela: cada produto com preço nela passa a
 * valer preço × (1 + %/100), sem centavos e arredondado para cima — a mesma conta
 * de adjustedPrice, que a tela usa na prévia. Guarda o antes e o depois de cada um, que é o que o
 * desfazer usa. Orçamentos e pedidos já gerados não mudam: guardam o preço do
 * item na hora em que foram feitos.
 */
adminRouter.post(
  '/price-adjustments',
  asyncHandler(async (req, res) => {
    const { priceTable, percent } = adjustmentSchema.parse(req.body)
    const table = findPriceTable(priceTable)
    if (!table) throw new HttpError(400, 'Tabela de preço desconhecida')

    const adjustment = await prisma.$transaction(async (tx) => {
      await lockAdjustments(tx)
      // Trava as linhas: edição manual no meio do caminho espera o reajuste terminar.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM products WHERE ${sqlColumn(table)} IS NOT NULL FOR UPDATE`
      const where = { id: { in: locked.map((p) => p.id) } }
      const before = await tx.product.findMany({ where })
      const column = sqlColumn(table)
      const count = await tx.$executeRaw`
        UPDATE products
        SET ${column} = CEIL(${column} * (100 + ${percent}::numeric) / 100), "updatedById" = ${req.user!.id}, "updatedAt" = ${new Date()}
        WHERE ${column} IS NOT NULL`
      const after = new Map((await tx.product.findMany({ where })).map((p) => [p.id, p[table.column]]))
      const created = await tx.priceAdjustment.create({
        data: {
          priceTable,
          percent,
          productCount: count,
          createdById: req.user!.id,
          // A hora é a de depois da fila, pra ordem do histórico ser a ordem em que valeram.
          createdAt: new Date(),
          items: {
            createMany: {
              data: before.map((p) => ({
                productId: p.id,
                name: p.name,
                sku: p.sku,
                before: p[table.column]!,
                after: after.get(p.id)!,
              })),
            },
          },
        },
        include: ADJUSTMENT_INCLUDE,
      })
      if (table.key === PERSONAL_PRICES_FOLLOW) {
        await tx.$executeRaw`
          WITH antes AS (SELECT "userId", "productId", "priceUSD" FROM personal_prices FOR UPDATE),
          depois AS (
            UPDATE personal_prices AS p
            SET "priceUSD" = CEIL(p."priceUSD" * (100 + ${percent}::numeric) / 100), "updatedAt" = ${new Date()}
            FROM antes AS a
            WHERE p."userId" = a."userId" AND p."productId" = a."productId"
            RETURNING p."userId", p."productId", a."priceUSD" AS "before", p."priceUSD" AS "after")
          INSERT INTO personal_price_adjustment_items ("adjustmentId", "userId", "productId", "before", "after")
          SELECT ${created.id}, "userId", "productId", "before", "after" FROM depois`
      }
      return created
    })
    res.status(201).json({ adjustment: toPriceAdjustmentDTO(adjustment, adjustment.id) })
  }),
)
