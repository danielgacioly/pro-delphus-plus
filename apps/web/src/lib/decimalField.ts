/**
 * Regras do campo de valor decimal (preço, peso, câmbio) — ver DecimalInput.
 *
 * O campo era `type="number"`: a setinha e a rodinha do mouse mudavam o valor
 * de 0,01 em 0,01 (ou 0,001 kg no peso) sem a pessoa perceber, e era daí que
 * saíam os centavos e gramas "aleatórios" nos documentos. Agora é texto puro,
 * e o que se digita passa por aqui.
 */

/** "1.393", "12.364.8" (grupo ainda incompleto): ponto de milhar em português. */
const GROUPED = /^[1-9]\d{0,2}(\.\d{3})+/
/** "1,234.56": milhar com vírgula, decimal com ponto. */
const ENGLISH = /^\d{1,3}(,\d{3})+\.\d*$/

/**
 * Separa o texto digitado no que fica na tela e no número que ele vale.
 *
 * `shown` guarda os separadores da pessoa: trocar o "." por outra coisa a cada
 * tecla fazia "1.393,00" virar 139,00, porque o "1.393" passava por um número
 * com três casas antes de a vírgula chegar.
 */
function read(raw: string, decimals: number, thousands: boolean): { shown: string; value: string } {
  const text = raw.replace(/[^\d.,]/g, '')
  const join = (integer: string, fraction: string) =>
    decimals === 0 || fraction === '' ? integer || '0' : `${integer || '0'}.${fraction}`
  const digits = (part: string) => part.replace(/\D/g, '')

  const comma = text.indexOf(',')
  const separator = ENGLISH.test(text) ? text.indexOf('.') : comma >= 0 ? comma : text.indexOf('.')

  const grouped = thousands && comma < 0 ? GROUPED.exec(text)?.[0] : undefined
  if (grouped) {
    // O que passa de um grupo de três não entra — senão "1.3935" voltaria a ser 1,39.
    const shown = grouped + (/^(\.\d{0,3})?/.exec(text.slice(grouped.length))?.[0] ?? '')
    return { shown, value: digits(shown) }
  }

  if (separator < 0) return { shown: text, value: text }

  const head = text.slice(0, separator)
  const fraction = digits(text.slice(separator + 1)).slice(0, decimals)
  const shown = decimals === 0 ? head : `${head}${text[separator]}${fraction}`
  const integer = digits(head)
  return { shown, value: integer === '' && fraction === '' ? '' : join(integer, fraction) }
}

/**
 * O texto que o campo mostra enquanto se digita ou depois de colar: descarta
 * letras e sinais e não deixa passar de `decimals` casas — a casa a mais
 * simplesmente não entra, em vez de virar um arredondamento surpresa.
 *
 * `thousands` é desligado em peso, onde "1.500" é um quilo e meio.
 */
export function sanitizeDecimal(raw: string, decimals: number, thousands = decimals === 2): string {
  return read(raw, decimals, thousands).shown
}

/** O número que o texto do campo vale, com ponto decimal e sem milhar. */
export function parseDecimal(text: string, decimals: number, thousands = decimals === 2): string {
  return read(text, decimals, thousands).value
}
