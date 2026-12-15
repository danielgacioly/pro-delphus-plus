import { clientPrefixLabel, rentalPeriodLabel, type RentalPeriodUnit } from '@prodelphusplus/shared'
import { renderPdf } from './browser.js'
import { COMPANY, SIGNATURE_CSS, logoDataUri, signatureCardMarkup, type QuotePdfSignature } from './pdf.js'
import { formatMoney } from './quoteI18n.js'
import { escapeHtml } from './html.js'

type RentalLanguage = 'PT' | 'EN'

const LABELS: Record<
  RentalLanguage,
  {
    quote: string
    to: string
    item: string
    qty: string
    description: string
    included: string
    monthlyPrice: string
    period: string
    total: string
    defaultJobTitle: string
  }
> = {
  PT: {
    quote: 'Orçamento de Aluguel',
    to: 'Para',
    item: 'Item',
    qty: 'Qtd.',
    description: 'Descrição',
    included: 'Incluso',
    monthlyPrice: 'Valor mensal (unid.)',
    period: 'Prazo',
    total: 'Total',
    defaultJobTitle: 'Assistente de Vendas',
  },
  EN: {
    quote: 'Rental Quote',
    to: 'To',
    item: 'Item',
    qty: 'Qty.',
    description: 'Description',
    included: 'Included',
    monthlyPrice: 'Monthly price (each)',
    period: 'Term',
    total: 'Total',
    defaultJobTitle: 'Sales Assistant',
  },
}

export interface RentalQuotePdfItem {
  title: string
  includes: string | null
  quantity: number
  /** Valor mensal da tabela — só aparece riscado quando o cobrado é diferente. */
  listPrice: number
  unitPrice: number
  lineTotal: number
}

export interface RentalQuotePdfData {
  quoteNumber: string
  language: RentalLanguage
  clientPrefix: 'NONE' | 'MR' | 'MS'
  clientName: string
  clientCountry: string | null
  notes: string | null
  periodUnit: RentalPeriodUnit
  periods: number
  items: RentalQuotePdfItem[]
  total: number
  signature: QuotePdfSignature
}

function renderHtml(data: RentalQuotePdfData) {
  const t = LABELS[data.language]
  const money = (value: number) => formatMoney(value, 'BRL', data.language)
  const term = rentalPeriodLabel(data.periodUnit, data.periods, data.language)

  const rows = data.items
    .map((item, index) => {
      const negotiated = item.unitPrice !== item.listPrice
      const body = item.includes
        ? `<strong>${escapeHtml(item.title)}</strong><br /><span class="incl">${escapeHtml(t.included)}: ${escapeHtml(item.includes)}</span>`
        : `<strong>${escapeHtml(item.title)}</strong>`
      return `
        <tr>
          <td class="num">${index + 1}</td>
          <td class="num">${item.quantity}</td>
          <td>${body}</td>
          <td class="num">${negotiated ? `<span class="struck">${money(item.listPrice)}</span><br />` : ''}${money(item.unitPrice)}</td>
          <td class="num">${escapeHtml(term)}</td>
          <td class="num total-cell">${money(item.lineTotal)}</td>
        </tr>`
    })
    .join('')

  const prefix = clientPrefixLabel(data.clientPrefix, data.clientCountry, data.language)
  const toLine = [prefix, data.clientName].filter(Boolean).join(' ')
  const notesInner = data.notes ? escapeHtml(data.notes).replace(/\n/g, '<br />') : ''

  return `<!doctype html>
<html lang="${data.language.toLowerCase()}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; color: #1a1a1a; margin: 0; padding: 36px 40px; font-size: 13px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; margin-bottom: 10px; }
  .company { display: flex; align-items: center; gap: 14px; }
  .company .logo img { width: 78px; height: auto; display: block; }
  .company-name { font-size: 15px; font-weight: 700; margin-bottom: 2px; }
  .company-meta { font-size: 10.5px; color: #4a4a4a; line-height: 1.5; }
  .quote-title { text-align: right; }
  .quote-label { font-size: 26px; font-weight: 800; line-height: 1; border-bottom: 3px solid #ef1818; padding-bottom: 4px; display: inline-block; }
  .quote-number { font-size: 16px; font-weight: 700; margin-top: 4px; }
  .to-line { font-size: 13px; font-weight: 700; margin: 6px 0 16px; }
  table.items { width: 100%; border-collapse: collapse; }
  table.items th { text-align: left; font-size: 10.5px; text-transform: uppercase; background: #f1efe9; border: 1px solid #d8d5cb; padding: 8px; }
  table.items td { padding: 8px; font-size: 12px; border: 1px solid #e5e3da; vertical-align: middle; }
  table.items .num { text-align: center; white-space: nowrap; }
  table.items .total-cell { color: #ef1818; font-weight: 700; text-align: right; }
  table.items .incl { font-size: 11px; color: #4a4a4a; line-height: 1.5; }
  table.items .struck { color: #8a8a8a; text-decoration: line-through; }
  table.items .totals-label { text-align: right; font-weight: 800; }
  table.items tr.grand td { font-weight: 800; }
  table.items .notes-cell { font-size: 10.5px; font-weight: 400; color: #4a4a4a; line-height: 1.6; vertical-align: top; text-align: left; }
  .signature { margin-top: 40px; }
  ${SIGNATURE_CSS}
</style>
</head>
<body>
  <header>
    <div class="company">
      <div class="logo"><img src="${logoDataUri}" alt="Pro Delphus" /></div>
      <div>
        <div class="company-name">${escapeHtml(COMPANY.name)}</div>
        <div class="company-meta">${escapeHtml(COMPANY.cnpj)}</div>
        <div class="company-meta">${escapeHtml(COMPANY.addressLine1)}</div>
        <div class="company-meta">${escapeHtml(COMPANY.addressLine2)}</div>
        <div class="company-meta">${escapeHtml(COMPANY.phone)}</div>
      </div>
    </div>
    <div class="quote-title">
      <div class="quote-label">${t.quote}</div>
      <div class="quote-number">#${escapeHtml(data.quoteNumber)}</div>
    </div>
  </header>

  <div class="to-line">${t.to}: ${escapeHtml(toLine)}</div>

  <table class="items">
    <thead>
      <tr>
        <th class="num">${t.item}</th>
        <th class="num">${t.qty}</th>
        <th>${t.description}</th>
        <th class="num">${t.monthlyPrice}</th>
        <th class="num">${t.period}</th>
        <th class="num">${t.total}</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
    <tbody>
      <tr class="grand">
        <td colspan="4" class="notes-cell">${notesInner}</td>
        <td class="totals-label">${t.total}</td>
        <td class="num total-cell">${money(data.total)}</td>
      </tr>
    </tbody>
  </table>

  ${
    data.signature.signatureImageDataUri
      ? `<div class="signature"><div class="sig-signature"><img src="${data.signature.signatureImageDataUri}" alt="" /></div></div>`
      : signatureCardMarkup(data.signature, t.defaultJobTitle)
  }
</body>
</html>`
}

export async function generateRentalQuotePdf(data: RentalQuotePdfData): Promise<Buffer> {
  return renderPdf(renderHtml(data), { format: 'A4', printBackground: true, margin: { top: '0', bottom: '0' } })
}
