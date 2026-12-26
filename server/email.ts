import { getEnv } from "./core.js"

type TransactionalEmail = {
  to: string
  /** Shown as the sender; the address stays the one verified with Brevo. */
  fromName?: string
  subject: string
  text: string
}

function senderDetails(from: string): { email: string; name?: string } {
  const formatted = /^(.*?)\s*<([^<>]+)>$/.exec(from.trim())
  if (!formatted) return { email: from.trim() }
  const name = formatted[1].trim()
  return name
    ? { email: formatted[2].trim(), name }
    : { email: formatted[2].trim() }
}

export function isEmailConfigured(): boolean {
  return !!getEnv("BREVO_API_KEY") && !!getEnv("AUTH_FROM_EMAIL")
}

export async function sendTransactionalEmail(email: TransactionalEmail): Promise<void> {
  const apiKey = getEnv("BREVO_API_KEY")
  const from = getEnv("AUTH_FROM_EMAIL")
  if (!apiKey || !from) {
    throw Object.assign(new Error("Email is not configured. Set BREVO_API_KEY and AUTH_FROM_EMAIL."), { status: 503 })
  }

  let response: Response
  try {
    response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { ...senderDetails(from), ...(email.fromName ? { name: email.fromName.replace(/[\r\n<>"]/g, " ").slice(0, 70) } : {}) },
        to: [{ email: email.to }],
        subject: email.subject,
        textContent: email.text,
      }),
    })
  } catch (error) {
    console.error("Could not reach Brevo to send a transactional email.", error)
    throw Object.assign(new Error("Could not send the email through Brevo. Please try again later."), { status: 502 })
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 250)
    console.error("Brevo rejected a transactional email.", response.status, detail)
    throw Object.assign(
      new Error("Could not send the email. Check the Brevo API key and verified sender configuration, then try again."),
      { status: 502 },
    )
  }
}
