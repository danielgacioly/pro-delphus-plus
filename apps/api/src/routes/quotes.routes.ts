import { Router } from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { Prisma } from '../../generated/prisma/client.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'
import { toQuoteDTO } from '../lib/dto.js'
import { generateQuotePdf } from '../lib/pdf.js'
import { generateQuoteXlsx } from '../lib/xlsx.js'
import { defaultQuoteNotes, formatMoney } from '../lib/quoteI18n.js'
import { reservationBackoff } from '../lib/numbering.js'
import {
  catalogPriceFor,
  oldPriceFor,
  oldPricePromoAllowed,
  oldPricePromoHolds,
  priceTierLabel,
  resolvePriceTier,
  resolveQuoteLocale,
  visiblePriceTier,
  type CatalogPrices,
} from '@prodelphusplus/shared'
import {
  exceedsAmountLimit,
  hasUsablePrice,
  takeKeptLine,
  isDiscountTooLarge,
  quoteLineAmounts,
  quoteTotals,
} from '../domain/pricing.js'
import { env } from '../lib/env.js'
import { deleteStoredFile, storageFilename, versionedUrlFor } from '../storage/local.js'
import { personalPricesOf } from './personalPrices.routes.js'

export const quotesRouter = Router()

quotesRouter.use(requireAuth)

const include = {
  items: { include: { product: true } },
  createdBy: { select: { id: true, name: true } },
  client: { select: { country: true } },
} as const

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

// sharp lê estes formatos rasterizados; SVG (e o fallback application/octet-
// stream de algo fora do mapa acima) fica fora — não faz sentido reamostrar
// vetor, e um arquivo de tipo desconhecido pode nem ser imagem de verdade.
const RESIZABLE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

// A foto de item e a assinatura do usuário são embutidas por INTEIRO em todo
// PDF/XLSX de orçamento gerado — a cada geração, de novo. O original enviado
// (foto de celular: alguns MB) nunca aparece maior que 56px no PDF ou 40px no
// XLSX (ver pdf.ts/xlsx.ts), então guardar essa resolução ali é desperdício
// puro que se multiplica por orçamento. 400px cobre até uma tela retina com
// folga; o arquivo original em si (usado no catálogo) não é tocado.
const MAX_EMBED_DIMENSION = 400

export async function photoToDataUri(url: string | undefined): Promise<string | null> {
  if (!url) return null
  try {
    const filePath = path.join(path.resolve(env.UPLOADS_DIR), storageFilename(url))
    const buffer = await fs.readFile(filePath)
    const mime = MIME_BY_EXT[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'

    if (RESIZABLE_MIME.has(mime)) {
      try {
        const resized = await sharp(buffer)
          .resize({
            width: MAX_EMBED_DIMENSION,
            height: MAX_EMBED_DIMENSION,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .toBuffer()
        return `data:${mime};base64,${resized.toString('base64')}`
      } catch {
        // Arquivo no formato certo mas que o sharp não conseguiu processar
        // (corrompido, variante exótica) — cai pro original em vez de perder
        // a foto no orçamento.
      }
    }

    return `data:${mime};base64,${buffer.toString('base64')}`
  } catch {
    return null
  }
}

quotesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    // Orçamento é visível para qualquer usuário autenticado, não só para quem o criou ou para admin.
    const quotes = await prisma.quote.findMany({
      include,
      orderBy: { createdAt: 'desc' },
    })
    res.json({ quotes: quotes.map((q) => toQuoteDTO(q, req.user!.id)) })
  }),
)

quotesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const quote = await prisma.quote.findUnique({ where: { id: req.params.id }, include })
    if (!quote) throw new HttpError(404, 'Orçamento não encontrado')
    res.json({ quote: toQuoteDTO(quote, req.user!.id) })
  }),
)

