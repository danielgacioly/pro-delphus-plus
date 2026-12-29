import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { catalogPriceList, karlStorzPriceList, type PriceListData, type PriceListDocument, type PriceListProduct } from './priceList.js'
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
  priceUSDMarketing: '360',
  karlStorzCode: null,
  priceEURKarlStorz: null,
  ...overrides,
})

const data: PriceListData = {
  language: 'PT',
  products: [product({ components: 'PEÇA' }), product({ sku: '0101', name: 'PEÇA', kind: 'COMPONENT', priceBRL: '90' })],
  columns: { description: true, components: true, brl: true, usd: true, eur: true, usdDistributor: false, usdMarketing: false },
  personalTable: null,
  search: null,
  generatedAt: new Date(0),
}

const readSheet = (overrides: Partial<PriceListData> = {}) => readDocument(catalogPriceList({ ...data, ...overrides }))

const readDocument = async (document: PriceListDocument) => (await readWorkbook(document)).worksheets[0]

async function readWorkbook(document: PriceListDocument) {
  const workbook = new ExcelJS.Workbook()
  const file = await generatePriceListXlsx(document)
  await workbook.xlsx.load(file as unknown as ExcelJS.Buffer)
  return workbook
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
    assert.equal(part.getCell(5).numFmt, '"BRL" #,##0')
    assert.equal(part.getCell(4).master.address, part.getCell(3).address)
  })

  it('mostra travessão quando não há preço e preserva o zero à esquerda do código', async () => {
    const sheet = await readSheet()
    assert.equal(rowsWith(sheet, 2, 'MODELO')[0].getCell(7).value, '—')
    assert.equal(rowsWith(sheet, 1, '0101').length, 1)
    assert.equal(rowsWith(sheet, 1, 100).length, 1)
  })

  it('só leva as tabelas que não são a final quando pedidas', async () => {
    const headers = (sheet: ExcelJS.Worksheet) => rowsWith(sheet, 1, 'SKU')[0].values as unknown[]
    assert.deepEqual(headers(await readSheet()).slice(-3), ['FINAL BRL', 'FINAL USD', 'FINAL EUR'])
    const full = await readSheet({
      columns: { ...data.columns, usdDistributor: true, usdMarketing: true },
      personalTable: 'Distribuidor USD (Ana)',
    })
    assert.deepEqual(headers(full).slice(-3), [
      'DISTRIBUIDOR USD',
      'REPRESENTANTE DE MARKETING',
      'DISTRIBUIDOR USD (ANA)',
    ])
    assert.equal(rowsWith(full, 2, 'MODELO')[0].getCell(9).value, 360)
  })

  it('sem a coluna do distribuidor, a tabela pessoal sai sem o nome de quem exporta', async () => {
    const document = catalogPriceList({ ...data, language: 'EN', personalTable: 'Distributor USD (Ana)' })
    assert.equal(document.prices.at(-1)?.header, 'Distributor USD')
  })

  it('só mostra centavos quando o preço tem', async () => {
    const sheet = await readSheet({ products: [product({ priceBRL: '1500', priceUSD: '299.5' })] })
    const [row] = rowsWith(sheet, 2, 'MODELO')
    assert.equal(row.getCell(5).numFmt, '"BRL" #,##0')
    assert.equal(row.getCell(6).numFmt, '"USD" #,##0.00')
  })

  it('põe cada setor numa aba, com nome que o Excel aceita e sem repetir', async () => {
    const sectors = [
      'Lab - Hemorrhoids',
      'Skin / Wound',
      'SIMONT - Otorhino Neuro Trainer (ENT and Skull Base module)',
      'SIMONT - Otorhino Neuro Trainer (Neuroendoscopy module)',
      'ENDOUROLOGY - Multifunctional Simulator',
      'Pelvic Bidigital Touch Examination',
      '',
    ]
    const workbook = await readWorkbook(catalogPriceList({ ...data, products: [product({ sectors })] }))
    assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), [
      'Outros',
      'ENDOUROLOGY - Multifunctional',
      'Lab - Hemorrhoids',
      'Pelvic Bidigital Touch',
      'SIMONT ENT and Skull Base',
      'SIMONT Neuroendoscopy',
      'Skin - Wound',
    ])
    for (const sheet of workbook.worksheets) {
      assert.equal(sheet.getCell('A1').value, 'Pro Delphus Simuladores Cirúrgicos')
      assert.equal(rowsWith(sheet, 2, 'MODELO').length, 1)
    }
  })

  it('em inglês, não deixa rótulo em português', async () => {
    const sheet = await readSheet({ language: 'EN', search: 'mod', columns: { ...data.columns, usdDistributor: true } })
    assert.equal(sheet.getCell('A2').value, 'CNPJ: 07.998.535/0001-42 - State Registration: 033901287')
    const values = new Set((sheet.getRows(1, sheet.rowCount) ?? []).flatMap((row) => row.values as unknown[]))
    for (const label of ['Price List', 'Filter: "mod"', 'COMPLETE MODELS', 'COMPONENTS / SPARE PARTS', 'NAME', 'DESCRIPTION']) {
      assert.ok(values.has(label), label)
    }
    assert.ok(values.has('DISTRIBUTOR USD'))
  })

  it('encurta nomes de setor em português sem perder o que os distingue', async () => {
    const sectors = [
      'Lab - Vasos Sanguíneos Obstruídos',
      'ENDOUROLOGIA - Procedimentos Penianos',
      'Traumato-Ortopedia Pediátrica - Perna',
      'Modelos de Sutura c/ Velcro para Neo-Knot',
      'SIMONT - Treinador Otorrino Neuro (módulo ORL e Base de Crânio)',
    ]
    const workbook = await readWorkbook(catalogPriceList({ ...data, products: [product({ sectors })] }))
    assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), [
      'ENDOUROLOGIA - Procedimentos',
      'Lab - Vasos Sanguíneos',
      'Modelos de Sutura com Velcro',
      'SIMONT ORL e Base de Crânio',
      'Traumato-Ortopedia Pediátrica',
    ])
  })

  it('gera o arquivo mesmo sem nenhum produto', async () => {
    const sheet = await readSheet({ products: [] })
    assert.equal(sheet.getCell('A1').value, 'Pro Delphus Simuladores Cirúrgicos')
  })
})

describe('lista da Karl Storz', () => {
  it('só leva os produtos com preço dela, uma vez cada, na ordem do código dela', async () => {
    const sheet = await readDocument(
      karlStorzPriceList({
        search: null,
        generatedAt: new Date(0),
        products: [
          product({ name: 'SEM CÓDIGO', priceEURKarlStorz: '30' }),
          product({ name: 'SEGUNDO', karlStorzCode: '27345B', priceEURKarlStorz: '20', sectors: ['A', 'B'] }),
          product({ name: 'FORA', karlStorzCode: '27345C' }),
          product({ name: 'PRIMEIRO', karlStorzCode: '27345A', priceEURKarlStorz: '10' }),
        ],
      }),
    )
    const [header] = rowsWith(sheet, 1, 'STORZ #')
    const rows = (sheet.getRows(header.number + 1, 3) ?? []).map((row) => [1, 2, 4].map((col) => row.getCell(col).value))
    assert.deepEqual(rows, [
      ['27345A', 'PRIMEIRO', 10],
      ['27345B', 'SEGUNDO', 20],
      ['', 'SEM CÓDIGO', 30],
    ])
    assert.equal(rowsWith(sheet, 2, 'FORA').length, 0)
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
