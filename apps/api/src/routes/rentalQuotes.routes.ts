import { Router } from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { rentalLineTotal, rentalMonths, rentalTotal } from '@prodelphusplus/shared'
import { prisma } from '../lib/prisma.js'
import { Prisma } from '../../generated/prisma/client.js'
import { toRentalQuoteDTO } from '../lib/dto.js'
import { generateRentalQuotePdf } from '../lib/rentalQuotePdf.js'
import { reservationBackoff } from '../lib/numbering.js'
import { env } from '../lib/env.js'
import { deleteStoredFile, versionedUrlFor } from '../storage/local.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'
import { photoToDataUri } from './quotes.routes.js'
import { exceedsAmountLimit } from '../domain/pricing.js'

export const rentalQuotesRouter = Router()

rentalQuotesRouter.use(requireAuth)

const include = {
  items: { orderBy: { order: 'asc' } },
  createdBy: { select: { id: true, name: true } },
  client: { select: { country: true } },
} as const

export const createRentalQuoteSchema = z.object({
  language: z.enum(['PT', 'EN']).default('PT'),
  clientPrefix: z.enum(['NONE', 'MR', 'MS']).default('NONE'),
  clientName: z.string().trim().min(1),
  clientId: z.string().min(1).optional(),
  notes: z.string().optional(),
  periodUnit: z.enum(['MONTH', 'QUARTER', 'SEMESTER', 'YEAR']),
  periods: z.coerce.number().int().positive().max(120, 'Prazo acima do limite (120)'),
  items: z
    .array(
      z.object({
        rentalItemId: z.string().min(1),
        quantity: z.coerce.number().int().positive().max(1000, 'Quantidade acima do limite (1.000)'),
        /** Valor MENSAL por unidade. Em branco: vale o da tabela (ou o já gravado, ao editar). */
        unitPrice: z.coerce.number().positive().max(10_000_000).optional(),
        title: z.string().trim().min(1).optional(),
        includes: z.string().trim().optional(),
      }),
    )
    .min(1, 'Inclua pelo menos um item'),
})

export type CreateRentalQuoteInput = z.infer<typeof createRentalQuoteSchema>

const centsOk = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6

export async function resolveRentalQuote(data: CreateRentalQuoteInput, requesterId: string, quoteId?: string) {
  let clientCountry: string | null = null
  if (data.clientId) {
    const client = await prisma.client.findUnique({ where: { id: data.clientId }, select: { country: true } })
    if (!client) throw new HttpError(400, 'Cliente não encontrado')
    clientCountry = client.country
  }

  const ids = [...new Set(data.items.map((i) => i.rentalItemId))]
  const [catalog, requester, existing] = await Promise.all([
    prisma.rentalItem.findMany({ where: { id: { in: ids }, active: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: requesterId } }),
    quoteId ? prisma.rentalQuote.findUnique({ where: { id: quoteId }, include: { items: true } }) : null,
  ])
  const byId = new Map(catalog.map((c) => [c.id, c]))
  // Editar não troca o preço sozinho: o que foi gravado vale mais que a tabela
  // de hoje. Para atualizar, a pessoa digita o valor atual.
  const kept = new Map((existing?.items ?? []).filter((i) => i.rentalItemId).map((i) => [i.rentalItemId!, i]))

  const months = rentalMonths(data.periodUnit, data.periods)

  const lines = data.items.map((input, order) => {
    const item = byId.get(input.rentalItemId)
    if (!item) throw new HttpError(400, 'Item de aluguel não encontrado ou inativo')
    const tablePrice = Number(item.priceBRL)
    const keptLine = kept.get(item.id)
    const unitPrice = input.unitPrice ?? (keptLine ? Number(keptLine.unitPrice) : tablePrice)
    if (!centsOk(unitPrice)) throw new HttpError(400, 'Use no máximo duas casas decimais nos valores')
    const listPrice = keptLine && input.unitPrice === undefined ? Number(keptLine.listPrice) : tablePrice
    const pt = data.language === 'PT'
    return {
      rentalItemId: item.id,
      title: input.title ?? (pt ? (item.namePt ?? item.name) : item.name),
      includes: (input.includes ?? (pt ? (item.includesPt ?? item.includes) : item.includes)) || null,
      quantity: input.quantity,
      listPrice,
      unitPrice,
      lineTotal: rentalLineTotal(input.quantity, unitPrice, months),
      order,
    }
  })

  const total = rentalTotal(lines.map((l) => l.lineTotal))
  if (exceedsAmountLimit(total, total) || lines.some((l) => exceedsAmountLimit(l.lineTotal, l.lineTotal))) {
    throw new HttpError(400, 'Valor total do orçamento excede o limite suportado pelo sistema.')
  }

  const signature = {
    name: requester.name,
    jobTitle: requester.jobTitle,
    phone: requester.phone,
    whatsapp: requester.whatsapp,
    email: requester.email,
    signatureImageDataUri: await photoToDataUri(requester.signatureUrl ?? undefined),
  }
  return { lines, total, signature, clientCountry, notes: data.notes?.trim() || null }
}

type Resolved = Awaited<ReturnType<typeof resolveRentalQuote>>