export const createQuoteSchema = z.object({
  exportScope: z.enum(['NATIONAL', 'INTERNATIONAL']).default('INTERNATIONAL'),
  language: z.enum(['PT', 'EN', 'ES']).default('PT'),
  // Opcional por compatibilidade: cliente antigo que não manda o campo cai no
  // comportamento histórico, em que o idioma decidia a moeda.
  currency: z.enum(['BRL', 'USD', 'EUR']).optional(),
  priceTier: z
    .enum(['FINAL', 'DISTRIBUTOR', 'PERSONAL_DISTRIBUTOR', 'MARKETING_REPRESENTATIVE', 'KARL_STORZ'])
    .default('FINAL'),
  clientPrefix: z.enum(['NONE', 'MR', 'MS']).default('NONE'),
  clientName: z.string().min(1),
  // Vínculo com o cadastro de clientes. Opcional: clientName continua sendo o
  // que vai impresso no documento, e orçamentos avulsos seguem funcionando.
  clientId: z.string().min(1).optional(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        // Teto alto o bastante para qualquer venda real e baixo o bastante para
        // o total caber em Decimal(12,2) — sem ele, um zero a mais estourava o
        // tipo no Postgres e a resposta virava "500 Erro interno".
        quantity: z.coerce.number().int().positive().max(100_000, 'Quantidade acima do limite (100.000)'),
        title: z.string().optional(),
        description: z.string().optional(),
        // Ausente = usa os componentes cadastrados no produto; string (mesmo
        // vazia) = o que a pessoa deixou no campo, inclusive "nenhum".
        components: z.string().optional(),
        unitPrice: z.coerce.number().positive().optional(),
        // Promoção com preço antigo — o preço antigo vira o riscado do
        // documento. Só vale se o produto tiver preço antigo na moeda.
        oldPricePromo: z.boolean().optional(),
      }),
    )
    .min(1),
  freight: z.coerce.number().min(0).optional(),
  discount: z.coerce.number().min(0).default(0),
  // Ver o bloqueio de PATCH /:id abaixo — some no create, onde nunca existe
  // um pedido concluído vinculado ainda.
  confirmCompletedOrders: z.boolean().optional(),
})

export type CreateQuoteInput = z.infer<typeof createQuoteSchema>

/**
 * Resolve preços/itens/notas/assinatura a partir do payload — compartilhado
 * entre criar e editar orçamento, já que as duas operações fazem exatamente
 * o mesmo cálculo, só divergindo em como o número do orçamento é definido e
 * se é um create ou update no banco.
 */
