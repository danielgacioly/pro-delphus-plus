import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'

export const personalPricesRouter = Router()

personalPricesRouter.use(requireAuth)

/** Preços da tabela pessoal de um usuário, por id de produto. */
export async function personalPricesOf(userId: string, productIds?: string[]): Promise<Map<string, string>> {
  const rows = await prisma.personalPrice.findMany({
    where: { userId, productId: productIds && { in: productIds } },
    select: { productId: true, priceUSD: true },
  })
  return new Map(rows.map((r) => [r.productId, r.priceUSD.toString()]))
}

personalPricesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ prices: Object.fromEntries(await personalPricesOf(req.user!.id)) })
  }),
)

const updatePersonalPricesSchema = z.object({
  prices: z
    .array(
      z.object({
        productId: z.string().min(1),
        // null tira o produto da tabela.
        priceUSD: z.number().positive().max(9_999_999_999.99).nullable(),
      }),
    )
    .min(1)
    .max(2000),
})

// Não existe parâmetro de usuário: cada um só lê e grava a própria tabela.
personalPricesRouter.put(
  '/',
  asyncHandler(async (req, res) => {
    const { prices } = updatePersonalPricesSchema.parse(req.body)
    const userId = req.user!.id
    const productIds = [...new Set(prices.map((p) => p.productId))]
    if (productIds.length !== prices.length) throw new HttpError(400, 'Produto repetido na lista de preços')

    const known = await prisma.product.count({ where: { id: { in: productIds } } })
    if (known !== productIds.length) throw new HttpError(400, 'A lista tem produto que não existe no catálogo')

    const filled = prices.flatMap((p) => (p.priceUSD === null ? [] : [{ userId, productId: p.productId, priceUSD: p.priceUSD }]))
    await prisma.$transaction([
      prisma.personalPrice.deleteMany({ where: { userId, productId: { in: productIds } } }),
      prisma.personalPrice.createMany({ data: filled }),
    ])
    res.json({ prices: Object.fromEntries(await personalPricesOf(userId)) })
  }),
)
