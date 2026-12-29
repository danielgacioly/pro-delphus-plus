import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  catalogPriceFor,
  clientPrefixLabel,
  defaultQuoteNotes,
  firstName,
  formatAmount,
  formatOrderNumber,
  hasSpecialPrice,
  isKarlStorzClient,
  MARKETING_REPRESENTATIVE_LABEL,
  oldPriceFor,
  oldPricePromoAllowed,
  oldPricePromoHolds,
  priceTierCurrencies,
  priceTierLabel,
  resolvePriceTier,
  type CatalogPrices,
  type ClientPrefix,
  type Currency,
  type ExportScope,
  type OldPrices,
  type PriceTier,
  type ProductDTO,
  type ProductKind,
  type QuoteDTO,
  type QuoteLanguage,
} from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../lib/api'
import { clearDraft, loadDraft, RESUME_DRAFT_PARAM, saveDraft } from '../lib/formDraft'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import {
  Alert,
  Badge,
  Button,
  Card,
  Combobox,
  DecimalInput,
  Field,
  FormSection,
  Input,
  Page,
  Select,
  Textarea,
} from '../components/ui'
import { repricedUnit, unitPriceToSend } from '../lib/quotePrices'
import { usePersonalPrices } from '../hooks/usePersonalPrices'
import { ClientPicker } from '../components/ClientPicker'
import { Modal } from '../components/Modal'
import { IconInfo, IconPlus } from '../components/icons'

const currencySymbol: Record<Currency, string> = { BRL: 'R$', USD: '$', EUR: '€' }

// O preço que de fato entra no orçamento continua sendo calculado no
// servidor; aqui é só a consulta do popup de catálogo. A regra de qual coluna
// vale é a mesma dos dois lados — ver pricing.ts no pacote compartilhado.
function tablePrice(
  catalogPrices: CatalogPrices | null,
  personalPrice: string | undefined,
  currency: Currency,
  priceTier: PriceTier,
): number | null {
  if (!catalogPrices) return null
  const raw = catalogPriceFor({ ...catalogPrices, priceUSDPersonal: personalPrice }, currency, priceTier)
  return raw === null || raw === undefined ? null : Number(raw)
}

interface DraftItem {
  productId: string
  query: string
  quantity: number
  // Nome impresso no documento. Já entra preenchido com o nome do catálogo,
  // editável — só vira override de verdade (`titleOverride`, sobrevive a
  // renomeações do produto) quando `titleEdited` fica true.
  title: string
  titleEdited: boolean
  catalogName: string
  description: string
  // Descrição do catálogo no idioma do orçamento e em português, guardadas
  // ao selecionar o produto — servem só para re-preencher `description`
  // quando o idioma muda e o usuário ainda não editou o texto à mão.
  catalogDescription: string
  catalogDescriptionPt: string
  descriptionEdited: boolean
  unitPrice: string
  /** Editando: o preço como está gravado, para voltar a ele. */
  savedUnitPrice?: string
  // Preço de tabela do produto selecionado (todas as colunas) — null quando não
  // dá pra saber (editando um orçamento existente, sem re-buscar o produto).
  // Só com isso preenchido é que o preço acompanha troca de moeda/tabela
  // sozinho, igual antes acontecia com o campo vazio.
  catalogPrices: CatalogPrices | null
  priceEdited: boolean
  // Promoção com preço antigo: o riscado do documento passa a ser o preço
  // antigo do produto na moeda do orçamento, e o cobrado segue o de tabela
  // (ou o digitado). `oldPrices` vem do produto — null até ser buscado
  // (editando um orçamento existente, chega logo depois do carregamento).
  oldPrices: OldPrices | null
  oldPricePromo: boolean
  // Componentes (só modelo completo): já entram com os cadastrados no produto,
  // editáveis; mesma lógica de `description` para idioma e para o que vai ao
  // servidor (só manda o que foi editado).
  productKind: ProductKind | null
  components: string
  componentsEdited: boolean
  catalogComponents: string
  catalogComponentsPt: string
}

function catalogPricesOf(product: ProductDTO): CatalogPrices {
  return {
    priceBRL: product.priceBRL,
    priceUSD: product.priceUSD,
    priceUSDDistributor: product.priceUSDDistributor,
    priceBRLDistributor: product.priceBRLDistributor,
    priceUSDMarketing: product.priceUSDMarketing,
    priceEUR: product.priceEUR,
    priceEURKarlStorz: product.priceEURKarlStorz,
  }
}

function catalogDescriptionFor(item: DraftItem, language: QuoteLanguage) {
  return language === 'PT' ? item.catalogDescriptionPt || item.catalogDescription : item.catalogDescription
}

function catalogComponentsFor(item: Pick<DraftItem, 'catalogComponents' | 'catalogComponentsPt'>, language: QuoteLanguage) {
  return language === 'PT' ? item.catalogComponentsPt || item.catalogComponents : item.catalogComponents
}

function oldPricesOf(product: ProductDTO): OldPrices {
  return { oldPriceUSD: product.oldPriceUSD, oldPriceEUR: product.oldPriceEUR, oldPriceBRL: product.oldPriceBRL }
}

async function searchProducts(search: string) {
  const { data } = await api.get<{ products: ProductDTO[] }>('/products', { params: { search } })
  return data.products
}

async function fetchQuote(id: string) {
  const { data } = await api.get<{ quote: QuoteDTO }>(`/quotes/${id}`)
  return data.quote
}

