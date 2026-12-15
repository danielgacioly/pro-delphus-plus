import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RENTAL_PERIOD_UNITS,
  clientPrefixLabel,
  formatAmount,
  rentalLineTotal,
  rentalMonths,
  rentalPeriodLabel,
  rentalTotal,
  type ClientPrefix,
  type RentalItemDTO,
  type RentalPeriodUnit,
  type RentalQuoteDTO,
} from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../lib/api'
import { useToast } from '../context/ToastContext'
import { ClientPicker } from '../components/ClientPicker'
import { Alert, Button, Card, DecimalInput, Field, FormSection, Input, Page, Select, Textarea } from '../components/ui'
import { IconTrash } from '../components/icons'

type Lang = 'PT' | 'EN'

interface DraftRow {
  rentalItemId: string
  title: string
  includes: string
  quantity: string
  /** Valor mensal por unidade, texto com ponto decimal (ver DecimalInput). */
  unitPrice: string
}

const UNIT_LABEL: Record<RentalPeriodUnit, string> = {
  MONTH: 'Mês',
  QUARTER: 'Trimestre',
  SEMESTER: 'Semestre',
  YEAR: 'Ano',
}

function defaultsFor(item: RentalItemDTO, lang: Lang) {
  return lang === 'PT'
    ? { title: item.namePt ?? item.name, includes: item.includesPt ?? item.includes ?? '' }
    : { title: item.name, includes: item.includes ?? '' }
}

function rowFor(item: RentalItemDTO, lang: Lang): DraftRow {
  return {
    rentalItemId: item.id,
    ...defaultsFor(item, lang),
    quantity: String(item.quantity),
    unitPrice: item.priceBRL,
  }
}

