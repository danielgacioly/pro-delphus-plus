import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { repricedUnit, unitPriceToSend } from './quotePrices.js'

describe('unitPriceToSend', () => {
  it('editando, grava exatamente o que está na tela, mesmo sem ninguém ter digitado', () => {
    assert.equal(unitPriceToSend({ unitPrice: '100', priceEdited: false }, true), 100)
  })

  it('orçamento novo: só manda o preço digitado, o resto vem do catálogo', () => {
    assert.equal(unitPriceToSend({ unitPrice: '100', priceEdited: false }, false), undefined)
    assert.equal(unitPriceToSend({ unitPrice: '90', priceEdited: true }, false), 90)
  })

  it('campo vazio não vira preço', () => {
    assert.equal(unitPriceToSend({ unitPrice: '', priceEdited: true }, true), undefined)
  })
})

describe('repricedUnit', () => {
  it('na moeda e tabela salvas mostra o preço salvo, não o do catálogo de hoje', () => {
    assert.equal(repricedUnit({ saved: '100', inSavedTable: true, catalog: 150 }), '100')
  })

  it('em outra moeda ou tabela mostra o catálogo', () => {
    assert.equal(repricedUnit({ saved: '100', inSavedTable: false, catalog: 30 }), '30')
    assert.equal(repricedUnit({ saved: undefined, inSavedTable: true, catalog: null }), '')
  })
})
