import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PriceAdjustmentDTO, PriceAdjustmentItemDTO, PriceTable } from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../../lib/api'
import { ConfirmDeleteModal } from '../../components/ConfirmDeleteModal'
import { Alert, Button } from '../../components/ui'
import { formatPercent, invalidatePrices, useFollowingTable } from './priceAdjustment'

function when(iso: string) {
  return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

/** Histórico de reajustes de uma tabela: o que foi, quando, quem, os preços de cada produto e o desfazer. */
export function PriceAdjustmentHistory({ table, onUndone }: { table: PriceTable; onUndone: () => void }) {
  const queryClient = useQueryClient()
  const mine = useFollowingTable(table.key)
  const [openId, setOpenId] = useState<string | null>(null)
  const [undoing, setUndoing] = useState<PriceAdjustmentDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const history = useQuery({
    queryKey: ['price-adjustments', table.key],
    queryFn: async () => {
      const { data } = await api.get<{ adjustments: PriceAdjustmentDTO[] }>('/admin/price-adjustments', {
        params: { priceTable: table.key },
      })
      return data.adjustments
    },
  })

  const undo = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.post<{ adjustment: PriceAdjustmentDTO }>(`/admin/price-adjustments/${id}/undo`)
      return data.adjustment
    },
    onSuccess: (adjustment) => {
      onUndone()
      setUndoing(null)
      setError(null)
      const restored = adjustment.productCount - adjustment.skippedCount
      setDone(
        `Reajuste de ${formatPercent(adjustment.percent)} desfeito: ${restored} produto(s) voltaram ao preço de antes.` +
          (adjustment.skippedCount
            ? ` ${adjustment.skippedCount} ficaram como estão porque o preço mudou depois (veja em "Ver preços").`
            : ''),
      )
      setOpenId(adjustment.skippedCount ? adjustment.id : null)
      invalidatePrices(queryClient)
    },
    onError: (err: unknown) => setError(getErrorMessage(err, 'Não foi possível desfazer o reajuste.')),
  })

  if (!history.data?.length) return null

  return (
    <div className="mt-5">
      <p className="text-[12px] font-medium text-neutral-600">Histórico de reajustes</p>
      {done && (
        <div className="mt-2">
          <Alert tone="success">{done}</Alert>
        </div>
      )}
      <ul className="mt-1.5 max-h-96 divide-y divide-black/[0.06] overflow-y-auto text-[12.5px]">
        {history.data.map((a) => (
          <li key={a.id} className="py-2">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div>
                <p className="text-ink-900">
                  <span className="font-medium tabular">{formatPercent(a.percent)}</span> · {a.productCount} produto(s)
                </p>
                <p className="text-neutral-500">
                  Aplicado em {when(a.createdAt)}
                  {a.createdByName && ` por ${a.createdByName}`}
                </p>
                {a.undoneAt && (
                  <p className="text-danger-600">
                    Desfeito em {when(a.undoneAt)}
                    {a.undoneByName && ` por ${a.undoneByName}`}
                    {a.skippedCount > 0 && ` · ${a.skippedCount} não voltaram`}
                  </p>
                )}
              </div>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={openId === a.id}
                  onClick={() => setOpenId(openId === a.id ? null : a.id)}
                >
                  {openId === a.id ? 'Ocultar preços' : 'Ver preços'}
                </Button>
                {a.canUndo && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setError(null)
                      setDone(null)
                      setUndoing(a)
                    }}
                  >
                    Desfazer
                  </Button>
                )}
              </div>
            </div>
            {openId === a.id && <AdjustmentItems adjustmentId={a.id} currency={table.currency} />}
          </li>
        ))}
      </ul>

      {undoing && (
        <ConfirmDeleteModal
          title={`Desfazer o reajuste de ${formatPercent(undoing.percent)} em ${table.label}?`}
          description={`Até ${undoing.productCount} produto(s) voltam ao preço de antes. Quem teve o preço mudado depois fica como está.${mine ? ' A sua tabela volta junto.' : ''}`}
          confirmWord="desfazer"
          confirmLabel="Desfazer reajuste"
          isPending={undo.isPending}
          error={error}
          onCancel={() => setUndoing(null)}
          onConfirm={() => undo.mutate(undoing.id)}
        />
      )}
    </div>
  )
}

function AdjustmentItems({ adjustmentId, currency }: { adjustmentId: string; currency: string }) {
  const items = useQuery({
    queryKey: ['price-adjustment-items', adjustmentId],
    queryFn: async () => {
      const { data } = await api.get<{ items: PriceAdjustmentItemDTO[] }>(
        `/admin/price-adjustments/${adjustmentId}/items`,
      )
      return data.items
    },
  })
  const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value)

  if (items.isPending) return <p className="mt-2 text-neutral-500">Carregando…</p>
  if (items.isError) return <p className="mt-2 text-danger-600">Não foi possível carregar os preços.</p>
  if (!items.data.length) {
    return <p className="mt-2 text-neutral-500">Reajuste anterior ao registro por produto: não há preços guardados.</p>
  }
  return (
    <ul className="mt-2 max-h-56 space-y-0.5 overflow-y-auto rounded-xl bg-neutral-500/6 px-3 py-2 tabular">
      {items.data.map((i, index) => (
        <li key={index} className="flex flex-wrap justify-between gap-x-4">
          <span className="text-ink-900">
            {i.name}
            {i.sku && <span className="text-neutral-500"> · {i.sku}</span>}
          </span>
          <span className="text-neutral-700">
            {money(i.before)} → {money(i.after)}
            {i.restored === false && <span className="text-danger-600"> · não voltou</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}
