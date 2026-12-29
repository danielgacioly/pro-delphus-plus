import { Fragment, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  adjustedPrice,
  adjustmentPercent,
  PRICE_ADJUSTMENT_MAX_PERCENT,
  PRICE_ADJUSTMENT_MIN_PERCENT,
  personalTableName,
  PRICE_TABLES,
  type AdjustmentDirection,
  type PriceAdjustmentDTO,
  type PriceTable,
  type SectorDTO,
} from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { ConfirmDeleteModal } from '../../components/ConfirmDeleteModal'
import { IconTrash } from '../../components/icons'
import { Alert, Button, Card, Field, Input, SegmentedControl, Select } from '../../components/ui'
import { PriceAdjustmentHistory } from './PriceAdjustmentHistory'
import { formatPercent, invalidatePrices, useFollowingTable } from './priceAdjustment'

function money(currency: string, value: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value)
}

/**
 * Ações que mexem no sistema inteiro de uma vez. Cada uma pede confirmação
 * digitada, e o reajuste mostra antes quantos produtos e quanto muda.
 */
export function DangerZone() {
  return (
    <Card className="border-danger-500/30 p-6">
      <h2 className="text-heading text-danger-600">Zona de perigo</h2>
      <p className="mt-1 text-[13px] text-neutral-600">
        Ações que valem pro sistema inteiro. Confira antes de confirmar.
      </p>
      <div className="mt-6 space-y-8">
        {PRICE_TABLES.map((table) => (
          <Fragment key={table.key}>
            <PriceAdjustment table={table} />
            <div className="border-t border-black/[0.07]" />
          </Fragment>
        ))}
        <SectorDeletion />
      </div>
    </Card>
  )
}

