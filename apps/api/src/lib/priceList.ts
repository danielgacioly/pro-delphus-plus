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
}

export interface PriceListColumns {
  description: boolean
  components: boolean
  brl: boolean
  usd: boolean
  eur: boolean
  usdDistributor: boolean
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

export const PRICE_LIST_TITLE = 'Tabela de Preços'

const kindLabel: Record<PriceListProduct['kind'], string> = {
  COMPLETE_MODEL: 'Modelo completo',
  COMPONENT: 'Componentes / Peças',
}

/** As colunas de preço ligadas, na ordem em que saem no PDF e no Excel. */
export function priceColumns({ columns, personalTable }: PriceListData): PriceColumn[] {
  const result: PriceColumn[] = []
  if (columns.brl) result.push({ header: 'Final BRL', currency: 'BRL', priceOf: (p) => p.priceBRL })
  if (columns.usd) result.push({ header: 'Final USD', currency: 'USD', priceOf: (p) => p.priceUSD })
  if (columns.eur) result.push({ header: 'Final EUR', currency: 'EUR', priceOf: (p) => p.priceEUR })
  if (columns.usdDistributor) {
    result.push({ header: 'Distribuidor USD', currency: 'USD', priceOf: (p) => p.priceUSDDistributor })
  }
  if (personalTable) result.push({ header: personalTable, currency: 'USD', priceOf: (p) => p.priceUSDPersonal })
  return result
}

/**
 * Um setor por seção, com modelos completos antes das peças. Produto com mais
 * de um setor aparece uma vez em cada um.
 */
export function priceListSections(products: PriceListProduct[]) {
  const sectors = [...new Set(products.flatMap((p) => p.sectors))].toSorted((a, b) => a.localeCompare(b))
  return sectors.map((sector) => ({
    sector,
    groups: (['COMPLETE_MODEL', 'COMPONENT'] as const)
      .map((kind) => ({
        kind,
        label: kindLabel[kind],
        products: products.filter((p) => p.kind === kind && p.sectors.includes(sector)),
      }))
      .filter((group) => group.products.length > 0),
  }))
}

export function priceListMeta(data: PriceListData): string[] {
  return [
    `Gerado em ${data.generatedAt.toLocaleString('pt-BR')}`,
    ...(data.search ? [`Filtro: "${data.search}"`] : []),
  ]
}
