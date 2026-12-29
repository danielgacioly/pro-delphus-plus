import type { CatalogLanguage } from './enums.js'

/**
 * O campo no idioma do catálogo, caindo no outro idioma quando só um foi
 * cadastrado. Antes só caía de PT pra EN: produto com descrição só em
 * português aparecia como "Sem descrição cadastrada" pra quem vê em inglês.
 */
export function localize(en: string | null, pt: string | null | undefined, lang: CatalogLanguage): string | null {
  const english = en?.trim() || null
  const portuguese = pt?.trim() || null
  return lang === 'PT' ? (portuguese ?? english) : (english ?? portuguese)
}
