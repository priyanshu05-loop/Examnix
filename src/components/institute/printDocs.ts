import { DEFAULT_COLOR } from "@/config/brand"
import { inr, PAYMENT_MODE_LABEL, type PaymentMode } from "@/config/money"
import { absoluteApiUrl, type InstituteBrand } from "./profile"

// Printable pages in the institute's brand (receipts, pay slips, the app's QR poster). Opened in a new window; "Save as PDF" works on phones too.

export type ReceiptData = {
  instituteName: string; receiptNo: number; paidOn: string; amount: number; amountWords: string
  mode: string; reference: string | null; note: string | null
  studentName: string; rollNumber: string | null; standard: string; batch: string | null
  planName: string; balanceAfter: number | null; recordedByName: string; voided: boolean
  brand?: InstituteBrand | null
}

export type PaySlipData = {
  instituteName: string; teacherName: string; email: string; payType: string | null; payRate: number | null
  month: string; monthLabel: string; lectures: number | null; hours: number | null
  amount: number; amountWords: string; mode: string; reference: string | null; paidOn: string
  recordedByName: string; note: string | null
  brand?: InstituteBrand | null
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] || char)
}

/** The institute's logo and name, with its contact line underneath. */
export function brandBlock(instituteName: string, brand: InstituteBrand | null | undefined, options: { gstin?: boolean } = {}): string {
  const name = brand?.name || instituteName
  const logo = absoluteApiUrl(brand?.logoUrl ?? null)
  const contact = [brand?.address, brand?.phone ? `Ph. ${brand.phone}` : null, options.gstin && brand?.gstin ? `GSTIN ${brand.gstin}` : null]
    .filter(Boolean).map((part) => escapeHtml(String(part))).join(" · ")
  return `<div class="brand">
    ${logo ? `<img src="${escapeHtml(logo)}" alt="" />` : ""}<div><b>${escapeHtml(name)}</b>${contact ? `<small>${contact}</small>` : ""}</div>
  </div>`
}

/** CSS for brandBlock, shared by every printed page. */
export const BRAND_STYLES = `
  .brand { display: flex; align-items: center; gap: 3mm; min-width: 0 } .brand img { width: 13mm; height: 13mm; border-radius: 2.5mm; object-fit: contain; background: #fff; flex-shrink: 0 }
  .brand b { display: block; font-size: 14pt; line-height: 1.15; overflow-wrap: anywhere } .brand small { display: block; font-size: 7.5pt; opacity: .9; margin-top: .6mm }
  .by { display: block; margin-top: .5mm; opacity: .8 }
`

function day(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

function modeLabel(mode: string): string {
  return PAYMENT_MODE_LABEL[mode as PaymentMode] || mode
}

const PAY_TYPE_LABEL: Record<string, string> = { MONTHLY: "per month", PER_LECTURE: "per lecture", PER_HOUR: "per hour" }

const styles = (color: string) => `
  @page { size: A5; margin: 10mm }
  * { box-sizing: border-box }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #23203A; background: #fff }
  .doc { max-width: 140mm; margin: 0 auto; border: 1.5px solid #23203A22; border-radius: 4mm; overflow: hidden; position: relative }
  header { background: ${color}; print-color-adjust: exact; -webkit-print-color-adjust: exact; color: #fff; padding: 4mm 6mm; display: flex; justify-content: space-between; align-items: flex-end; gap: 4mm }
${BRAND_STYLES}
  header .kind { flex-shrink: 0; text-align: right; font-size: 9pt } header .kind b { display: block; font-size: 13pt }
  main { padding: 5mm 6mm; background: #FBF8F1 }
  table { width: 100%; border-collapse: collapse; font-size: 10pt }
  th { text-align: left; font-weight: 600; color: #23203A99; padding: 1.6mm 3mm 1.6mm 0; width: 38%; vertical-align: top }
  td { padding: 1.6mm 0; border-bottom: 1px dashed #23203A1f }
  .amount { margin: 4mm 0 2mm; padding: 4mm; border-radius: 3mm; background: #fff; border: 1.5px solid #23203A1a }
  .amount b { font-size: 20pt; display: block } .amount span { font-size: 9pt; color: #23203Aaa }
  .balance { font-size: 10pt; font-weight: 700; margin-top: 2mm }
  footer { display: flex; justify-content: space-between; gap: 4mm; padding: 3mm 6mm 4mm; font-size: 8pt; color: #23203A99; border-top: 1px solid #23203A14 }
  .sign { text-align: right } .sign b { display: block; color: #23203A; font-size: 9pt; margin-top: 7mm; border-top: 1px solid #23203A55; padding-top: 1mm }
  .void { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none }
  .void span { transform: rotate(-24deg); font-size: 44pt; font-weight: 800; color: #E0453A55; border: 4px solid #E0453A55; padding: 2mm 6mm; border-radius: 4mm }
  .hint { text-align: center; font-size: 12px; color: #666; margin: 12px } @media print { .hint { display: none } }
`

function openPrint(title: string, body: string, color = DEFAULT_COLOR): boolean {
  const win = window.open("", "_blank")
  if (!win) return false
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${styles(color)}</style></head>
  <body><p class="hint">Use Print → "Save as PDF" to keep or share it.</p>${body}
  <script>window.addEventListener("load", function () { setTimeout(function () { window.print() }, 300) })<\/script></body></html>`)
  win.document.close()
  return true
}

function rows(list: [string, string | null | undefined][]): string {
  return list
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(String(value))}</td></tr>`)
    .join("")
}

