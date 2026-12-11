import type { QueryClient } from '@tanstack/react-query'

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
  ]) {
    queryClient.invalidateQueries({ queryKey: [key] })
  }
}
