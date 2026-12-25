<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Archive, Pencil, Plus, Trash2, UserPlus } from "lucide-vue-next"
import AppSheet from "./AppSheet.vue"
import { errorText, instituteApi, rupees } from "./api"

const props = defineProps<{ open: boolean; instituteId: string }>()
const emit = defineEmits<{ close: []; changed: [] }>()

type Installment = { label: string; dueDate: string; amount: number }
type Plan = {
  id: string; name: string; kind: "INSTALLMENTS" | "MONTHLY"; standard: string | null; batch: string | null; isActive: boolean
  installments: Installment[]; monthlyAmount: number | null; dueDay: number | null; total: number | null; assigned: number
}
type ClassOption = { standard: string; batches: string[]; studentCount: number }

const plans = ref<Plan[]>([])
const classes = ref<ClassOption[]>([])
const loading = ref(false)
const error = ref("")
const mode = ref<"list" | "edit" | "assign">("list")
const showArchived = ref(false)

type Row = { label: string; dueDate: string; amount: string }
const form = ref({ id: "", name: "", kind: "INSTALLMENTS" as Plan["kind"], standard: "", batch: "", monthlyAmount: "", dueDay: "10", rows: [] as Row[] })
const saving = ref(false)
const formError = ref("")
const assigned = ref(0)

const assignPlan = ref<Plan | null>(null)
const assignForm = ref({ standard: "", batch: "", discount: "", startMonth: "" })
const assignResult = ref("")

const rowsTotal = computed(() => form.value.rows.reduce((sum, row) => sum + (Number(row.amount.replace(/[,₹\s]/g, "")) || 0), 0))
const visiblePlans = computed(() => plans.value.filter((plan) => showArchived.value || plan.isActive))
const assignClass = computed(() => classes.value.find((item) => item.standard === assignForm.value.standard))

function thisMonth(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7)
}

