import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  formatAmount,
  isKarlStorzOnly,
  isSaleListed,
  MARKETING_REPRESENTATIVE_LABEL,
  personalTableName,
  type ProductDTO,
  type ProductKind,
  type CatalogLanguage,
  type SectorDTO,
} from '@prodelphusplus/shared'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { localize, localizeSector, oldPriceLabel } from '../lib/catalogTranslation'
import { useClickOutside } from '../lib/useClickOutside'
import { usePersonalPrices } from '../hooks/usePersonalPrices'
import { Alert, Button, EmptyState, Page, SearchField, SegmentedControl, Skeleton, Toolbar, buttonClasses } from '../components/ui'
import { IconSliders } from '../components/icons'
import { KarlStorzPriceTable } from '../components/KarlStorzPriceTable'

async function fetchProducts(search: string) {
  const { data } = await api.get<{ products: ProductDTO[] }>('/products', {
    params: { search: search || undefined },
  })
  return data.products
}

async function fetchSectorList() {
  const { data } = await api.get<{ sectors: SectorDTO[] }>('/sectors')
  return data.sectors
}

function formatPrice(value: string | null, currency: string) {
  return value === null ? '—' : `${currency} ${formatAmount(value)}`
}

const kindLabel: Record<ProductKind, string> = {
  COMPLETE_MODEL: 'Modelos completos',
  COMPONENT: 'Componentes e peças',
}

type ExportFormat = 'pdf' | 'xlsx'
type PriceList = 'CATALOG' | 'KARL_STORZ'

interface PriceColumns {
  description: boolean
  components: boolean
  brl: boolean
  usd: boolean
  eur: boolean
  brlDistributor: boolean
  usdDistributor: boolean
  usdMarketing: boolean
  /** Tabela de distribuidor de quem está logado — só aparece para quem tem uma. */
  usdPersonal: boolean
  /** Preço da tabela anterior à esquerda de cada preço final — só na tela, nunca no PDF. */
  oldPrices: boolean
}

const COLUMNS_STORAGE_KEY = 'price-table-columns'

const defaultColumns: PriceColumns = {
  description: true,
  components: true,
  brl: true,
  usd: true,
  eur: true,
  brlDistributor: false,
  usdDistributor: false,
  usdMarketing: false,
  usdPersonal: false,
  oldPrices: false,
}

const baseColumnOptions: { key: keyof PriceColumns; label: string }[] = [
  { key: 'description', label: 'Descrição' },
  { key: 'components', label: 'Componentes' },
  { key: 'brl', label: 'Final BRL' },
  { key: 'usd', label: 'Final USD' },
  { key: 'eur', label: 'Final EUR' },
  { key: 'brlDistributor', label: 'Distribuidor BRL' },
  { key: 'usdDistributor', label: 'Distribuidor USD' },
  { key: 'usdMarketing', label: MARKETING_REPRESENTATIVE_LABEL },
  { key: 'oldPrices', label: 'Preços antigos' },
]

function loadStoredColumns(): PriceColumns {
  try {
    const raw = localStorage.getItem(COLUMNS_STORAGE_KEY)
    if (!raw) return defaultColumns
    return { ...defaultColumns, ...JSON.parse(raw) }
  } catch {
    return defaultColumns
  }
}

