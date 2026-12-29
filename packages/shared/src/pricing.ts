/**
 * Que preço do catálogo vale para cada combinação de tipo de venda, moeda e
 * tabela.
 *
 * Mora aqui porque as duas pontas precisam da mesma resposta: o servidor para
 * fechar o orçamento e a tela para mostrar o preço de catálogo enquanto a
 * pessoa monta o item. Escrita duas vezes, uma delas sai do lugar.
 */
import type { CatalogLanguage, Currency, ExportScope, PriceTier, QuoteLanguage } from './enums.js'

export const MARKETING_REPRESENTATIVE_LABEL = 'Marketing Representative'

/** As colunas de preço do catálogo. Qualquer uma pode estar vazia. */
export interface CatalogPrices {
  priceBRL: unknown
  priceUSD: unknown
  priceUSDDistributor: unknown
  priceBRLDistributor: unknown
  priceEUR: unknown
  priceUSDMarketing: unknown
  priceEURKarlStorz: unknown
  /** Preço da tabela pessoal de quem está orçando. Não é coluna do produto. */
  priceUSDPersonal?: unknown
}

/** Os preços da tabela anterior, um por moeda. Qualquer um pode estar vazio. */
export interface OldPrices {
  oldPriceUSD: unknown
  oldPriceEUR: unknown
  oldPriceBRL: unknown
}

/**
 * O preço antigo na moeda do orçamento — o valor riscado da promoção com
 * preço antigo. É o antigo do preço FINAL; a promoção não existe na tabela
 * de distribuidor (ver `oldPricePromoAllowed`).
 */
export function oldPriceFor(product: OldPrices, currency: Currency): number | null {
  const raw = currency === 'BRL' ? product.oldPriceBRL : currency === 'EUR' ? product.oldPriceEUR : product.oldPriceUSD
  if (raw === null || raw === undefined || raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

/** A promoção com preço antigo cai quando o cobrado passa do antigo. */
export function oldPricePromoHolds(oldPrice: number | null | undefined, unitPrice: number): boolean {
  return oldPrice !== null && oldPrice !== undefined && unitPrice <= oldPrice
}

/** Promoção com preço antigo só existe na tabela final — distribuidor não tem preço antigo. */
export function oldPricePromoAllowed(tier: PriceTier): boolean {
  return tier === 'FINAL'
}

/**
 * Todas as tabelas de preço do catálogo — fonte única pro reajuste de preços
 * (Painel do ADM): a tela lista daqui, o servidor valida e acha a coluna
 * daqui. Tabela nova (distribuidor em euro, tabela de um cliente) entra
 * adicionando uma linha — com a coluna no banco — e já nasce reajustável.
 */
export const PRICE_TABLES = [
  { key: 'USD_FINAL', column: 'priceUSD', currency: 'USD', label: 'Final USD' },
  { key: 'BRL_FINAL', column: 'priceBRL', currency: 'BRL', label: 'Final BRL' },
  { key: 'BRL_DISTRIBUTOR', column: 'priceBRLDistributor', currency: 'BRL', label: 'Distribuidor BRL' },
  { key: 'USD_DISTRIBUTOR', column: 'priceUSDDistributor', currency: 'USD', label: 'Distribuidor USD' },
  { key: 'USD_MARKETING', column: 'priceUSDMarketing', currency: 'USD', label: MARKETING_REPRESENTATIVE_LABEL },
  { key: 'EUR_FINAL', column: 'priceEUR', currency: 'EUR', label: 'Final EUR' },
  { key: 'EUR_KARL_STORZ', column: 'priceEURKarlStorz', currency: 'EUR', label: 'Karl Storz EUR' },
] as const satisfies readonly { key: string; column: keyof CatalogPrices; currency: Currency; label: string }[]

export type PriceTable = (typeof PRICE_TABLES)[number]
export type PriceTableKey = PriceTable['key']

/** Reajustar esta tabela leva o mesmo percentual para as tabelas pessoais, que não têm reajuste próprio. */
export const PERSONAL_PRICES_FOLLOW: PriceTableKey = 'USD_DISTRIBUTOR'

export function findPriceTable(key: string): PriceTable | undefined {
  return PRICE_TABLES.find((t) => t.key === key)
}

/** Limites do reajuste, em %: nunca zera nem inverte preço, e trava erro de digitação (1000 em vez de 10). */
export const PRICE_ADJUSTMENT_MIN_PERCENT = -90
export const PRICE_ADJUSTMENT_MAX_PERCENT = 200

export type AdjustmentDirection = 'up' | 'down'

/**
 * Porcentagem com sinal a partir do que a tela pede: o sentido (aumentar ou
 * diminuir) e o número digitado, sem sinal. `null` quando não dá pra aplicar —
 * vazio, sinal digitado, zero, mais de duas casas ou fora dos limites.
 */
export function adjustmentPercent(input: string, direction: AdjustmentDirection): number | null {
  const text = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{0,2})?$/.test(text)) return null
  const percent = direction === 'down' ? -Number(text) : Number(text)
  if (percent === 0 || percent < PRICE_ADJUSTMENT_MIN_PERCENT || percent > PRICE_ADJUSTMENT_MAX_PERCENT) return null
  return percent
}

