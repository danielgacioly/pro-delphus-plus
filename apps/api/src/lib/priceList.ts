import { compareKarlStorzProducts, MARKETING_REPRESENTATIVE_LABEL } from '@prodelphusplus/shared'

export interface PriceListProduct {
  sku: string
  name: string
  description: string | null
  components: string | null
  sectors: string[]
  kind: 'COMPLETE_MODEL' | 'COMPONENT'
  priceBRL: string | null
  priceUSD: string | null
  priceEUR: string | null
  priceUSDDistributor: string | null
  priceUSDPersonal: string | null
  priceUSDMarketing: string | null
  karlStorzCode: string | null
  priceEURKarlStorz: string | null
}

export interface PriceListColumns {
  description: boolean
  components: boolean
  brl: boolean
  usd: boolean
  eur: boolean
  usdDistributor: boolean
  usdMarketing: boolean
}

export interface PriceListData {
  products: PriceListProduct[]
  columns: PriceListColumns
  /** Nome da tabela pessoal de quem exporta; null deixa a coluna de fora. */
  personalTable: string | null
  search: string | null
  generatedAt: Date
}

export interface PriceColumn {
  header: string
  currency: 'BRL' | 'USD' | 'EUR'
  priceOf: (product: PriceListProduct) => string | null
}

export interface PriceListGroup {
  /** Null deixa a tabela sem subtítulo. */
  label: string | null
  showComponents: boolean
  products: PriceListProduct[]
}

export interface PriceListSection {
  title: string | null
  groups: PriceListGroup[]
}

/** Uma lista de preços pronta para virar PDF ou Excel: os dois só desenham o que está aqui. */
export interface PriceListDocument {
  language: 'pt' | 'en'
  title: string
  meta: string[]
  /** Null deixa a coluna de fora. */
  headers: { code: string; name: string; description: string | null; components: string | null }
  codeOf: (product: PriceListProduct) => string
  prices: PriceColumn[]
  sections: PriceListSection[]
}

const kindLabel: Record<PriceListProduct['kind'], string> = {
  COMPLETE_MODEL: 'Modelo completo',
  COMPONENT: 'Componentes / Peças',
}

/** As colunas de preço ligadas, na ordem em que saem no documento. */
function catalogPriceColumns({ columns, personalTable }: PriceListData): PriceColumn[] {
  const result: PriceColumn[] = []
  if (columns.brl) result.push({ header: 'Final BRL', currency: 'BRL', priceOf: (p) => p.priceBRL })
  if (columns.usd) result.push({ header: 'Final USD', currency: 'USD', priceOf: (p) => p.priceUSD })
  if (columns.eur) result.push({ header: 'Final EUR', currency: 'EUR', priceOf: (p) => p.priceEUR })
  if (columns.usdDistributor) {
    result.push({ header: 'Distribuidor USD', currency: 'USD', priceOf: (p) => p.priceUSDDistributor })
  }
  if (columns.usdMarketing) {
    result.push({ header: MARKETING_REPRESENTATIVE_LABEL, currency: 'USD', priceOf: (p) => p.priceUSDMarketing })
  }
  if (personalTable) result.push({ header: personalTable, currency: 'USD', priceOf: (p) => p.priceUSDPersonal })
  return result
}

/**
 * Um setor por seção, com modelos completos antes das peças. Produto com mais
 * de um setor aparece uma vez em cada um.
 */
function sectorSections(products: PriceListProduct[], showComponents: boolean): PriceListSection[] {
  const sectors = [...new Set(products.flatMap((p) => p.sectors))].toSorted((a, b) => a.localeCompare(b))
  return sectors.map((sector) => ({
    title: sector,
    groups: (['COMPLETE_MODEL', 'COMPONENT'] as const)
      .map((kind) => ({
        label: kindLabel[kind],
        showComponents: showComponents && kind === 'COMPLETE_MODEL',
        products: products.filter((p) => p.kind === kind && p.sectors.includes(sector)),
      }))
      .filter((group) => group.products.length > 0),
  }))
}

export function catalogPriceList(data: PriceListData): PriceListDocument {
  const { columns, search } = data
  return {
    language: 'pt',
    title: 'Tabela de Preços',
    meta: [
      `Gerado em ${data.generatedAt.toLocaleString('pt-BR')}`,
      ...(search ? [`Filtro: "${search}"`] : []),
    ],
    headers: {
      code: 'SKU',
      name: 'Nome',
      description: columns.description ? 'Descrição' : null,
      components: columns.components ? 'Componentes' : null,
    },
    codeOf: (p) => p.sku,
    prices: catalogPriceColumns(data),
    sections: sectorSections(data.products, columns.components),
  }
}

/** A lista que vai para a Karl Storz: em inglês, corrida, com o código dela na frente. */
export function karlStorzPriceList(data: Omit<PriceListData, 'columns' | 'personalTable'>): PriceListDocument {
  const products = data.products.filter((p) => p.priceEURKarlStorz !== null).toSorted(compareKarlStorzProducts)
  return {
    language: 'en',
    title: 'Price List Karl Storz',
    meta: [
      data.generatedAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
      ...(data.search ? [`Filter: "${data.search}"`] : []),
    ],
    headers: { code: 'STORZ #', name: 'Code', description: 'Description', components: null },
    codeOf: (p) => p.karlStorzCode ?? '',
    prices: [{ header: 'Unit price (EUR)', currency: 'EUR', priceOf: (p) => p.priceEURKarlStorz }],
    sections: products.length > 0 ? [{ title: null, groups: [{ label: null, showComponents: false, products }] }] : [],
  }
}
