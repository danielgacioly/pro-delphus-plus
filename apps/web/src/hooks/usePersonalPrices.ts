import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'

const NO_PRICES: Record<string, string> = {}

async function fetchPersonalPrices() {
  const { data } = await api.get<{ prices: Record<string, string> }>('/personal-prices')
  return data.prices
}

/** Tabela de distribuidor de quem está logado, por id de produto. Vazia para quem não tem uma. */
export function usePersonalPrices() {
  const { user } = useAuth()
  const { data: prices = NO_PRICES } = useQuery({
    queryKey: ['personal-prices', user?.id],
    queryFn: fetchPersonalPrices,
    enabled: !!user,
  })
  return { prices, hasTable: Object.keys(prices).length > 0 }
}