export async function resolveQuoteData(data: CreateQuoteInput, requesterId: string, quoteId?: string) {
  const { language, currency } = resolveQuoteLocale(data)
  const priceTier = resolvePriceTier(currency, data.priceTier)

  // País do cliente vinculado decide Sr./Sra. vs Mr./Ms. no documento — ver
  // clientPrefixLabel em @prodelphusplus/shared. Sem cliente vinculado
  // (nome digitado à mão) não há sinal de nacionalidade, então fica null.
  let clientCountry: string | null = null
  if (data.clientId) {
    const client = await prisma.client.findUnique({ where: { id: data.clientId }, select: { country: true } })
    if (!client) throw new HttpError(400, 'Cliente não encontrado')
    clientCountry = client.country
  }

  const productIds = data.items.map((i) => i.productId)
  const [products, requester] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: productIds }, active: true }, include: { media: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: requesterId } }),
  ])

  const productById = new Map(products.map((p) => [p.id, p]))
  const personalPrices =
    priceTier === 'PERSONAL_DISTRIBUTOR' ? await personalPricesOf(requesterId, productIds) : new Map<string, string>()
  const priceOf = (product: CatalogPrices & { id: string }) =>
    catalogPriceFor({ ...product, priceUSDPersonal: personalPrices.get(product.id) }, currency, priceTier)

  // Editando na mesma moeda e tabela, cada item que já estava no orçamento
  // conserva o preço gravado. Trocou a moeda ou a tabela: vale o catálogo.
  const existing = quoteId
    ? await prisma.quote.findUnique({ where: { id: quoteId }, include: { items: true } })
    : null
  // Quem não é o dono vê "distribuidor" num orçamento de tabela pessoal: para
  // essa pessoa a tabela não mudou, e o orçamento continua sendo do dono.
  const sameTable =
    existing !== null &&
    existing.currency === currency &&
    visiblePriceTier(existing.priceTier, existing.createdById === requesterId) === priceTier
  const pool = sameTable
    ? existing.items.map((i) => ({
        productId: i.productId,
        unitPrice: Number(i.unitPrice),
        listPrice: i.listPrice === null ? null : Number(i.listPrice),
        oldPricePromo: i.oldPricePromo,
      }))
    : []
  const keptLines = data.items.map((item) => takeKeptLine(pool, item.productId, item.unitPrice))

  const missing = data.items.filter((item, index) => {
    const product = productById.get(item.productId)
    return !product || !hasUsablePrice(priceOf(product), item.unitPrice ?? keptLines[index]?.unitPrice)
  })
  if (missing.length > 0) {
    const labels = missing.map((item) => productById.get(item.productId)?.sku || item.productId)
    const tierLabel = priceTierLabel(currency, priceTier)
    throw new HttpError(400, `Item(ns) sem preço em ${tierLabel} ou produto cadastrado: ${labels.join(', ')}`)
  }

  if (data.items.some((item) => item.oldPricePromo) && !oldPricePromoAllowed(priceTier)) {
    throw new HttpError(400, 'Promoção com preço antigo só vale na tabela final.')
  }
  const withoutOldPrice = data.items.filter(
    (item) => item.oldPricePromo && oldPriceFor(productById.get(item.productId)!, currency) === null,
  )
  if (withoutOldPrice.length > 0) {
    const labels = withoutOldPrice.map((item) => productById.get(item.productId)!.sku || productById.get(item.productId)!.name)
    throw new HttpError(400, `Item(ns) sem preço antigo em ${currency} para a promoção: ${labels.join(', ')}`)
  }

  const lineItems = await Promise.all(
    data.items.map(async (item, index) => {
      const product = productById.get(item.productId)!
      // O preço de tabela é guardado ao lado do cobrado. Quando os dois
      // diferem, o documento passa a mostrar a coluna de preço especial — daí
      // não bastar sobrescrever `unitPrice` e perder a referência.
      const promoOldPrice = item.oldPricePromo ? oldPriceFor(product, currency) : null
      const { listPrice, unitPrice, lineTotal } = quoteLineAmounts({
        catalogPrice: priceOf(product),
        typedUnitPrice: item.unitPrice,
        quantity: item.quantity,
        promoOldPrice,
        kept: keptLines[index],
      })
      const oldPricePromo = oldPricePromoHolds(promoOldPrice, unitPrice)
      // O título (nome/código do produto) sai em negrito; a descrição vem logo depois.
      // Both accept a per-item override: o nome digitado no orçamento é
      // guardado no item (`titleOverride`) para que o documento não mude se o
      // produto for renomeado no catálogo depois.
      const titleOverride = item.title?.trim() || null
      const title = titleOverride ?? product.name
      // Catálogo tem descrição em PT para a maioria dos produtos — orçamento
      // em português deve puxar dela antes de cair para o inglês, senão o
      // documento sai com texto em inglês mesmo com "Idioma: Português".
      const catalogDescription = language === 'PT' ? product.descriptionPt || product.description : product.description
      const description = item.description || catalogDescription || ''
      // Só modelo completo lista componentes; peça avulsa nunca.
      const catalogComponents = language === 'PT' ? product.componentsPt || product.components : product.components
      const components =
        product.kind === 'COMPLETE_MODEL' ? (item.components ?? catalogComponents ?? '').trim() : ''
      const primaryImage =
        product.media.find((m) => m.type === 'IMAGE' && m.isPrimary) ??
        product.media.filter((m) => m.type === 'IMAGE').toSorted((a, b) => a.order - b.order)[0]
      const photoDataUri = await photoToDataUri(primaryImage?.url)
      return {
        sku: product.sku,
        karlStorzCode: priceTier === 'KARL_STORZ' ? product.karlStorzCode : null,
        productId: product.id,
        title,
        titleOverride,
        quantity: item.quantity,
        listPrice,
        oldPricePromo,
        unitPrice,
        lineTotal,
        description,
        components,
        photoDataUri,
      }
    }),
  )

  const { subtotal, total } = quoteTotals({
    lineTotals: lineItems.map((i) => i.lineTotal),
    freight: data.freight,
    discount: data.discount,
  })
  if (isDiscountTooLarge(data.discount, subtotal, data.freight)) {
    const quoteValue = subtotal + (data.freight ?? 0)
    throw new HttpError(
      400,
      `Desconto (${formatMoney(data.discount, currency, language)}) maior que o valor do orçamento (${formatMoney(quoteValue, currency, language)}).`,
    )
  }
  if (exceedsAmountLimit(subtotal, total)) {
    throw new HttpError(400, 'Valor total do orçamento excede o limite suportado pelo sistema.')
  }
  const notes = data.notes ?? defaultQuoteNotes(language, currency, data.exportScope)

  const signature = {
    name: requester.name,
    jobTitle: requester.jobTitle,
    phone: requester.phone,
    whatsapp: requester.whatsapp,
    email: requester.email,
    signatureImageDataUri: await photoToDataUri(requester.signatureUrl ?? undefined),
  }

  const savedPriceTier = sameTable ? existing.priceTier : priceTier
  return { language, currency, priceTier: savedPriceTier, lineItems, subtotal, total, notes, signature, clientCountry }
}

