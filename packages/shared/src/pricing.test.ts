import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  adjustedPrice,
  adjustmentPercent,
  catalogPriceFor,
  findPriceTable,
  PRICE_TABLES,
  hasSpecialPrice,
  isKarlStorzClient,
  isKarlStorzOnly,
  oldPriceFor,
  oldPricePromoAllowed,
  oldPricePromoHolds,
  personalTableName,
  priceTierLabel,
  resolvePriceTier,
  resolveQuoteLocale,
  visiblePriceTier,
} from './pricing.js'

const catalog = {
  priceBRL: 15_000,
  priceUSD: 3000,
  priceUSDDistributor: 2100,
  priceBRLDistributor: 10_715,
  priceEUR: 2500,
  priceUSDMarketing: 3600,
  priceEURKarlStorz: 1900,
}

describe('resolveQuoteLocale', () => {
  it('força português e real em venda nacional, qualquer que seja o pedido', () => {
    assert.deepEqual(resolveQuoteLocale({ exportScope: 'NATIONAL', language: 'EN', currency: 'USD' }), {
      language: 'PT',
      currency: 'BRL',
    })
  })

  it('respeita idioma e moeda na exportação', () => {
    assert.deepEqual(resolveQuoteLocale({ exportScope: 'INTERNATIONAL', language: 'ES', currency: 'EUR' }), {
      language: 'ES',
      currency: 'EUR',
    })
  })

  it('usa dólar quando a exportação não manda moeda', () => {
    assert.equal(resolveQuoteLocale({ exportScope: 'INTERNATIONAL', language: 'EN' }).currency, 'USD')
  })
})

describe('resolvePriceTier', () => {
  it('mantém distribuidor em dólar', () => {
    assert.equal(resolvePriceTier('USD', 'DISTRIBUTOR'), 'DISTRIBUTOR')
  })

  it('distribuidor existe em dólar e real; em euro e nas tabelas só em dólar, cai para o final', () => {
    assert.equal(resolvePriceTier('BRL', 'DISTRIBUTOR'), 'DISTRIBUTOR')
    assert.equal(resolvePriceTier('BRL', 'PERSONAL_DISTRIBUTOR'), 'FINAL')
    assert.equal(resolvePriceTier('EUR', 'DISTRIBUTOR'), 'FINAL')
    assert.equal(resolvePriceTier('EUR', 'PERSONAL_DISTRIBUTOR'), 'FINAL')
  })
})

describe('catalogPriceFor', () => {
  it('escolhe a coluna da moeda', () => {
    assert.equal(catalogPriceFor(catalog, 'BRL', 'FINAL'), 15_000)
    assert.equal(catalogPriceFor(catalog, 'EUR', 'FINAL'), 2500)
    assert.equal(catalogPriceFor(catalog, 'USD', 'FINAL'), 3000)
  })

  it('usa a coluna de distribuidor só quando a tabela é distribuidor', () => {
    assert.equal(catalogPriceFor(catalog, 'USD', 'DISTRIBUTOR'), 2100)
    assert.equal(catalogPriceFor(catalog, 'BRL', 'DISTRIBUTOR'), 10_715)
  })

  it('usa o preço pessoal só na tabela pessoal, e nunca cai em outra coluna', () => {
    assert.equal(catalogPriceFor({ ...catalog, priceUSDPersonal: 1500 }, 'USD', 'PERSONAL_DISTRIBUTOR'), 1500)
    assert.equal(catalogPriceFor(catalog, 'USD', 'PERSONAL_DISTRIBUTOR'), undefined)
    assert.equal(catalogPriceFor({ ...catalog, priceUSDPersonal: 1500 }, 'USD', 'DISTRIBUTOR'), 2100)
  })
})

describe('tabela Karl Storz', () => {
  it('só existe em euro', () => {
    assert.equal(resolvePriceTier('EUR', 'KARL_STORZ'), 'KARL_STORZ')
    assert.equal(resolvePriceTier('USD', 'KARL_STORZ'), 'FINAL')
    assert.equal(catalogPriceFor(catalog, 'EUR', 'KARL_STORZ'), 1900)
    assert.equal(catalogPriceFor(catalog, 'EUR', 'FINAL'), 2500)
  })

  it('não troca preço que falta pelo final', () => {
    assert.equal(catalogPriceFor({ ...catalog, priceEURKarlStorz: null }, 'EUR', 'KARL_STORZ'), null)
  })

  it('reconhece o cliente pelo nome ou pela instituição', () => {
    assert.ok(isKarlStorzClient({ name: 'KARL STORZ SE & Co. KG', institution: null }))
    assert.ok(isKarlStorzClient({ name: 'Ana', institution: 'Karl Storz' }))
    assert.ok(!isKarlStorzClient({ name: 'Karl Souza', institution: 'Storz Clinic' }))
  })

  it('separa o produto que só existe para ela', () => {
    assert.ok(isKarlStorzOnly({ priceBRL: null, priceUSD: null, priceEUR: null, priceEURKarlStorz: 10 }))
    assert.ok(!isKarlStorzOnly(catalog))
    assert.ok(!isKarlStorzOnly({ priceBRL: null, priceUSD: null, priceEUR: null, priceEURKarlStorz: null }))
  })
})

