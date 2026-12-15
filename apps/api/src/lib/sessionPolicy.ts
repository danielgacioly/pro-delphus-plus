/**
 * Regras do "Lembrar de mim", sem depender de env/Express para poder ser
 * testado. A sessão é decidida UMA vez, no login, e viaja dentro do próprio
 * refresh token (claim `remember`): cada /refresh reemite o token e o cookie
 * do mesmo tipo, então quem marcou continua com a janela de 30 dias deslizando
 * e quem não marcou continua com sessão de navegador.
 */

export const REMEMBER_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Tokens emitidos antes deste recurso não têm o claim. Eles já eram cookies de
 * 30 dias; tratar como "não lembrar" deslogaria todo mundo no deploy.
 */
export function isRememberedSession(payload: { remember?: boolean }): boolean {
  return payload.remember !== false
}

/** Sem `maxAge` o cookie é de sessão: o navegador o descarta ao fechar. */
export function refreshCookieMaxAge(remember: boolean): number | undefined {
  return remember ? REMEMBER_COOKIE_MAX_AGE_MS : undefined
}
