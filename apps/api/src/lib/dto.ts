import type {
  Client,
  LibraryEntry,
  Order,
  PersonalBoardColumn,
  PersonalTask,
  Product,
  ProductBrochure,
  ProductCustomization,
  ProductMedia,
  Quote,
  QuoteItem,
  RentalQuote,
  RentalQuoteItem,
  User,
} from '../../generated/prisma/client.js'
import { rentalMonths, visiblePriceTier, type BoxAssignments, type RentalQuoteDTO } from '@prodelphusplus/shared'
import { prisma } from './prisma.js'

export function toUserDTO(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    active: user.active,
    phone: user.phone,
    whatsapp: user.whatsapp,
    jobTitle: user.jobTitle,
    signatureUrl: user.signatureUrl,
    catalogLanguage: user.catalogLanguage as 'EN' | 'PT',
    createdAt: user.createdAt.toISOString(),
  }
}

export function toRentalQuoteDTO(
  quote: RentalQuote & {
    items: RentalQuoteItem[]
    createdBy: { id: string; name: string }
    client: { country: string | null } | null
  },
): RentalQuoteDTO {
  return {
    id: quote.id,
    quoteNumber: quote.quoteNumber,
    language: quote.language === 'EN' ? 'EN' : 'PT',
    clientPrefix: quote.clientPrefix,
    clientName: quote.clientName,
    clientId: quote.clientId,
    clientCountry: quote.client?.country ?? null,
    notes: quote.notes,
    periodUnit: quote.periodUnit,
    periods: quote.periods,
    months: rentalMonths(quote.periodUnit, quote.periods),
    total: quote.total.toString(),
    pdfUrl: quote.pdfUrl,
    createdAt: quote.createdAt.toISOString(),
    createdBy: quote.createdBy,
    items: quote.items
      .toSorted((a, b) => a.order - b.order)
      .map((i) => ({
        productId: i.productId,
        sku: i.sku,
        title: i.title,
        description: i.description,
        components: i.components,
        quantity: i.quantity,
        salePrice: i.salePrice?.toString() ?? null,
        unitPrice: i.unitPrice.toString(),
        lineTotal: i.lineTotal.toString(),
      })),
  }
}

export function toProductDTO(
  product: Product & {
    media: ProductMedia[]
    brochures: ProductBrochure[]
    customizations: ProductCustomization[]
  },
) {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    descriptionPt: product.descriptionPt,
    components: product.components,
    componentsPt: product.componentsPt,
    sectors: product.sectors,
    videoLinks: product.videoLinks,
    kind: product.kind,
    weightKg: product.weightKg?.toString() ?? null,
    priceBRL: product.priceBRL?.toString() ?? null,
    priceUSD: product.priceUSD?.toString() ?? null,
    priceUSDDistributor: product.priceUSDDistributor?.toString() ?? null,
    priceBRLDistributor: product.priceBRLDistributor?.toString() ?? null,
    priceEUR: product.priceEUR?.toString() ?? null,
    priceUSDMarketing: product.priceUSDMarketing?.toString() ?? null,
    karlStorzCode: product.karlStorzCode,
    priceEURKarlStorz: product.priceEURKarlStorz?.toString() ?? null,
    oldPriceUSD: product.oldPriceUSD?.toString() ?? null,
    oldPriceEUR: product.oldPriceEUR?.toString() ?? null,
    oldPriceBRL: product.oldPriceBRL?.toString() ?? null,
    active: product.active,
    updatedAt: product.updatedAt.toISOString(),
    media: product.media
      .toSorted((a, b) => a.order - b.order)
      .map((m) => ({ id: m.id, url: m.url, type: m.type, order: m.order, isPrimary: m.isPrimary })),
    brochures: product.brochures
      .toSorted((a, b) => a.order - b.order)
      .map((b) => ({ id: b.id, url: b.url, name: b.name, order: b.order })),
    customizations: product.customizations.map((c) => ({
      id: c.id,
      name: c.name,
      options: c.options,
    })),
  }
}

