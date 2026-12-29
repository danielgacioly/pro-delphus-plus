import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  exceedsAmountLimit,
  hasUsablePrice,
  isDiscountTooLarge,
  MAX_QUOTE_AMOUNT,
  quoteLineAmounts,
  quoteTotals,
  takeKeptLine,
} from './pricing.js'

describe('hasUsablePrice', () => {
  it('aceita item com preço de catálogo', () => {
    assert.equal(hasUsablePrice(3000, undefined), true)
  })

  it('aceita item sem preço de catálogo quando o preço foi digitado', () => {
    assert.equal(hasUsablePrice(null, 1234), true)
  })

  it('recusa item sem preço nenhum', () => {
    assert.equal(hasUsablePrice(null, undefined), false)
    assert.equal(hasUsablePrice(undefined, undefined), false)
  })
})

describe('quoteLineAmounts', () => {
  it('promoção com preço antigo: riscado é o antigo, cobrado segue o de tabela', () => {
    assert.deepEqual(
      quoteLineAmounts({ catalogPrice: 3500, typedUnitPrice: undefined, quantity: 2, promoOldPrice: 5786.1 }),
      { listPrice: 5786.1, unitPrice: 3500, lineTotal: 7000 },
    )
  })

  it('promoção com preço antigo e preço digitado: cobra o digitado', () => {
    assert.deepEqual(
      quoteLineAmounts({ catalogPrice: 3500, typedUnitPrice: 3200, quantity: 1, promoOldPrice: 5786.1 }),
      { listPrice: 5786.1, unitPrice: 3200, lineTotal: 3200 },
    )
  })

  it('cobrado maior que o antigo: a promoção cai e o riscado volta a ser o de tabela', () => {
    assert.deepEqual(
      quoteLineAmounts({ catalogPrice: 353, typedUnitPrice: undefined, quantity: 1, promoOldPrice: 338 }),
      { listPrice: 353, unitPrice: 353, lineTotal: 353 },
    )
  })

  it('preço digitado abaixo do antigo mantém a promoção mesmo com a tabela acima dele', () => {
    assert.deepEqual(quoteLineAmounts({ catalogPrice: 353, typedUnitPrice: 330, quantity: 1, promoOldPrice: 338 }), {
      listPrice: 338,
      unitPrice: 330,
      lineTotal: 330,
    })
  })

  it('cobra o preço de tabela quando nada foi digitado', () => {
    assert.deepEqual(quoteLineAmounts({ catalogPrice: 3000, typedUnitPrice: undefined, quantity: 2 }), {
      listPrice: 3000,
      unitPrice: 3000,
      lineTotal: 6000,
    })
  })

  it('guarda o preço de tabela ao lado do negociado quando divergem', () => {
    assert.deepEqual(quoteLineAmounts({ catalogPrice: 3000, typedUnitPrice: 2500, quantity: 1 }), {
      listPrice: 3000,
      unitPrice: 2500,
      lineTotal: 2500,
    })
  })

  it('deixa o preço de tabela nulo em item sem preço de catálogo', () => {
    assert.deepEqual(quoteLineAmounts({ catalogPrice: null, typedUnitPrice: 800, quantity: 3 }), {
      listPrice: null,
      unitPrice: 800,
      lineTotal: 2400,
    })
  })
})

describe('quoteTotals', () => {
  it('soma itens e frete e desconta', () => {
    assert.deepEqual(quoteTotals({ lineTotals: [1000, 500], freight: 200, discount: 100 }), {
      subtotal: 1500,
      total: 1600,
    })
  })

  it('trata frete em branco como zero, que é "a definir"', () => {
    assert.deepEqual(quoteTotals({ lineTotals: [1000], freight: null, discount: 0 }), { subtotal: 1000, total: 1000 })
  })

  it('devolve zero em orçamento sem item', () => {
    assert.deepEqual(quoteTotals({ lineTotals: [], freight: undefined, discount: 0 }), { subtotal: 0, total: 0 })
  })
})

