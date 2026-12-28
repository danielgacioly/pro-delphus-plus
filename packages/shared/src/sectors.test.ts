import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EQUIPMENT_SECTOR, isSaleListed } from './sectors.js'

describe('isSaleListed', () => {
  it('mantém simulador na tabela de preços de venda', () => {
    assert.equal(isSaleListed({ sectors: ['Laparoscopy', 'Hysteroscopy'] }), true)
  })

  it('tira equipamento, mesmo com outro setor junto', () => {
    assert.equal(isSaleListed({ sectors: [EQUIPMENT_SECTOR] }), false)
    assert.equal(isSaleListed({ sectors: ['Laparoscopy', EQUIPMENT_SECTOR] }), false)
  })
})
