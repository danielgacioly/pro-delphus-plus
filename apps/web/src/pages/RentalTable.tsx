import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatAmount, type CatalogLanguage, type RentalItemDTO } from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { localize } from '../lib/catalogTranslation'
import { Alert, Button, DecimalInput, EmptyState, Skeleton } from '../components/ui'
import { IconPencil } from '../components/icons'

async function fetchRentals() {
  const { data } = await api.get<{ items: RentalItemDTO[] }>('/rentals')
  return data.items
}

const text = {
  PT: { item: 'Item', included: 'Incluso', quantity: 'Qtd.', price: 'Valor mensal', each: 'cada', edit: 'Editar valor' },
  EN: { item: 'Item', included: 'Included', quantity: 'Qty', price: 'Monthly price', each: 'each', edit: 'Edit price' },
} satisfies Record<CatalogLanguage, Record<string, string>>

const headClass = 'border-b border-neutral-200/70 px-4 py-2.5 text-left text-[12px] font-semibold text-neutral-600'

/** Aba "Aluguel" da Tabela de Preços: poucos itens, só em reais. */
export function RentalTable() {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  const lang: CatalogLanguage = user?.catalogLanguage ?? 'EN'
  const t = text[lang]
  const isAdmin = user?.role === 'ADMIN'

  const { data: items, isLoading, isError } = useQuery({ queryKey: ['rental-items'], queryFn: fetchRentals })

  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const save = useMutation({
    mutationFn: async ({ id, priceBRL }: { id: string; priceBRL: number }) =>
      api.patch(`/rentals/${id}`, { priceBRL }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['rental-items'] })
      setEditingId(null)
      toast.success('Valor do aluguel atualizado')
    },
    onError: (err) => toast.error(getErrorMessage(err, 'Não foi possível salvar o valor.')),
  })

  if (isLoading) {
    return (
      <div className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white p-4">
        <Skeleton className="h-3 w-48" />
        <Skeleton className="mt-3 h-3 w-72" />
      </div>
    )
  }
  if (isError) {
    return <Alert tone="error">Não foi possível carregar a tabela de aluguel. Verifique sua conexão e tente novamente.</Alert>
  }
  if (!items || items.length === 0) {
    return (
      <div className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white">
        <EmptyState title="Nenhum item de aluguel" description="A tabela de aluguel ainda não tem itens." />
      </div>
    )
  }

  return (
    <div className="animate-fade-in-up overflow-hidden rounded-2xl border border-black/[0.06] bg-white">
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr>
              <th className={headClass}>{t.item}</th>
              <th className={headClass}>{t.included}</th>
              <th className={`${headClass} text-right`}>{t.quantity}</th>
              <th className={`${headClass} text-right`}>{t.price}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => {
              const editing = editingId === item.id
              return (
                <tr key={item.id} className={index > 0 ? 'border-t border-neutral-200/60' : ''}>
                  <td className="px-4 py-3 font-medium text-ink-900">{localize(item.name, item.namePt, lang)}</td>
                  <td className="max-w-md px-4 py-3 text-[12.5px] leading-relaxed text-neutral-600">
                    {localize(item.includes, item.includesPt, lang) ?? '—'}
                  </td>
                  <td className="tabular whitespace-nowrap px-4 py-3 text-right text-neutral-600">{item.quantity}</td>
                  <td className="tabular whitespace-nowrap px-4 py-3 text-right text-ink-900">
                    {editing ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-neutral-600">R$</span>
                        <DecimalInput
                          autoFocus
                          aria-label={t.price}
                          value={draft}
                          onValueChange={setDraft}
                          decimals={2}
                          thousands
                          className="h-8 w-28 text-right"
                        />
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={save.isPending || !(Number(draft) > 0)}
                          onClick={() => save.mutate({ id: item.id, priceBRL: Number(draft) })}
                        >
                          Salvar
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setEditingId(null)}>
                          Cancelar
                        </Button>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        R$ {formatAmount(item.priceBRL)}
                        {item.perUnit && <span className="text-[12px] text-neutral-500">{t.each}</span>}
                        {isAdmin && (
                          <button
                            type="button"
                            aria-label={t.edit}
                            title={t.edit}
                            onClick={() => {
                              setEditingId(item.id)
                              setDraft(item.priceBRL)
                            }}
                            className="rounded p-1 text-neutral-500 hover:bg-black/[0.05] hover:text-ink-900"
                          >
                            <IconPencil className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
