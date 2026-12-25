// Shared by the server (receipts, WhatsApp texts) and the app (receipt print). Amounts are whole rupees.

const ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
]
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]

function belowHundred(n: number): string {
  if (n < 20) return ONES[n]
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "")
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  return [hundreds ? `${ONES[hundreds]} hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ")
}

/** 125000 → "One lakh twenty-five thousand rupees only" (Indian numbering). */
export function amountInWords(amount: number): string {
  const n = Math.round(Math.abs(amount))
  if (n === 0) return "Zero rupees only"
  const crore = Math.floor(n / 10_000_000)
  const lakh = Math.floor((n % 10_000_000) / 100_000)
  const thousand = Math.floor((n % 100_000) / 1000)
  const rest = n % 1000
  const words = [
    crore ? `${crore >= 100 ? belowThousand(crore) : belowHundred(crore)} crore` : "",
    lakh ? `${belowHundred(lakh)} lakh` : "",
    thousand ? `${belowHundred(thousand)} thousand` : "",
    rest ? belowThousand(rest) : "",
  ].filter(Boolean).join(" ")
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} rupee${n === 1 ? "" : "s"} only`
}

/** 125000 → "₹1,25,000" */
export function inr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`
}

export const PAYMENT_MODES = ["CASH", "UPI", "BANK", "CHEQUE", "CARD"] as const
export type PaymentMode = (typeof PAYMENT_MODES)[number]
export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  CASH: "Cash", UPI: "UPI", BANK: "Bank transfer", CHEQUE: "Cheque", CARD: "Card",
}
