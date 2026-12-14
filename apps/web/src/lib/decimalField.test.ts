import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseDecimal, sanitizeDecimal } from './decimalField.js'

const clean = (raw: string, decimals: number) => parseDecimal(sanitizeDecimal(raw, decimals), decimals)

describe('sanitizeDecimal', () => {
  it('aceita vírgula como separador decimal', () => {
    assert.equal(clean('1250,5', 2), '1250.5')
  })

  it('não deixa passar casas além do limite', () => {
    assert.equal(clean('99,999', 2), '99.99')
    assert.equal(clean('0,001', 2), '0.00')
    assert.equal(clean('5.12345', 4), '5.1234')
  })

  it('descarta letras, sinais e pontos repetidos', () => {
    assert.equal(clean('R$ -12a.5.0', 2), '12.50')
    assert.equal(clean(',5', 2), '0.5')
  })

  it('mantém inteiro e campo vazio como estão', () => {
    assert.equal(clean('300', 2), '300')
    assert.equal(clean('', 2), '')
  })

  it('não guarda o ponto solto no fim', () => {
    assert.equal(clean('12.', 2), '12')
  })
})

/** O campo guarda o texto digitado e entrega o número — tecla a tecla. */
const type = (keys: string, decimals = 2) =>
  parseDecimal([...keys].reduce((text, key) => sanitizeDecimal(text + key, decimals), ''), decimals)

describe('digitando tecla a tecla', () => {
  it('ponto de milhar em português não encolhe o valor', () => {
    assert.equal(type('1.393,00'), '1393.00')
    assert.equal(type('1.393'), '1393')
    assert.equal(type('12.364,85'), '12364.85')
    assert.equal(type('1.234.567,89'), '1234567.89')
  })

  it('ponto continua valendo como decimal quando não é milhar', () => {
    assert.equal(type('12.50'), '12.50')
    assert.equal(type('0.500'), '0.50')
    assert.equal(type('5.432', 4), '5.432')
  })

  it('em peso o ponto é sempre decimal', () => {
    const shown = [...'1.500'].reduce((text, key) => sanitizeDecimal(text + key, 2, false), '')
    assert.equal(parseDecimal(shown, 2, false), '1.50')
  })

  it('dígito a mais depois do milhar não derruba o valor', () => {
    assert.equal(type('1.3935'), '1393')
  })

  it('terceira casa depois da vírgula continua sem entrar', () => {
    assert.equal(type('1,393'), '1.39')
    assert.equal(type('1393,00'), '1393.00')
  })
})

describe('colando', () => {
  const paste = (text: string) => parseDecimal(sanitizeDecimal(text, 2), 2)

  it('entende os dois formatos de milhar', () => {
    assert.equal(paste('R$ 1.393,00'), '1393.00')
    assert.equal(paste('US$ 1,234.56'), '1234.56')
    assert.equal(paste('1326.15'), '1326.15')
  })
})
