<script lang="ts">
export type UpiClaim = { id: string; amount: number; reference: string; status: string; createdAt: string }
export type UpiInfo = { id: string; claims: UpiClaim[] }
</script>

<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Copy, IndianRupee } from "lucide-vue-next"
import { platformApiUrl } from "@/lib/platformApi"
import { inr } from "@/config/money"

// Pay fees by UPI from the parent's page. The money goes straight to the institute; it shows as paid only after the institute checks it.
const props = defineProps<{ token: string; upi: UpiInfo; balance: number; suggested: number; payee: string; student: string }>()

const amount = ref(String(props.suggested))
const claims = ref(props.upi.claims)
const amountOk = computed(() => /^\d+$/.test(amount.value) && Number(amount.value) > 0 && Number(amount.value) <= props.balance)
const link = computed(() => {
  const query = Object.entries({ pa: props.upi.id, pn: props.payee.slice(0, 50), am: `${Number(amount.value)}.00`, cu: "INR", tn: `Fees ${props.student}`.slice(0, 50) })
  return `upi://pay?${query.map(([key, value]) => `${key}=${key === "pa" ? value : encodeURIComponent(value)}`).join("&")}`
})
const qr = ref("")
watch(link, async (value) => {
  if (!amountOk.value) return
  const image = await (await import("qrcode")).toDataURL(value, { width: 480, margin: 1, errorCorrectionLevel: "M" }).catch(() => "")
  if (value === link.value) qr.value = image
}, { immediate: true })

const copied = ref("")
async function copyId() {
  try {
    await navigator.clipboard.writeText(props.upi.id)
    copied.value = "Copied"
  } catch {
    copied.value = "Hold the ID to copy it"
  }
  setTimeout(() => { copied.value = "" }, 2500)
}

const telling = ref(false)
// While a payment is being checked, the pay button is put away so nobody pays the same fee twice.
const payMore = ref(false)
const reference = ref("")
const sending = ref(false)
const error = ref("")
const waiting = computed(() => claims.value.filter((claim) => claim.status === "PENDING"))
const refused = computed(() => claims.value.filter((claim) => claim.status === "REJECTED"))
async function tell() {
  sending.value = true
  error.value = ""
  try {
    const response = await fetch(platformApiUrl(`/api/platform/public/parent-report/${encodeURIComponent(props.token)}/claims`), {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: amount.value, reference: reference.value }),
    })
    const result = await response.json().catch(() => ({})) as { claims?: UpiClaim[]; error?: string }
    if (!response.ok || !result.claims) throw new Error(result.error || "Could not send this. Please try again.")
    claims.value = result.claims
    telling.value = false
    payMore.value = false
    reference.value = ""
  } catch (reason) {
    error.value = reason instanceof TypeError ? "Could not send this. Check your internet and try again." : reason instanceof Error ? reason.message : String(reason)
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div class="mt-4 rounded-2xl bg-paper p-4">
    <p v-for="claim in waiting" :key="claim.id" class="mb-3 rounded-xl bg-hlyellow/50 p-3 text-sm" role="status"><b>{{ inr(claim.amount) }}</b> (UPI ref. {{ claim.reference }}): the institute is checking this payment. You will see the receipt here after that.</p>
    <p v-for="claim in refused" :key="claim.id" class="mb-3 rounded-xl bg-redmargin/[0.07] p-3 text-sm text-redmargin"><b>{{ inr(claim.amount) }}</b> (UPI ref. {{ claim.reference }}) was not found by the institute. Please contact them.</p>
    <button v-if="balance > 0 && waiting.length && !payMore" type="button" class="min-h-[44px] w-full text-sm font-bold text-pen" @click="payMore = true">Pay another amount</button>
    <template v-else-if="balance > 0">
      <h3 class="font-bold">Pay by UPI</h3>
      <label class="mt-3 block text-sm font-semibold">Amount (₹)<input v-model.trim="amount" inputmode="numeric" maxlength="8" class="mt-1 block min-h-[48px] w-full rounded-xl border border-ink/15 bg-white px-3 text-lg font-bold" /></label>
      <p v-if="!amountOk" class="mt-2 text-sm text-redmargin">Type an amount from ₹1 to {{ inr(balance) }}.</p>
      <template v-else>
        <a :href="link" class="mt-3 flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-pen px-5 font-bold text-white sm:hidden"><IndianRupee class="h-5 w-5" aria-hidden="true" />Pay {{ inr(Number(amount)) }} by UPI</a>
        <img v-if="qr" :src="qr" :alt="`QR code to pay ${inr(Number(amount))}`" class="mx-auto mt-3 w-48 rounded-xl bg-white p-2" />
        <p class="mt-1 text-center text-xs text-ink/65">Scan with any UPI app from another phone</p>
      </template>
      <div class="mt-3 flex items-center justify-between gap-2 rounded-xl bg-white py-1 pl-3 pr-1 text-sm">
        <span class="min-w-0"><small class="block text-ink/65">UPI ID</small><b class="select-all break-all">{{ upi.id }}</b></span>
        <button type="button" class="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg px-3 font-bold text-pen" @click="copyId"><Copy class="h-4 w-4" aria-hidden="true" /><span aria-live="polite">{{ copied || "Copy" }}</span></button>
      </div>
      <p class="mt-2 text-xs text-ink/65">If the button does not work in your app, copy the UPI ID and pay to it.</p>

      <button v-if="!telling" type="button" class="mt-4 min-h-[48px] w-full rounded-xl border-2 border-ink/15 bg-white font-bold" @click="telling = true">I have paid</button>
      <form v-else class="mt-4 border-t border-ink/10 pt-4" @submit.prevent="tell">
        <label class="block text-sm font-semibold">UPI reference number (UTR)<input v-model="reference" required inputmode="numeric" maxlength="16" autocomplete="off" class="mt-1 block min-h-[48px] w-full rounded-xl border border-ink/15 bg-white px-3 font-mono text-lg" /></label>
        <p class="mt-1 text-xs text-ink/65">12 digits. Open the payment in your UPI app to find it. The institute checks it before the fee shows as paid.</p>
        <p v-if="error" class="mt-2 text-sm text-redmargin" role="alert">{{ error }}</p>
        <button :disabled="sending || !amountOk" class="mt-3 min-h-[48px] w-full rounded-xl bg-pen font-bold text-white disabled:opacity-50">{{ sending ? "Sending…" : amountOk ? `I have paid ${inr(Number(amount))}` : "I have paid" }}</button>
      </form>
    </template>
  </div>
</template>
