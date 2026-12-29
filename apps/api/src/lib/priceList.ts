import { compareKarlStorzProducts, MARKETING_REPRESENTATIVE_LABEL, type CatalogLanguage } from '@prodelphusplus/shared'
import { COMPANY } from './pdf.js'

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
  priceBRLDistributor: string | null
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
  brlDistributor: boolean
  usdDistributor: boolean
  usdMarketing: boolean
}

export interface PriceListData {
  /** Idioma do documento inteiro; descrições, componentes e setores já chegam nele. */
  language: CatalogLanguage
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
  /** Linha de registro da empresa, com o rótulo no idioma do documento. */
  registration: string
  /** Null deixa a coluna de fora. */
  headers: { code: string; name: string; description: string | null; components: string | null }
  codeOf: (product: PriceListProduct) => string
  prices: PriceColumn[]
  sections: PriceListSection[]
}

const LABELS = {
  PT: {
    title: 'Tabela de Preços',
    code: 'SKU',
    name: 'Nome',
    description: 'Descrição',
    components: 'Componentes',
    COMPLETE_MODEL: 'Modelo completo',
    COMPONENT: 'Componentes / Peças',
    distributor: 'Distribuidor USD',
    distributorBRL: 'Distribuidor BRL',
    marketing: 'Representante de Marketing',
    registration: COMPANY.cnpj,
  },
  EN: {
    title: 'Price List',
    code: 'SKU',
    name: 'Name',
    description: 'Description',
    components: 'Components',
    COMPLETE_MODEL: 'Complete models',
    COMPONENT: 'Components / Spare parts',
    distributor: 'Distributor USD',
    distributorBRL: 'Distributor BRL',
    marketing: MARKETING_REPRESENTATIVE_LABEL,
    registration: COMPANY.cnpj.replace('Insc. Estadual', 'State Registration'),
  },
}

const longDate = (date: Date) => date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

/** As colunas de preço ligadas, na ordem em que saem no documento. */
function catalogPriceColumns({ language, columns, personalTable }: PriceListData): PriceColumn[] {
  const labels = LABELS[language]
  const result: PriceColumn[] = []
  if (columns.brl) result.push({ header: 'Final BRL', currency: 'BRL', priceOf: (p) => p.priceBRL })
  if (columns.usd) result.push({ header: 'Final USD', currency: 'USD', priceOf: (p) => p.priceUSD })
  if (columns.eur) result.push({ header: 'Final EUR', currency: 'EUR', priceOf: (p) => p.priceEUR })
  if (columns.brlDistributor) {
    result.push({ header: labels.distributorBRL, currency: 'BRL', priceOf: (p) => p.priceBRLDistributor })
  }
  if (columns.usdDistributor) {
    result.push({ header: labels.distributor, currency: 'USD', priceOf: (p) => p.priceUSDDistributor })
  }
  if (columns.usdMarketing) {
    result.push({ header: labels.marketing, currency: 'USD', priceOf: (p) => p.priceUSDMarketing })
  }
  if (personalTable) {
    const header = columns.usdDistributor ? personalTable : labels.distributor
    result.push({ header, currency: 'USD', priceOf: (p) => p.priceUSDPersonal })
  }
  return result
}

/**
 * Um setor por seção, com modelos completos antes das peças. Produto com mais
 * de um setor aparece uma vez em cada um.
 */
function sectorSections({ language, products, columns }: PriceListData): PriceListSection[] {
  const sectors = [...new Set(products.flatMap((p) => p.sectors))].toSorted((a, b) => a.localeCompare(b))
  return sectors.map((sector) => ({
    title: sector,
    groups: (['COMPLETE_MODEL', 'COMPONENT'] as const)
      .map((kind) => ({
        label: LABELS[language][kind],
        showComponents: columns.components && kind === 'COMPLETE_MODEL',
        products: products.filter((p) => p.kind === kind && p.sectors.includes(sector)),
      }))
      .filter((group) => group.products.length > 0),
  }))
}

export function catalogPriceList(data: PriceListData): PriceListDocument {
  const { language, columns, search, generatedAt } = data
  const labels = LABELS[language]
  const pt = language === 'PT'
  return {
    language: pt ? 'pt' : 'en',
    title: labels.title,
    meta: [
      pt ? `Gerado em ${generatedAt.toLocaleString('pt-BR')}` : `Generated on ${longDate(generatedAt)}`,
      ...(search ? [`${pt ? 'Filtro' : 'Filter'}: "${search}"`] : []),
    ],
    registration: labels.registration,
    headers: {
      code: labels.code,
      name: labels.name,
      description: columns.description ? labels.description : null,
      components: columns.components ? labels.components : null,
    },
    codeOf: (p) => p.sku,
    prices: catalogPriceColumns(data),
    sections: sectorSections(data),
  }
}

/** A lista que vai para a Karl Storz: em inglês, corrida, com o código dela na frente. */
export function karlStorzPriceList(data: Omit<PriceListData, 'language' | 'columns' | 'personalTable'>): PriceListDocument {
  const products = data.products.filter((p) => p.priceEURKarlStorz !== null).toSorted(compareKarlStorzProducts)
  return {
    language: 'en',
    title: 'Price List Karl Storz',
    meta: [longDate(data.generatedAt), ...(data.search ? [`Filter: "${data.search}"`] : [])],
    registration: LABELS.EN.registration,
    headers: { code: 'STORZ #', name: 'Code', description: 'Description', components: null },
    codeOf: (p) => p.karlStorzCode ?? '',
    prices: [{ header: 'Unit price (EUR)', currency: 'EUR', priceOf: (p) => p.priceEURKarlStorz }],
    sections: products.length > 0 ? [{ title: null, groups: [{ label: null, showComponents: false, products }] }] : [],
  }
}
