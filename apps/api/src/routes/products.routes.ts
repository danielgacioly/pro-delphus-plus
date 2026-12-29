import { Router, type Request } from 'express'
import { z } from 'zod'
import { isKarlStorzOnly, isSaleListed, localize, personalTableName } from '@prodelphusplus/shared'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'
import { toProductDTO } from '../lib/dto.js'
import { upload, publicUrlFor, deleteStoredFile } from '../storage/local.js'
import { catalogPriceList, karlStorzPriceList, type PriceListDocument } from '../lib/priceList.js'
import { generatePriceListPdf } from '../lib/priceListPdf.js'
import { generatePriceListXlsx } from '../lib/priceListXlsx.js'
import { personalPricesOf } from './personalPrices.routes.js'

export const productsRouter = Router()

// Todo o catálogo é de qualquer usuário autenticado — cadastrar, editar,
// excluir, mídia, brochura e customização. Quem vende é quem percebe o que
// falta ou está errado no catálogo, e depender de um admin para isso parava a
// venda. O que continua exclusivo de administrador são as áreas de
// Administração (contas, setores e métricas), em seus próprios arquivos.
productsRouter.use(requireAuth)

const include = { media: true, brochures: true, customizations: true } as const

// Setor é um array escalar em Product, e o Prisma só sabe filtrar array por
// pertencimento exato (`has`), não por trecho. Como o catálogo é pequeno
// (~500 linhas), a busca livre por SKU, nome, setor e descrição é feita em JS.
function matchesSearch(
  product: { sku: string; name: string; sectors: string[]; description: string | null; karlStorzCode: string | null },
  needle: string,
) {
  const q = needle.toLowerCase()
  return (
    product.sku.toLowerCase().includes(q) ||
    product.name.toLowerCase().includes(q) ||
    (product.karlStorzCode ?? '').toLowerCase().includes(q) ||
    product.sectors.some((s) => s.toLowerCase().includes(q)) ||
    (product.description ?? '').toLowerCase().includes(q)
  )
}

productsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = z.string().optional().parse(req.query.search)
    const products = await prisma.product.findMany({
      where: { active: true },
      include,
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    })
    const filtered = search ? products.filter((p) => matchesSearch(p, search)) : products
    res.json({ products: filtered.map(toProductDTO) })
  }),
)

productsRouter.get(
  '/sectors',
  asyncHandler(async (_req, res) => {
    const sectors = await prisma.sector.findMany({ orderBy: { name: 'asc' } })
    res.json({ sectors: sectors.map((s) => s.name) })
  }),
)

const priceListQuerySchema = z.object({
  search: z.string().optional(),
  description: z.enum(['0', '1']).optional(),
  components: z.enum(['0', '1']).optional(),
  brl: z.enum(['0', '1']).optional(),
  usd: z.enum(['0', '1']).optional(),
  eur: z.enum(['0', '1']).optional(),
  brlDistributor: z.enum(['0', '1']).optional(),
  usdDistributor: z.enum(['0', '1']).optional(),
  usdMarketing: z.enum(['0', '1']).optional(),
  usdPersonal: z.enum(['0', '1']).optional(),
  // Lista especial de um cliente; ausente = tabela geral.
  list: z.enum(['KARL_STORZ']).optional(),
  // A lista de um cliente sai sempre no idioma dele.
  lang: z.enum(['PT', 'EN']).default('PT'),
})

async function loadPriceList(req: Request): Promise<PriceListDocument> {
  const query = priceListQuerySchema.parse(req.query)
  const search = query.search?.trim() || undefined

  const allProducts = await prisma.product.findMany({
    where: { active: true },
    orderBy: [{ kind: 'asc' }, { name: 'asc' }],
  })
  const products = allProducts.filter((p) => isSaleListed(p) && (!search || matchesSearch(p, search)))

  const personal =
    query.usdPersonal === '1'
      ? {
          prices: await personalPricesOf(req.user!.id),
          owner: await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { name: true } }),
        }
      : null

  const language = query.list === 'KARL_STORZ' ? 'EN' : query.lang
  const sectorNamesPt = new Map(
    language === 'PT' ? (await prisma.sector.findMany()).map((s) => [s.name, s.namePt || s.name]) : [],
  )

  const list = {
    products: products.map((p) => ({
      sku: p.sku,
      name: p.name,
      description: localize(p.description, p.descriptionPt, language),
      components: localize(p.components, p.componentsPt, language),
      sectors: p.sectors.map((sector) => sectorNamesPt.get(sector) ?? sector),
      kind: p.kind,
      priceBRL: p.priceBRL?.toString() ?? null,
      priceUSD: p.priceUSD?.toString() ?? null,
      priceEUR: p.priceEUR?.toString() ?? null,
      priceUSDDistributor: p.priceUSDDistributor?.toString() ?? null,
      priceBRLDistributor: p.priceBRLDistributor?.toString() ?? null,
      priceUSDPersonal: personal?.prices.get(p.id) ?? null,
      priceUSDMarketing: p.priceUSDMarketing?.toString() ?? null,
      karlStorzCode: p.karlStorzCode,
      priceEURKarlStorz: p.priceEURKarlStorz?.toString() ?? null,
    })),
    search: search ?? null,
    generatedAt: new Date(),
  }
  if (query.list === 'KARL_STORZ') return karlStorzPriceList(list)

  return catalogPriceList({
    ...list,
    language,
    products: list.products.filter((p) => !isKarlStorzOnly(p)),
    columns: {
      description: query.description !== '0',
      components: query.components !== '0',
      brl: query.brl !== '0',
      usd: query.usd !== '0',
      eur: query.eur !== '0',
      brlDistributor: query.brlDistributor === '1',
      usdDistributor: query.usdDistributor === '1',
      usdMarketing: query.usdMarketing === '1',
    },
    personalTable: personal && personalTableName(personal.owner.name, language),
  })
}

