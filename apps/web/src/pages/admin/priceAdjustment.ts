import type { QueryClient } from '@tanstack/react-query'
import { PERSONAL_PRICES_FOLLOW, type PriceTableKey } from '@prodelphusplus/shared'
import { usePersonalPrices } from '../../hooks/usePersonalPrices'

export function formatPercent(percent: number) {
  return `${percent > 0 ? '+' : ''}${percent.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
}

/** Depois de aplicar ou desfazer um reajuste, o preço mudou em todo lugar que mostra catálogo. */
export function invalidatePrices(queryClient: QueryClient) {
  for (const key of [
    'products',
    'products-price-table',
    'price-adjustment-preview',
    'price-adjustments',
    'price-adjustment-items',
    'personal-prices',
  ]) {
    queryClient.invalidateQueries({ queryKey: [key] })
  }
}

/** Os preços pessoais de quem está logado, se o reajuste desta tabela mexe neles. */
export function useFollowingTable(table: PriceTableKey): Record<string, string> | null {
  const { prices, hasTable } = usePersonalPrices()
  return table === PERSONAL_PRICES_FOLLOW && hasTable ? prices : null
}