describe('tabela Marketing Representative', () => {
  it('tem coluna própria, só em dólar', () => {
    assert.equal(catalogPriceFor(catalog, 'USD', 'MARKETING_REPRESENTATIVE'), 3600)
    assert.equal(catalogPriceFor({ ...catalog, priceUSDMarketing: null }, 'USD', 'MARKETING_REPRESENTATIVE'), null)
    assert.equal(resolvePriceTier('EUR', 'MARKETING_REPRESENTATIVE'), 'FINAL')
  })
})

describe('priceTierLabel', () => {
  it('nomeia a tabela de distribuidor junto da moeda', () => {
    assert.equal(priceTierLabel('USD', 'DISTRIBUTOR'), 'USD (distribuidor)')
    assert.equal(priceTierLabel('EUR', 'FINAL'), 'EUR')
  })
})

describe('visiblePriceTier', () => {
  it('mostra a tabela pessoal só ao dono; para os outros é distribuidor', () => {
    assert.equal(visiblePriceTier('PERSONAL_DISTRIBUTOR', true), 'PERSONAL_DISTRIBUTOR')
    assert.equal(visiblePriceTier('PERSONAL_DISTRIBUTOR', false), 'DISTRIBUTOR')
  })

  it('não mexe nas tabelas que são de todos', () => {
    assert.equal(visiblePriceTier('FINAL', false), 'FINAL')
    assert.equal(visiblePriceTier('DISTRIBUTOR', false), 'DISTRIBUTOR')
  })
})

describe('personalTableName', () => {
  it('leva o primeiro nome do dono', () => {
    assert.equal(personalTableName('  Maria Souza Lima '), 'Distribuidor USD (Maria)')
    assert.equal(personalTableName('Maria Souza Lima', 'EN'), 'Distributor USD (Maria)')
  })
})

describe('hasSpecialPrice', () => {
  it('reconhece desconto negociado, que o documento mostra riscado', () => {
    assert.equal(hasSpecialPrice({ listPrice: 3000, unitPrice: 2500 }), true)
  })

  it('preço customizado maior não é especial, é só o preço do item', () => {
    assert.equal(hasSpecialPrice({ listPrice: 3000, unitPrice: 3500 }), false)
  })

  it('preço igual ao de tabela não é especial', () => {
    assert.equal(hasSpecialPrice({ listPrice: 3000, unitPrice: 3000 }), false)
  })

  it('item sem preço de tabela não tem com o que comparar', () => {
    assert.equal(hasSpecialPrice({ listPrice: null, unitPrice: 800 }), false)
  })
})

describe('reajuste de preço', () => {
  it('aplica a porcentagem e arredonda para cima, sem centavos', () => {
    assert.equal(adjustedPrice(2874.63, 10), 3163)
    assert.equal(adjustedPrice(1000, -10), 900)
    assert.equal(adjustedPrice(100, 10), 110)
    assert.equal(adjustedPrice(999.99, 3.5), 1035)
  })

  it('o sentido escolhido dá o sinal ao número digitado', () => {
    assert.equal(adjustmentPercent('10', 'up'), 10)
    assert.equal(adjustmentPercent(' 3,5 ', 'down'), -3.5)
  })

  it('recusa sinal digitado, zero, texto e valor fora do limite do sentido', () => {
    for (const input of ['', '-5', '+5', '0', 'abc', '1,234']) assert.equal(adjustmentPercent(input, 'up'), null)
    assert.equal(adjustmentPercent('200', 'up'), 200)
    assert.equal(adjustmentPercent('201', 'up'), null)
    assert.equal(adjustmentPercent('90', 'down'), -90)
    assert.equal(adjustmentPercent('91', 'down'), null)
  })

  it('cada tabela aponta pra uma coluna diferente do catálogo', () => {
    const columns = PRICE_TABLES.map((t) => t.column)
    assert.equal(new Set(columns).size, columns.length)
    assert.equal(findPriceTable('USD_DISTRIBUTOR')?.column, 'priceUSDDistributor')
    assert.equal(findPriceTable('NAO_EXISTE'), undefined)
  })
})

describe('oldPriceFor', () => {
  const product = { oldPriceUSD: '5786.10', oldPriceEUR: '3971.46', oldPriceBRL: null }

  it('pega o preço antigo da moeda do orçamento', () => {
    assert.equal(oldPriceFor(product, 'USD'), 5786.1)
    assert.equal(oldPriceFor(product, 'EUR'), 3971.46)
  })

  it('volta null quando não há preço antigo naquela moeda', () => {
    assert.equal(oldPriceFor(product, 'BRL'), null)
    assert.equal(oldPriceFor({ oldPriceUSD: '0', oldPriceEUR: undefined, oldPriceBRL: '' }, 'USD'), null)
  })
})

describe('oldPricePromoHolds', () => {
  it('vale enquanto o cobrado não passa do antigo', () => {
    assert.equal(oldPricePromoHolds(338, 330), true)
    assert.equal(oldPricePromoHolds(338, 338), true)
    assert.equal(oldPricePromoHolds(338, 353), false)
    assert.equal(oldPricePromoHolds(null, 353), false)
    assert.equal(oldPricePromoHolds(undefined, 353), false)
  })
})

describe('oldPricePromoAllowed', () => {
  it('só libera a promoção na tabela final', () => {
    assert.equal(oldPricePromoAllowed('FINAL'), true)
    assert.equal(oldPricePromoAllowed('DISTRIBUTOR'), false)
    assert.equal(oldPricePromoAllowed('PERSONAL_DISTRIBUTOR'), false)
  })
})
