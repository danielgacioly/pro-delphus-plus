import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { defaultRentalNotes, rentalLineTotal, rentalMonths, rentalPeriodLabel, rentalTotal } from './rental.js'

describe('rental', () => {
  it('converte a unidade em meses', () => {
    assert.equal(rentalMonths('MONTH', 5), 5)
    assert.equal(rentalMonths('QUARTER', 2), 6)
    assert.equal(rentalMonths('SEMESTER', 1), 6)
    assert.equal(rentalMonths('YEAR', 2), 24)
  })

  it('total da linha = quantidade × mensal × meses', () => {
    assert.equal(rentalLineTotal(1, 3000, 3), 9000)
    assert.equal(rentalLineTotal(20, 1800, 6), 216_000)
  })

  it('não acumula erro de ponto flutuante', () => {
    assert.equal(rentalLineTotal(3, 0.1, 1), 0.3)
    assert.equal(rentalLineTotal(1, 1234.56, 3), 3703.68)
    assert.equal(rentalTotal([0.1, 0.2]), 0.3)
  })

  it('rótulo do prazo em PT e EN', () => {
    assert.equal(rentalPeriodLabel('MONTH', 1, 'PT'), '1 mês')
    assert.equal(rentalPeriodLabel('QUARTER', 3, 'PT'), '3 trimestres (9 meses)')
    assert.equal(rentalPeriodLabel('YEAR', 1, 'EN'), '1 year (12 months)')
  })

  it('observações padrão trazem prazo, custo mensal e total', () => {
    // 1 x 3.000 + 10 x 1.500, por 2 trimestres (6 meses)
    const notes = defaultRentalNotes('PT', 'QUARTER', 2, [18_000, 90_000])
    assert.match(notes, /2 trimestres \(6 meses\)/)
    assert.match(notes, /Custo mensal total: R\$\s18\.000,00/)
    assert.match(notes, /por 6 meses: R\$\s108\.000,00/)
    assert.match(defaultRentalNotes('EN', 'YEAR', 1, [12_000]), /Total monthly cost: R\$1,000\.00/)
  })
})
