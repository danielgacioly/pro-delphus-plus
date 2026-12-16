import { clientPrefixLabel, type RentalPeriodUnit } from '@prodelphusplus/shared'
import { renderPdf } from './browser.js'
import { COMPANY, SIGNATURE_CSS, logoDataUri, signatureCardMarkup, type QuotePdfSignature } from './pdf.js'
import { formatMoney, skuLine } from './quoteI18n.js'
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
    components: string
    salePrice: string
    monthlyPrice: string
    photo: string
    noPhoto: string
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
    components: 'Componentes',
    salePrice: 'Preço de venda',
    monthlyPrice: 'Aluguel mensal (unid.)',
    photo: 'Foto',
    noPhoto: 'Foto indisponível no momento',
    total: 'Total',
    defaultJobTitle: 'Assistente de Vendas',
  },
  EN: {
    quote: 'Rental Quote',
    to: 'To',
    item: 'Item',
    qty: 'Qty.',
    description: 'Description',
    components: 'Components',
    salePrice: 'Sale price',
    monthlyPrice: 'Monthly rental (each)',
    photo: 'Photo',
    noPhoto: 'Photo not available at the moment',
    total: 'Total',
    defaultJobTitle: 'Sales Assistant',
  },
}

export interface RentalQuotePdfItem {
  title: string
  description: string | null
  /** Componentes (só modelo completo) — saem colados à descrição. */
  components: string | null
  /** Código do produto — sai como "Cod. …" no fim do item. */
  sku: string
  quantity: number
  /** Preço de venda em reais, só referência. Null quando o produto não tem. */
  salePrice: number | null
  /** Valor mensal do aluguel por unidade (digitado no orçamento). */
  unitPrice: number
  lineTotal: number
  /** Foto principal do produto (data URI), quando houver. */
  photoDataUri: string | null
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

  const rows = data.items
    .map((item, index) => {
      const body = [item.description?.trim(), item.components ? `${t.components}: ${item.components}` : null]
        .filter(Boolean)
        .join('\n')
      const text = body
        ? `<strong>${escapeHtml(item.title)}</strong> - ${escapeHtml(body).replace(/\n/g, '<br />')}`
        : `<strong>${escapeHtml(item.title)}</strong>`
      return `
        <tr>
          <td class="num">${index + 1}</td>
          <td class="num">${item.quantity}</td>
          <td>${text}<br /><span class="sku">${escapeHtml(skuLine(item.sku))}</span></td>
          <td class="photo-cell">${
            item.photoDataUri ? `<img src="${item.photoDataUri}" alt="" />` : `<span class="no-photo">${escapeHtml(t.noPhoto)}</span>`
          }</td>
          <td class="num">${item.salePrice === null ? '—' : money(item.salePrice)}</td>
          <td class="num rent-cell">${money(item.unitPrice)}</td>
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
  .photo-cell { text-align: center; width: 64px; }
  .photo-cell .no-photo { font-size: 9px; line-height: 1.3; color: #8a8a8a; }
  .photo-cell img { max-width: 56px; max-height: 56px; object-fit: contain; }
  table.items .sku { font-size: 10.5px; color: #8a8a8a; }
  table.items .rent-cell { font-weight: 700; }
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
        <th>${t.photo}</th>
        <th class="num">${t.salePrice}</th>
        <th class="num">${t.monthlyPrice}</th>
        <th class="num">${t.total}</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
    <tbody>
      <tr class="grand">
        <td colspan="5" class="notes-cell">${notesInner}</td>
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