export function toQuoteDTO(
  quote: Quote & {
    items: (QuoteItem & { product: Product })[]
    createdBy: Pick<User, 'id' | 'name'>
    client: Pick<Client, 'country'> | null
  },
  viewerId: string | null,
) {
  return {
    id: quote.id,
    quoteNumber: quote.quoteNumber,
    language: quote.language,
    currency: quote.currency,
    exportScope: quote.exportScope,
    priceTier: visiblePriceTier(quote.priceTier, quote.createdById === viewerId),
    clientPrefix: quote.clientPrefix,
    clientName: quote.clientName,
    clientId: quote.clientId,
    clientCountry: quote.client?.country ?? null,
    notes: quote.notes,
    freight: quote.freight?.toString() ?? null,
    discount: quote.discount.toString(),
    subtotal: quote.subtotal.toString(),
    total: quote.total.toString(),
    pdfUrl: quote.pdfUrl,
    xlsxUrl: quote.xlsxUrl,
    createdAt: quote.createdAt.toISOString(),
    createdBy: { id: quote.createdBy.id, name: quote.createdBy.name },
    items: quote.items.map((item) => ({
      productId: item.productId,
      sku: item.sku,
      quantity: item.quantity,
      listPrice: item.listPrice?.toString() ?? null,
      oldPricePromo: item.oldPricePromo,
      unitPrice: item.unitPrice.toString(),
      lineTotal: item.lineTotal.toString(),
      // `productName` é o que vai impresso (nome editado no orçamento vence o
      // do catálogo); `titleOverride` diz se houve edição, para o formulário
      // reabrir o campo do jeito que foi salvo.
      productName: item.title ?? item.product.name,
      titleOverride: item.title,
      catalogName: item.product.name,
      description: item.description,
      components: item.components,
      productKind: item.product.kind,
    })),
  }
}

export function toOrderDTO(
  order: Order & {
    createdBy: Pick<User, 'id' | 'name'>
    // `documentsGeneratedAt` não está no client tipado (ver nota em
    // tasks.routes.ts sobre `prisma generate` não rodar neste ambiente) — o
    // chamador busca esse valor à parte via SQL bruto e junta antes de
    // passar pra cá. Mesma coisa para `quote.updatedAt`.
    documentsGeneratedAt: Date
    quote: Quote & {
      updatedAt: Date
      items: (QuoteItem & { product: Product })[]
      createdBy: Pick<User, 'id' | 'name'>
      client: Pick<Client, 'country'> | null
    }
  },
) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    invoiceNumber: order.invoiceNumber,
    quoteId: order.quoteId,
    quoteNumber: order.quote.quoteNumber,
    purchaseOrder: order.purchaseOrder,
    orderedByEmail: order.orderedByEmail,
    shipDate: order.shipDate?.toISOString() ?? null,
    invoiceDate: order.invoiceDate.toISOString(),
    billToText: order.billToText,
    shipToText: order.shipToText,
    shipToNote: order.shipToNote,
    numberOfPackages: order.numberOfPackages,
    netWeightKg: order.netWeightKg?.toString() ?? null,
    grossWeightKg: order.grossWeightKg?.toString() ?? null,
    awbNumber: order.awbNumber,
    incoterms: order.incoterms,
    shippingMethod: order.shippingMethod,
    creditCardPaymentLink: order.creditCardPaymentLink,
    prepaymentBy: order.prepaymentBy,
    paypalFee: order.paypalFee?.toString() ?? null,
    nfNumber: order.nfNumber,
    nfDate: order.nfDate?.toISOString() ?? null,
    nfDocumentUrl: order.nfDocumentUrl,
    awbDocumentUrl: order.awbDocumentUrl,
    boletoDocumentUrl: order.boletoDocumentUrl,
    gnreDocumentUrl: order.gnreDocumentUrl,
    exchangeRate: order.exchangeRate?.toString() ?? null,
    itemWeightsKg: (order.itemWeightsKg as (number | null)[] | null) ?? null,
    packageCount: order.packageCount,
    boxAssignments: (order.boxAssignments as BoxAssignments | null) ?? null,
    status: order.status,
    invoicePdfUrl: order.invoicePdfUrl,
    packingListPdfUrl: order.packingListPdfUrl,
    packingListBoxPdfUrl: order.packingListBoxPdfUrl,
    exportDocXlsxUrl: order.exportDocXlsxUrl,
    createdAt: order.createdAt.toISOString(),
    createdBy: { id: order.createdBy.id, name: order.createdBy.name },
    quote: toQuoteDTO(order.quote, null),
    // O orçamento vinculado foi editado depois da última vez que os
    // documentos (Invoice, Packing List, Doc. de Exportação) deste pedido
    // foram gerados — os PDFs/xlsx já emitidos podem não refletir mais os
    // valores atuais do orçamento.
    documentsStale: order.quote.updatedAt > order.documentsGeneratedAt,
  }
}