export function NewRentalQuote() {
  const { id: editId } = useParams()
  const isEditing = Boolean(editId)
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()

  const [language, setLanguage] = useState<Lang>('PT')
  const [clientPrefix, setClientPrefix] = useState<ClientPrefix>('NONE')
  const [clientName, setClientName] = useState('')
  const [clientId, setClientId] = useState<string | null>(null)
  const [clientCountry, setClientCountry] = useState<string | null>(null)
  const [periodUnit, setPeriodUnit] = useState<RentalPeriodUnit>('MONTH')
  const [periods, setPeriods] = useState('1')
  const [rows, setRows] = useState<DraftRow[]>([])
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)

  const { data: catalog } = useQuery({
    queryKey: ['rental-items'],
    queryFn: async () => (await api.get<{ items: RentalItemDTO[] }>('/rentals')).data.items,
  })
  const catalogById = useMemo(() => new Map((catalog ?? []).map((c) => [c.id, c])), [catalog])

  const { data: existing } = useQuery({
    queryKey: ['rental-quote', editId],
    enabled: isEditing,
    queryFn: async () => (await api.get<{ quote: RentalQuoteDTO }>(`/rental-quotes/${editId}`)).data.quote,
  })

  const [loadedId, setLoadedId] = useState<string | null>(null)
  useEffect(() => {
    if (!existing || loadedId === existing.id) return
    setLoadedId(existing.id)
    setLanguage(existing.language)
    setClientPrefix(existing.clientPrefix)
    setClientName(existing.clientName)
    setClientId(existing.clientId)
    setClientCountry(existing.clientCountry)
    setPeriodUnit(existing.periodUnit)
    setPeriods(String(existing.periods))
    setNotes(existing.notes ?? '')
    setRows(
      existing.items
        .filter((i) => i.rentalItemId)
        .map((i) => ({
          rentalItemId: i.rentalItemId!,
          title: i.title,
          includes: i.includes ?? '',
          quantity: String(i.quantity),
          unitPrice: i.unitPrice,
        })),
    )
  }, [existing, loadedId])

  const periodsNumber = Number(periods)
  const periodsValid = Number.isInteger(periodsNumber) && periodsNumber > 0
  const months = periodsValid ? rentalMonths(periodUnit, periodsNumber) : 0

  const lineTotals = rows.map((r) =>
    rentalLineTotal(Number.isInteger(Number(r.quantity)) ? Number(r.quantity) : 0, Number(r.unitPrice) || 0, months),
  )
  const total = rentalTotal(lineTotals)

  function updateRow(index: number, patch: Partial<DraftRow>) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  function changeLanguage(next: Lang) {
    // Textos que ainda são o padrão do idioma anterior acompanham a troca;
    // os que a pessoa editou ficam como estão.
    setRows((prev) =>
      prev.map((r) => {
        const item = catalogById.get(r.rentalItemId)
        if (!item) return r
        const before = defaultsFor(item, language)
        const after = defaultsFor(item, next)
        return {
          ...r,
          title: r.title === before.title ? after.title : r.title,
          includes: r.includes === before.includes ? after.includes : r.includes,
        }
      }),
    )
    setLanguage(next)
  }

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        language,
        clientPrefix,
        clientName,
        clientId: clientId ?? undefined,
        notes: notes.trim() || undefined,
        periodUnit,
        periods: periodsNumber,
        items: rows.map((r) => ({
          rentalItemId: r.rentalItemId,
          quantity: Number(r.quantity),
          unitPrice: Number(r.unitPrice),
          title: r.title.trim() || undefined,
          includes: r.includes.trim(),
        })),
      }
      return isEditing
        ? api.patch(`/rental-quotes/${editId}`, payload)
        : api.post('/rental-quotes', payload)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['rental-quotes'] })
      if (isEditing) void queryClient.invalidateQueries({ queryKey: ['rental-quote', editId] })
      toast.success(isEditing ? 'Orçamento de aluguel atualizado.' : 'Orçamento de aluguel gerado.')
      navigate('/orcamentos?tipo=aluguel')
    },
    onError: (err) => setError(getErrorMessage(err, 'Não foi possível salvar o orçamento de aluguel.')),
  })

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!clientName.trim()) return setError('Informe o cliente.')
    if (!periodsValid) return setError('Informe o prazo com um número inteiro maior que zero.')
    if (rows.length === 0) return setError('Inclua pelo menos um item.')
    if (rows.some((r) => !(Number(r.unitPrice) > 0) || !(Number(r.quantity) >= 1))) {
      return setError('Todo item precisa de quantidade e valor mensal maiores que zero.')
    }
    save.mutate()
  }

  const available = (catalog ?? []).filter((c) => !rows.some((r) => r.rentalItemId === c.id))

  if (isEditing && !existing) {
    return (
      <Page back={{ to: '/orcamentos?tipo=aluguel', label: 'Orçamentos' }} title="Editar orçamento de aluguel" width="narrow">
        <p className="text-[13px] text-neutral-600">Carregando orçamento…</p>
      </Page>
    )
  }

  const droppedItems = existing ? existing.items.filter((i) => !i.rentalItemId).length : 0

  return (
    <Page
      back={{ to: '/orcamentos?tipo=aluguel', label: 'Orçamentos' }}
      title={isEditing ? `Editar orçamento ${existing?.quoteNumber ?? ''}` : 'Novo orçamento de aluguel'}
      description="Valores mensais, em reais. O total é quantidade × valor mensal × meses do prazo."
    >
      <form onSubmit={submit}>
        {error && (
          <div className="mb-4">
            <Alert tone="error">{error}</Alert>
          </div>
        )}
        {droppedItems > 0 && (
          <div className="mb-4">
            <Alert tone="warning">
              {droppedItems === 1 ? 'Um item deste orçamento saiu' : `${droppedItems} itens deste orçamento saíram`} da
              tabela de aluguel e não aparece(m) aqui. Salvar remove-o(s) do orçamento.
            </Alert>
          </div>
        )}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="space-y-7 p-6">
            <FormSection title="Cliente">
              <div className="flex flex-wrap gap-4">
                <Field label="Prefixo" className="w-28">
                  <Select value={clientPrefix} onChange={(e) => setClientPrefix(e.target.value as ClientPrefix)}>
                    <option value="NONE">—</option>
                    <option value="MR">{clientPrefixLabel('MR', clientCountry, language)}</option>
                    <option value="MS">{clientPrefixLabel('MS', clientCountry, language)}</option>
                  </Select>
                </Field>
                <Field
                  label="Cliente"
                  className="min-w-48 flex-1"
                  hint="Escolha um cliente do cadastro, crie na hora ou digite só o nome."
                >
                  <ClientPicker
                    clientId={clientId}
                    clientName={clientName}
                    onChange={({ clientId: cid, clientName: name, client }) => {
                      setClientId(cid)
                      setClientName(name)
                      if (client) {
                        setClientPrefix(client.prefix)
                        setClientCountry(client.country)
                      } else {
                        setClientCountry(null)
                      }
                    }}
                  />
                </Field>
              </div>
            </FormSection>

            <FormSection title="Itens">
              <div className="space-y-2.5">
                {rows.map((row, index) => (
                  <div key={row.rentalItemId} className="rounded-xl border border-neutral-200/70 bg-neutral-50/60 p-3">
                    <div className="flex flex-wrap items-start gap-3">
                      <Field label="Item" className="min-w-48 flex-1">
                        <Input value={row.title} onChange={(e) => updateRow(index, { title: e.target.value })} />
                      </Field>
                      <Field label="Qtd." className="w-20 shrink-0">
                        <Input
                          type="number"
                          min={1}
                          max={1000}
                          step={1}
                          value={row.quantity}
                          onChange={(e) => updateRow(index, { quantity: e.target.value })}
                        />
                      </Field>
                      <Field
                        label="Valor mensal (unid.)"
                        className="w-40 shrink-0"
                        hint={
                          catalogById.get(row.rentalItemId) && Number(row.unitPrice) !== Number(catalogById.get(row.rentalItemId)!.priceBRL)
                            ? `Tabela: R$ ${formatAmount(catalogById.get(row.rentalItemId)!.priceBRL)}`
                            : undefined
                        }
                      >
                        <DecimalInput
                          value={row.unitPrice}
                          onValueChange={(v) => updateRow(index, { unitPrice: v })}
                          decimals={2}
                          thousands
                          className="text-right"
                        />
                      </Field>
                      <button
                        type="button"
                        aria-label="Remover item"
                        title="Remover item"
                        onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                        className="mt-7 rounded p-1.5 text-neutral-500 hover:bg-brand-50 hover:text-brand-600"
                      >
                        <IconTrash className="h-4 w-4" />
                      </button>
                    </div>
                    <Field label="Incluso" className="mt-3">
                      <Textarea rows={2} value={row.includes} onChange={(e) => updateRow(index, { includes: e.target.value })} />
                    </Field>
                    <p className="tabular mt-2 text-right text-[13px] text-neutral-600">
                      Total do item: <strong className="text-ink-900">R$ {formatAmount(lineTotals[index])}</strong>
                    </p>
                  </div>
                ))}

                {available.length > 0 && (
                  <Select
                    aria-label="Adicionar item"
                    value=""
                    onChange={(e) => {
                      const item = catalogById.get(e.target.value)
                      if (item) setRows((prev) => [...prev, rowFor(item, language)])
                    }}
                  >
                    <option value="">+ Adicionar item da tabela de aluguel…</option>
                    {available.map((c) => (
                      <option key={c.id} value={c.id}>
                        {defaultsFor(c, language).title} — R$ {formatAmount(c.priceBRL)}
                        {c.perUnit ? ' cada' : ''} / mês
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            </FormSection>
          </Card>

          <Card className="flex flex-col gap-5 p-5">
            <FormSection title="Documento">
              <Field label="Idioma">
                <Select value={language} onChange={(e) => changeLanguage(e.target.value as Lang)}>
                  <option value="PT">Português</option>
                  <option value="EN">English</option>
                </Select>
              </Field>
              <p className="mt-2 text-[12px] text-neutral-600">Valores em reais (R$).</p>
            </FormSection>

            <FormSection title="Recorrência">
              <div className="flex gap-3">
                <Field label="Período" className="flex-1">
                  <Select value={periodUnit} onChange={(e) => setPeriodUnit(e.target.value as RentalPeriodUnit)}>
                    {RENTAL_PERIOD_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {UNIT_LABEL[u]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Quantidade" className="w-24 shrink-0">
                  <Input type="number" min={1} max={120} step={1} value={periods} onChange={(e) => setPeriods(e.target.value)} />
                </Field>
              </div>
              {periodsValid && (
                <p className="mt-2 text-[12px] text-neutral-600">Prazo: {rentalPeriodLabel(periodUnit, periodsNumber, 'PT')}</p>
              )}
            </FormSection>

            <FormSection title="Valores">
              <p className="tabular flex items-baseline justify-between text-[13px] text-neutral-600">
                Total
                <strong className="text-lg text-ink-900">R$ {formatAmount(total)}</strong>
              </p>
              <Field label="Comentários" className="mt-4" hint="Opcional — sai no rodapé do documento.">
                <Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </FormSection>

            <div className="mt-auto flex flex-col gap-2 border-t border-black/[0.06] pt-5">
              <Button type="submit" variant="primary" size="lg" disabled={save.isPending}>
                {save.isPending ? (isEditing ? 'Salvando…' : 'Gerando…') : isEditing ? 'Salvar orçamento' : 'Gerar orçamento'}
              </Button>
              <Button type="button" onClick={() => navigate('/orcamentos?tipo=aluguel')}>
                Cancelar
              </Button>
            </div>
          </Card>
        </div>
      </form>
    </Page>
  )
}
