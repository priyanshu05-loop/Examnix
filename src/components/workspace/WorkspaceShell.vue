<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { ExternalLink, LogOut, Menu, X } from "lucide-vue-next"
import FeedbackFab from "@/components/FeedbackFab.vue"
import { appBrand, brand, brandLogo, clearBrand, showBrand } from "@/lib/brand"
import type { NavGroup, NavItem } from "./types"

// The frame of every portal: a sidebar on computers; a top bar, bottom bar and "More" sheet on phones.
const props = defineProps<{
  groups: NavGroup[]
  active: string
  /** Up to four pages for the phone's bottom bar. */
  primary: string[]
  portal: string
  person?: string
  place?: string
  institutes?: { id: string; name: string }[]
  instituteId?: string
}>()
const emit = defineEmits<{ select: [id: string]; signOut: []; "change-institute": [id: string] }>()

// The portals carry the institute's own logo, name and colour.
watch(() => props.instituteId, (id) => void showBrand(id || ""), { immediate: true })
const brandName = computed(() => brand.value?.name || props.place || props.portal)
const homeId = computed(() => items.value[0]?.id || "home")

const moreOpen = ref(false)
const moreButton = ref<HTMLButtonElement | null>(null)
const sheet = ref<HTMLElement | null>(null)
const items = computed(() => props.groups.flatMap((group) => group.items))
const bottom = computed(() => props.primary.map((id) => items.value.find((item) => item.id === id)).filter((item): item is NavItem => Boolean(item)).slice(0, 4))
const title = computed(() => items.value.find((item) => item.id === props.active)?.label || "Home")
const inMore = computed(() => !bottom.value.some((item) => item.id === props.active))

function choose(item: NavItem) {
  moreOpen.value = false
  emit("select", item.id)
}
function changeInstitute(event: Event) {
  const select = event.target as HTMLSelectElement
  const next = select.value
  // The page may refuse (unsaved attendance), so show the current one until it changes.
  select.value = props.instituteId || ""
  emit("change-institute", next)
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape" && moreOpen.value) moreOpen.value = false
}
watch(moreOpen, (open) => {
  document.body.style.overflow = open ? "hidden" : ""
  if (open) requestAnimationFrame(() => sheet.value?.querySelector<HTMLElement>("button, a")?.focus())
  else moreButton.value?.focus({ preventScroll: true })
})
const pageTitle = document.title
watch([title, brand], () => { document.title = `${title.value} · ${brand.value?.appName ?? "Examnix"}` }, { immediate: true })
onMounted(() => document.addEventListener("keydown", onKey))
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKey)
  document.body.style.overflow = ""
  document.title = pageTitle
  clearBrand()
})
</script>

