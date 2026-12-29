import type { CatalogLanguage, SectorDTO } from '@prodelphusplus/shared'

export { localize } from '@prodelphusplus/shared'

/** Traduz o nome do setor (como está em Product.sectors) pelo `namePt` do cadastro de setores, caindo no nome original. */
export function localizeSector(name: string, sectors: SectorDTO[] | undefined, lang: CatalogLanguage): string {
  if (lang !== 'PT') return name
  const match = sectors?.find((s) => s.name === name)
  return match?.namePt || name
}

/**
 * Rótulo da coluna de preço antigo no idioma do site: "Old USD" em inglês,
 * "USD antigo" em português (mesmo nome da planilha de preços).
 */
export function oldPriceLabel(currency: 'BRL' | 'USD' | 'EUR', lang: CatalogLanguage): string {
  return lang === 'PT' ? `${currency} antigo` : `Old ${currency}`
}
