import ExcelJS from 'exceljs'
import { COMPANY } from './pdf.js'
import {
  PRICE_LIST_TITLE,
  priceColumns,
  priceListMeta,
  priceListSections,
  type PriceListData,
  type PriceListProduct,
} from './priceList.js'
import { HEADER_FILL, INK, RED, colLetter, thinBorder } from './xlsx.js'

const FONT = 'Arial'
const MUTED = 'FF4A4A4A'
const KIND_INK = 'FF6A6A6A'
const SECTOR_LINE = 'FFD8D5CB'

const LINE_HEIGHT = 12
const ROW_PADDING = 8
const MAX_ROW_HEIGHT = 409
/** Recuo do texto na célula, em caracteres, e o quanto ele tira da largura útil. */
const INDENT = 1
const INDENT_WIDTH = 2

interface TextColumn {
  header: string
  width: number
  valueOf: (product: PriceListProduct) => string
  font: Partial<ExcelJS.Font>
}

function textColumns({ columns }: PriceListData): TextColumn[] {
  const onlyName = !columns.description && !columns.components
  const detail = { size: 9, color: { argb: MUTED } }
  return [
    { header: 'SKU', width: 11, valueOf: (p) => p.sku, font: { size: 10, bold: true, color: { argb: INK } } },
    {
      header: 'Nome',
      width: onlyName ? 60 : 28,
      valueOf: (p) => p.name,
      font: { size: 10, color: { argb: INK } },
    },
    ...(columns.description
      ? [{ header: 'Descrição', width: 48, valueOf: (p: PriceListProduct) => p.description ?? '—', font: detail }]
      : []),
    ...(columns.components
      ? [{ header: 'Componentes', width: 34, valueOf: (p: PriceListProduct) => p.components ?? '—', font: detail }]
      : []),
  ]
}

/** Quantas linhas o texto ocupa quebrando por palavra numa coluna de `width` caracteres. */
export function wrappedLineCount(text: string, width: number): number {
  return text.split('\n').reduce((total, paragraph) => {
    let lines = 1
    let used = 0
    for (const word of paragraph.split(/\s+/)) {
      const needed = used === 0 ? word.length : used + 1 + word.length
      if (needed <= width) {
        used = needed
        continue
      }
      if (used > 0) lines++
      lines += Math.floor((word.length - 1) / width)
      used = ((word.length - 1) % width) + 1
    }
    return total + lines
  }, 0)
}

/** Código só de algarismos vai como número: como texto, o Excel marca a célula com alerta. */
function skuValue(sku: string): string | number {
  return String(Number(sku)) === sku ? Number(sku) : sku
}