<template>
  <div class="min-h-screen bg-paper text-ink">
    <aside class="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-line bg-white lg:flex">
      <button class="flex min-h-16 shrink-0 items-center gap-2.5 px-5 py-3 text-left" @click="emit('select', homeId)">
        <img v-if="brandLogo" :src="brandLogo" alt="" class="h-10 w-10 shrink-0 rounded-xl bg-white object-contain ring-1 ring-ink/10" />
        <span class="line-clamp-2 min-w-0 break-words font-display text-base font-extrabold leading-tight">{{ brandName }}</span>
      </button>
      <nav class="flex-1 overflow-y-auto px-3 pb-4" :aria-label="portal">
        <div v-for="(group, index) in groups" :key="group.label || index" :class="index ? 'mt-4' : 'mt-1'">
          <p v-if="group.label" class="px-3 pb-1 text-xs font-bold text-ink/50">{{ group.label }}</p>
          <template v-for="item in group.items" :key="item.id">
            <a v-if="item.href" :href="item.href" class="nav-item text-ink/75 hover:bg-paper hover:text-ink">
              <component :is="item.icon" class="h-[18px] w-[18px] shrink-0" aria-hidden="true" />{{ item.label }}<ExternalLink class="ml-auto h-3.5 w-3.5 text-ink/35" aria-hidden="true" />
            </a>
            <button v-else class="nav-item" :class="active === item.id ? 'bg-pen text-white' : 'text-ink/75 hover:bg-paper hover:text-ink'" :aria-current="active === item.id ? 'page' : undefined" @click="choose(item)">
              <component :is="item.icon" class="h-[18px] w-[18px] shrink-0" aria-hidden="true" />{{ item.label }}
            </button>
          </template>
        </div>
      </nav>
    </aside>

    <header class="sticky top-0 z-30 border-b border-line bg-white lg:ml-60">
      <div class="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <button v-if="brandLogo" class="shrink-0 lg:hidden" aria-label="Home" @click="emit('select', homeId)"><img :src="brandLogo" alt="" class="h-10 w-10 rounded-xl bg-white object-contain ring-1 ring-ink/10" /></button>
        <div class="min-w-0 flex-1">
          <p class="truncate font-display text-lg font-bold leading-tight">{{ title }}</p>
          <p class="truncate text-xs text-ink/60">{{ [place, person].filter(Boolean).join(" · ") || portal }}</p>
        </div>
        <select v-if="institutes && institutes.length > 1" :value="instituteId" aria-label="Institute" class="min-h-[44px] w-32 shrink-0 rounded-xl border border-ink/15 bg-white px-2 text-sm font-semibold sm:w-56" @change="changeInstitute">
          <option v-for="item in institutes" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <button class="inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-bold text-ink/70 hover:bg-paper hover:text-ink sm:w-auto sm:px-3" aria-label="Sign out" @click="emit('signOut')">
          <LogOut class="h-[18px] w-[18px]" aria-hidden="true" /><span class="hidden sm:inline">Sign out</span>
        </button>
      </div>
    </header>

    <main class="px-4 pb-40 sm:px-6 lg:ml-60 lg:pb-24">
      <div class="mx-auto max-w-6xl"><slot /></div>
    </main>

    <nav class="fixed inset-x-0 bottom-0 z-[80] border-t border-ink/10 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" :aria-label="`${portal} shortcuts`">
      <div class="mx-auto flex max-w-lg">
        <button v-for="item in bottom" :key="item.id" class="bottom-item" :class="active === item.id && !moreOpen ? 'text-pen' : 'text-ink/65'" :aria-current="active === item.id ? 'page' : undefined" @click="choose(item)">
          <span class="grid h-7 w-12 place-items-center rounded-full" :class="active === item.id && !moreOpen ? 'bg-pen/10' : ''"><component :is="item.icon" class="h-5 w-5" aria-hidden="true" /></span>{{ item.short || item.label }}
        </button>
        <button ref="moreButton" class="bottom-item" :class="inMore || moreOpen ? 'text-pen' : 'text-ink/65'" :aria-expanded="moreOpen" @click="moreOpen = !moreOpen">
          <span class="grid h-7 w-12 place-items-center rounded-full" :class="inMore || moreOpen ? 'bg-pen/10' : ''"><X v-if="moreOpen" class="h-5 w-5" aria-hidden="true" /><Menu v-else class="h-5 w-5" aria-hidden="true" /></span>More
        </button>
      </div>
    </nav>

    <Transition name="more">
      <div v-if="moreOpen" class="fixed inset-0 z-[70] flex items-end bg-ink/40 lg:hidden" @click.self="moreOpen = false">
        <div ref="sheet" role="dialog" aria-modal="true" aria-label="All pages" class="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-white px-4 pb-28 pt-5">
          <div v-for="(group, index) in groups" :key="group.label || index" class="mb-4">
            <p v-if="group.label" class="mb-2 text-sm font-bold text-ink/60">{{ group.label }}</p>
            <div class="grid grid-cols-3 gap-2 sm:grid-cols-5">
              <component
                :is="item.href ? 'a' : 'button'"
                v-for="item in group.items"
                :key="item.id"
                :href="item.href"
                class="flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-2xl p-2 text-center text-xs font-bold leading-tight"
                :class="active === item.id ? 'bg-pen text-white' : 'bg-paper text-ink'"
                :aria-current="active === item.id ? 'page' : undefined"
                @click="item.href ? undefined : choose(item)"
              ><component :is="item.icon" class="h-6 w-6" :class="active === item.id ? '' : 'text-pen'" aria-hidden="true" />{{ item.label }}</component>
            </div>
          </div>
        </div>
      </div>
    </Transition>
    <FeedbackFab v-if="!appBrand" class="max-lg:!bottom-24" />
  </div>
</template>

<style scoped>
.nav-item {
  display: flex;
  width: 100%;
  min-height: 42px;
  align-items: center;
  gap: 0.7rem;
  border-radius: 0.75rem;
  padding: 0 0.75rem;
  text-align: left;
  font-size: 0.9rem;
  font-weight: 600;
}
.bottom-item {
  display: flex;
  min-height: 60px;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.2rem;
  font-size: 0.7rem;
  font-weight: 700;
}
.nav-item:focus-visible,
.bottom-item:focus-visible {
  outline: 2px solid var(--color-pen);
  outline-offset: 2px;
}
.more-enter-active,
.more-leave-active {
  transition: opacity 0.18s ease;
}
.more-enter-from,
.more-leave-to {
  opacity: 0;
}
</style>
