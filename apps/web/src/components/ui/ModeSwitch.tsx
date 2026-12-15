import { cn } from '../../lib/cn'
import { buttonClasses } from './buttonStyles'

/**
 * Interruptor Vendas | Aluguel: botão no mesmo padrão visual do botão de
 * colunas da Tabela de Preços (buttonClasses), com um trilho no meio. Usado
 * na Tabela de Preços e na lista de Orçamentos.
 */
export function ModeSwitch({
  rental,
  onChange,
}: {
  rental: boolean
  onChange: (rental: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={rental}
      aria-label="Alternar entre Vendas e Aluguel"
      onClick={() => onChange(!rental)}
      className={buttonClasses({ className: 'gap-2.5' })}
    >
      <span className={cn(rental ? 'text-neutral-500' : 'font-semibold text-ink-900')}>Vendas</span>
      <span
        aria-hidden
        className={cn('relative h-[18px] w-8 rounded-full transition-colors duration-150', rental ? 'bg-brand-600' : 'bg-neutral-300')}
      >
        <span
          className={cn(
            'absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-[left] duration-150',
            rental ? 'left-[16px]' : 'left-0.5',
          )}
        />
      </span>
      <span className={cn(rental ? 'font-semibold text-ink-900' : 'text-neutral-500')}>Aluguel</span>
    </button>
  )
}
