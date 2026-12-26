<script setup lang="ts">
import { computed, ref, watch } from "vue"
import ExcelJS from "exceljs"
import { Download, IndianRupee, Pencil, Plus, ReceiptText, Wallet } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import PortalToast from "@/components/workspace/PortalToast.vue"
import StatCard from "@/components/workspace/StatCard.vue"
import { errorText, instituteApi, rupees, saveBlob, shortDate } from "./api"
import { useToast } from "./useToast"
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABEL, type ExpenseCategory } from "@/config/expenses"
import { PAYMENT_MODE_LABEL, PAYMENT_MODES, type PaymentMode } from "@/config/money"

const props = defineProps<{ instituteId: string; isOwner: boolean; startAdd?: boolean }>()
const emit = defineEmits<{ started: []; open: [page: string] }>()

type Expense = {
  id: string; category: ExpenseCategory; title: string; amount: number; mode: PaymentMode; paidOn: string; note: string | null
  recordedByName: string; voidedAt: string | null; voidReason: string | null
}
type Month = {
  month: string; today: string; entries: Expense[]
  summary: { collected: number; expenses: number; teacherPay: number; left: number; byCategory: Partial<Record<ExpenseCategory, number>> }
}

const month = ref(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7))
const data = ref<Month | null>(null)
const loadError = ref("")
const { toast, showToast } = useToast()
const categories = computed(() => Object.entries(data.value?.summary.byCategory || {}).sort((a, b) => b[1] - a[1]) as [ExpenseCategory, number][])
const signed = (amount: number) => amount < 0 ? `−${rupees(-amount)}` : rupees(amount)

let request = 0
async function load() {
  if (!month.value) return
  const current = ++request
  loadError.value = ""
  try {
    const result = await instituteApi<Month>(props.instituteId, `/expenses?month=${month.value}`)
    if (current === request) data.value = result
  } catch (reason) {
    if (current === request) loadError.value = errorText(reason)
  }
}
watch(() => props.instituteId, () => { data.value = null })
watch([() => props.instituteId, month], load, { immediate: true })

const formOpen = ref(false)
const editing = ref<Expense | null>(null)
const saving = ref(false)
const formError = ref("")
const form = ref({ category: "RENT" as ExpenseCategory, title: "", amount: "", mode: "CASH" as PaymentMode, paidOn: "", note: "" })

function openForm(expense: Expense | null = null) {
  editing.value = expense
  form.value = expense
    ? { category: expense.category, title: expense.title, amount: String(expense.amount), mode: expense.mode, paidOn: expense.paidOn, note: expense.note || "" }
    : { category: "RENT", title: "", amount: "", mode: "CASH", paidOn: data.value?.today || new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10), note: "" }
  formError.value = ""
  formOpen.value = true
}