async function load() {
  loading.value = true
  error.value = ""
  try {
    const [planList, options] = await Promise.all([
      instituteApi<{ plans: Plan[] }>(props.instituteId, "/fees/plans"),
      instituteApi<{ classes: ClassOption[] }>(props.instituteId, "/attendance/options"),
    ])
    plans.value = planList.plans
    classes.value = options.classes
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}

function newPlan() {
  form.value = {
    id: "", name: "", kind: "INSTALLMENTS", standard: "", batch: "", monthlyAmount: "", dueDay: "10",
    rows: [{ label: "1st installment", dueDate: "", amount: "" }, { label: "2nd installment", dueDate: "", amount: "" }],
  }
  assigned.value = 0
  formError.value = ""
  mode.value = "edit"
}

function editPlan(plan: Plan) {
  form.value = {
    id: plan.id, name: plan.name, kind: plan.kind, standard: plan.standard || "", batch: plan.batch || "",
    monthlyAmount: plan.monthlyAmount ? String(plan.monthlyAmount) : "", dueDay: String(plan.dueDay || 10),
    rows: plan.installments.map((item) => ({ label: item.label, dueDate: item.dueDate, amount: String(item.amount) })),
  }
  if (!form.value.rows.length) form.value.rows = [{ label: "1st installment", dueDate: "", amount: "" }]
  assigned.value = plan.assigned
  formError.value = ""
  mode.value = "edit"
}

function addRow() {
  const count = form.value.rows.length + 1
  const suffix = count === 1 ? "st" : count === 2 ? "nd" : count === 3 ? "rd" : "th"
  form.value.rows.push({ label: `${count}${suffix} installment`, dueDate: "", amount: "" })
}

async function savePlan() {
  saving.value = true
  formError.value = ""
  try {
    const body = {
      name: form.value.name, kind: form.value.kind, standard: form.value.standard, batch: form.value.batch,
      monthlyAmount: form.value.monthlyAmount, dueDay: form.value.dueDay,
      installments: form.value.rows.filter((row) => row.dueDate || row.amount).map((row) => ({ label: row.label, dueDate: row.dueDate, amount: row.amount })),
    }
    const result = form.value.id
      ? await instituteApi<{ plan: Plan }>(props.instituteId, `/fees/plans/${form.value.id}`, { method: "PATCH", body })
      : await instituteApi<{ plan: Plan }>(props.instituteId, "/fees/plans", { method: "POST", body })
    await load()
    emit("changed")
    const fresh = plans.value.find((plan) => plan.id === result.plan.id)
    // A brand-new plan goes straight to "give it to a class".
    if (!form.value.id && fresh) startAssign(fresh)
    else mode.value = "list"
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

async function toggleArchive(plan: Plan) {
  try {
    await instituteApi(props.instituteId, `/fees/plans/${plan.id}`, { method: "PATCH", body: { isActive: !plan.isActive } })
    await load()
    emit("changed")
  } catch (reason) {
    error.value = errorText(reason)
  }
}

function startAssign(plan: Plan) {
  assignPlan.value = plan
  assignForm.value = { standard: plan.standard || "", batch: plan.batch || "", discount: "", startMonth: thisMonth() }
  assignResult.value = ""
  formError.value = ""
  mode.value = "assign"
}

async function assign() {
  if (!assignPlan.value) return
  saving.value = true
  formError.value = ""
  try {
    const result = await instituteApi<{ assigned: number; skipped: number }>(props.instituteId, "/fees/assign", {
      method: "POST",
      body: { planId: assignPlan.value.id, ...assignForm.value },
    })
    assignResult.value = `Given to ${result.assigned} student${result.assigned === 1 ? "" : "s"}${result.skipped ? ` · ${result.skipped} already had it` : ""}.`
    await load()
    emit("changed")
  } catch (reason) {
    formError.value = errorText(reason)
  } finally {
    saving.value = false
  }
}

watch(() => props.open, (open) => {
  if (open) {
    mode.value = "list"
    void load()
  }
})
</script>

<template>
  <AppSheet :open="open" :title="mode === 'edit' ? (form.id ? 'Edit fee plan' : 'New fee plan') : mode === 'assign' ? 'Give plan to students' : 'Fee plans'" :subtitle="mode === 'assign' ? assignPlan?.name : undefined" wide @close="emit('close')">
    <!-- List -->
    <div v-if="mode === 'list'" class="space-y-3">
      <p v-if="error" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ error }}</p>
      <button class="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-pen text-sm font-bold text-white" @click="newPlan"><Plus class="h-4 w-4" aria-hidden="true" />New fee plan</button>
      <div v-if="loading && !plans.length" class="h-24 animate-pulse rounded-2xl bg-white" aria-busy="true" />
      <p v-else-if="!plans.length" class="rounded-2xl bg-white p-6 text-center text-sm text-ink/55 ring-1 ring-ink/[0.07]">No fee plans yet.</p>
      <article v-for="plan in visiblePlans" :key="plan.id" class="rounded-2xl bg-white p-4 ring-1 ring-ink/[0.07]" :class="plan.isActive ? '' : 'opacity-60'">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="truncate font-display text-lg font-bold">{{ plan.name }}<span v-if="!plan.isActive" class="ml-2 rounded bg-ink/10 px-1.5 py-0.5 text-[10px] font-bold uppercase">Archived</span></h3>
            <p class="text-sm text-ink/60">
              <template v-if="plan.kind === 'MONTHLY'">{{ rupees(plan.monthlyAmount || 0) }} every month · due on {{ plan.dueDay }}</template>
              <template v-else>{{ rupees(plan.total || 0) }} in {{ plan.installments.length }} installment{{ plan.installments.length === 1 ? "" : "s" }}</template>
              <template v-if="plan.standard"> · Class {{ plan.standard }}{{ plan.batch ? ` ${plan.batch}` : "" }}</template>
            </p>
            <p class="text-xs font-bold text-ink/45">{{ plan.assigned }} student{{ plan.assigned === 1 ? "" : "s" }}</p>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <button v-if="plan.isActive" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-ink px-3 text-sm font-bold text-white" @click="startAssign(plan)"><UserPlus class="h-4 w-4" aria-hidden="true" />Give to students</button>
          <button class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border-2 border-ink/10 px-3 text-sm font-bold" @click="editPlan(plan)"><Pencil class="h-4 w-4" aria-hidden="true" />Edit</button>
          <button class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm font-bold text-ink/55 hover:bg-paper" @click="toggleArchive(plan)"><Archive class="h-4 w-4" aria-hidden="true" />{{ plan.isActive ? "Archive" : "Restore" }}</button>
        </div>
      </article>
      <button v-if="plans.some((plan) => !plan.isActive)" class="text-sm font-bold text-pen" @click="showArchived = !showArchived">{{ showArchived ? "Hide archived plans" : "Show archived plans" }}</button>
    </div>

    <!-- Create / edit -->
    <form v-else-if="mode === 'edit'" class="space-y-4" @submit.prevent="savePlan">
      <label class="block"><span class="field-label">Plan name</span><input v-model="form.name" required maxlength="80" placeholder="e.g. 12th Science 2026-27" class="field" /></label>
      <div>
        <span class="field-label">How is the fee paid?</span>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" class="min-h-[56px] rounded-xl border-2 px-3 text-left text-sm font-bold" :class="form.kind === 'INSTALLMENTS' ? 'border-pen bg-pen/[0.06]' : 'border-ink/10 bg-white'" :aria-pressed="form.kind === 'INSTALLMENTS'" @click="form.kind = 'INSTALLMENTS'">Course fee<small class="block font-normal text-ink/55">in installments</small></button>
          <button type="button" class="min-h-[56px] rounded-xl border-2 px-3 text-left text-sm font-bold" :class="form.kind === 'MONTHLY' ? 'border-pen bg-pen/[0.06]' : 'border-ink/10 bg-white'" :aria-pressed="form.kind === 'MONTHLY'" @click="form.kind = 'MONTHLY'">Monthly fee<small class="block font-normal text-ink/55">same amount every month</small></button>
        </div>
        <p v-if="form.id && assigned" class="mt-2 text-xs text-ink/55">{{ assigned }} students have this plan. Changing amounts or dates changes their dues too.</p>
      </div>

      <div v-if="form.kind === 'INSTALLMENTS'" class="space-y-2">
        <span class="field-label">Installments</span>
        <div v-for="(row, index) in form.rows" :key="index" class="grid grid-cols-[1fr_auto] gap-2 rounded-xl bg-white p-2 ring-1 ring-ink/[0.07] sm:grid-cols-[1.2fr_1fr_1fr_auto]">
          <input v-model="row.label" maxlength="40" :aria-label="`Name of installment ${index + 1}`" class="field !min-h-[42px] col-span-1" />
          <button type="button" class="grid h-[42px] w-10 place-items-center rounded-lg text-ink/40 hover:bg-redmargin/10 hover:text-redmargin sm:order-last" :aria-label="`Remove installment ${index + 1}`" @click="form.rows.splice(index, 1)"><Trash2 class="h-4 w-4" /></button>
          <input v-model="row.dueDate" type="date" required :aria-label="`Due date of installment ${index + 1}`" class="field !min-h-[42px]" />
          <input v-model="row.amount" inputmode="numeric" required placeholder="₹ amount" :aria-label="`Amount of installment ${index + 1}`" class="field !min-h-[42px]" />
        </div>
        <div class="flex items-center justify-between">
          <button type="button" class="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border-2 border-ink/10 px-3 text-sm font-bold" @click="addRow"><Plus class="h-4 w-4" aria-hidden="true" />Add installment</button>
          <p class="text-sm">Total <b>{{ rupees(rowsTotal) }}</b></p>
        </div>
      </div>
      <div v-else class="grid grid-cols-2 gap-3">
        <label class="block"><span class="field-label">Monthly fee (₹)</span><input v-model="form.monthlyAmount" inputmode="numeric" required placeholder="2500" class="field" /></label>
        <label class="block"><span class="field-label">Due on day</span><input v-model="form.dueDay" type="number" min="1" max="28" required class="field" /></label>
      </div>

      <details class="rounded-xl bg-white p-3 ring-1 ring-ink/[0.07]">
        <summary class="cursor-pointer text-sm font-bold">For which class? (optional)</summary>
        <div class="mt-3 grid grid-cols-2 gap-3">
          <label class="block"><span class="field-label">Class</span><select v-model="form.standard" class="field"><option value="">Any</option><option v-for="item in classes" :key="item.standard" :value="item.standard">Class {{ item.standard }}</option></select></label>
          <label class="block"><span class="field-label">Batch</span><select v-model="form.batch" class="field" :disabled="!form.standard"><option value="">All batches</option><option v-for="batch in classes.find((item) => item.standard === form.standard)?.batches.filter(Boolean) || []" :key="batch" :value="batch">{{ batch }}</option></select></label>
        </div>
      </details>

      <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>
      <div class="grid grid-cols-2 gap-2">
        <button type="button" class="min-h-[48px] rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="mode = 'list'">Back</button>
        <button type="submit" class="min-h-[48px] rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50" :disabled="saving">{{ saving ? "Saving…" : form.id ? "Save plan" : "Create plan" }}</button>
      </div>
    </form>

    <!-- Assign -->
    <form v-else class="space-y-4" @submit.prevent="assign">
      <p class="text-sm text-ink/65">Give <b>{{ assignPlan?.name }}</b> to every active student of a class. Students who already have it are skipped. To give it to one student, open that student in the Fees list.</p>
      <div class="grid grid-cols-2 gap-3">
        <label class="block"><span class="field-label">Class</span><select v-model="assignForm.standard" required class="field"><option value="" disabled>Choose…</option><option v-for="item in classes" :key="item.standard" :value="item.standard">Class {{ item.standard }} ({{ item.studentCount }})</option></select></label>
        <label class="block"><span class="field-label">Batch</span><select v-model="assignForm.batch" class="field" :disabled="!assignForm.standard"><option value="">All batches</option><option v-for="batch in assignClass?.batches.filter(Boolean) || []" :key="batch" :value="batch">{{ batch }}</option></select></label>
        <label class="block"><span class="field-label">Discount for all (₹{{ assignPlan?.kind === "MONTHLY" ? " per month" : "" }})</span><input v-model="assignForm.discount" inputmode="numeric" placeholder="0" class="field" /></label>
        <label v-if="assignPlan?.kind === 'MONTHLY'" class="block"><span class="field-label">Bill from month</span><input v-model="assignForm.startMonth" type="month" required class="field" /></label>
      </div>
      <p v-if="assignResult" class="rounded-xl bg-hlgreen/40 p-3 text-sm font-bold" role="status">{{ assignResult }}</p>
      <p v-if="formError" class="rounded-xl border border-redmargin/30 bg-white p-3 text-sm text-redmargin" role="alert">{{ formError }}</p>
      <div class="grid grid-cols-2 gap-2">
        <button type="button" class="min-h-[48px] rounded-xl border-2 border-ink/10 bg-white text-sm font-bold" @click="mode = 'list'">{{ assignResult ? "Done" : "Back" }}</button>
        <button type="submit" class="min-h-[48px] rounded-xl bg-pen text-sm font-bold text-white disabled:opacity-50" :disabled="saving || !assignForm.standard">{{ saving ? "Saving…" : "Give to class" }}</button>
      </div>
    </form>
  </AppSheet>
</template>

<style scoped src="./form.css"></style>
