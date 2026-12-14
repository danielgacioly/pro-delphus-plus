/**
 * Preço de item no formulário de orçamento. A regra que os dois casos seguem:
 * o que está na tela é o que vai ser gravado.
 */

/**
 * Editando, o preço da tela vai sempre junto. Num orçamento novo (ou numa
 * cópia) só vai o que a pessoa digitou; o resto o servidor tira do catálogo.
 */
export function unitPriceToSend(item: { unitPrice: string; priceEdited: boolean }, isEditing: boolean): number | undefined {
  return (isEditing || item.priceEdited) && item.unitPrice ? Number(item.unitPrice) : undefined
}

/** Preço de um item não digitado quando a moeda ou a tabela muda. */
export function repricedUnit(input: { saved: string | undefined; inSavedTable: boolean; catalog: number | null }): string {
  if (input.inSavedTable && input.saved !== undefined) return input.saved
  return input.catalog === null ? '' : String(input.catalog)
}