async function fetchProduct(id: string) {
  const { data } = await api.get<{ product: ProductDTO }>(`/products/${id}`)
  return data.product
}

const emptyItem: DraftItem = {
  productId: '',
  query: '',
  quantity: 1,
  title: '',
  titleEdited: false,
  catalogName: '',
  description: '',
  catalogDescription: '',
  catalogDescriptionPt: '',
  descriptionEdited: false,
  unitPrice: '',
  catalogPrices: null,
  priceEdited: false,
  oldPrices: null,
  oldPricePromo: false,
  productKind: null,
  components: '',
  componentsEdited: false,
  catalogComponents: '',
  catalogComponentsPt: '',
}

/** O que fica guardado no rascunho de um orçamento novo (ver lib/formDraft). */
interface QuoteDraft {
  exportScope: ExportScope
  language: QuoteLanguage
  currency: Currency
  priceTier: PriceTier
  clientPrefix: ClientPrefix
  clientName: string
  clientId: string | null
  clientCountry: string | null
  notes: string
  notesEdited: boolean
  items: DraftItem[]
  freight: string
  discount: string
}

/**
 * Fica no lugar da dica do "Preço customizado": o checkbox da promoção com
 * preço antigo e, com ela ligada, o valor que sai riscado no documento. Tudo
 * interno — o documento só vê o riscado e o preço especial, como em qualquer
 * negociação.
 */
function promoState(item: DraftItem, currency: Currency) {
  const oldPrice = item.oldPrices ? oldPriceFor(item.oldPrices, currency) : null
  const tooHigh = oldPrice !== null && item.unitPrice !== '' && !oldPricePromoHolds(oldPrice, Number(item.unitPrice))
  return { oldPrice, tooHigh, active: item.oldPricePromo && !tooHigh }
}

function PromoHint({
  item,
  currency,
  priceTier,
  onToggle,
}: {
  item: DraftItem
  currency: Currency
  priceTier: PriceTier
  onToggle: (on: boolean) => void
}) {
  const tierAllowed = oldPricePromoAllowed(priceTier)
  const { oldPrice, tooHigh, active } = promoState(item, currency)
  const available = tierAllowed && !!item.productId && oldPrice !== null && !tooHigh
  const struck = item.unitPrice !== '' && hasSpecialPrice({ listPrice: oldPrice, unitPrice: Number(item.unitPrice) })
  const unavailableReason = !tierAllowed
    ? 'Promoção só na tabela final'
    : !item.productId
    ? 'Escolha um produto primeiro'
    : tooHigh
      ? 'O preço é maior que o antigo'
      : item.oldPrices
        ? `Este produto não tem preço antigo em ${currency}`
        : 'Carregando preço antigo…'
  return (
    <span className="block">
      <label
        title={available ? undefined : unavailableReason}
        className={`inline-flex items-center gap-1.5 ${available ? 'cursor-pointer text-neutral-700' : 'cursor-not-allowed text-neutral-400'}`}
      >
        <input
          type="checkbox"
          checked={active}
          disabled={!available && !active}
          onChange={(e) => onToggle(e.target.checked)}
          className="h-3.5 w-3.5 accent-brand-600"
        />
        Promoção preço antigo
      </label>
      <span className="mt-1 block">
        {tierAllowed && tooHigh ? (
          'Preço maior que o antigo: promoção desativada'
        ) : active && oldPrice !== null ? (
          <>
            {/* Mesma regra do documento (hasSpecialPrice): só sai riscado
                quando o antigo é maior que o cobrado. */}
            {struck ? 'Riscado no documento: ' : 'Antigo não é maior que o cobrado, sai sem riscado: '}
            <span
              className={`tabular whitespace-nowrap font-medium text-brand-800 ${struck ? 'line-through decoration-brand-800/50' : ''}`}
            >
              {currencySymbol[currency]} {formatAmount(oldPrice)}
            </span>
          </>
        ) : (
          'Já vem com o preço de tabela — edite à vontade para sobrescrever só neste item'
        )}
      </span>
    </span>
  )
}

