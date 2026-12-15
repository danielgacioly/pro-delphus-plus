import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RENTAL_PERIOD_UNITS,
  clientPrefixLabel,
  defaultRentalNotes,
  formatAmount,
  rentalLineTotal,
  rentalMonths,
  rentalPeriodLabel,
  rentalTotal,
  type ClientPrefix,
  type ProductDTO,
  type RentalPeriodUnit,
  type RentalQuoteDTO,
} from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../lib/api'
import { useToast } from '../context/ToastContext'
import { ClientPicker } from '../components/ClientPicker'
import { Alert, Button, Card, Combobox, DecimalInput, Field, FormSection, Input, Page, Select, Textarea } from '../components/ui'
import { IconTrash } from '../components/icons'

type Lang = 'PT' | 'EN'

interface DraftRow {
  productId: string
  sku: string
  title: string
  /** Só vêm preenchidos em orçamento já salvo (o texto gravado vale); em item novo a API usa o do catálogo. */
  description?: string | null
  components?: string | null
  /** Preço de venda em reais, só referência (somente leitura). */
  salePrice: string | null
  quantity: string
  /** Valor mensal por unidade — digitado, sem valor padrão. Texto com ponto decimal (ver DecimalInput). */
  unitPrice: string
}

const UNIT_LABEL: Record<RentalPeriodUnit, string> = {
  MONTH: 'Mês',
  QUARTER: 'Trimestre',
  SEMESTER: 'Semestre',
  YEAR: 'Ano',
}

async function searchProducts(search: string) {
  const { data } = await api.get<{ products: ProductDTO[] }>('/products', { params: { search } })
  return data.products
}

function rowFor(product: ProductDTO): DraftRow {
  return {
    productId: product.id,
    sku: product.sku,
    title: product.name,
    salePrice: product.priceBRL,
    quantity: '1',
    unitPrice: '',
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
  const [notesEdited, setNotesEdited] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const { data: suggestions } = useQuery({
    queryKey: ['rental-product-search', query],
    queryFn: () => searchProducts(query),
    enabled: query.trim().length > 0,
  })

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
      existing.items.map((i) => ({
        productId: i.productId,
        sku: i.sku,
        title: i.title,
        description: i.description,
        components: i.components,
        salePrice: i.salePrice,
        quantity: String(i.quantity),
        unitPrice: i.unitPrice,
      })),
    )
    // Observação igual à automática de hoje continua acompanhando as mudanças;
    // texto que a pessoa mexeu fica como está.
    const autoNow = defaultRentalNotes(
      existing.language,
      existing.periodUnit,
      existing.periods,
      existing.items.map((i) => Number(i.lineTotal)),
    )
    setNotesEdited((existing.notes ?? '') !== autoNow)
  }, [existing, loadedId])

  const periodsNumber = Number(periods)
  const periodsValid = Number.isInteger(periodsNumber) && periodsNumber > 0
  const months = periodsValid ? rentalMonths(periodUnit, periodsNumber) : 0

  const lineTotals = rows.map((r) =>
    rentalLineTotal(Number.isInteger(Number(r.quantity)) ? Number(r.quantity) : 0, Number(r.unitPrice) || 0, months),
  )
  const total = rentalTotal(lineTotals)
  const allPriced = rows.length > 0 && rows.every((r) => Number(r.unitPrice) > 0)
  const autoNotes =
    periodsValid && allPriced ? defaultRentalNotes(language, periodUnit, periodsNumber, lineTotals) : ''
  const shownNotes = notesEdited ? notes : autoNotes

  function updateRow(index: number, patch: Partial<DraftRow>) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        language,
        clientPrefix,
        clientName,
        clientId: clientId ?? undefined,
        notes: shownNotes.trim(),
        periodUnit,
        periods: periodsNumber,
        items: rows.map((r) => ({
          productId: r.productId,
          quantity: Number(r.quantity),
          unitPrice: Number(r.unitPrice),
          title: r.title.trim() || undefined,
          description: r.description ?? undefined,
          components: r.components ?? undefined,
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
      return setError('Digite o valor mensal do aluguel de cada item (não existe valor padrão).')
    }
    save.mutate()
  }

  if (isEditing && !existing) {
    return (
      <Page back={{ to: '/orcamentos?tipo=aluguel', label: 'Orçamentos' }} title="Editar orçamento de aluguel" width="narrow">
        <p className="text-[13px] text-neutral-600">Carregando orçamento…</p>
      </Page>
    )
  }


  return (
    <Page
      back={{ to: '/orcamentos?tipo=aluguel', label: 'Orçamentos' }}
      title={isEditing ? `Editar orçamento ${existing?.quoteNumber ?? ''}` : 'Novo orçamento de aluguel'}
      description="Escolha os simuladores e digite o valor do aluguel por mês, em reais. O total é quantidade × valor mensal × meses do prazo."
    >
      <form onSubmit={submit}>
        {error && (
          <div className="mb-4">
            <Alert tone="error">{error}</Alert>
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
                  <div key={`${row.productId}-${index}`} className="rounded-xl border border-neutral-200/70 bg-neutral-50/60 p-3">
                    <div className="flex flex-wrap items-start gap-3">
                      <Field label="Produto" hint={row.sku} className="min-w-48 flex-1">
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
                      <Field label="Preço de venda" className="w-36 shrink-0" hint="Só referência">
                        <Input
                          readOnly
                          tabIndex={-1}
                          value={row.salePrice === null ? '—' : `R$ ${formatAmount(row.salePrice)}`}
                          className="bg-neutral-100 text-right text-neutral-600"
                        />
                      </Field>
                      <Field label="Aluguel por mês (unid.)" className="w-44 shrink-0">
                        <DecimalInput
                          value={row.unitPrice}
                          onValueChange={(v) => updateRow(index, { unitPrice: v })}
                          decimals={2}
                          thousands
                          placeholder="R$ 0,00"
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
                    <p className="tabular mt-2 text-right text-[13px] text-neutral-600">
                      Total do item no prazo: <strong className="text-ink-900">R$ {formatAmount(lineTotals[index])}</strong>
                    </p>
                  </div>
                ))}

                <Field label="Adicionar simulador ou equipamento" hint="Qualquer produto do catálogo pode ser alugado. O valor do aluguel é digitado aqui, na hora.">
                  <Combobox
                    options={(suggestions ?? []).map((product) => ({
                      value: product.id,
                      label: product.name,
                      description: product.sku,
                    }))}
                    inputValue={query}
                    onInputValueChange={setQuery}
                    onSelect={(productId) => {
                      const product = suggestions?.find((candidate) => candidate.id === productId)
                      if (product) setRows((prev) => [...prev, rowFor(product)])
                      setQuery('')
                    }}
                    placeholder="Buscar por nome ou SKU"
                    emptyMessage={query.trim() ? 'Nenhum produto encontrado.' : 'Comece a digitar para buscar.'}
                    filterOptions={false}
                  />
                </Field>
              </div>
            </FormSection>
          </Card>

          <Card className="flex flex-col gap-5 p-5">
            <FormSection title="Documento">
              <Field label="Idioma">
                <Select value={language} onChange={(e) => setLanguage(e.target.value as Lang)}>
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
              <Field
                label="Observações"
                className="mt-4"
                hint="Já vem com prazo, custo mensal e total — edite à vontade para customizar só neste orçamento."
              >
                <Textarea
                  rows={7}
                  value={shownNotes}
                  onChange={(e) => {
                    setNotes(e.target.value)
                    setNotesEdited(true)
                  }}
                />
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