async function generateFile(quoteNumber: string, data: CreateRentalQuoteInput, r: Resolved) {
  const pdf = await generateRentalQuotePdf({
    quoteNumber,
    language: data.language,
    clientPrefix: data.clientPrefix,
    clientName: data.clientName,
    clientCountry: r.clientCountry,
    notes: r.notes,
    periodUnit: data.periodUnit,
    periods: data.periods,
    items: r.lines.map((l) => ({
      title: l.title,
      includes: l.includes,
      quantity: l.quantity,
      listPrice: l.listPrice,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
    })),
    total: r.total,
    signature: r.signature,
  })
  const uploadsDir = path.resolve(env.UPLOADS_DIR)
  await fs.mkdir(uploadsDir, { recursive: true })
  const filename = `RentalQuote-${quoteNumber}.pdf`
  await fs.writeFile(path.join(uploadsDir, filename), pdf)
  return versionedUrlFor(filename)
}

const itemRows = (lines: Resolved['lines']) =>
  lines.map((l) => ({
    rentalItemId: l.rentalItemId,
    title: l.title,
    includes: l.includes,
    quantity: l.quantity,
    listPrice: l.listPrice,
    unitPrice: l.unitPrice,
    lineTotal: l.lineTotal,
    order: l.order,
  }))

export async function createRentalQuoteRecord(data: CreateRentalQuoteInput, requesterId: string) {
  const resolved = await resolveRentalQuote(data, requesterId)

  let quote: Awaited<ReturnType<typeof prisma.rentalQuote.create>> | undefined
  let quoteNumber = ''
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt > 0) await reservationBackoff(attempt)
    const now = new Date()
    const datePrefix = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    const count = await prisma.rentalQuote.count({ where: { quoteNumber: { startsWith: `AL-${datePrefix}-` } } })
    quoteNumber = `AL-${datePrefix}-${String(count + 1).padStart(2, '0')}`
    try {
      quote = await prisma.rentalQuote.create({
        data: {
          quoteNumber,
          language: data.language,
          clientPrefix: data.clientPrefix,
          clientName: data.clientName,
          clientId: data.clientId ?? null,
          notes: resolved.notes,
          periodUnit: data.periodUnit,
          periods: data.periods,
          total: resolved.total,
          createdById: requesterId,
          items: { create: itemRows(resolved.lines) },
        },
        include,
      })
      break
    } catch (err) {
      // quoteNumber é o único campo único além do id: P2002 = disputa pelo número.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue
      throw err
    }
  }
  if (!quote) throw new HttpError(409, 'Não foi possível reservar um número de orçamento. Tente novamente.')

  let pdfUrl: string
  try {
    pdfUrl = await generateFile(quoteNumber, data, resolved)
  } catch (err) {
    // Orçamento sem PDF é pior que nenhum: não deixa registro e número consumidos.
    await prisma.rentalQuote.delete({ where: { id: quote.id } }).catch(() => {})
    throw err
  }
  return prisma.rentalQuote.update({ where: { id: quote.id }, data: { pdfUrl }, include })
}

export async function updateRentalQuoteRecord(id: string, data: CreateRentalQuoteInput, requesterId: string) {
  const existing = await prisma.rentalQuote.findUnique({ where: { id } })
  if (!existing) throw new HttpError(404, 'Orçamento de aluguel não encontrado')

  const resolved = await resolveRentalQuote(data, requesterId, id)
  const pdfUrl = await generateFile(existing.quoteNumber, data, resolved)

  return prisma.$transaction(async (tx) => {
    await tx.rentalQuoteItem.deleteMany({ where: { quoteId: id } })
    return tx.rentalQuote.update({
      where: { id },
      data: {
        language: data.language,
        clientPrefix: data.clientPrefix,
        clientName: data.clientName,
        clientId: data.clientId ?? null,
        notes: resolved.notes,
        periodUnit: data.periodUnit,
        periods: data.periods,
        total: resolved.total,
        pdfUrl,
        items: { create: itemRows(resolved.lines) },
      },
      include,
    })
  })
}

rentalQuotesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const quotes = await prisma.rentalQuote.findMany({ include, orderBy: { createdAt: 'desc' } })
    res.json({ quotes: quotes.map(toRentalQuoteDTO) })
  }),
)

rentalQuotesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const quote = await prisma.rentalQuote.findUnique({ where: { id: req.params.id }, include })
    if (!quote) throw new HttpError(404, 'Orçamento de aluguel não encontrado')
    res.json({ quote: toRentalQuoteDTO(quote) })
  }),
)

rentalQuotesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createRentalQuoteSchema.parse(req.body)
    const quote = await createRentalQuoteRecord(data, req.user!.id)
    res.status(201).json({ quote: toRentalQuoteDTO(quote) })
  }),
)

rentalQuotesRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = createRentalQuoteSchema.parse(req.body)
    const quote = await updateRentalQuoteRecord(req.params.id, data, req.user!.id)
    res.json({ quote: toRentalQuoteDTO(quote) })
  }),
)

rentalQuotesRouter.delete(
  '/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.rentalQuote.findUnique({ where: { id: req.params.id } })
    if (!existing) throw new HttpError(404, 'Orçamento de aluguel não encontrado')
    if (existing.pdfUrl) deleteStoredFile(existing.pdfUrl)
    await prisma.rentalQuote.delete({ where: { id: existing.id } })
    res.status(204).send()
  }),
)