export function NewQuote() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { id: editId } = useParams<{ id: string }>()
  const isEditing = !!editId
  const [searchParams] = useSearchParams()
  const preselectId = searchParams.get('clientId')
  // Duplicar parte de um orçamento existente, como editar, mas salva como novo.
  const duplicateFrom = searchParams.get('duplicateFrom')
  const sourceQuoteId = editId ?? duplicateFrom
  const { user } = useAuth()
  const { prices: personalPrices, hasTable: hasPersonalTable } = usePersonalPrices()
  // Só volta do rascunho quando a pessoa pediu (botão "Continuar" do aviso de
  // rascunho, ver DraftReminder). "Novo orçamento" começa em branco, e o
  // primeiro salvamento abaixo já descarta o rascunho anterior.
  const [initialDraft] = useState(() =>
    !isEditing && searchParams.get(RESUME_DRAFT_PARAM) === '1' ? loadDraft<QuoteDraft>('quote', user?.id) : null,
  )
  // Número do orçamento de origem, para o aviso de "copiado de…".
  const [duplicatedFrom, setDuplicatedFrom] = useState<string | null>(null)

  // Nacional/Internacional é a escolha primária — decide moeda e idioma do
  // documento, e se o pedido gerado a partir daqui vai ter câmbio, packing
  // list e documento de exportação (ver orders.routes.ts). Antes disso era o
  // idioma que implicitamente decidia tudo isso; agora é explícito.
  const [exportScope, setExportScope] = useState<ExportScope>(initialDraft?.exportScope ?? 'INTERNATIONAL')
  const [language, setLanguage] = useState<QuoteLanguage>(initialDraft?.language ?? 'EN')
  const [currency, setCurrency] = useState<Currency>(initialDraft?.currency ?? 'USD')
  const [priceTier, setPriceTier] = useState<PriceTier>(initialDraft?.priceTier ?? 'FINAL')
  const [clientPrefix, setClientPrefix] = useState<ClientPrefix>(initialDraft?.clientPrefix ?? 'NONE')
  const [clientName, setClientName] = useState(initialDraft?.clientName ?? '')
  const [clientId, setClientId] = useState<string | null>(initialDraft?.clientId ?? null)
  // País do cliente vinculado — decide Sr./Sra. vs Mr./Ms. (ver clientPrefixLabel).
  // Sem cliente vinculado (nome digitado à mão) fica null, sem sinal de nacionalidade.
  const [clientCountry, setClientCountry] = useState<string | null>(initialDraft?.clientCountry ?? null)
  // Já entra com o texto padrão (mesma regra do backend, ver defaultQuoteNotes)
  // para o idioma/moeda/tipo iniciais — editável. `notesEdited` trava esse
  // acompanhamento assim que a pessoa mexe no texto, ou ao carregar edição.
  const [notes, setNotes] = useState(() => initialDraft?.notes ?? defaultQuoteNotes('EN', 'USD', 'INTERNATIONAL'))
  const [notesEdited, setNotesEdited] = useState(initialDraft?.notesEdited ?? false)
  const [items, setItems] = useState<DraftItem[]>(() => initialDraft?.items ?? [{ ...emptyItem }])
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [freight, setFreight] = useState(initialDraft?.freight ?? '')
  const [discount, setDiscount] = useState(initialDraft?.discount ?? '0')
  const [error, setError] = useState<string | null>(null)
  // Números dos pedidos concluídos vinculados a este orçamento, quando o
  // backend recusa o PATCH por causa deles — abre o modal de confirmação em
  // vez do erro genérico. `null` = modal fechado.
  const [completedOrderWarning, setCompletedOrderWarning] = useState<number[] | null>(null)
  const confirmCompletedOrders = useRef(false)
  const prefilled = useRef(false)
  const toast = useToast()

  const { data: existingQuote, isLoading: loadingQuote } = useQuery({
    queryKey: ['quote', sourceQuoteId],
    queryFn: () => fetchQuote(sourceQuoteId as string),
    enabled: !!sourceQuoteId,
  })

  // Preenche o form a partir do orçamento existente uma única vez, quando
  // editando ou duplicando — depois disso o estado é só do usuário, sem
  // re-sincronizar. A cópia leva tudo, inclusive preços e textos customizados.
  useEffect(() => {
    if (!existingQuote || prefilled.current) return
    prefilled.current = true
    if (!isEditing) setDuplicatedFrom(existingQuote.quoteNumber)
    setExportScope(existingQuote.exportScope)
    setLanguage(existingQuote.language)
    setCurrency(existingQuote.currency)
    setPriceTier(existingQuote.priceTier)
    setClientPrefix(existingQuote.clientPrefix)
    setClientName(existingQuote.clientName)
    setClientId(existingQuote.clientId)
    setClientCountry(existingQuote.clientCountry)
    // Orçamento existente: o texto salvo já é o que vale, não re-preenche
    // sozinho se idioma/moeda/tipo mudarem durante a edição.
    setNotes(existingQuote.notes ?? '')
    setNotesEdited(true)
    setFreight(existingQuote.freight ?? '')
    setDiscount(existingQuote.discount)
    setItems(
      existingQuote.items.map((item) => {
        const listPrice = item.listPrice !== null ? Number(item.listPrice) : null
        const unitPrice = Number(item.unitPrice)
        // Só marca como "customizado" quando difere do preço de tabela (ou
        // não existe preço de tabela) — senão o preço mostrado continua
        // acompanhando a tabela normalmente (não temos as 4 colunas de preço
        // do produto aqui pra fazer isso ao vivo, então só quando editar).
        const isCustomPrice = listPrice === null || unitPrice !== listPrice
        return {
          productId: item.productId,
          query: `${item.productName} (${item.sku})`,
          quantity: item.quantity,
          title: item.titleOverride ?? item.catalogName,
          titleEdited: item.titleOverride !== null,
          catalogName: item.catalogName,
          description: item.description,
          // Orçamento existente: a descrição salva já é a que vale, não
          // re-preenche sozinha se o idioma mudar durante a edição.
          catalogDescription: '',
          catalogDescriptionPt: '',
          descriptionEdited: true,
          unitPrice: String(unitPrice),
          savedUnitPrice: isEditing ? String(unitPrice) : undefined,
          catalogPrices: null,
          priceEdited: isCustomPrice,
          oldPrices: null,
          oldPricePromo: item.oldPricePromo,
          productKind: item.productKind,
          components: item.components ?? '',
          componentsEdited: true,
          catalogComponents: '',
          catalogComponentsPt: '',
        }
      }),
    )
  }, [existingQuote, isEditing])

  // Os preços de catálogo e os antigos não vêm no orçamento, só no produto. Sem
  // os antigos o checkbox de promoção não sabe se está disponível nem qual o
  // riscado. Numa cópia, o item não digitado passa a mostrar o catálogo de
  // hoje, que é o que o servidor vai gravar; numa edição o preço salvo fica.
  useEffect(() => {
    if (!existingQuote) return
    let cancelled = false
    const ids = [...new Set(existingQuote.items.map((i) => i.productId))]
    Promise.all(
      ids.map((id) => queryClient.fetchQuery({ queryKey: ['product-detail', id], queryFn: () => fetchProduct(id) }).catch(() => null)),
    ).then((products) => {
      if (cancelled) return
      const byId = new Map(products.filter((p): p is ProductDTO => p !== null).map((p) => [p.id, p]))
      setItems((prev) =>
        prev.map((item) => {
          const product = byId.get(item.productId)
          if (!product || item.oldPrices) return item
          const catalogPrices = catalogPricesOf(product)
          const current = tablePrice(catalogPrices, personalPrices[product.id], existingQuote.currency, existingQuote.priceTier)
          const unitPrice =
            isEditing || item.priceEdited ? item.unitPrice : current === null ? '' : String(current)
          return { ...item, oldPrices: oldPricesOf(product), catalogPrices, unitPrice }
        }),
      )
    })
    return () => {
      cancelled = true
    }
  }, [existingQuote, isEditing, queryClient, personalPrices])

  const activeQuery = activeIndex !== null ? items[activeIndex].query.trim() : ''
  const { data: suggestions } = useQuery({
    queryKey: ['product-search', activeQuery],
    queryFn: () => searchProducts(activeQuery),
    enabled: activeIndex !== null && activeQuery.length > 0,
  })

  // Preço efetivo por moeda/tabela é sempre o que vale no orçamento — fora da
  // final, cada tabela só existe numa moeda (mesma regra do backend).
  const effectivePriceTier = resolvePriceTier(currency, priceTier)

  function selectPriceTier(tier: PriceTier) {
    setPriceTier(tier)
    const currencies = priceTierCurrencies(tier)
    if (currencies && !currencies.includes(currency)) setCurrency(currencies[0])
  }

  const [infoIndex, setInfoIndex] = useState<number | null>(null)
  const infoProductId = infoIndex !== null ? items[infoIndex].productId : ''
  const { data: infoProduct, isLoading: infoLoading } = useQuery({
    queryKey: ['product-detail', infoProductId],
    queryFn: () => fetchProduct(infoProductId),
    enabled: infoIndex !== null && !!infoProductId,
  })
  const infoCatalogPrice = infoProduct
    ? tablePrice(infoProduct, personalPrices[infoProduct.id], currency, effectivePriceTier)
    : null
  // Catálogo tem descrição em PT pra maioria dos produtos — orçamento em
  // português deve oferecer essa versão, não a em inglês (mesma regra do
  // backend em resolveQuoteData).
  const infoDescription = infoProduct ? (language === 'PT' ? infoProduct.descriptionPt || infoProduct.description : infoProduct.description) : null

  const createQuote = useMutation({
    mutationFn: async () => {
      const payload = {
        exportScope,
        language,
        currency,
        priceTier: effectivePriceTier,
        clientPrefix,
        clientName,
        clientId: clientId ?? undefined,
        // Só manda como override o que a pessoa de fato editou — o que ficou
        // só com o padrão pré-preenchido continua "automático", resolvido de
        // novo no servidor (segue produto/idioma/moeda até alguém mexer).
        notes: notesEdited ? notes || undefined : undefined,
        items: items
          .filter((i) => i.productId.trim())
          .map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            title: i.titleEdited ? i.title.trim() || undefined : undefined,
            description: i.descriptionEdited ? i.description || undefined : undefined,
            unitPrice: unitPriceToSend(i, isEditing),
            components: i.productKind === 'COMPLETE_MODEL' && i.componentsEdited ? i.components.trim() : undefined,
            oldPricePromo: i.oldPricePromo || undefined,
          })),
        freight: freight === '' ? undefined : Number(freight),
        discount: Number(discount),
        confirmCompletedOrders: confirmCompletedOrders.current || undefined,
      }
      const { data } = isEditing
        ? await api.patch<{ quote: QuoteDTO }>(`/quotes/${editId}`, payload)
        : await api.post<{ quote: QuoteDTO }>('/quotes', payload)
      return data.quote
    },
    onSuccess: () => {
      confirmCompletedOrders.current = false
      queryClient.invalidateQueries({ queryKey: ['quotes'] })
      if (!isEditing) clearDraft('quote', user?.id)
      if (isEditing) queryClient.invalidateQueries({ queryKey: ['quote', editId] })
      // Editar o orçamento pode deixar os documentos de um pedido já criado
      // a partir dele desatualizados (ver `documentsStale`) — sem isto, um
      // Pedido já aberto em outra aba/navegação só saberia disso na próxima
      // vez que o cache decidisse revalidar sozinho (troca de aba, etc.),
      // não imediatamente.
      queryClient.invalidateQueries({ queryKey: ['order'] })
      toast.success(isEditing ? 'Orçamento atualizado.' : 'Orçamento gerado.')
      navigate('/orcamentos')
    },
    onError: (err: unknown) => {
      const completedOrderNumbers = (err as { response?: { data?: { completedOrderNumbers?: number[] } } })?.response
        ?.data?.completedOrderNumbers
      if (completedOrderNumbers) {
        setCompletedOrderWarning(completedOrderNumbers)
        return
      }
      setError(getErrorMessage(err, isEditing ? 'Não foi possível salvar o orçamento.' : 'Não foi possível gerar o orçamento.'))
    },
  })

  function updateItem(index: number, patch: Partial<DraftItem>) {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  function selectProduct(index: number, product: ProductDTO) {
    // Trocar de produto limpa nome, descrição e preço customizados: manter o
    // do produto anterior no item novo é justamente o tipo de documento
    // errado que a edição deveria evitar. Todos os três já entram com o
    // padrão do catálogo preenchido, editável.
    const catalogDescription = product.description ?? ''
    const catalogDescriptionPt = product.descriptionPt || product.description || ''
    const catalogPrices = catalogPricesOf(product)
    const catalogPrice = tablePrice(catalogPrices, personalPrices[product.id], currency, effectivePriceTier)
    const catalogComponents = product.components ?? ''
    const catalogComponentsPt = product.componentsPt || product.components || ''
    updateItem(index, {
      productId: product.id,
      query: `${product.name} (${product.sku})`,
      catalogName: product.name,
      title: product.name,
      titleEdited: false,
      catalogDescription,
      catalogDescriptionPt,
      // Já entra preenchida com a descrição padrão do catálogo, no idioma do
      // orçamento — editável, não um placeholder. Só quando o usuário mexe
      // nela é que vira de fato uma descrição customizada.
      description: catalogDescriptionFor({ ...emptyItem, catalogDescription, catalogDescriptionPt }, language),
      descriptionEdited: false,
      catalogPrices,
      unitPrice: catalogPrice === null ? '' : String(catalogPrice),
      savedUnitPrice: undefined,
      priceEdited: false,
      oldPrices: oldPricesOf(product),
      oldPricePromo: false,
      productKind: product.kind,
      catalogComponents,
      catalogComponentsPt,
      components: catalogComponentsFor({ catalogComponents, catalogComponentsPt }, language),
      componentsEdited: false,
    })
    setActiveIndex(null)
    setInfoIndex(null)
  }

  // Reflete a troca de idioma nas descrições ainda não editadas à mão — sem
  // isso, escolher o produto em EN e depois mudar pra PT deixaria a
  // descrição errada parada no campo.
  useEffect(() => {
    setItems((prev) =>
      prev.map((item) =>
        item.productId && !item.descriptionEdited
          ? { ...item, description: catalogDescriptionFor(item, language) }
          : item,
      ),
    )
  }, [language])

  useEffect(() => {
    setItems((prev) =>
      prev.map((item) =>
        item.productId && !item.componentsEdited
          ? { ...item, components: catalogComponentsFor(item, language) }
          : item,
      ),
    )
  }, [language])

  // Mesma ideia para o preço: troca de moeda/tabela reflete nos itens ainda
  // não customizados manualmente — só quando temos os 4 preços do catálogo
  // guardados (produto escolhido nesta sessão; editando um orçamento
  // existente sem mexer no preço, o campo fica como veio, sem tentar adivinhar).
  useEffect(() => {
    setItems((prev) =>
      prev.map((item) => {
        if (!item.productId || item.priceEdited || !item.catalogPrices) return item
        const catalog = tablePrice(item.catalogPrices, personalPrices[item.productId], currency, effectivePriceTier)
        const inSavedTable = existingQuote?.currency === currency && existingQuote.priceTier === effectivePriceTier
        return { ...item, unitPrice: repricedUnit({ saved: item.savedUnitPrice, inSavedTable, catalog }) }
      }),
    )
  }, [currency, effectivePriceTier, existingQuote, personalPrices])

  // Moeda nova sem preço antigo para o produto, ou troca para a tabela de
  // distribuidor: a promoção cai sozinha, em vez de o servidor recusar o
  // orçamento inteiro na hora de gerar.
  useEffect(() => {
    setItems((prev) =>
      prev.map((item) =>
        item.oldPricePromo &&
        (!oldPricePromoAllowed(effectivePriceTier) || (item.oldPrices && oldPriceFor(item.oldPrices, currency) === null))
          ? { ...item, oldPricePromo: false }
          : item,
      ),
    )
  }, [currency, effectivePriceTier])

  // Mesma ideia para os Comentários: acompanha idioma/moeda/tipo enquanto a
  // pessoa não editar o texto à mão.
  //
  // Editando ou duplicando, nunca: o texto salvo é o que vale. Com o
  // orçamento já em cache, este efeito rodava no mesmo ciclo do
  // pré-preenchimento, ainda com o idioma inicial (EN) e notesEdited=false,
  // e sobrescrevia os comentários em português com o padrão em inglês — que
  // ia junto ao salvar.
  useEffect(() => {
    if (notesEdited || sourceQuoteId) return
    setNotes(defaultQuoteNotes(language, currency, exportScope))
  }, [language, currency, exportScope, notesEdited, sourceQuoteId])

  // Guarda o orçamento novo em andamento a cada mudança. Duplicando, só depois
  // que a cópia carregou — antes disso o form ainda está com o padrão. Form
  // ainda em branco não é rascunho: apaga o que houver.
  useEffect(() => {
    if (isEditing || (duplicateFrom && !prefilled.current)) return
    const filledItems = items.filter((i) => i.productId).length
    if (!clientName.trim() && filledItems === 0) {
      clearDraft('quote', user?.id)
      return
    }
    const label = `${clientName.trim() || 'Sem cliente'} · ${filledItems} ${filledItems === 1 ? 'item' : 'itens'}`
    saveDraft<QuoteDraft>('quote', user?.id, {
      exportScope,
      language,
      currency,
      priceTier,
      clientPrefix,
      clientName,
      clientId,
      clientCountry,
      notes,
      notesEdited,
      items,
      freight,
      discount,
    }, label)
  }, [isEditing, duplicateFrom, user?.id, exportScope, language, currency, priceTier, clientPrefix, clientName, clientId, clientCountry, notes, notesEdited, items, freight, discount])

  // `loadingQuote` vira false assim que a resposta chega, mas só nesse mesmo
  // render — o efeito que aplica os dados no formulário (exportScope, idioma,
  // moeda, comentários, itens…) ainda não rodou. Sem esperar `prefilled`
  // também, a tela chegava a pintar o formulário com os valores padrão
  // (Internacional/EN/USD, comentário padrão em inglês) por um instante antes
  // de corrigir sozinha — visível especialmente editando orçamento nacional.
  if (sourceQuoteId && (loadingQuote || !prefilled.current)) {
    return (
      <Page back={{ to: '/orcamentos', label: 'Orçamentos' }} title={isEditing ? 'Editar orçamento' : 'Duplicar orçamento'} width="narrow">
        <p className="text-[13px] text-neutral-600">Carregando orçamento…</p>
      </Page>
    )
  }

  return (
    <Page
      back={{ to: '/orcamentos', label: 'Orçamentos' }}
      title={isEditing ? `Editar orçamento ${existingQuote?.quoteNumber ?? ''}` : 'Novo orçamento'}
      description={
        isEditing
          ? 'Altera os dados do orçamento e regenera o PDF e o Excel automaticamente.'
          : 'Gere um orçamento automático em PDF ou Excel buscando produtos por nome ou SKU.'
      }
    >

      <form
        onSubmit={(e) => {
          e.preventDefault()
          createQuote.mutate()
        }}
      >
        {duplicatedFrom && (
          <div className="mb-4">
            <Alert tone="warning">
              Cópia do orçamento {duplicatedFrom} — itens, preços e textos vieram iguais. Revise antes de gerar.
            </Alert>
          </div>
        )}

        {error && (
          <div className="mb-4">
            <Alert tone="error">{error}</Alert>
          </div>
        )}

        {/* Grade de 2 colunas a partir de xl, com o cartão de cliente e itens
            ocupando as duas linhas da esquerda: as linhas da direita (documento
            e valores) esticam até a altura dele, então as duas colunas
            terminam alinhadas — sem um vazio grande de um dos lados quando a
            lista de itens cresce. No celular a ordem é a do preenchimento:
            documento, cliente e itens, valores. */}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px] xl:grid-rows-[auto_1fr]">
          <Card className="p-5 xl:col-start-2 xl:row-start-1">
            <FormSection title="Documento">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 xl:grid-cols-2">
              <Field label="Tipo" hint={exportScope === 'NATIONAL' ? 'Português, valores em Reais' : undefined}>
                <Select
                  value={exportScope}
                  onChange={(e) => {
                    const value = e.target.value as ExportScope
                    setExportScope(value)
                    // Nacional é sempre BRL/português — sem essas duas
                    // escolhas soltas, o vendedor não consegue combinar
                    // "Nacional" com "Inglês" ou "Nacional" com "Dólar" por
                    // engano. Internacional volta pros valores mais comuns.
                    if (value === 'NATIONAL') {
                      setLanguage('PT')
                      setCurrency('BRL')
                    } else {
                      setLanguage('EN')
                      setCurrency('USD')
                    }
                  }}
                >
                  <option value="NATIONAL">Nacional</option>
                  <option value="INTERNATIONAL">Internacional</option>
                </Select>
              </Field>
              {exportScope === 'NATIONAL' && (
                <Field label="Tabela">
                  <Select value={effectivePriceTier} onChange={(e) => selectPriceTier(e.target.value as PriceTier)}>
                    <option value="FINAL">Final</option>
                    <option value="DISTRIBUTOR">Distribuidor (BRL)</option>
                  </Select>
                </Field>
              )}
              {exportScope === 'INTERNATIONAL' && (
                <>
                  <Field label="Idioma">
                    <Select value={language} onChange={(e) => setLanguage(e.target.value as QuoteLanguage)}>
                      <option value="PT">Português</option>
                      <option value="EN">English</option>
                      <option value="ES">Español</option>
                    </Select>
                  </Field>
                  <Field label="Moeda">
                    <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                      <option value="USD">Dólar (USD)</option>
                      <option value="EUR">Euro (EUR)</option>
                    </Select>
                  </Field>
                  <Field label="Tabela">
                    <Select value={effectivePriceTier} onChange={(e) => selectPriceTier(e.target.value as PriceTier)}>
                      <option value="FINAL">Final</option>
                      <option value="DISTRIBUTOR">Distribuidor (USD)</option>
                      {(hasPersonalTable || priceTier === 'PERSONAL_DISTRIBUTOR') && (
                        <option value="PERSONAL_DISTRIBUTOR">Distribuidor {firstName(user?.name ?? '')} (USD)</option>
                      )}
                      <option value="MARKETING_REPRESENTATIVE">{MARKETING_REPRESENTATIVE_LABEL} (USD)</option>
                      <option value="KARL_STORZ">Karl Storz (EUR)</option>
                    </Select>
                  </Field>
                </>
              )}
            </div>
          </FormSection>
          </Card>

          <Card className="space-y-7 p-6 xl:col-start-1 xl:row-span-2 xl:row-start-1">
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
                  preselectId={preselectId}
                  onChange={({ clientId: id, clientName: name, client }) => {
                    setClientId(id)
                    setClientName(name)
                    // Um cliente do cadastro traz o próprio tratamento e país —
                    // Sr./Sra. vs Mr./Ms. segue a nacionalidade do cliente, não
                    // o idioma do orçamento. Digitação livre não mexe no que o
                    // usuário já escolheu no seletor.
                    if (client) {
                      setClientPrefix(client.prefix)
                      setClientCountry(client.country)
                      // A tabela da Karl Storz acompanha o cliente nos dois
                      // sentidos: outro cliente nunca herda os preços dela.
                      if (isKarlStorzClient(client)) {
                        if (exportScope === 'INTERNATIONAL') selectPriceTier('KARL_STORZ')
                      } else if (priceTier === 'KARL_STORZ') {
                        setPriceTier('FINAL')
                      }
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
              {items.map((item, index) => (
                <div key={index} className="rounded-xl border border-neutral-200/70 bg-neutral-50/60 p-3">
                  <div className="flex gap-2">
                    <Field label="Produto" hint="Busca por nome, SKU ou palavra da descrição" className="relative flex-1">
                      <Combobox
                        options={(suggestions ?? []).map((product) => ({
                          value: product.id,
                          label: product.name,
                          description: product.sku,
                        }))}
                        value={item.productId || undefined}
                        inputValue={item.query}
                        onInputValueChange={(query) => {
                          updateItem(index, { query, productId: '' })
                          setActiveIndex(index)
                        }}
                        onSelect={(productId) => {
                          const product = suggestions?.find((candidate) => candidate.id === productId)
                          if (product) selectProduct(index, product)
                        }}
                        placeholder="Buscar por nome ou SKU"
                        emptyMessage={item.query.trim() ? 'Nenhum produto encontrado.' : 'Comece a digitar para buscar.'}
                        filterOptions={false}
                      />
                    </Field>
                    <Field label="Qtd." className="w-20 shrink-0">
                      <Input
                        type="number"
                        min={1}
                        required
                        aria-label="Quantidade"
                        value={item.quantity}
                        onChange={(e) => updateItem(index, { quantity: Number(e.target.value) })}
                        className="tabular text-center"
                      />
                    </Field>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setItems((prev) => prev.filter((_, i) => i !== index))
                          setInfoIndex(null)
                        }}
                        aria-label="Remover item"
                        className="mt-[26px] flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-[background-color,color,transform] duration-150 hover:bg-brand-50 hover:text-brand-600"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {item.productId && (
                    <div className="relative mt-2">
                      <button
                        type="button"
                        onClick={() => setInfoIndex((cur) => (cur === index ? null : index))}
                        className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[12px] font-medium text-brand-600 transition-colors hover:bg-brand-50 hover:text-brand-700"
                      >
                        <IconInfo className="h-3.5 w-3.5" />
                        Ver preço e descrição do catálogo
                      </button>

                      {infoIndex === index && (
                        <div className="animate-scale-in absolute z-30 mt-1.5 w-80 origin-top-left rounded-xl border border-neutral-200/70 bg-white p-3.5 shadow-lg">
                          <div className="mb-2.5 flex items-start justify-between gap-2">
                            <p className="text-[13px] font-medium text-ink-900">
                              {infoLoading ? 'Carregando…' : (infoProduct?.name ?? item.query)}
                            </p>
                            <button
                              type="button"
                              onClick={() => setInfoIndex(null)}
                              aria-label="Fechar"
                              className="-mr-1 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-neutral-300 transition-colors hover:bg-neutral-500/10 hover:text-ink-900"
                            >
                              ×
                            </button>
                          </div>

                          {infoProduct && (
                            <div className="space-y-2.5">
                              <div>
                                <p className="text-[12px] font-medium text-neutral-600">Descrição do catálogo</p>
                                <p className="mt-1 max-h-32 overflow-y-auto text-[12.5px] leading-relaxed text-ink-700">
                                  {infoDescription || 'Sem descrição cadastrada.'}
                                </p>
                              </div>
                              <div>
                                <p className="text-[12px] font-medium text-neutral-600">
                                  Preço de tabela · {priceTierLabel(currency, effectivePriceTier)}
                                </p>
                                <p className="tabular mt-1 text-[14px] font-semibold text-ink-900">
                                  {infoCatalogPrice !== null
                                    ? `${currencySymbol[currency]} ${formatAmount(infoCatalogPrice)}`
                                    : 'Sem preço cadastrado nesta moeda/tabela'}
                                </p>
                              </div>
                              <div className="flex gap-1.5 border-t border-neutral-200/70 pt-2.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateItem(index, { description: infoDescription ?? '', descriptionEdited: true })
                                    setInfoIndex(null)
                                  }}
                                  className="flex-1 rounded-lg bg-neutral-500/8 px-2 py-1.5 text-[12px] font-medium text-ink-700 transition-colors hover:bg-neutral-500/14"
                                >
                                  Usar esta descrição
                                </button>
                                <button
                                  type="button"
                                  disabled={infoCatalogPrice === null}
                                  onClick={() => {
                                    if (infoCatalogPrice === null) return
                                    updateItem(index, { unitPrice: String(infoCatalogPrice), priceEdited: true })
                                    setInfoIndex(null)
                                  }}
                                  className="flex-1 rounded-lg bg-neutral-500/8 px-2 py-1.5 text-[12px] font-medium text-ink-700 transition-colors hover:bg-neutral-500/14 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  Usar este preço
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="mt-2 flex gap-2">
                    <Field
                      label="Nome customizado"
                      hint="Já vem com o nome do catálogo — edite à vontade para customizar só neste orçamento"
                      className="flex-1"
                    >
                      <Input
                        value={item.title}
                        onChange={(e) => updateItem(index, { title: e.target.value, titleEdited: true })}
                        className="h-9 text-[13px]"
                      />
                    </Field>
                  </div>

                  <div className="mt-2 flex gap-2">
                    <Field
                      label="Descrição customizada"
                      hint="Já vem com a descrição padrão do catálogo — edite à vontade para customizar só neste orçamento"
                      className="flex-1"
                    >
                      <Input
                        value={item.description}
                        onChange={(e) => updateItem(index, { description: e.target.value, descriptionEdited: true })}
                        className="h-9 text-[13px]"
                      />
                    </Field>
                    <Field
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          Preço customizado
                          {promoState(item, currency).active ? (
                            <Badge tone="brand" dot>
                              Promo
                            </Badge>
                          ) : (
                            item.priceEdited &&
                            item.unitPrice && (
                              <Badge tone="brand" dot>
                                Ativo
                              </Badge>
                            )
                          )}
                        </span>
                      }
                      hint={<PromoHint item={item} currency={currency} priceTier={effectivePriceTier} onToggle={(on) => updateItem(index, { oldPricePromo: on })} />}
                      className="w-44 shrink-0"
                    >
                      <DecimalInput
                        decimals={2}
                        value={item.unitPrice}
                        onValueChange={(unitPrice) => updateItem(index, { unitPrice, priceEdited: true })}
                        className="tabular h-9 text-[13px]"
                      />
                    </Field>
                  </div>

                  {item.productKind === 'COMPLETE_MODEL' && (
                    <div className="mt-2">
                      <Field
                        label="Componentes"
                        hint="Já vem com os componentes cadastrados no produto — adicione, altere ou remova à vontade. Sai junto da descrição no documento."
                      >
                        <Textarea
                          rows={2}
                          value={item.components}
                          onChange={(e) => updateItem(index, { components: e.target.value, componentsEdited: true })}
                          className="text-[13px]"
                        />
                      </Field>
                    </div>
                  )}
                </div>
              ))}

              <Button
                type="button"
                size="sm"
                onClick={() => setItems((prev) => [...prev, { ...emptyItem }])}
                className="w-full border-dashed"
              >
                <IconPlus className="h-3.5 w-3.5" />
                Adicionar item
              </Button>
            </div>
          </FormSection>

          </Card>

          <Card className="flex flex-col p-5 xl:col-start-2 xl:row-start-2">
              <FormSection title="Valores e observações">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Frete" hint="Em branco = a definir" >
                <DecimalInput
                  decimals={2}
                  placeholder="A definir"
                  value={freight}
                  onValueChange={setFreight}
                  className="tabular"
                />
              </Field>
              <Field label="Desconto" >
                <DecimalInput
                  decimals={2}
                  value={discount}
                  onValueChange={setDiscount}
                  className="tabular"
                />
              </Field>
            </div>

            <Field
              label="Comentários"
              hint="Já vem com o texto padrão — edite à vontade para customizar só neste orçamento"
              className="mt-4"
            >
              <Textarea
                rows={6}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value)
                  setNotesEdited(true)
                }}
              />
            </Field>
              </FormSection>

              <div className="mt-auto flex flex-col gap-2 border-t border-black/[0.06] pt-5">
                <Button type="submit" variant="primary" size="lg" disabled={createQuote.isPending}>
                  {createQuote.isPending
                    ? isEditing
                      ? 'Salvando…'
                      : 'Gerando…'
                    : isEditing
                      ? 'Salvar orçamento'
                      : 'Gerar orçamento'}
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    if (!isEditing) clearDraft('quote', user?.id)
                    navigate('/orcamentos')
                  }}
                >
                  Cancelar
                </Button>

              </div>
          </Card>
        </div>
      </form>

      {completedOrderWarning && (
        <Modal onClose={() => setCompletedOrderWarning(null)} dismissOnBackdrop>
          <div className="animate-scale-in w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold text-ink-900">Este orçamento já tem pedido concluído</h2>
            <p className="mt-1 text-sm text-neutral-600">
              {completedOrderWarning.length === 1
                ? `O pedido #${formatOrderNumber(completedOrderWarning[0])} foi gerado a partir deste orçamento e está marcado como concluído.`
                : `Os pedidos ${completedOrderWarning.map((n) => `#${formatOrderNumber(n)}`).join(', ')} foram gerados a partir deste orçamento e estão marcados como concluídos.`}{' '}
              Salvar esta edição muda os valores desse(s) pedido(s) — inclusive o Invoice, na próxima vez que os
              documentos forem regenerados.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" onClick={() => setCompletedOrderWarning(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={createQuote.isPending}
                onClick={() => {
                  confirmCompletedOrders.current = true
                  setCompletedOrderWarning(null)
                  createQuote.mutate()
                }}
              >
                {createQuote.isPending ? 'Salvando…' : 'Editar mesmo assim'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Page>
  )
}
