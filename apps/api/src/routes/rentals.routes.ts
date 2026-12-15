import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { toRentalItemDTO } from '../lib/dto.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'

export const rentalsRouter = Router()

rentalsRouter.use(requireAuth)

rentalsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const items = await prisma.rentalItem.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } })
    res.json({ items: items.map(toRentalItemDTO) })
  }),
)

// Preço nunca muda sozinho: só o admin altera, e só o que mandar. Teto e
// duas casas evitam um valor absurdo ou truncado por erro de digitação.
const updateRentalSchema = z.object({
  priceBRL: z
    .number()
    .positive()
    .max(10_000_000)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use no máximo duas casas decimais')
    .optional(),
  name: z.string().trim().min(1).optional(),
  namePt: z.string().trim().min(1).nullable().optional(),
  includes: z.string().trim().min(1).nullable().optional(),
  includesPt: z.string().trim().min(1).nullable().optional(),
})

rentalsRouter.patch(
  '/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const data = updateRentalSchema.parse(req.body)
    const item = await prisma.rentalItem.findUnique({ where: { id: req.params.id } })
    if (!item || !item.active) throw new HttpError(404, 'Item de aluguel não encontrado')

    const updated = await prisma.rentalItem.update({ where: { id: item.id }, data })
    res.json({ item: toRentalItemDTO(updated) })
  }),
)