productsRouter.get(
  '/price-list-pdf',
  asyncHandler(async (req, res) => {
    const pdf = await generatePriceListPdf(await loadPriceList(req))
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', 'attachment; filename="tabela-de-precos.pdf"')
    res.send(pdf)
  }),
)

productsRouter.get(
  '/price-list-xlsx',
  asyncHandler(async (req, res) => {
    const xlsx = await generatePriceListXlsx(await loadPriceList(req))
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', 'attachment; filename="tabela-de-precos.xlsx"')
    res.send(xlsx)
  }),
)

productsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const product = await prisma.product.findUnique({ where: { id: req.params.id }, include })
    if (!product) throw new HttpError(404, 'Produto não encontrado')
    res.json({ product: toProductDTO(product) })
  }),
)

// Preço é opcional no cadastro: produtos novos costumam entrar no catálogo antes
// de a precificação fechar. Sem preço, o item simplesmente não aparece com valor
// na tabela e não pode ser orçado até ser preenchido.
const createProductSchema = z.object({
  sku: z.string().optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  descriptionPt: z.string().optional(),
  components: z.string().optional(),
  componentsPt: z.string().optional(),
  sectors: z.array(z.string().min(1)).min(1),
  videoLinks: z.array(z.string().min(1)).optional(),
  kind: z.enum(['COMPLETE_MODEL', 'COMPONENT']).default('COMPLETE_MODEL'),
  weightKg: z.coerce.number().positive().optional(),
  priceBRL: z.coerce.number().positive().optional(),
  priceUSD: z.coerce.number().positive().optional(),
  priceUSDDistributor: z.coerce.number().positive().optional(),
  priceBRLDistributor: z.coerce.number().positive().optional(),
  priceEUR: z.coerce.number().positive().optional(),
  priceUSDMarketing: z.coerce.number().positive().optional(),
  karlStorzCode: z.string().trim().min(1).optional(),
  priceEURKarlStorz: z.coerce.number().positive().optional(),
  oldPriceUSD: z.coerce.number().positive().optional(),
  oldPriceEUR: z.coerce.number().positive().optional(),
  oldPriceBRL: z.coerce.number().positive().optional(),
})

productsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createProductSchema.parse(req.body)

    const product = await prisma.product.create({
      data: { ...data, sku: data.sku ?? '', updatedById: req.user!.id },
      include,
    })
    res.status(201).json({ product: toProductDTO(product) })
  }),
)

const updateProductSchema = z.object({
  sku: z.string().optional(),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  descriptionPt: z.string().optional(),
  components: z.string().optional(),
  componentsPt: z.string().optional(),
  sectors: z.array(z.string().min(1)).min(1).optional(),
  videoLinks: z.array(z.string().min(1)).optional(),
  kind: z.enum(['COMPLETE_MODEL', 'COMPONENT']).optional(),
  weightKg: z.coerce.number().positive().optional().nullable(),
  priceBRL: z.coerce.number().positive().optional().nullable(),
  priceUSD: z.coerce.number().positive().optional().nullable(),
  priceUSDDistributor: z.coerce.number().positive().optional().nullable(),
  priceBRLDistributor: z.coerce.number().positive().optional().nullable(),
  priceEUR: z.coerce.number().positive().optional().nullable(),
  priceUSDMarketing: z.coerce.number().positive().optional().nullable(),
  karlStorzCode: z.string().trim().min(1).optional().nullable(),
  priceEURKarlStorz: z.coerce.number().positive().optional().nullable(),
  oldPriceUSD: z.coerce.number().positive().optional().nullable(),
  oldPriceEUR: z.coerce.number().positive().optional().nullable(),
  oldPriceBRL: z.coerce.number().positive().optional().nullable(),
  active: z.boolean().optional(),
})

productsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = updateProductSchema.parse(req.body)

    const product = await prisma.product.update({
      where: { id: req.params.id },
      data: { ...data, updatedById: req.user!.id },
      include,
    })
    res.json({ product: toProductDTO(product) })
  }),
)

productsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const usedInQuotes = await prisma.quoteItem.findFirst({ where: { productId: req.params.id } })
    if (usedInQuotes) {
      await prisma.product.update({ where: { id: req.params.id }, data: { active: false } })
      return res.json({ message: 'Produto possui orçamentos vinculados e foi desativado em vez de excluído' })
    }

    // As linhas de mídia/brochura somem por cascade, mas os arquivos no disco
    // não — sem apagá-los aqui, cada produto excluído deixava suas fotos e PDFs
    // ocupando espaço para sempre, sem nada no banco apontando para eles.
    const files = await prisma.product.findUnique({
      where: { id: req.params.id },
      select: { media: { select: { url: true } }, brochures: { select: { url: true } } },
    })
    for (const { url } of [...(files?.media ?? []), ...(files?.brochures ?? [])]) {
      deleteStoredFile(url)
    }

    await prisma.product.delete({ where: { id: req.params.id } })
    res.status(204).send()
  }),
)

productsRouter.post(
  '/:id/media',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Nenhum arquivo enviado')

    const type = req.file.mimetype.startsWith('image/') ? 'IMAGE' : 'DOCUMENT'
    const count = await prisma.productMedia.count({ where: { productId: req.params.id } })

    const media = await prisma.productMedia.create({
      data: {
        productId: req.params.id,
        url: publicUrlFor(req.file.filename),
        type,
        order: count,
        isPrimary: count === 0 && type === 'IMAGE',
      },
    })

    res.status(201).json({ media })
  }),
)

productsRouter.post(
  '/:id/media/:mediaId/primary',
  asyncHandler(async (req, res) => {
    const media = await prisma.productMedia.findUnique({ where: { id: req.params.mediaId } })
    if (!media || media.productId !== req.params.id) throw new HttpError(404, 'Arquivo não encontrado')
    if (media.type !== 'IMAGE') throw new HttpError(400, 'Apenas imagens podem ser a mídia principal')

    await prisma.$transaction([
      prisma.productMedia.updateMany({ where: { productId: req.params.id }, data: { isPrimary: false } }),
      prisma.productMedia.update({ where: { id: req.params.mediaId }, data: { isPrimary: true } }),
    ])

    res.status(204).send()
  }),
)

productsRouter.delete(
  '/:id/media/:mediaId',
  asyncHandler(async (req, res) => {
    const media = await prisma.productMedia.findUnique({ where: { id: req.params.mediaId } })
    if (!media) throw new HttpError(404, 'Arquivo não encontrado')

    await prisma.productMedia.delete({ where: { id: req.params.mediaId } })
    deleteStoredFile(media.url)

    if (media.isPrimary) {
      const nextImage = await prisma.productMedia.findFirst({
        where: { productId: req.params.id, type: 'IMAGE' },
        orderBy: { order: 'asc' },
      })
      if (nextImage) {
        await prisma.productMedia.update({ where: { id: nextImage.id }, data: { isPrimary: true } })
      }
    }

    res.status(204).send()
  }),
)

productsRouter.post(
  '/:id/brochures',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Nenhum arquivo enviado')

    const count = await prisma.productBrochure.count({ where: { productId: req.params.id } })

    const brochure = await prisma.productBrochure.create({
      data: {
        productId: req.params.id,
        url: publicUrlFor(req.file.filename),
        name: req.file.originalname,
        order: count,
      },
    })

    res.status(201).json({ brochure })
  }),
)

productsRouter.delete(
  '/:id/brochures/:brochureId',
  asyncHandler(async (req, res) => {
    const brochure = await prisma.productBrochure.findUnique({ where: { id: req.params.brochureId } })
    if (!brochure) throw new HttpError(404, 'Arquivo não encontrado')

    await prisma.productBrochure.delete({ where: { id: req.params.brochureId } })
    deleteStoredFile(brochure.url)

    res.status(204).send()
  }),
)

const createCustomizationSchema = z.object({
  name: z.string().min(1),
  options: z.array(z.string().min(1)).min(1),
})

productsRouter.post(
  '/:id/customizations',
  asyncHandler(async (req, res) => {
    const data = createCustomizationSchema.parse(req.body)
    const customization = await prisma.productCustomization.create({
      data: { productId: req.params.id, name: data.name, options: data.options },
    })
    res.status(201).json({ customization })
  }),
)

productsRouter.delete(
  '/:id/customizations/:customizationId',
  asyncHandler(async (req, res) => {
    await prisma.productCustomization.delete({ where: { id: req.params.customizationId } })
    res.status(204).send()
  }),
)
