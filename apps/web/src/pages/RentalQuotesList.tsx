import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clientPrefixLabel, formatAmount, rentalPeriodLabel, type RentalQuoteDTO } from '@prodelphusplus/shared'
import { api, getErrorMessage } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal'
import {
  Badge,
  Button,
  ButtonLink,
  buttonClasses,
  EmptyState,
  SearchField,
  SkeletonRows,
  TBody,
  THead,
  Table,
  TableShell,
  Td,
  Th,
  Tr,
} from '../components/ui'
import { IconPencil, IconPlus, IconQuote, IconTrash } from '../components/icons'

async function fetchRentalQuotes() {
  const { data } = await api.get<{ quotes: RentalQuoteDTO[] }>('/rental-quotes')
  return data.quotes
}

const COLUMNS = 7

/** Lista de orçamentos de aluguel — a outra metade do toggle Vendas | Aluguel em Orçamentos. */
export function RentalQuotesList() {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  const isAdmin = user?.role === 'ADMIN'
  const { data: quotes, isLoading, isError } = useQuery({ queryKey: ['rental-quotes'], queryFn: fetchRentalQuotes })
  const [search, setSearch] = useState('')
  const [deleting, setDeleting] = useState<RentalQuoteDTO | null>(null)

  const remove = useMutation({
    mutationFn: async (id: string) => api.delete(`/rental-quotes/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['rental-quotes'] })
      setDeleting(null)
      toast.success('Orçamento de aluguel excluído.')
    },
  })

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (quotes ?? []).filter((q) => !term || `${q.quoteNumber} ${q.clientName}`.toLowerCase().includes(term))
  }, [quotes, search])

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchField value={search} onChange={setSearch} placeholder="Buscar por número ou cliente" className="w-full sm:w-72" />
        <ButtonLink to="/orcamentos/aluguel/novo" variant="primary" size="md" className="ml-auto">
          <IconPlus className="h-4 w-4" />
          Novo orçamento de aluguel
        </ButtonLink>
      </div>

      <TableShell>
        <Table>
          <THead>
            <tr>
              <Th>Número</Th>
              <Th>Cliente</Th>
              <Th>Prazo</Th>
              <Th>Data</Th>
              <Th>Criado por</Th>
              <Th align="right">Total</Th>
              <Th>Ações</Th>
            </tr>
          </THead>
          <TBody>
            {isLoading && <SkeletonRows rows={4} columns={COLUMNS} />}
            {isError && (
              <tr>
                <td colSpan={COLUMNS} className="px-4 py-6 text-center text-sm text-brand-600">
                  Não foi possível carregar os orçamentos de aluguel.
                </td>
              </tr>
            )}
            {!isLoading &&
              !isError &&
              filtered.map((q) => {
                const prefix = clientPrefixLabel(q.clientPrefix, q.clientCountry, q.language)
                return (
                  <Tr key={q.id}>
                    <Td className="tabular whitespace-nowrap font-semibold text-ink-900">{q.quoteNumber}</Td>
                    <Td className="max-w-88">
                      <p className="truncate font-medium text-ink-900">
                        {prefix && `${prefix} `}
                        {q.clientName}
                      </p>
                      <p className="mt-0.5 truncate text-[12px] text-neutral-600">
                        {q.items.map((i) => `${i.title} ×${i.quantity}`).join(', ')}
                      </p>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <Badge>{rentalPeriodLabel(q.periodUnit, q.periods, 'PT')}</Badge>
                    </Td>
                    <Td className="tabular whitespace-nowrap text-neutral-600">
                      {new Date(q.createdAt).toLocaleDateString('pt-BR')}
                    </Td>
                    <Td className="whitespace-nowrap text-neutral-600">{q.createdBy.name}</Td>
                    <Td className="tabular whitespace-nowrap text-right font-semibold text-ink-900">
                      R$ {formatAmount(q.total)}
                    </Td>
                    <Td>
                      <span className="inline-flex items-center gap-1">
                        {q.pdfUrl && (
                          <a href={q.pdfUrl} target="_blank" rel="noreferrer" className={buttonClasses({ size: 'sm' })}>
                            PDF
                          </a>
                        )}
                        <Link
                          to={`/orcamentos/aluguel/${q.id}/editar`}
                          title="Editar orçamento"
                          aria-label={`Editar orçamento ${q.quoteNumber}`}
                          className={buttonClasses({ variant: 'ghost', size: 'sm', className: 'px-2 text-neutral-600 hover:text-ink-900' })}
                        >
                          <IconPencil className="h-3.5 w-3.5" />
                        </Link>
                        {isAdmin && (
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Excluir orçamento"
                            aria-label="Excluir orçamento"
                            onClick={() => setDeleting(q)}
                            className="px-2 text-neutral-600 hover:bg-brand-50 hover:text-brand-600"
                          >
                            <IconTrash className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </span>
                    </Td>
                  </Tr>
                )
              })}
          </TBody>
        </Table>

        {!isLoading && !isError && filtered.length === 0 && (
          <EmptyState
            icon={IconQuote}
            title="Nenhum orçamento de aluguel"
            description="Crie o primeiro orçamento de aluguel."
            action={
              <ButtonLink to="/orcamentos/aluguel/novo" variant="secondary" size="sm">
                Novo orçamento de aluguel
              </ButtonLink>
            }
          />
        )}
      </TableShell>

      {deleting && (
        <ConfirmDeleteModal
          title={`Excluir orçamento ${deleting.quoteNumber}?`}
          description="O orçamento de aluguel e o PDF gerado serão removidos definitivamente."
          isPending={remove.isPending}
          error={remove.isError ? getErrorMessage(remove.error, 'Não foi possível excluir este orçamento.') : null}
          onConfirm={() => remove.mutate(deleting.id)}
          onCancel={() => {
            setDeleting(null)
            remove.reset()
          }}
        />
      )}
    </>
  )
}