/** Returns false when the browser blocked the new window. */
export function printReceipt(receipt: ReceiptData): boolean {
  const number = String(receipt.receiptNo).padStart(4, "0")
  const body = `<div class="doc">
    <header>${brandBlock(receipt.instituteName, receipt.brand, { gstin: true })}
      <div class="kind">Fee receipt<b>#${number}</b>${escapeHtml(day(receipt.paidOn))}</div></header>
    <main>
      <table>${rows([
        ["Student", receipt.studentName],
        ["Class", [receipt.standard, receipt.batch].filter(Boolean).join(" · ")],
        ["Roll no.", receipt.rollNumber],
        ["Fee plan", receipt.planName],
        ["Paid by", modeLabel(receipt.mode)],
        ["Reference", receipt.reference],
        ["Note", receipt.note],
      ])}</table>
      <div class="amount"><b>${escapeHtml(inr(receipt.amount))}</b><span>${escapeHtml(receipt.amountWords)}</span></div>
      ${receipt.balanceAfter !== null ? `<p class="balance">${receipt.balanceAfter > 0 ? `Balance due after this payment: ${escapeHtml(inr(receipt.balanceAfter))}` : "All fees paid. Thank you!"}</p>` : ""}
    </main>
    <footer><span>Keep this receipt for your records.<span class="by">Powered by Examnix</span></span><span class="sign"><b>${escapeHtml(receipt.recordedByName)}</b>Received by</span></footer>
    ${receipt.voided ? `<div class="void"><span>CANCELLED</span></div>` : ""}
  </div>`
  return openPrint(`Receipt #${number} · ${receipt.studentName}`, body, receipt.brand?.app.color)
}

export function printPaySlip(slip: PaySlipData): boolean {
  const rate = slip.payRate ? `${inr(slip.payRate)} ${PAY_TYPE_LABEL[slip.payType || ""] || ""}`.trim() : null
  const body = `<div class="doc">
    <header>${brandBlock(slip.instituteName, slip.brand)}
      <div class="kind">Pay slip<b>${escapeHtml(slip.monthLabel)}</b>Paid ${escapeHtml(day(slip.paidOn))}</div></header>
    <main>
      <table>${rows([
        ["Teacher", slip.teacherName],
        ["Email", slip.email],
        ["Pay rate", rate],
        ["Lectures", slip.lectures !== null ? String(slip.lectures) : null],
        ["Hours", slip.hours !== null ? String(slip.hours) : null],
        ["Paid by", modeLabel(slip.mode)],
        ["Reference", slip.reference],
        ["Note", slip.note],
      ])}</table>
      <div class="amount"><b>${escapeHtml(inr(slip.amount))}</b><span>${escapeHtml(slip.amountWords)}</span></div>
    </main>
    <footer><span>Powered by Examnix</span><span class="sign"><b>${escapeHtml(slip.recordedByName)}</b>Paid by</span></footer>
  </div>`
  return openPrint(`Pay slip · ${slip.teacherName} · ${slip.monthLabel}`, body, slip.brand?.app.color)
}

/** A page for the reception desk: scan to get the institute's app. */
export function printAppPoster(poster: { brand: InstituteBrand; link: string; qr: string }): boolean {
  const body = `<div class="doc">
    <header>${brandBlock(poster.brand.name, poster.brand)}</header>
    <main style="text-align:center"><p style="font-size:20pt;font-weight:800;margin:2mm 0">Get our app</p>
      <img src="${escapeHtml(poster.qr)}" alt="" style="width:80mm;height:80mm;border-radius:3mm" />
      <p style="font-size:11pt;margin:3mm 0 1mm">Scan with your phone camera, then tap <b>Install app</b>.</p>
      <p style="font-size:9pt;margin:0 0 2mm">On iPhone: open in Safari, tap Share, then Add to Home Screen.</p>
      <p style="font-size:8pt;overflow-wrap:anywhere;color:#23203Aaa">${escapeHtml(poster.link)}</p></main>
    <footer><span>Powered by Examnix</span></footer></div>`
  return openPrint(`${poster.brand.app.appName} app`, body, poster.brand.app.color)
}