export async function generatePriceListXlsx(data: PriceListData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(PRICE_LIST_TITLE, {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  })

  const texts = textColumns(data)
  const prices = priceColumns(data)
  const lastCol = texts.length + prices.length
  sheet.columns = [
    ...texts.map(({ width }) => ({ width })),
    ...prices.map(({ header }) => ({ width: Math.max(17, header.length + 4) })),
  ]

  const companyLines = [COMPANY.name, COMPANY.cnpj, COMPANY.website]
  const titleLines = [PRICE_LIST_TITLE, ...priceListMeta(data)]
  companyLines.forEach((line, index) => {
    const row = sheet.getRow(index + 1)
    row.height = [28, 14, 20][index]
    const company = row.getCell(1)
    company.value = line
    company.font = { name: FONT, size: index === 0 ? 14 : 9, bold: index === 0, color: { argb: index === 0 ? INK : MUTED } }
    company.alignment = { vertical: index === 0 ? 'middle' : 'top' }
    const title = row.getCell(lastCol)
    title.value = titleLines[index]
    title.font = { name: FONT, size: index === 0 ? 20 : 9, bold: index === 0, color: { argb: index === 0 ? INK : MUTED } }
    title.alignment = { vertical: index === 0 ? 'middle' : 'top', horizontal: 'right' }
  })
  for (let col = 1; col <= lastCol; col++) {
    sheet.getCell(companyLines.length, col).border = { bottom: { style: 'thick', color: { argb: RED } } }
  }

  let rowIndex = companyLines.length + 2

  for (const { sector, groups } of priceListSections(data.products)) {
    const sectorRow = sheet.getRow(rowIndex++)
    sectorRow.height = 20
    sectorRow.getCell(1).value = sector.toUpperCase()
    for (let col = 1; col <= lastCol; col++) {
      const cell = sectorRow.getCell(col)
      cell.font = { name: FONT, size: 12, bold: true, color: { argb: INK } }
      cell.alignment = { vertical: 'middle' }
      cell.border = { bottom: { style: 'thin', color: { argb: SECTOR_LINE } } }
    }

    for (const { kind, label, products } of groups) {
      const kindRow = sheet.getRow(rowIndex++)
      kindRow.height = 20
      const kindCell = kindRow.getCell(1)
      kindCell.value = label.toUpperCase()
      kindCell.font = { name: FONT, size: 9, bold: true, color: { argb: KIND_INK } }
      kindCell.alignment = { vertical: 'middle' }

      // Peça não tem componentes: a última coluna de texto ocupa o lugar deles,
      // e os preços continuam alinhados com os dos modelos completos.
      const spansComponents = data.columns.components && kind === 'COMPONENT'
      const visible = spansComponents ? texts.slice(0, -1) : texts
      const widthOf = (index: number) =>
        spansComponents && index === visible.length - 1 ? texts[index].width + texts[index + 1].width : texts[index].width
      const mergeSpan = (row: number) => {
        if (spansComponents) sheet.mergeCells(row, visible.length, row, texts.length)
      }

      const headerRow = sheet.getRow(rowIndex)
      headerRow.height = 20
      visible.forEach((column, index) => (headerRow.getCell(index + 1).value = column.header.toUpperCase()))
      prices.forEach((column, index) => (headerRow.getCell(texts.length + index + 1).value = column.header.toUpperCase()))
      for (let col = 1; col <= lastCol; col++) {
        const cell = headerRow.getCell(col)
        cell.font = { name: FONT, size: 9, bold: true, color: { argb: INK } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
        cell.border = thinBorder
        cell.alignment = { vertical: 'middle', horizontal: col > texts.length ? 'right' : 'left', indent: INDENT }
      }
      mergeSpan(rowIndex++)

      for (const product of products) {
        const row = sheet.getRow(rowIndex)
        const lineCounts = visible.map((column, index) => wrappedLineCount(column.valueOf(product), widthOf(index) - INDENT_WIDTH))
        row.height = Math.min(MAX_ROW_HEIGHT, Math.max(...lineCounts) * LINE_HEIGHT + ROW_PADDING)
        texts.forEach((column, index) => {
          const cell = row.getCell(index + 1)
          if (index < visible.length) cell.value = index === 0 ? skuValue(product.sku) : column.valueOf(product)
          cell.font = { name: FONT, ...column.font }
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: INDENT }
          cell.border = thinBorder
        })
        prices.forEach(({ currency, priceOf }, index) => {
          const price = priceOf(product)
          const cell = row.getCell(texts.length + index + 1)
          cell.value = price === null ? '—' : Number(price)
          cell.numFmt = `"${currency}" #,##0.00`
          cell.font = { name: FONT, size: 10, color: { argb: INK } }
          cell.alignment = { vertical: 'middle', horizontal: 'right', indent: INDENT }
          cell.border = thinBorder
        })
        mergeSpan(rowIndex++)
      }
      rowIndex++
    }
  }

  sheet.pageSetup.printArea = `A1:${colLetter(lastCol)}${Math.max(rowIndex - 2, companyLines.length)}`

  return Buffer.from(await workbook.xlsx.writeBuffer())
}
