import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { REMEMBER_COOKIE_MAX_AGE_MS, isRememberedSession, refreshCookieMaxAge } from './sessionPolicy.js'

describe('sessionPolicy', () => {
  it('lembrar de mim dá cookie de 30 dias', () => {
    assert.equal(refreshCookieMaxAge(true), 30 * 24 * 60 * 60 * 1000)
    assert.equal(REMEMBER_COOKIE_MAX_AGE_MS, 2_592_000_000)
  })

  it('sem lembrar de mim o cookie é de sessão (sem maxAge)', () => {
    assert.equal(refreshCookieMaxAge(false), undefined)
  })

  it('token antigo, sem o claim, continua valendo como sessão de 30 dias', () => {
    assert.equal(isRememberedSession({}), true)
  })

  it('o claim explícito vale', () => {
    assert.equal(isRememberedSession({ remember: true }), true)
    assert.equal(isRememberedSession({ remember: false }), false)
  })
})