async function generateQuoteFiles(quoteNumber: string, data: CreateQuoteInput, resolved: Awaited<ReturnType<typeof resolveQuoteData>>) {
  const { language, currency, lineItems, subtotal, total, notes, signature, clientCountry } = resolved
  const [pdfBuffer, xlsxBuffer] = await Promise.all([
    generateQuotePdf({
      quoteNumber,
      language,
      clientPrefix: data.clientPrefix,
      clientName: data.clientName,
      clientCountry,
      notes,
      items: lineItems.map((i) => ({
        title: i.title,
        description: i.description,
        components: i.components,
        sku: i.sku,
        karlStorzCode: i.karlStorzCode,
        quantity: i.quantity,
        listPrice: i.listPrice,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal,
        photoDataUri: i.photoDataUri,
      })),
      freight: data.freight ?? null,
      discount: data.discount,
      subtotal,
      total,
      currency,
      signature,
    }),
    generateQuoteXlsx({
      quoteNumber,
      language,
      clientPrefix: data.clientPrefix,
      clientName: data.clientName,
      clientCountry,
      notes,
      items: lineItems.map((i) => ({
        title: i.title,
        description: i.description,
        components: i.components,
        sku: i.sku,
        karlStorzCode: i.karlStorzCode,
        quantity: i.quantity,
        listPrice: i.listPrice,
        unitPrice: i.unitPrice,
        photoDataUri: i.photoDataUri,
      })),
      freight: data.freight ?? null,
      discount: data.discount,
      subtotal,
      total,
      currency,
    }),
  ])

  const uploadsDir = path.resolve(env.UPLOADS_DIR)
  await fs.mkdir(uploadsDir, { recursive: true })
  const pdfFilename = `Quote-${quoteNumber}.pdf`
  const xlsxFilename = `Quote-${quoteNumber}.xlsx`
  await Promise.all([
    fs.writeFile(path.join(uploadsDir, pdfFilename), pdfBuffer),
    fs.writeFile(path.join(uploadsDir, xlsxFilename), xlsxBuffer),
  ])

  return { pdfUrl: versionedUrlFor(pdfFilename), xlsxUrl: versionedUrlFor(xlsxFilename) }
}

// `quoteNumber` é o único campo único de Quote além de `id` (gerado pelo
// servidor, que na prática nunca colide), então qualquer P2002 aqui é disputa
// pelo número do orçamento. O `meta.target` do adaptador do Prisma 7 não traz
// o nome do campo de forma confiável — conferido num P2002 real antes de
// depender dele.
function isQuoteNumberConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

export async function completedOrdersFor(quoteId: string) {
  return prisma.order.findMany({
    where: { quoteId, status: 'COMPLETED' },
    select: { orderNumber: true },
    orderBy: { orderNumber: 'asc' },
  })
}

export async function createQuoteRecord(data: CreateQuoteInput, requesterId: string) {
  const resolved = await resolveQuoteData(data, requesterId)
  const { language, currency, priceTier, lineItems, subtotal, total, notes } = resolved

  let quote: Awaited<ReturnType<typeof prisma.quote.create>> | undefined
  let quoteNumber = ''
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt > 0) await reservationBackoff(attempt)
    const now = new Date()
    const datePrefix = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    const todayCount = await prisma.quote.count({ where: { quoteNumber: { startsWith: `${datePrefix}-` } } })
    quoteNumber = `${datePrefix}-${String(todayCount + 1).padStart(2, '0')}`
    try {
      quote = await prisma.quote.create({
        data: {
          quoteNumber,
          language,
          currency,
          exportScope: data.exportScope,
          priceTier,
          clientPrefix: data.clientPrefix,
          clientName: data.clientName,
          clientId: data.clientId ?? null,
          notes,
          freight: data.freight ?? null,
          discount: data.discount,
          subtotal,
          total,
          createdById: requesterId,
          items: {
            create: lineItems.map((i) => ({
              sku: i.sku,
              karlStorzCode: i.karlStorzCode,
              productId: i.productId,
              title: i.titleOverride,
              quantity: i.quantity,
              listPrice: i.listPrice,
              oldPricePromo: i.oldPricePromo,
              unitPrice: i.unitPrice,
              lineTotal: i.lineTotal,
              description: i.description,
              components: i.components || null,
            })),
          },
        },
        include,
      })
      break
    } catch (err) {
      if (isQuoteNumberConflict(err)) continue
      throw err
    }
  }
  if (!quote) throw new HttpError(409, 'Não foi possível reservar um número de orçamento. Tente novamente.')

  // Mesma razão do pedido (ver createOrderRecord): o orçamento precisa existir
  // para o número dele virar nome de arquivo, mas um orçamento sem PDF nem
  // planilha no banco é pior que nenhum — some da tela como se tivesse dado
  // errado, e o número do dia fica consumido.
  let files: Awaited<ReturnType<typeof generateQuoteFiles>>
  try {
    files = await generateQuoteFiles(quoteNumber, data, resolved)
  } catch (err) {
    await prisma.quote.delete({ where: { id: quote.id } }).catch(() => {
      // Já não dá para desfazer; o erro original é o que importa relatar.
    })
    throw err
  }
  return prisma.quote.update({ where: { id: quote.id }, data: files, include })
}