export function toPersonalTaskDTO(
  task: PersonalTask & { quote?: Pick<Quote, 'quoteNumber'> | null; order?: Pick<Order, 'orderNumber' | 'invoiceNumber'> | null },
) {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes,
    clientName: task.clientName,
    tags: task.tags,
    dueDate: task.dueDate?.toISOString() ?? null,
    columnId: task.columnId,
    position: task.position,
    quoteId: task.quoteId,
    quoteNumber: task.quote?.quoteNumber ?? null,
    orderId: task.orderId,
    // O número que a pessoa vê no pedido — o editado à mão, se houver.
    orderNumber: task.order ? (task.order.invoiceNumber ?? task.order.orderNumber) : null,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  }
}

// `isDone` ainda não está no client tipado (ver nota em tasks.routes.ts) — o
// chamador sempre busca esse valor à parte e junta antes de passar pra cá.
export function toPersonalBoardColumnDTO(column: PersonalBoardColumn & { isDone: boolean }) {
  return {
    id: column.id,
    name: column.name,
    position: column.position,
    isDone: column.isDone,
  }
}

export interface ClientAggregate {
  clientId: string
  quoteCount: number
  orderCount: number
  totalQuoted: string
  lastQuoteAt: Date | null
}

export type ClientRow = Awaited<ReturnType<typeof prisma.client.findMany>>[number]

export function toClientDTO(client: ClientRow, agg?: ClientAggregate) {
  return {
    id: client.id,
    kind: client.kind,
    prefix: client.prefix,
    name: client.name,
    institution: client.institution,
    email: client.email,
    phone: client.phone,
    taxId: client.taxId,
    website: client.website,
    country: client.country,
    state: client.state,
    city: client.city,
    billToText: client.billToText,
    shipToText: client.shipToText,
    sectors: client.sectors,
    notes: client.notes,
    active: client.active,
    inService: client.inService,
    createdAt: client.createdAt.toISOString(),
    stats: {
      quoteCount: agg?.quoteCount ?? 0,
      orderCount: agg?.orderCount ?? 0,
      totalQuoted: agg?.totalQuoted ?? '0',
      lastQuoteAt: agg?.lastQuoteAt?.toISOString() ?? null,
    },
  }
}

export function toLibraryEntryDTO(
  entry: LibraryEntry & {
    products: Pick<Product, 'id' | 'name' | 'sku'>[]
    clients: Pick<Client, 'id' | 'name' | 'institution'>[]
    createdBy: Pick<User, 'name'> | null
    updatedBy: Pick<User, 'name'> | null
  },
  match?: 'strong' | 'related',
) {
  return {
    id: entry.id,
    question: entry.question,
    answer: entry.answer,
    topics: [
      ...entry.products.map((p) => ({ type: 'product' as const, id: p.id, name: p.name, detail: p.sku })),
      ...entry.clients.map((c) => ({ type: 'client' as const, id: c.id, name: c.name, detail: c.institution })),
    ],
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
    createdByName: entry.createdBy?.name ?? null,
    updatedByName: entry.updatedBy?.name ?? null,
    ...(match && { match }),
  }
}
