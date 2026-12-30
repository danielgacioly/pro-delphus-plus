import { formatAmount } from '@prodelphusplus/shared'
import { COMPANY } from './pdf.js'
import { escapeHtml } from './html.js'
import { renderPdf } from './browser.js'
import type { PriceListDocument } from './priceList.js'

function formatPrice(value: string | null, currency: string) {
  return value === null ? '—' : `${currency} ${formatAmount(value).replace(/\.00$/, '')}`
}

function renderHtml({ language, title, meta, registration, headers, codeOf, prices, sections }: PriceListDocument) {
  const sectionsHtml = sections
    .map((section) => {
      const groupsHtml = section.groups
        .map((group) => {
          const rows = group.products
            .map(
              (product) => `
                <tr>
                  <td class="sku">${escapeHtml(codeOf(product))}</td>
                  <td class="name">${escapeHtml(product.name)}</td>
                  ${headers.description ? `<td class="desc">${escapeHtml(product.description ?? '—')}</td>` : ''}
                  ${group.showComponents ? `<td class="desc">${escapeHtml(product.components ?? '—')}</td>` : ''}
                  ${prices.map((c) => `<td class="num">${formatPrice(c.priceOf(product), c.currency)}</td>`).join('')}
                </tr>`,
            )
            .join('')

          return `
            <div class="kind-block">
              ${group.label ? `<h3>${escapeHtml(group.label)}</h3>` : ''}
              <table>
                <thead>
                  <tr>
                    <th>${escapeHtml(headers.code)}</th>
                    <th>${escapeHtml(headers.name)}</th>
                    ${headers.description ? `<th>${escapeHtml(headers.description)}</th>` : ''}
                    ${group.showComponents && headers.components ? `<th>${escapeHtml(headers.components)}</th>` : ''}
                    ${prices.map((c) => `<th class="num">${escapeHtml(c.header)}</th>`).join('')}
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>`
        })
        .join('')

      return `
        <div class="sector-block${section.title ? '' : ' flowing'}">
          ${section.title ? `<h2>${escapeHtml(section.title)}</h2>` : ''}
          ${groupsHtml}
        </div>`
    })
    .join('')

  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; color: #1a1a1a; margin: 0; padding: 32px 36px; font-size: 11px; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #ef1818; padding-bottom: 12px; margin-bottom: 16px; }
  .company-name { font-size: 15px; font-weight: 700; }
  .company-meta { font-size: 10px; color: #4a4a4a; margin-top: 2px; }
  .title-block { text-align: right; }
  .title { font-size: 22px; font-weight: 800; }
  .meta { font-size: 10px; color: #4a4a4a; margin-top: 4px; }
  .sector-block { margin-bottom: 18px; page-break-inside: avoid; }
  .sector-block.flowing { page-break-inside: auto; }
  .sector-block.flowing .name { white-space: nowrap; }
  tr { page-break-inside: avoid; }
  .sector-block h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1px solid #d8d5cb; padding-bottom: 4px; margin: 0 0 8px; }
  .kind-block { margin-bottom: 10px; }
  .kind-block h3 { font-size: 10px; text-transform: uppercase; color: #6a6a6a; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
  th, td { border: 1px solid #e5e3da; padding: 5px 7px; text-align: left; }
  th { background: #f1efe9; font-size: 9.5px; text-transform: uppercase; }
  td.sku { font-weight: 700; white-space: nowrap; }
  td.desc { font-size: 9.5px; color: #4a4a4a; }
  td.num, th.num { text-align: right; white-space: nowrap; }
</style>
</head>
<body>
  <header>
    <div>
      <div class="company-name">${escapeHtml(COMPANY.name)}</div>
      <div class="company-meta">${escapeHtml(registration)}</div>
      <div class="company-meta">${escapeHtml(COMPANY.website)}</div>
    </div>
    <div class="title-block">
      <div class="title">${escapeHtml(title)}</div>
      ${meta.map((line) => `<div class="meta">${escapeHtml(line)}</div>`).join('')}
    </div>
  </header>
  ${sectionsHtml}
</body>
</html>`
}

export async function generatePriceListPdf(document: PriceListDocument): Promise<Buffer> {
  return renderPdf(renderHtml(document), { format: 'A4', printBackground: true, margin: { top: '20px', bottom: '20px' } })
}
