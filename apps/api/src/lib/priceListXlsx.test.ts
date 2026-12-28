import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import type { PriceListData, PriceListProduct } from './priceList.js'
import { generatePriceListXlsx, wrappedLineCount } from './priceListXlsx.js'

const product = (overrides: Partial<PriceListProduct>): PriceListProduct => ({
  sku: '100',
  name: 'MODELO',
  description: 'Descrição',
  components: null,
  sectors: ['Setor'],
  kind: 'COMPLETE_MODEL',
  priceBRL: '1500',
  priceUSD: '300',
  priceEUR: null,
  priceUSDDistributor: '215',
  priceUSDPersonal: null,
  ...overrides,
})

const data: PriceListData = {
  products: [product({ components: 'PEÇA' }), product({ sku: '0101', name: 'PEÇA', kind: 'COMPONENT', priceBRL: '90' })],
  columns: { description: true, components: true, brl: true, usd: true, eur: true, usdDistributor: false },
  personalTable: null,
  search: null,
  generatedAt: new Date(0),
}

async function readSheet(overrides: Partial<PriceListData> = {}) {
  const workbook = new ExcelJS.Workbook()
  const file = await generatePriceListXlsx({ ...data, ...overrides })
  await workbook.xlsx.load(file as unknown as ExcelJS.Buffer)
  return workbook.worksheets[0]
}

function rowsWith(sheet: ExcelJS.Worksheet, column: number, value: unknown) {
  return (sheet.getRows(1, sheet.rowCount) ?? []).filter((row) => row.getCell(column).value === value)
}

describe('generatePriceListXlsx', () => {
  it('mantém cada preço na mesma coluna em modelos completos e peças', async () => {
    const sheet = await readSheet()
    assert.equal(rowsWith(sheet, 5, 'FINAL BRL').length, 2)
    const [model] = rowsWith(sheet, 2, 'MODELO')
    const [part] = rowsWith(sheet, 2, 'PEÇA')
    assert.equal(model.getCell(5).value, 1500)
    assert.equal(part.getCell(5).value, 90)
    assert.equal(part.getCell(5).numFmt, '"BRL" #,##0.00')
    assert.equal(part.getCell(4).master.address, part.getCell(3).address)
  })

  it('mostra travessão quando não há preço e preserva o zero à esquerda do código', async () => {
    const sheet = await readSheet()
    assert.equal(rowsWith(sheet, 2, 'MODELO')[0].getCell(7).value, '—')
    assert.equal(rowsWith(sheet, 1, '0101').length, 1)
    assert.equal(rowsWith(sheet, 1, 100).length, 1)
  })

  it('só leva as tabelas de distribuidor quando pedidas', async () => {
    const headers = (sheet: ExcelJS.Worksheet) => rowsWith(sheet, 1, 'SKU')[0].values as unknown[]
    assert.ok(!headers(await readSheet()).some((h) => String(h).includes('DISTRIBUIDOR')))
    const full = await readSheet({
      columns: { ...data.columns, usdDistributor: true },
      personalTable: 'Distribuidor USD (Ana)',
    })
    assert.deepEqual(headers(full).slice(-2), ['DISTRIBUIDOR USD', 'DISTRIBUIDOR USD (ANA)'])
  })

  it('gera o arquivo mesmo sem nenhum produto', async () => {
    const sheet = await readSheet({ products: [] })
    assert.equal(sheet.getCell('A1').value, 'Pro Delphus Simuladores Cirúrgicos')
  })
})

describe('wrappedLineCount', () => {
  it('quebra por palavra, não no meio dela', () => {
    assert.equal(wrappedLineCount('aaaa bbbb', 9), 1)
    assert.equal(wrappedLineCount('aaaa bbbb', 8), 2)
  })

  it('conta quebras de linha do texto e palavras maiores que a coluna', () => {
    assert.equal(wrappedLineCount('a\nb', 10), 2)
    assert.equal(wrappedLineCount('a'.repeat(25), 10), 3)
    assert.equal(wrappedLineCount('', 10), 1)
  })
})