/** Reajuste de uma tabela de preço. Cada tabela tem o seu bloco, com estado, prévia e histórico próprios. */
function PriceAdjustment({ table }: { table: PriceTable }) {
  const queryClient = useQueryClient()
  const priceTable = table.key
  const { user } = useAuth()
  const mine = useFollowingTable(priceTable)
  const mineNote = mine && user ? ` A sua tabela ${personalTableName(user.name)} recebe o mesmo percentual.` : ''
  const [percentInput, setPercentInput] = useState('')
  const [direction, setDirection] = useState<AdjustmentDirection>('up')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const signed = adjustmentPercent(percentInput, direction)
  const percentValid = signed !== null
  const percent = signed ?? 0

  const preview = useQuery({
    queryKey: ['price-adjustment-preview', priceTable],
    queryFn: async () => {
      const { data } = await api.get<{ productCount: number; samples: { id: string; name: string; sku: string; price: number }[] }>(
        '/admin/price-adjustments/preview',
        { params: { priceTable } },
      )
      return data
    },
  })

  const apply = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ adjustment: PriceAdjustmentDTO }>('/admin/price-adjustments', {
        priceTable,
        percent,
      })
      return data.adjustment
    },
    onSuccess: (adjustment) => {
      setConfirming(false)
      setError(null)
      setPercentInput('')
      setDone(
        `Reajuste de ${formatPercent(adjustment.percent)} aplicado à tabela ${table.label} — ${adjustment.productCount} produto(s) atualizado(s).${mineNote}`,
      )
      invalidatePrices(queryClient)
    },
    onError: (err: unknown) => setError(getErrorMessage(err, 'Não foi possível aplicar o reajuste.')),
  })

  return (
    <section>
      <h3 className="text-[14px] font-semibold text-ink-900">Reajuste de preços · {table.label}</h3>
      <p className="mt-0.5 text-[12.5px] text-neutral-600">
        Aumenta ou diminui em uma porcentagem todos os preços desta tabela. Orçamentos e pedidos já gerados não
        mudam.{mineNote}
      </p>

      {done && (
        <div className="mt-3">
          <Alert tone="success">{done}</Alert>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[396px_max-content] sm:items-end">
        <Field label="Reajuste (%)">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              aria-label={`Sentido do reajuste da tabela ${table.label}`}
              value={direction}
              onChange={(value) => {
                setDirection(value)
                setDone(null)
              }}
              options={[
                { value: 'up', label: 'Aumentar' },
                { value: 'down', label: 'Diminuir' },
              ]}
            />
            <Input
              inputMode="decimal"
              placeholder="ex: 10"
              className="tabular min-w-24 flex-1"
              value={percentInput}
              onChange={(e) => {
                setPercentInput(e.target.value)
                setDone(null)
              }}
            />
          </div>
        </Field>
        <Button
          variant="danger"
          size="md"
          disabled={!percentValid || !preview.data?.productCount}
          onClick={() => {
            setError(null)
            setConfirming(true)
          }}
        >
          Aplicar reajuste
        </Button>
      </div>

      {percentInput.trim() !== '' && !percentValid && (
        <p className="mt-2 text-[12.5px] text-danger-600">
          Digite só o número, sem sinal e maior que zero, até{' '}
          {direction === 'up' ? PRICE_ADJUSTMENT_MAX_PERCENT : -PRICE_ADJUSTMENT_MIN_PERCENT}%.
        </p>
      )}

      {preview.data && (
        <div className="mt-4 rounded-xl bg-neutral-500/6 px-4 py-3 text-[12.5px] text-neutral-700">
          <p>
            <strong className="font-semibold text-ink-900">{preview.data.productCount}</strong> produto(s) têm preço na
            tabela {table.label}
            {percentValid ? ` — todos passam a valer ${formatPercent(percent)}.` : '.'}
          </p>
          {percentValid && preview.data.samples.length > 0 && (
            <p className="mt-1.5 text-neutral-500">
              Exemplos ({preview.data.samples.length} de {preview.data.productCount}):
            </p>
          )}
          {percentValid && preview.data.samples.length > 0 && (
            <ul className="mt-0.5 space-y-0.5 tabular">
              {preview.data.samples.map((s) => (
                <li key={s.sku + s.name}>
                  {s.name}: {money(table.currency, s.price)} → {money(table.currency, adjustedPrice(s.price, percent))}
                  {mine?.[s.id] &&
                    ` · na sua: ${money(table.currency, Number(mine[s.id]))} → ${money(table.currency, adjustedPrice(Number(mine[s.id]), percent))}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <PriceAdjustmentHistory table={table} onUndone={() => setDone(null)} />

      {confirming && preview.data && (
        <ConfirmDeleteModal
          title={`Reajustar ${formatPercent(percent)} a tabela ${table.label}?`}
          description={`Os preços de ${preview.data.productCount} produto(s) na tabela ${table.label} vão mudar.${mineNote} Dá pra desfazer pelo histórico.`}
          confirmWord="reajustar"
          confirmLabel="Reajustar preços"
          isPending={apply.isPending}
          error={error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => apply.mutate()}
        />
      )}
    </section>
  )
}

function SectorDeletion() {
  const queryClient = useQueryClient()
  const [sectorId, setSectorId] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const { data: sectors } = useQuery({
    queryKey: ['sectors'],
    queryFn: async () => {
      const { data } = await api.get<{ sectors: SectorDTO[] }>('/sectors')
      return data.sectors
    },
  })
  const sector = sectors?.find((s) => s.id === sectorId)

  const deleteSector = useMutation({
    mutationFn: async (id: string) => api.delete(`/sectors/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sectors'] })
      queryClient.invalidateQueries({ queryKey: ['product-sectors'] })
      queryClient.invalidateQueries({ queryKey: ['products'] })
      queryClient.invalidateQueries({ queryKey: ['products-price-table'] })
      setDone(`Setor "${sector?.name}" excluído.`)
      setSectorId('')
      setConfirming(false)
      setError(null)
    },
    onError: (err: unknown) => setError(getErrorMessage(err, 'Não foi possível excluir o setor.')),
  })

  return (
    <section>
      <h3 className="text-[14px] font-semibold text-ink-900">Excluir setor</h3>
      <p className="mt-0.5 text-[12.5px] text-neutral-600">
        Só dá pra excluir setor sem produto vinculado. Criar e renomear continuam na página Setores.
      </p>

      {done && (
        <div className="mt-3">
          <Alert tone="success">{done}</Alert>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[396px_max-content] sm:items-end">
        <Field label="Setor">
          <Select
            value={sectorId}
            onChange={(e) => {
              setSectorId(e.target.value)
              setDone(null)
            }}
          >
            <option value="">Selecione um setor…</option>
            {sectors?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.namePt ? ` · ${s.namePt}` : ''} ({s.productCount} produto{s.productCount === 1 ? '' : 's'})
              </option>
            ))}
          </Select>
        </Field>
        <Button
          variant="danger"
          size="md"
          disabled={!sector}
          onClick={() => {
            setError(null)
            setConfirming(true)
          }}
        >
          <IconTrash className="h-3.5 w-3.5" />
          Excluir setor
        </Button>
      </div>

      {sector && sector.productCount > 0 && (
        <p className="mt-2 text-[12.5px] text-danger-600">
          Este setor tem {sector.productCount} produto(s) vinculado(s) — mova ou exclua esses produtos antes.
        </p>
      )}

      {confirming && sector && (
        <ConfirmDeleteModal
          title={`Excluir "${sector.name}"?`}
          description={
            sector.productCount > 0
              ? `Este setor tem ${sector.productCount} produto(s) vinculado(s). Mova ou exclua esses produtos antes de remover o setor.`
              : 'O setor some do catálogo e da tabela de preços. Essa ação não pode ser desfeita.'
          }
          isPending={deleteSector.isPending}
          error={error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => deleteSector.mutate(sector.id)}
        />
      )}
    </section>
  )
}
