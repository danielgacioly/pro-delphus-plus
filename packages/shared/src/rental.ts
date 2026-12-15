/**
 * Contas do orçamento de aluguel, iguais na API e na tela.
 *
 * O preço da tabela de aluguel é MENSAL. O prazo é escolhido numa unidade
 * (mês, trimestre, semestre, ano) e uma quantidade dela; o total de cada item
 * é quantidade × valor mensal × meses. Tudo em centavos inteiros para nunca
 * acumular erro de ponto flutuante em dinheiro.
 */
export type RentalPeriodUnit = 'MONTH' | 'QUARTER' | 'SEMESTER' | 'YEAR'

export const RENTAL_PERIOD_UNITS: RentalPeriodUnit[] = ['MONTH', 'QUARTER', 'SEMESTER', 'YEAR']

export const RENTAL_PERIOD_MONTHS: Record<RentalPeriodUnit, number> = {
  MONTH: 1,
  QUARTER: 3,
  SEMESTER: 6,
  YEAR: 12,
}

/** Meses totais do prazo: 2 trimestres = 6 meses. */
export function rentalMonths(unit: RentalPeriodUnit, periods: number): number {
  return RENTAL_PERIOD_MONTHS[unit] * periods
}

/** Total de uma linha (em reais, duas casas): quantidade × valor mensal × meses. */
export function rentalLineTotal(quantity: number, monthlyUnitPrice: number, months: number): number {
  return Math.round(Math.round(monthlyUnitPrice * 100) * quantity * months) / 100
}

/** Soma das linhas, também em centavos inteiros. */
export function rentalTotal(lineTotals: number[]): number {
  return lineTotals.reduce((sum, v) => sum + Math.round(v * 100), 0) / 100
}

const PERIOD_LABEL = {
  PT: { MONTH: ['mês', 'meses'], QUARTER: ['trimestre', 'trimestres'], SEMESTER: ['semestre', 'semestres'], YEAR: ['ano', 'anos'] },
  EN: { MONTH: ['month', 'months'], QUARTER: ['quarter', 'quarters'], SEMESTER: ['semester', 'semesters'], YEAR: ['year', 'years'] },
} as const

/** "3 trimestres (9 meses)" / "3 quarters (9 months)". */
export function rentalPeriodLabel(unit: RentalPeriodUnit, periods: number, language: 'PT' | 'EN'): string {
  const labels = PERIOD_LABEL[language]
  const name = labels[unit][periods === 1 ? 0 : 1]
  const months = rentalMonths(unit, periods)
  const base = `${periods} ${name}`
  if (unit === 'MONTH') return base
  return `${base} (${months} ${labels.MONTH[months === 1 ? 0 : 1]})`
}

/**
 * Observações padrão do orçamento de aluguel: duração, custo mensal e total.
 * A tela pré-preenche com isto (editável) e a API usa quando nenhum texto vem.
 * `lineTotals` são os totais das linhas para o prazo todo; o custo mensal é o
 * total dividido pelos meses, que fecha exato porque cada linha é múltiplo de meses.
 */
export function defaultRentalNotes(
  language: 'PT' | 'EN',
  unit: RentalPeriodUnit,
  periods: number,
  lineTotals: number[],
): string {
  const months = rentalMonths(unit, periods)
  const total = rentalTotal(lineTotals)
  const monthly = months > 0 ? Math.round((total * 100) / months) / 100 : 0
  const fmt = (v: number) =>
    new Intl.NumberFormat(language === 'PT' ? 'pt-BR' : 'en-US', { style: 'currency', currency: 'BRL' }).format(v)
  const term = rentalPeriodLabel(unit, periods, language)
  const lines =
    language === 'PT'
      ? [
          `Prazo do aluguel: ${term}.`,
          `Custo mensal total: ${fmt(monthly)}.`,
          `Custo total do aluguel por ${months} ${months === 1 ? 'mês' : 'meses'}: ${fmt(total)}.`,
          'Valores em reais (R$). O preço de venda é mostrado apenas como referência.',
        ]
      : [
          `Rental term: ${term}.`,
          `Total monthly cost: ${fmt(monthly)}.`,
          `Total rental cost for ${months} ${months === 1 ? 'month' : 'months'}: ${fmt(total)}.`,
          'Amounts in Brazilian reais (R$). The sale price is shown for reference only.',
        ]
  return lines.map((l) => `* ${l}`).join('\n')
}
