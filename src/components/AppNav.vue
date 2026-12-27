<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { RouterLink } from 'vue-router'
import { Info, ShieldCheck, ArrowRight, Menu, X, GraduationCap, Presentation, Building2, BarChart3, Sparkles, BookOpenCheck, KeyRound } from 'lucide-vue-next'
import gsap from 'gsap'
import { t } from '@/lib/i18n'
import LangSwitch from '@/components/LangSwitch.vue'
import FeedbackFab from '@/components/FeedbackFab.vue'
import { appBrand } from '@/lib/brand'
import { useSession } from '@/lib/useSession'

const session = useSession()
const studentPortal = { to: '/student/portal', label: () => 'Student Portal', icon: GraduationCap }
const teacherPortal = { to: '/teacher', label: () => 'Teacher Portal', icon: Presentation }
const institute = { to: '/institute', label: () => 'Institute', icon: Building2 }
const founder = { to: '/admin', label: () => 'Founder page', icon: KeyRound }
const studentResults = { to: '/student/history', label: () => 'Student results', icon: BarChart3 }

// Signed-in people only see the pages their role can use; visitors see every sign-in entry point.
const links = computed(() => {
  const own: typeof studentPortal[] = []
  if (session.isFounder.value && !appBrand) own.push(founder)
  if (session.isStaffMember.value) {
    if (session.isInstituteAdmin.value || !session.isTeacher.value) own.push(institute)
    if (session.isTeacher.value) own.push(teacherPortal)
    if (session.isInstituteAdmin.value || !session.isTeacher.value) own.push(studentResults)
  }
  if (session.isStudent.value) own.push(studentPortal)
  const roleLinks = own.length ? own : [studentPortal, teacherPortal, institute]
  return [
    ...roleLinks,
    { to: '/about', label: () => t('nav.about'), icon: Info },
    { to: '/privacy', label: () => t('nav.privacy'), icon: ShieldCheck },
  ]
})

const logoGlow = ref(false)
const menuOpen = ref(false)
let keyBuffer = ''
let clickCount = 0
let clickTimer: ReturnType<typeof setTimeout> | null = null

// Easter egg: Konami code
const KONAMI = 'ArrowUpArrowUpArrowDownArrowDownArrowLeftArrowRightArrowLeftArrowRightba'
function onKeyDown(e: KeyboardEvent) {
  keyBuffer += e.key
  if (keyBuffer.length > 20) keyBuffer = keyBuffer.slice(-20)
  if (keyBuffer.includes(KONAMI)) {
    keyBuffer = ''
    triggerConfetti()
  }
  // Easter egg: type 'examnix'
  if (keyBuffer.endsWith('examnix')) {
    logoGlow.value = true
    setTimeout(() => { logoGlow.value = false }, 2000)
    keyBuffer = ''
  }
}

// Easter egg: triple-click logo
function onLogoClick() {
  clickCount++
  if (clickCount === 1) {
    clickTimer = setTimeout(() => { clickCount = 0 }, 400)
  } else if (clickCount >= 3) {
    clickCount = 0
    if (clickTimer) clearTimeout(clickTimer)
    triggerConfetti()
  }
}

async function triggerConfetti() {
  try {
    const confetti = (await import('canvas-confetti')).default
    confetti({ particleCount: 100, spread: 70, origin: { y: 0.1 }, colors: ['#3D5BD9', '#F6A81C', '#0F9488', '#F2726B', '#7c3aed'] })
  } catch {}
}

onMounted(() => { window.addEventListener('keydown', onKeyDown) })
onBeforeUnmount(() => { window.removeEventListener('keydown', onKeyDown) })
</script>