describe('isDiscountTooLarge', () => {
  it('aceita desconto até o valor do orçamento com frete', () => {
    assert.equal(isDiscountTooLarge(1200, 1000, 200), false)
  })

  it('recusa desconto que deixaria o total negativo', () => {
    assert.equal(isDiscountTooLarge(1201, 1000, 200), true)
  })

  it('conta o frete em branco como zero', () => {
    assert.equal(isDiscountTooLarge(1001, 1000, null), true)
  })
})

describe('exceedsAmountLimit', () => {
  it('aceita valor no teto do Decimal(12,2)', () => {
    assert.equal(exceedsAmountLimit(MAX_QUOTE_AMOUNT, MAX_QUOTE_AMOUNT), false)
  })

  it('recusa acima do teto, em qualquer um dos dois valores', () => {
    assert.equal(exceedsAmountLimit(MAX_QUOTE_AMOUNT + 0.01, 0), true)
    assert.equal(exceedsAmountLimit(0, MAX_QUOTE_AMOUNT + 0.01), true)
  })
})

describe('quoteLineAmounts editando um orçamento', () => {
  const kept = { unitPrice: 100, listPrice: 100, oldPricePromo: false }
  const edit = (over: object) =>
    quoteLineAmounts({ catalogPrice: 150, typedUnitPrice: undefined, quantity: 3, kept, ...over })

  it('mantém o preço salvo mesmo depois de o catálogo mudar', () => {
    assert.deepEqual(edit({}), { listPrice: 100, unitPrice: 100, lineTotal: 300 })
  })

  it('preço especial digitado continua riscando o de tabela da época', () => {
    assert.deepEqual(edit({ typedUnitPrice: 90 }), { listPrice: 100, unitPrice: 90, lineTotal: 270 })
  })

  it('digitar o preço atual do catálogo adota o catálogo como referência', () => {
    assert.deepEqual(edit({ typedUnitPrice: 150 }), { listPrice: 150, unitPrice: 150, lineTotal: 450 })
  })

  it('item sem preço de tabela na época continua sem', () => {
    assert.deepEqual(edit({ kept: { unitPrice: 80, listPrice: null, oldPricePromo: false } }), {
      listPrice: null,
      unitPrice: 80,
      lineTotal: 240,
    })
  })

  it('ligar a promoção usa o preço antigo como riscado e mantém o cobrado', () => {
    assert.deepEqual(edit({ promoOldPrice: 180 }), { listPrice: 180, unitPrice: 100, lineTotal: 300 })
  })

  it('promoção já ligada acompanha o preço antigo novo e mantém o cobrado', () => {
    const keptPromo = { unitPrice: 100, listPrice: 180, oldPricePromo: true }
    assert.deepEqual(edit({ kept: keptPromo, promoOldPrice: 200 }), { listPrice: 200, unitPrice: 100, lineTotal: 300 })
    assert.deepEqual(edit({ kept: keptPromo, promoOldPrice: 200, typedUnitPrice: 90 }), {
      listPrice: 200,
      unitPrice: 90,
      lineTotal: 270,
    })
  })

  it('desligar a promoção tira o riscado antigo', () => {
    assert.deepEqual(edit({ kept: { unitPrice: 100, listPrice: 180, oldPricePromo: true } }), {
      listPrice: 100,
      unitPrice: 100,
      lineTotal: 300,
    })
  })
})

const line = (unitPrice: number) => ({ productId: 'p', unitPrice, listPrice: 100, oldPricePromo: false })

describe('takeKeptLine', () => {
  it('com o produto repetido, casa pelo preço enviado e não reaproveita a linha', () => {
    const pool = [line(100), line(90)]
    assert.equal(takeKeptLine(pool, 'p', 90)?.unitPrice, 90)
    assert.equal(takeKeptLine(pool, 'p', undefined)?.unitPrice, 100)
    assert.equal(takeKeptLine(pool, 'p', undefined), undefined)
  })

  it('produto que não estava no orçamento não tem preço salvo', () => {
    assert.equal(takeKeptLine([line(100)], 'outro', undefined), undefined)
  })
})