async function save() {
  saving.value = true
  formError.value = ""
  try {
    await instituteApi(props.instituteId, editing.value ? `/expenses/${editing.value.id}` : "/expenses", {
      method: editing.value ? "PATCH" : "POST",
      body: { ...form.value, amount: String(form.value.amount), title: form.value.title || EXPENSE_CATEGORY_LABEL[form.value.category] },
    })
    formOpen.value = false
    showToast(editing.value ? "Expense updated." : "Expense added.")
    // Show the month it was saved in.
    if (form.value.paidOn.slice(0, 7) !== month.value) month.value = form.value.paidOn.slice(0, 7)
    else await load()
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function cancelExpense() {
  if (!editing.value) return
  const reason = window.prompt("Why are you cancelling this expense? It stays in the list but is not counted.")
  if (!reason?.trim()) return
  saving.value = true
  try {
    await instituteApi(props.instituteId, `/expenses/${editing.value.id}/void`, { method: "POST", body: { reason } })
    formOpen.value = false
    showToast("Expense cancelled.")
    await load()
  } catch (error) {
    formError.value = errorText(error)
  } finally {
    saving.value = false
  }
}

async function download() {
  if (!data.value) return
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("Expenses")
  sheet.addRow(["Date", "Category", "For", "Amount (₹)", "Paid by", "Note", "Added by", "Status"])
  sheet.getRow(1).font = { bold: true }
  for (const entry of data.value.entries) {
    sheet.addRow([entry.paidOn, EXPENSE_CATEGORY_LABEL[entry.category], entry.title, entry.amount, PAYMENT_MODE_LABEL[entry.mode], entry.note || "", entry.recordedByName, entry.voidedAt ? `Cancelled: ${entry.voidReason || ""}` : "Counted"])
  }
  sheet.addRow([])
  const { summary } = data.value
  for (const [label, amount] of [["Fees collected", summary.collected], ["Expenses", summary.expenses], ["Teacher pay", summary.teacherPay], ["Left this month", summary.left]] as const) sheet.addRow(["", "", label, amount]).font = { bold: true }
  sheet.columns.forEach((column) => { column.width = 20 })
  saveBlob(new Blob([await workbook.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `examnix-expenses-${data.value.month}.xlsx`)
}

watch(() => props.startAdd, (start) => {
  if (!start) return
  openForm()
  emit("started")
}, { immediate: true })
</script>

<template>
  <section class="mt-6" aria-labelledby="expenses-heading">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="expenses-heading" class="font-display text-2xl font-bold">Expenses</h2>
      <div class="flex flex-wrap items-center gap-2">
        <input v-model="month" type="month" aria-label="Month" class="min-h-[44px] rounded-xl border border-ink/15 bg-white px-3 text-sm font-semibold" />
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold ring-1 ring-ink/15 disabled:opacity-40" :disabled="!data" @click="download"><Download class="h-4 w-4" aria-hidden="true" />Excel</button>
        <button class="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-pen px-5 text-sm font-bold text-white" @click="openForm()"><Plus class="h-4 w-4" aria-hidden="true" />Add expense</button>
      </div>
    </div>
    <p v-if="loadError" class="mt-4 rounded-xl border border-redmargin/30 bg-white p-4 text-sm text-redmargin" role="alert">{{ loadError }}</p>
    <div v-else-if="!data" class="mt-4 h-40 animate-pulse rounded-2xl bg-white ring-1 ring-ink/[0.05]" aria-busy="true" />
    <template v-else>
      <div class="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Fees collected" :value="rupees(data.summary.collected)" :icon="IndianRupee" tone="green" @open="emit('open', 'fees')" />
        <StatCard label="Expenses" :value="rupees(data.summary.expenses)" :icon="ReceiptText" tone="pink" still />
        <StatCard label="Teacher pay" :value="rupees(data.summary.teacherPay)" note="Added from Fees, Teacher pay" :icon="Wallet" tone="yellow" @open="emit('open', 'fees')" />
        <StatCard label="Left this month" :value="signed(data.summary.left)" :note="data.summary.left < 0 ? 'Spent more than collected' : 'Collected minus spent'" :alert="data.summary.left < 0" :icon="Wallet" tone="blue" still />
      </div>
      <div class="mt-6 grid items-start gap-6" :class="categories.length ? 'lg:grid-cols-[1fr_18rem]' : ''">
        <div>
          <p v-if="!data.entries.length" class="rounded-2xl bg-white p-8 text-center text-sm text-ink/65 ring-1 ring-ink/[0.07]">No expenses in this month. Add rent, electricity and other costs to see what is left.</p>
          <ul v-else class="divide-y divide-ink/[0.07] rounded-2xl bg-white ring-1 ring-ink/[0.07]">
            <li v-for="entry in data.entries" :key="entry.id" class="flex items-center gap-3 p-4">
              <div class="min-w-0 flex-1" :class="entry.voidedAt ? 'opacity-65' : ''">
                <p class="break-words font-bold" :class="entry.voidedAt ? 'line-through' : ''">{{ entry.title }}</p>
                <p class="text-xs text-ink/65">{{ shortDate(entry.paidOn) }} · {{ EXPENSE_CATEGORY_LABEL[entry.category] }} · {{ PAYMENT_MODE_LABEL[entry.mode] }} · {{ entry.recordedByName }}</p>
                <p v-if="entry.voidedAt" class="text-xs text-redmargin">Cancelled: {{ entry.voidReason }}</p>
                <p v-else-if="entry.note" class="break-words text-xs text-ink/65">{{ entry.note }}</p>
              </div>
              <b class="shrink-0 tabular-nums" :class="entry.voidedAt ? 'line-through opacity-65' : ''">{{ rupees(entry.amount) }}</b>
              <button v-if="!entry.voidedAt" class="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-ink/60 hover:bg-paper hover:text-pen" :aria-label="`Edit ${entry.title}`" @click="openForm(entry)"><Pencil class="h-4 w-4" /></button>
            </li>
          </ul>
        </div>
        <aside v-if="categories.length" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]">
          <h3 class="font-bold">Where it went</h3>
          <dl class="mt-3 space-y-3">
            <div v-for="[category, amount] in categories" :key="category">
              <div class="flex justify-between gap-2 text-sm"><dt>{{ EXPENSE_CATEGORY_LABEL[category] }}</dt><dd class="font-bold tabular-nums">{{ rupees(amount) }}</dd></div>
              <div class="mt-1 h-2 overflow-hidden rounded-full bg-paper" aria-hidden="true"><div class="h-full rounded-full bg-pen" :style="{ width: `${(amount / data.summary.expenses) * 100}%` }" /></div>
            </div>
          </dl>
        </aside>
      </div>
    </template>

    <AppSheet :open="formOpen" :title="editing ? 'Edit expense' : 'Add expense'" subtitle="Teacher pay is counted automatically. Don't add it here." @close="formOpen = false">
      <form id="expense-form" class="grid gap-4 sm:grid-cols-2" @submit.prevent="save">
        <label class="block"><span class="field-label">Amount (₹) *</span><input v-model="form.amount" type="number" inputmode="numeric" min="1" step="1" required class="field" /></label>
        <label class="block"><span class="field-label">Category *</span><select v-model="form.category" class="field"><option v-for="category in EXPENSE_CATEGORIES" :key="category" :value="category">{{ EXPENSE_CATEGORY_LABEL[category] }}</option></select></label>
        <label class="block sm:col-span-2"><span class="field-label">What was it for?</span><input v-model.trim="form.title" maxlength="120" class="field" :placeholder="EXPENSE_CATEGORY_LABEL[form.category]" /></label>
        <label class="block"><span class="field-label">Date *</span><input v-model="form.paidOn" type="date" :max="data?.today" required class="field" /></label>
        <label class="block"><span class="field-label">Paid by *</span><select v-model="form.mode" class="field"><option v-for="mode in PAYMENT_MODES" :key="mode" :value="mode">{{ PAYMENT_MODE_LABEL[mode] }}</option></select></label>
        <label class="block sm:col-span-2"><span class="field-label">Note</span><input v-model.trim="form.note" maxlength="300" class="field" /></label>
        <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin sm:col-span-2" role="alert">{{ formError }}</p>
        <button v-if="editing && isOwner" type="button" class="min-h-[44px] justify-self-start rounded-xl px-3 text-sm font-bold text-redmargin hover:bg-redmargin/10 sm:col-span-2" @click="cancelExpense">Cancel this expense</button>
      </form>
      <template #footer><button type="submit" form="expense-form" :disabled="saving" class="min-h-[48px] w-full rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50">{{ saving ? "Saving…" : editing ? "Save changes" : "Add expense" }}</button></template>
    </AppSheet>
    <PortalToast :message="toast" />
  </section>
</template>

<style scoped src="./form.css"></style>