<template>
  <nav class="fixed top-3 sm:top-4 left-1/2 -translate-x-1/2 z-40 w-[94%] max-w-7xl">
    <div class="nav-shell flex items-center justify-between gap-2 rounded-2xl pl-3 lg:pl-4 pr-2 py-2">
      <RouterLink to="/" class="flex items-center gap-2.5 group shrink-0 rounded-xl pr-1" aria-label="Examnix home" @click="onLogoClick">
        <img src="/images/Examnix-logo.png" alt="" aria-hidden="true" class="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-ink/5 transition-transform group-hover:scale-105" />
        <span class="font-display font-extrabold text-[1.2rem] lg:text-[1.3rem] leading-none tracking-tight" :class="logoGlow ? 'drop-shadow-[0_0_10px_rgba(61,91,217,0.6)]' : ''">
          <span class="text-ink">Exam</span><span class="text-brand">nix</span>
        </span>
      </RouterLink>

      <div class="hidden 2xl:flex items-center gap-0.5 rounded-xl bg-paper/80 p-1 ring-1 ring-line">
        <RouterLink
          v-for="l in links"
          :key="l.to"
          :to="l.to"
          class="nav-link whitespace-nowrap px-3 py-1.5 text-[0.84rem] font-semibold text-ink/60 hover:text-ink rounded-lg transition-colors inline-flex items-center gap-1.5"
          active-class="nav-link-active"
        >
          <component :is="l.icon" class="w-4 h-4" /> {{ l.label() }}
        </RouterLink>
        <!-- Boarddeck (/boarddeck) and Priza (/priza) are separate apps, so full page links rather than RouterLink -->
        <a v-if="session.signedIn.value" href="/boarddeck" class="nav-link whitespace-nowrap px-3 py-1.5 text-[0.84rem] font-semibold text-ink/60 hover:text-ink rounded-lg transition-colors inline-flex items-center gap-1.5">
          <BookOpenCheck class="w-4 h-4" /> Boarddeck
        </a>
        <a href="/priza" class="nav-link whitespace-nowrap px-3 py-1.5 text-[0.84rem] font-semibold text-ink/60 hover:text-ink rounded-lg transition-colors inline-flex items-center gap-1.5">
          <Sparkles class="w-4 h-4" /> {{ t('nav.priza') }}
        </a>
      </div>

      <div class="flex items-center gap-1.5 lg:gap-2 shrink-0">
        <a href="https://github.com/priyanshu05-loop?tab=repositories" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm !px-2.5 hidden sm:inline-flex" aria-label="GitHub — open source" title="Open source on GitHub">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" class="shrink-0"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
          <span class="hidden lg:inline">GitHub</span>
        </a>
        <LangSwitch />
        <RouterLink v-if="session.mayExtract.value" to="/extract" class="btn btn-primary btn-sm hidden sm:inline-flex !h-10 !px-4">
          {{ t('nav.cta') }}
          <ArrowRight class="w-4 h-4 shrink-0" />
        </RouterLink>
        <button
          type="button"
          class="grid h-10 w-10 place-items-center rounded-xl border border-line bg-white text-ink hover:bg-paper transition-colors 2xl:hidden"
          :aria-expanded="menuOpen"
          aria-controls="mobile-primary-navigation"
          :aria-label="menuOpen ? 'Close navigation menu' : 'Open navigation menu'"
          @click="menuOpen = !menuOpen"
        >
          <X v-if="menuOpen" class="h-5 w-5" />
          <Menu v-else class="h-5 w-5" />
        </button>
      </div>
    </div>
    <Transition name="sheet">
      <div
        v-if="menuOpen"
        id="mobile-primary-navigation"
        class="nav-shell mt-2 grid gap-1 rounded-2xl p-2 2xl:hidden"
      >
        <RouterLink
          v-for="l in links"
          :key="l.to"
          :to="l.to"
          class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper hover:text-ink"
          active-class="!bg-brand/10 !text-brand"
          @click="menuOpen = false"
        >
          <span class="grid h-8 w-8 place-items-center rounded-lg bg-paper text-brand ring-1 ring-line"><component :is="l.icon" class="h-4 w-4" /></span>
          {{ l.label() }}
        </RouterLink>
        <a v-if="session.signedIn.value" href="/boarddeck" class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper hover:text-ink">
          <span class="grid h-8 w-8 place-items-center rounded-lg bg-paper text-brand ring-1 ring-line"><BookOpenCheck class="h-4 w-4" /></span>
          Boarddeck
        </a>
        <a href="/priza" class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper hover:text-ink">
          <span class="grid h-8 w-8 place-items-center rounded-lg bg-paper text-brand ring-1 ring-line"><Sparkles class="h-4 w-4" /></span>
          {{ t('nav.priza') }}
        </a>
        <div class="mt-1 grid grid-cols-[auto_1fr] gap-2">
          <a href="https://github.com/priyanshu05-loop?tab=repositories" target="_blank" rel="noopener noreferrer" class="btn btn-secondary !h-11" aria-label="GitHub">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
          </a>
          <RouterLink v-if="session.mayExtract.value" to="/extract" class="btn btn-primary !h-11" @click="menuOpen = false">{{ t('nav.cta') }}<ArrowRight class="h-4 w-4" /></RouterLink>
        </div>
      </div>
    </Transition>
  </nav>
  <FeedbackFab />
</template>

<style scoped>
.nav-shell {
  background: rgba(255, 255, 255, 0.82);
  border: 1px solid rgba(27, 30, 60, 0.07);
  box-shadow: 0 1px 2px rgba(27, 30, 60, 0.04), 0 10px 30px -14px rgba(27, 30, 60, 0.22);
  backdrop-filter: blur(14px) saturate(1.4);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
}
.nav-link-active {
  background: #fff;
  color: var(--color-brand);
  box-shadow: 0 1px 2px rgba(27, 30, 60, 0.08), 0 0 0 1px rgba(61, 91, 217, 0.12);
}
.sheet-enter-active, .sheet-leave-active { transition: opacity .18s ease, transform .18s ease; }
.sheet-enter-from, .sheet-leave-to { opacity: 0; transform: translateY(-6px); }
</style>
