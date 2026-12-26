<script setup lang="ts">
import { onMounted, ref } from "vue"
import { useRoute, useRouter } from "vue-router"
import { useHead } from "@vueuse/head"
import { ChevronRight, GraduationCap, Presentation, UsersRound } from "lucide-vue-next"
import BrandHeader from "@/components/workspace/BrandHeader.vue"
import InstallCard from "@/components/workspace/InstallCard.vue"
import { appBrand, belongsHere, rememberedParentReport } from "@/lib/brand"
import { refreshSession, staffHome, useSession } from "@/lib/useSession"

// First page of an institute's own app: straight to the person's portal, or a choice of who is opening it.
const route = useRoute()
const router = useRouter()
const { staff, student } = useSession()
const checking = ref(true)
const parentHelp = ref(false)
const report = rememberedParentReport()

useHead({ title: appBrand?.appName })

onMounted(async () => {
  if (appBrand?.stopped) return void (checking.value = false)
  await refreshSession()
  const memberships = (staff.value?.memberships ?? []).filter((item) => belongsHere(item.institute.id))
  if (memberships.length) return void router.replace(staffHome(memberships))
  if (student.value && belongsHere(student.value.institute.id)) return void router.replace("/student/portal")
  if (report && !route.query.choose) return void router.replace(`/parent/report/${report}`)
  checking.value = false
})

function openParent() {
  if (report) void router.push(`/parent/report/${report}`)
  else parentHelp.value = !parentHelp.value
}
</script>

<template>
  <div class="flex min-h-screen flex-col bg-paper pb-6 text-ink">
    <BrandHeader />
    <main class="mx-auto w-full max-w-md flex-1 px-5">
      <div v-if="checking" class="mt-8 space-y-3" aria-busy="true" aria-label="Opening"><div v-for="n in 3" :key="n" class="h-[76px] animate-pulse rounded-2xl bg-white" /></div>
      <div v-else-if="appBrand?.stopped" class="mt-8 rounded-2xl bg-white p-6 text-center ring-1 ring-ink/[0.07]" role="status">
        <h1 class="font-display text-xl font-bold">This app is paused right now</h1>
        <p class="mt-2 text-sm text-ink/70">Please contact {{ appBrand.name }}. Your data is safe.</p>
        <p class="mt-3 text-sm text-ink/70">Are you the owner? Please contact Examnix.</p>
      </div>
      <template v-else>
        <InstallCard />
        <h1 class="mt-7 font-display text-xl font-bold">Who is signing in?</h1>
        <div class="mt-3 space-y-3">
          <RouterLink to="/student/portal" class="choice"><GraduationCap class="h-6 w-6 shrink-0 text-pen" aria-hidden="true" /><span class="flex-1"><b>Student</b><small>With the code from your institute</small></span><ChevronRight class="h-5 w-5 text-ink/40" aria-hidden="true" /></RouterLink>
          <button class="choice" :aria-expanded="report ? undefined : parentHelp" @click="openParent"><UsersRound class="h-6 w-6 shrink-0 text-pen" aria-hidden="true" /><span class="flex-1"><b>Parent</b><small>{{ report ? "Open your child's report" : "With the report link, no password" }}</small></span><ChevronRight class="h-5 w-5 text-ink/40" aria-hidden="true" /></button>
          <p v-if="parentHelp" class="rounded-xl bg-hlblue p-4 text-sm" role="status">Open the report link that {{ appBrand?.name }} sent you on WhatsApp. This app then opens your child's report by itself. No link yet? Ask the institute to send it.</p>
          <RouterLink to="/platform/sign-in" class="choice"><Presentation class="h-6 w-6 shrink-0 text-pen" aria-hidden="true" /><span class="flex-1"><b>Teacher or staff</b><small>With a code sent to your email</small></span><ChevronRight class="h-5 w-5 text-ink/40" aria-hidden="true" /></RouterLink>
        </div>
      </template>
    </main>
    <p class="mt-8 text-center text-xs text-ink/60">Powered by Examnix</p>
  </div>
</template>

<style scoped>
.choice {
  display: flex;
  width: 100%;
  min-height: 76px;
  align-items: center;
  gap: 1rem;
  border-radius: 1rem;
  background: #fff;
  padding: 0.75rem 1rem;
  text-align: left;
  box-shadow: 0 0 0 1px rgb(27 30 60 / 0.08);
}
.choice b, .choice small { display: block; }
.choice small { margin-top: 0.1rem; font-size: 0.85rem; color: rgb(27 30 60 / 0.65); }
.choice:hover, .choice:focus-visible { box-shadow: 0 0 0 2px var(--color-pen); outline: none; }
</style>