/** Preço depois do reajuste: sem centavos, arredondado para cima. */
export function adjustedPrice(price: number, percent: number): number {
  // Conta em inteiros: em ponto flutuante, 100 × 1,1 dá 110,00000000000001 e subiria para 111.
  return Math.ceil((Math.round(price * 100) * (10_000 + Math.round(percent * 100))) / 1_000_000)
}

/**
 * Venda nacional é sempre em português e em real — quem decide não é o idioma
 * escolhido, é o tipo de venda. Na exportação, dólar é o padrão histórico de
 * quem não manda moeda.
 */
export function resolveQuoteLocale(input: {
  exportScope: ExportScope
  language: QuoteLanguage
  currency?: Currency
}): { language: QuoteLanguage; currency: Currency } {
  if (input.exportScope === 'NATIONAL') return { language: 'PT', currency: 'BRL' }
  return { language: input.language, currency: input.currency ?? 'USD' }
}

/** As moedas em que cada tabela existe, com a padrão primeiro. A final existe em todas. */
const TIER_CURRENCIES: Record<Exclude<PriceTier, 'FINAL'>, readonly Currency[]> = {
  DISTRIBUTOR: ['USD', 'BRL'],
  PERSONAL_DISTRIBUTOR: ['USD'],
  MARKETING_REPRESENTATIVE: ['USD'],
  KARL_STORZ: ['EUR'],
}

export function priceTierCurrencies(tier: PriceTier): readonly Currency[] | null {
  return tier === 'FINAL' ? null : TIER_CURRENCIES[tier]
}

/** Tabela pedida numa moeda em que ela não existe cai no preço final. */
export function resolvePriceTier(currency: Currency, requested: PriceTier): PriceTier {
  const currencies = priceTierCurrencies(requested)
  return currencies === null || currencies.includes(currency) ? requested : 'FINAL'
}

export function isKarlStorzClient(client: { name: string; institution: string | null }): boolean {
  return /karl\s*storz/i.test(`${client.name} ${client.institution ?? ''}`)
}

/** Produto feito só para a Karl Storz: tem o preço dela e nenhum da tabela geral. */
export function isKarlStorzOnly(product: Pick<CatalogPrices, 'priceBRL' | 'priceUSD' | 'priceEUR' | 'priceEURKarlStorz'>): boolean {
  return (
    product.priceEURKarlStorz !== null &&
    product.priceBRL === null &&
    product.priceUSD === null &&
    product.priceEUR === null
  )
}

/** Ordem da lista da Karl Storz: pelo código dela, com os produtos sem código no fim. */
export function compareKarlStorzProducts(
  a: { karlStorzCode: string | null; name: string },
  b: { karlStorzCode: string | null; name: string },
): number {
  if (a.karlStorzCode === null || b.karlStorzCode === null) {
    return Number(a.karlStorzCode === null) - Number(b.karlStorzCode === null) || a.name.localeCompare(b.name)
  }
  return a.karlStorzCode.localeCompare(b.karlStorzCode) || a.name.localeCompare(b.name)
}

/** A coluna do catálogo que vale para esta combinação de moeda e tabela. */
export function catalogPriceFor(product: CatalogPrices, currency: Currency, tier: PriceTier): unknown {
  if (currency === 'BRL') return tier === 'DISTRIBUTOR' ? product.priceBRLDistributor : product.priceBRL
  if (currency === 'EUR') return tier === 'KARL_STORZ' ? product.priceEURKarlStorz : product.priceEUR
  if (tier === 'PERSONAL_DISTRIBUTOR') return product.priceUSDPersonal
  if (tier === 'MARKETING_REPRESENTATIVE') return product.priceUSDMarketing
  return tier === 'DISTRIBUTOR' ? product.priceUSDDistributor : product.priceUSD
}

/** A tabela pessoal só existe para o dono: para os outros, o orçamento é de distribuidor. */
export function visiblePriceTier(tier: PriceTier, isOwner: boolean): PriceTier {
  return tier === 'PERSONAL_DISTRIBUTOR' && !isOwner ? 'DISTRIBUTOR' : tier
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0]
}

export function personalTableName(ownerName: string, lang: CatalogLanguage = 'PT'): string {
  return `${lang === 'PT' ? 'Distribuidor' : 'Distributor'} USD (${firstName(ownerName)})`
}

/** Como a moeda e a tabela aparecem juntas numa mensagem de erro. */
export function priceTierLabel(currency: Currency, tier: PriceTier): string {
  switch (tier) {
    case 'DISTRIBUTOR':
      return `${currency} (distribuidor)`
    case 'PERSONAL_DISTRIBUTOR':
      return `${currency} (sua tabela de distribuidor)`
    case 'MARKETING_REPRESENTATIVE':
      return `${currency} (${MARKETING_REPRESENTATIVE_LABEL})`
    case 'KARL_STORZ':
      return `${currency} (Karl Storz)`
    default:
      return currency
  }
}

/**
 * Se o item foi negociado para baixo, que é o que o documento mostra como
 * preço especial (o de tabela riscado ao lado do cobrado).
 *
 * Preço customizado MAIOR que o de tabela não é "especial": é só o preço
 * daquele item, sem riscado e sem coluna extra. A coluna de preço especial só
 * existe no documento quando pelo menos um item está nessa condição — assim
 * orçamento sem negociação sai idêntico ao de antes, sem coluna vazia.
 */
export function hasSpecialPrice(item: { listPrice: number | null; unitPrice: number }): boolean {
  return item.listPrice !== null && item.unitPrice < item.listPrice
}