export async function updateQuoteRecord(existingId: string, data: CreateQuoteInput, requesterId: string) {
  const existing = await prisma.quote.findUnique({ where: { id: existingId } })
  if (!existing) throw new HttpError(404, 'Orçamento não encontrado')

  const resolved = await resolveQuoteData(data, requesterId, existing.id)
  const { pdfUrl, xlsxUrl } = await generateQuoteFiles(existing.quoteNumber, data, resolved)
  const { language, currency, priceTier, lineItems, subtotal, total, notes } = resolved

  return prisma.$transaction(async (tx) => {
    await tx.quoteItem.deleteMany({ where: { quoteId: existing.id } })
    const updated = await tx.quote.update({
      where: { id: existing.id },
      data: {
        language,
        currency,
        exportScope: data.exportScope,
        priceTier,
        clientPrefix: data.clientPrefix,
        clientName: data.clientName,
        clientId: data.clientId ?? null,
        notes,
        freight: data.freight ?? null,
        discount: data.discount,
        subtotal,
        total,
        pdfUrl,
        xlsxUrl,
        items: {
          create: lineItems.map((i) => ({
            sku: i.sku,
            karlStorzCode: i.karlStorzCode,
            productId: i.productId,
            title: i.titleOverride,
            quantity: i.quantity,
            listPrice: i.listPrice,
            oldPricePromo: i.oldPricePromo,
            unitPrice: i.unitPrice,
            lineTotal: i.lineTotal,
            description: i.description,
            components: i.components || null,
          })),
        },
      },
      include,
    })
    await tx.$executeRaw`UPDATE quotes SET "updatedAt" = now() WHERE id = ${existing.id}`
    return updated
  })
}

quotesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createQuoteSchema.parse(req.body)
    const quote = await createQuoteRecord(data, req.user!.id)
    res.status(201).json({ quote: toQuoteDTO(quote, req.user!.id) })
  }),
)

quotesRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = createQuoteSchema.parse(req.body)

    if (!data.confirmCompletedOrders) {
      const completedOrders = await completedOrdersFor(req.params.id)
      if (completedOrders.length > 0) {
        throw new HttpError(
          409,
          'Este orçamento já tem pedido concluído vinculado. Editar vai mudar os valores desse pedido.',
          { completedOrderNumbers: completedOrders.map((o) => o.orderNumber) },
        )
      }
    }

    const quote = await updateQuoteRecord(req.params.id, data, req.user!.id)
    res.json({ quote: toQuoteDTO(quote, req.user!.id) })
  }),
)

quotesRouter.delete(
  '/:id',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.quote.findUnique({ where: { id: req.params.id } })
    if (!existing) throw new HttpError(404, 'Orçamento não encontrado')

    // Um pedido gerado a partir do orçamento depende dele (Order.quoteId é
    // obrigatório) — apagar o orçamento primeiro deixaria o pedido órfão.
    const hasOrder = await prisma.order.findFirst({ where: { quoteId: existing.id }, select: { id: true } })
    if (hasOrder) throw new HttpError(400, 'Este orçamento já virou pedido e não pode ser excluído. Exclua o pedido primeiro.')

    if (existing.pdfUrl) deleteStoredFile(existing.pdfUrl)
    if (existing.xlsxUrl) deleteStoredFile(existing.xlsxUrl)

    await prisma.quote.delete({ where: { id: existing.id } })
    res.status(204).send()
  }),
)