function SkeletonGroup() {
  return (
    <div className="space-y-8">
      {[0, 1].map((g) => (
        <div key={g}>
          <Skeleton className="h-3.5 w-48" />
          <div className="mt-3 overflow-hidden rounded-2xl border border-black/[0.06] bg-white">
            <div className="border-b border-neutral-200/70 bg-neutral-50/80 px-4 py-2.5">
              <Skeleton className="h-2.5 w-32" />
            </div>
            <div className="divide-y divide-neutral-200/60">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-6 px-4 py-3">
                  <Skeleton className="h-3 w-14" />
                  <Skeleton className="h-3 w-52" />
                  <Skeleton className="ml-auto h-3 w-20" />
                  <Skeleton className="h-3 w-20" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

const priceHeadClass =
  'whitespace-nowrap border-b border-neutral-200/70 px-4 py-2.5 text-right text-[12px] font-semibold text-neutral-600'
const priceCellClass = 'tabular whitespace-nowrap px-4 py-2.5 text-right text-ink-900'
// Preço antigo: tom vinho da marca sobre um fundo levíssimo, para nunca ser
// lido como o preço que vale — mas ainda legível ao lado do final.
const oldPriceHeadClass =
  'whitespace-nowrap border-b border-neutral-200/70 bg-brand-50/60 px-4 py-2.5 text-right text-[12px] font-semibold text-brand-800/80'
const oldPriceCellClass = 'tabular whitespace-nowrap bg-brand-50/60 px-4 py-2.5 text-right text-brand-800'

export function PriceTable() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const lang = user?.catalogLanguage ?? 'EN'
  const [search, setSearch] = useState('')
  const [list, setList] = useState<PriceList>('CATALOG')
  const [userColumns, setColumns] = useState<PriceColumns>(loadStoredColumns)
  const { prices: personalPrices, hasTable: hasPersonalTable } = usePersonalPrices()
  const personalTable = personalTableName(user?.name ?? '')
  const columnOptions = hasPersonalTable
    ? [...baseColumnOptions, { key: 'usdPersonal' as const, label: personalTable }]
    : baseColumnOptions
  const columns = { ...userColumns, usdPersonal: userColumns.usdPersonal && hasPersonalTable }
  const [exporting, setExporting] = useState<ExportFormat | null>(null)
  const [chosenExportLang, setExportLang] = useState<CatalogLanguage | null>(null)
  const exportLang = chosenExportLang ?? lang
  const [columnsOpen, setColumnsOpen] = useState(false)
  const columnsRef = useRef<HTMLDivElement>(null)
  useClickOutside(columnsRef, () => setColumnsOpen(false))

  const {
    data: products,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['products-price-table', search],
    queryFn: () => fetchProducts(search),
  })

  const { data: sectorList } = useQuery({ queryKey: ['sector-list'], queryFn: fetchSectorList })

  const grouped = useMemo(() => {
    // Um produto com mais de um setor aparece uma vez em cada setor.
    const bySector = new Map<string, { COMPLETE_MODEL: ProductDTO[]; COMPONENT: ProductDTO[] }>()
    for (const product of products ?? []) {
      if (!isSaleListed(product) || isKarlStorzOnly(product)) continue
      for (const sector of product.sectors) {
        const group = bySector.get(sector) ?? { COMPLETE_MODEL: [], COMPONENT: [] }
        group[product.kind].push(product)
        bySector.set(sector, group)
      }
    }
    return Array.from(bySector.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [products])

  function toggleColumn(key: keyof PriceColumns) {
    setColumns((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      try {
        localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // storage indisponível (modo privado etc.) — seleção vale só para a sessão
      }
      return next
    })
  }

  const priceColumnCount =
    Number(columns.brl) +
    Number(columns.usd) +
    Number(columns.eur) +
    Number(columns.brlDistributor) +
    Number(columns.usdDistributor) +
    Number(columns.usdMarketing) +
    Number(columns.usdPersonal)
  const activeColumnCount = columnOptions.filter((c) => columns[c.key]).length

  // O arquivo exportado vai para cliente: nunca leva os preços antigos, mesmo com
  // a coluna ligada na tela (os endpoints nem conhecem essa opção).
  async function exportFile(format: ExportFormat) {
    setExporting(format)
    try {
      const { data } = await api.get<Blob>(`/products/price-list-${format}`, {
        params: {
          list: list === 'KARL_STORZ' ? list : undefined,
          search: search || undefined,
          description: columns.description ? '1' : '0',
          components: columns.components ? '1' : '0',
          brl: columns.brl ? '1' : '0',
          usd: columns.usd ? '1' : '0',
          eur: columns.eur ? '1' : '0',
          brlDistributor: columns.brlDistributor ? '1' : '0',
          usdDistributor: columns.usdDistributor ? '1' : '0',
          usdMarketing: columns.usdMarketing ? '1' : '0',
          usdPersonal: columns.usdPersonal ? '1' : '0',
          lang: exportLang,
        },
        responseType: 'blob',
      })
      const url = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = url
      const fileName = exportLang === 'PT' ? 'tabela-de-precos' : 'price-list'
      link.download = `${list === 'KARL_STORZ' ? 'price-list-karl-storz' : fileName}.${format}`
      link.click()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(null)
    }
  }

  return (
    <Page
      title="Tabela de Preços"
      description="Consulta de preços por setor. Para alterar um preço, edite o produto correspondente."
    >
      <Toolbar className="mb-6">
        <SegmentedControl
          aria-label="Lista de preços"
          value={list}
          onChange={setList}
          options={[
            { value: 'CATALOG', label: 'Catálogo' },
            { value: 'KARL_STORZ', label: 'Karl Storz' },
          ]}
        />
        {list === 'CATALOG' && (
          <div ref={columnsRef} className="relative">
            <button
              type="button"
              onClick={() => setColumnsOpen((s) => !s)}
              className={buttonClasses({ className: columnsOpen ? 'bg-neutral-100' : undefined })}
            >
              <IconSliders className="h-4 w-4" />
              Colunas
              <span className="rounded-full bg-neutral-500/12 px-1.5 text-[11px] text-neutral-600">
                {activeColumnCount}
              </span>
            </button>

            {columnsOpen && (
              <div className="animate-scale-in absolute left-0 top-full z-20 mt-2 w-60 origin-top-left rounded-xl border border-neutral-200/70 bg-white p-1.5 shadow-lg">
                {columnOptions.map((c) => (
                  <label
                    key={c.key}
                    className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-[13px] text-neutral-700 transition-colors hover:bg-neutral-500/8"
                  >
                    {c.label}
                    <input
                      type="checkbox"
                      checked={columns[c.key]}
                      onChange={() => toggleColumn(c.key)}
                      className="h-3.5 w-3.5 accent-brand-600"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Buscar por SKU, nome ou setor"
          className="ml-auto w-full sm:w-80"
        />
        {list === 'CATALOG' && (
          <SegmentedControl
            aria-label="Idioma do arquivo exportado"
            value={exportLang}
            onChange={setExportLang}
            options={[
              { value: 'PT', label: 'Português' },
              { value: 'EN', label: 'English' },
            ]}
          />
        )}
        <Button size="md" onClick={() => exportFile('xlsx')} disabled={exporting !== null}>
          {exporting === 'xlsx' ? 'Gerando Excel…' : 'Exportar Excel'}
        </Button>
        <Button variant="primary" size="md" onClick={() => exportFile('pdf')} disabled={exporting !== null}>
          {exporting === 'pdf' ? 'Gerando PDF…' : 'Exportar PDF'}
        </Button>
      </Toolbar>

      {list === 'CATALOG' && priceColumnCount === 0 && (
        <div className="mb-5">
          <Alert tone="warning">Selecione ao menos uma coluna de preço para visualizar os valores.</Alert>
        </div>
      )}

      {isLoading && <SkeletonGroup />}

      {isError && (
        <Alert tone="error">
          Não foi possível carregar a tabela de preços. Verifique sua conexão e tente novamente.
        </Alert>
      )}

      {!isLoading && !isError && list === 'KARL_STORZ' && <KarlStorzPriceTable products={products ?? []} />}

      {!isLoading && !isError && list === 'CATALOG' && (
        <div className="space-y-9">
          {grouped.map(([sector, groups], groupIndex) => {
            const total = groups.COMPLETE_MODEL.length + groups.COMPONENT.length
            const showComponents = columns.components && groups.COMPLETE_MODEL.length > 0
            const columnCount =
              2 +
              Number(columns.description) +
              Number(showComponents) +
              (Number(columns.brl) + Number(columns.usd) + Number(columns.eur)) * (columns.oldPrices ? 2 : 1) +
              Number(columns.brlDistributor) +
              Number(columns.usdDistributor) +
              Number(columns.usdMarketing) +
              Number(columns.usdPersonal)
            return (
              <section
                key={sector}
                className="animate-fade-in-up"
                style={{ animationDelay: `${Math.min(groupIndex, 8) * 40}ms` }}
              >
                <div className="mb-3 flex items-baseline gap-2.5">
                  <h2 className="text-title text-ink-900">{localizeSector(sector, sectorList, lang)}</h2>
                  <span className="tabular text-[13px] text-neutral-500">
                    {total} {total === 1 ? 'item' : 'itens'}
                  </span>
                </div>

                {/* Uma tabela só por setor, com modelos completos e peças em
                    blocos (tbody) dela: as colunas de preço ficam alinhadas
                    entre os dois grupos, coisa que duas tabelas separadas —
                    cada uma medindo as próprias colunas — não garantem. */}
                <div className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white">
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      {(['COMPLETE_MODEL', 'COMPONENT'] as ProductKind[]).map((kind, kindIndex) => {
                        const items = groups[kind]
                        if (items.length === 0) return null
                        // A coluna existe na tabela toda se houver modelo completo
                        // no setor; nas linhas de peça ela fica vazia.
                        const isModel = kind === 'COMPLETE_MODEL'
                        const firstGroup = kindIndex === 0 || groups.COMPLETE_MODEL.length === 0
                        return (
                          <tbody key={kind}>
                            <tr>
                              <th
                                colSpan={columnCount}
                                scope="colgroup"
                                className={`bg-neutral-50/80 px-4 py-2 text-left font-normal ${firstGroup ? '' : 'border-t border-neutral-200/70'}`}
                              >
                                <h3 className="text-eyebrow text-neutral-600">{kindLabel[kind]}</h3>
                              </th>
                            </tr>
                            <tr>
                              <th className="whitespace-nowrap border-b border-neutral-200/70 px-4 py-2.5 text-left text-[12px] font-semibold text-neutral-600">
                                SKU
                              </th>
                              <th className="border-b border-neutral-200/70 px-4 py-2.5 text-left text-[12px] font-semibold text-neutral-600">
                                Nome
                              </th>
                              {columns.description && (
                                <th className="border-b border-neutral-200/70 px-4 py-2.5 text-left text-[12px] font-semibold text-neutral-600">
                                  Descrição
                                </th>
                              )}
                              {showComponents && (
                                <th className="border-b border-neutral-200/70 px-4 py-2.5 text-left text-[12px] font-semibold text-neutral-600">
                                  {isModel ? 'Componentes' : ''}
                                </th>
                              )}
                              {columns.brl && columns.oldPrices && <th className={oldPriceHeadClass}>{oldPriceLabel('BRL', lang)}</th>}
                              {columns.brl && <th className={priceHeadClass}>Final BRL</th>}
                              {columns.usd && columns.oldPrices && <th className={oldPriceHeadClass}>{oldPriceLabel('USD', lang)}</th>}
                              {columns.usd && <th className={priceHeadClass}>Final USD</th>}
                              {columns.eur && columns.oldPrices && <th className={oldPriceHeadClass}>{oldPriceLabel('EUR', lang)}</th>}
                              {columns.eur && <th className={priceHeadClass}>Final EUR</th>}
                              {columns.brlDistributor && <th className={priceHeadClass}>Distrib. BRL</th>}
                              {columns.usdDistributor && <th className={priceHeadClass}>Distrib. USD</th>}
                              {columns.usdMarketing && <th className={priceHeadClass}>{MARKETING_REPRESENTATIVE_LABEL}</th>}
                              {columns.usdPersonal && <th className={priceHeadClass}>{personalTable}</th>}
                            </tr>
                            {items.map((product, rowIndex) => (
                              <tr
                                key={product.id}
                                onClick={() => navigate(`/produtos?highlight=${product.id}`)}
                                title="Abrir no catálogo de produtos"
                                className={`group cursor-pointer transition-colors duration-150 hover:bg-neutral-500/6 ${rowIndex > 0 ? 'border-t border-neutral-200/60' : ''}`}
                              >
                                <td className="tabular whitespace-nowrap px-4 py-2.5 font-medium text-neutral-600">
                                  {product.sku}
                                </td>
                                <td className="px-4 py-2.5 font-medium text-ink-900 group-hover:text-brand-700">
                                  {product.name}
                                </td>
                                {columns.description && (
                                  <td className="max-w-md px-4 py-2.5 text-[12.5px] leading-relaxed text-neutral-600">
                                    {localize(product.description, product.descriptionPt, lang) ?? '—'}
                                  </td>
                                )}
                                {showComponents && (
                                  <td className="max-w-md px-4 py-2.5 text-[12.5px] leading-relaxed text-neutral-600">
                                    {isModel ? (localize(product.components, product.componentsPt, lang) ?? '—') : ''}
                                  </td>
                                )}
                                {columns.brl && columns.oldPrices && (
                                  <td className={oldPriceCellClass}>{formatPrice(product.oldPriceBRL, 'BRL')}</td>
                                )}
                                {columns.brl && (
                                  <td className={priceCellClass}>{formatPrice(product.priceBRL, 'BRL')}</td>
                                )}
                                {columns.usd && columns.oldPrices && (
                                  <td className={oldPriceCellClass}>{formatPrice(product.oldPriceUSD, 'USD')}</td>
                                )}
                                {columns.usd && (
                                  <td className={priceCellClass}>{formatPrice(product.priceUSD, 'USD')}</td>
                                )}
                                {columns.eur && columns.oldPrices && (
                                  <td className={oldPriceCellClass}>{formatPrice(product.oldPriceEUR, 'EUR')}</td>
                                )}
                                {columns.eur && (
                                  <td className={priceCellClass}>{formatPrice(product.priceEUR, 'EUR')}</td>
                                )}
                                {columns.brlDistributor && (
                                  <td className={priceCellClass}>
                                    {formatPrice(product.priceBRLDistributor, 'BRL')}
                                  </td>
                                )}
                                {columns.usdDistributor && (
                                  <td className={priceCellClass}>
                                    {formatPrice(product.priceUSDDistributor, 'USD')}
                                  </td>
                                )}
                                {columns.usdMarketing && (
                                  <td className={priceCellClass}>{formatPrice(product.priceUSDMarketing, 'USD')}</td>
                                )}
                                {columns.usdPersonal && (
                                  <td className={priceCellClass}>
                                    {formatPrice(personalPrices[product.id] ?? null, 'USD')}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        )
                      })}
                    </table>
                  </div>
                </div>
              </section>
            )
          })}

          {grouped.length === 0 && (
            <div className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white">
              <EmptyState
                title="Nenhum item encontrado"
                description={search ? 'Tente ajustar sua busca.' : 'Ainda não há produtos cadastrados.'}
              />
            </div>
          )}
        </div>
      )}
    </Page>
  )
}
