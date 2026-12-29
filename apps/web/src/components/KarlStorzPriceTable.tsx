import { useNavigate } from 'react-router-dom'
import { compareKarlStorzProducts, formatAmount, type ProductDTO } from '@prodelphusplus/shared'
import { EmptyState } from './ui'

const headClass = 'border-b border-neutral-200/70 px-4 py-2.5 text-left text-[12px] font-semibold text-neutral-600'

/** A mesma lista que o botão de exportar gera: em inglês, com o código da Karl Storz na frente. */
export function KarlStorzPriceTable({ products }: { products: ProductDTO[] }) {
  const navigate = useNavigate()
  const listed = products.filter((p) => p.priceEURKarlStorz !== null).toSorted(compareKarlStorzProducts)

  return (
    <div className="overflow-hidden rounded-2xl border border-black/[0.06] bg-white">
      {listed.length === 0 ? (
        <EmptyState
          title="Nenhum item na tabela da Karl Storz"
          description="Os produtos entram aqui quando têm preço Karl Storz no cadastro."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr>
                <th className={`${headClass} whitespace-nowrap`}>STORZ #</th>
                <th className={headClass}>Code</th>
                <th className={headClass}>Description</th>
                <th className={`${headClass} whitespace-nowrap !text-right`}>Unit price (EUR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/60">
              {listed.map((product) => (
                <tr
                  key={product.id}
                  onClick={() => navigate(`/produtos?highlight=${product.id}`)}
                  title="Abrir no catálogo de produtos"
                  className="group cursor-pointer transition-colors duration-150 hover:bg-neutral-500/6"
                >
                  <td className="tabular whitespace-nowrap px-4 py-2.5 font-medium text-neutral-600">
                    {product.karlStorzCode ?? '—'}
                  </td>
                  <td className="px-4 py-2.5 font-medium text-ink-900 group-hover:text-brand-700">{product.name}</td>
                  <td className="px-4 py-2.5 text-[12.5px] leading-relaxed text-neutral-600">
                    {product.description ?? '—'}
                  </td>
                  <td className="tabular whitespace-nowrap px-4 py-2.5 text-right text-ink-900">
                    EUR {formatAmount(product.priceEURKarlStorz!)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
