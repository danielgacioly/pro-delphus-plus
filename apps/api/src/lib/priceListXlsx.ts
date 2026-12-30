import ExcelJS from 'exceljs'
import { COMPANY } from './pdf.js'
import type { PriceListDocument, PriceListProduct, PriceListSection } from './priceList.js'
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
/** Limite do Excel para o nome de uma aba. */
const MAX_SHEET_NAME = 31

interface TextColumn {
  header: string
  width: number
  valueOf: (product: PriceListProduct) => string
  font: Partial<ExcelJS.Font>
}

function textColumns({ headers, codeOf }: PriceListDocument): TextColumn[] {
  const onlyName = !headers.description && !headers.components
  const detail = { size: 9, color: { argb: MUTED } }
  return [
    { header: headers.code, width: 13, valueOf: codeOf, font: { size: 10, bold: true, color: { argb: INK } } },
    {
      header: headers.name,
      width: onlyName ? 60 : 28,
      valueOf: (p) => p.name,
      font: { size: 10, color: { argb: INK } },
    },
    ...(headers.description
      ? [
          {
            header: headers.description,
            width: headers.components ? 48 : 70,
            valueOf: (p: PriceListProduct) => p.description ?? '—',
            font: detail,
          },
        ]
      : []),
    ...(headers.components
      ? [{ header: headers.components, width: 34, valueOf: (p: PriceListProduct) => p.components ?? '—', font: detail }]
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

/**
 * Nome de aba para um setor: sem os caracteres que o Excel recusa e, se passar
 * do limite, encurtado pela parte que ainda o identifica.
 */
function sheetName(title: string, taken: Set<string>, fallback: string): string {
  // O Excel também recusa nome vazio e apóstrofo nas pontas.
  // "c/" e "w/" por extenso: a barra não pode ir no nome e viraria "c-".
  const spelled = title.replace(/\bc\//g, 'com').replace(/\bw\//g, 'with')
  let name = spelled.replace(/[[\]:*?/\\]/g, '-').replace(/^['\s]+|['\s]+$/g, '') || fallback
  if (name.length > MAX_SHEET_NAME) {
    const inParentheses = name.match(/\((?:módulo )?([^)]*?)(?: module)?\)$/)?.[1]
    if (inParentheses) name = `${name.split(' ')[0]} ${inParentheses}`
  }
  if (name.length > MAX_SHEET_NAME) {
    // Corta entre palavras e tira o que sobrar pendurado no fim ("de", "-", "for").
    name = name
      .slice(0, MAX_SHEET_NAME + 1)
      .replace(/\s+\S*$/, '')
      .replace(/(\s+(-|e|de|do|da|para|com|and|of|for|with))+$/i, '')
  }

  let unique = name.slice(0, MAX_SHEET_NAME)
  for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name.slice(0, MAX_SHEET_NAME - 3)} ${n}`
  taken.add(unique.toLowerCase())
  return unique
}

/** Código só de algarismos vai como número: como texto, o Excel marca a célula com alerta. */
function codeValue(code: string): string | number {
  return String(Number(code)) === code ? Number(code) : code
}

/** Uma aba por seção; cada uma leva o cabeçalho, para sair completa na impressão. */
export async function generatePriceListXlsx(document: PriceListDocument): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const taken = new Set<string>()
  const sections = document.sections.length > 0 ? document.sections : [{ title: null, groups: [] }]
  const fallback = document.language === 'pt' ? 'Outros' : 'Others'
  for (const section of sections) {
    addSheet(workbook, sheetName(section.title ?? document.title, taken, fallback), document, section)
  }
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

function addSheet(workbook: ExcelJS.Workbook, name: string, document: PriceListDocument, section: PriceListSection) {
  const sheet = workbook.addWorksheet(name, {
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

  const texts = textColumns(document)
  const { prices } = document
  const lastCol = texts.length + prices.length
  sheet.columns = [
    ...texts.map(({ width }) => ({ width })),
    ...prices.map(({ header }) => ({ width: Math.max(17, header.length + 4) })),
  ]

  const companyLines = [COMPANY.name, document.registration, COMPANY.website]
  const titleLines = [document.title, ...document.meta]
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

  const { title, groups } = section
  if (title) {
    const sectionRow = sheet.getRow(rowIndex++)
    sectionRow.height = 20
    sectionRow.getCell(1).value = title.toUpperCase()
    for (let col = 1; col <= lastCol; col++) {
      const cell = sectionRow.getCell(col)
      cell.font = { name: FONT, size: 12, bold: true, color: { argb: INK } }
      cell.alignment = { vertical: 'middle' }
      cell.border = { bottom: { style: 'thin', color: { argb: SECTOR_LINE } } }
    }
  }

  for (const { label, showComponents, products } of groups) {
    if (label) {
      const labelRow = sheet.getRow(rowIndex++)
      labelRow.height = 20
      const labelCell = labelRow.getCell(1)
      labelCell.value = label.toUpperCase()
      labelCell.font = { name: FONT, size: 9, bold: true, color: { argb: KIND_INK } }
      labelCell.alignment = { vertical: 'middle' }
    }

    // Peça não tem componentes: a última coluna de texto ocupa o lugar deles,
    // e os preços continuam alinhados com os dos modelos completos.
    const spansComponents = document.headers.components !== null && !showComponents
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
        if (index < visible.length) cell.value = index === 0 ? codeValue(document.codeOf(product)) : column.valueOf(product)
        cell.font = { name: FONT, ...column.font }
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: INDENT }
        cell.border = thinBorder
      })
      prices.forEach(({ currency, priceOf }, index) => {
        const price = priceOf(product)
        const cell = row.getCell(texts.length + index + 1)
        cell.value = price === null ? '—' : Number(price)
        cell.numFmt = `"${currency}" ${Number(price) % 1 ? '#,##0.00' : '#,##0'}`
        cell.font = { name: FONT, size: 10, color: { argb: INK } }
        cell.alignment = { vertical: 'middle', horizontal: 'right', indent: INDENT }
        cell.border = thinBorder
      })
      mergeSpan(rowIndex++)
    }
    rowIndex++
  }

  sheet.pageSetup.printArea = `A1:${colLetter(lastCol)}${Math.max(rowIndex - 2, companyLines.length)}`
}
