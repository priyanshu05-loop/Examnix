<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { RouterLink } from 'vue-router'
import { Info, ShieldCheck, ArrowRight, Menu, X, BookOpen } from 'lucide-vue-next'
import gsap from 'gsap'
import { t } from '@/lib/i18n'
import LangSwitch from '@/components/LangSwitch.vue'
import FeedbackFab from '@/components/FeedbackFab.vue'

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
    confetti({ particleCount: 100, spread: 70, origin: { y: 0.1 }, colors: ['#2F5FE0', '#FFD84D', '#1FA45C', '#FF9EC0', '#7c3aed'] })
  } catch {}
}

onMounted(() => { window.addEventListener('keydown', onKeyDown) })
onBeforeUnmount(() => { window.removeEventListener('keydown', onKeyDown) })
</script>

<template>
  <nav class="fixed top-3 sm:top-4 left-1/2 -translate-x-1/2 z-40 w-[94%] max-w-6xl">
    <div class="flex items-center justify-between gap-2 rounded-2xl border border-ink/[0.08] bg-white/85 pl-4 lg:pl-5 pr-2.5 py-2.5 shadow-[0_2px_20px_-8px_rgba(35,32,58,0.15)] backdrop-blur-md">
      <RouterLink to="/" class="flex items-center gap-2 group shrink-0" @click="onLogoClick">
        <img src="/images/Examnix-logo.png" alt="" aria-hidden="true" class="h-9 w-9 shrink-0 rounded-lg object-cover" />
        <span class="font-display font-bold text-lg lg:text-xl tracking-tight text-ink group-hover:text-pen transition-colors" :class="logoGlow ? 'text-pen drop-shadow-[0_0_8px_rgba(47,95,224,0.6)]' : ''">Examnix</span>
        <span class="font-hand text-base lg:text-lg text-redmargin -rotate-6 inline-block">pdf→cbt</span>
      </RouterLink>

      <div class="hidden lg:flex items-center gap-1">
        <RouterLink to="/student/portal" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          Student Portal
        </RouterLink>
        <RouterLink to="/teacher" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          Teacher Portal
        </RouterLink>
        <RouterLink to="/institute" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          Institute
        </RouterLink>
        <RouterLink to="/question-bank" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          <BookOpen class="h-4 w-4" /> Question Bank
        </RouterLink>
        <RouterLink to="/paper-import" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          Upload paper
        </RouterLink>
        <RouterLink to="/student/history" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          Student results
        </RouterLink>
        <RouterLink to="/about" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          <Info class="w-4 h-4" /> {{ t('nav.about') }}
        </RouterLink>
        <RouterLink to="/privacy" class="px-3.5 py-2 text-[15px] font-medium text-ink/60 hover:text-ink rounded-lg hover:bg-paper transition-colors inline-flex items-center gap-1.5 min-h-[40px]">
          <ShieldCheck class="w-4 h-4" /> {{ t('nav.privacy') }}
        </RouterLink>
      </div>

      <div class="flex items-center gap-1.5 lg:gap-2 shrink-0">
        <a href="https://github.com/priyanshu05-loop?tab=repositories" target="_blank" rel="noopener noreferrer" class="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-ink/10 bg-white px-3 py-2.5 text-sm font-semibold text-ink/70 hover:text-ink hover:border-ink/20 hover:bg-paper transition-colors min-h-[40px]" aria-label="GitHub — open source" title="Open source on GitHub">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" class="shrink-0"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
          <span class="hidden lg:inline">GitHub</span>
        </a>
        <a href="https://github.com/priyanshu05-loop?tab=repositories" target="_blank" rel="noopener noreferrer" class="sm:hidden grid h-10 w-10 place-items-center rounded-xl border border-ink/10 bg-white text-ink/70 hover:text-ink transition-colors" aria-label="GitHub">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
        </a>
        <LangSwitch />
        <RouterLink
          to="/extract"
          class="hidden sm:inline-flex items-center gap-2 rounded-xl bg-pen px-3 lg:px-4 py-2.5 text-sm font-semibold text-white transition-transform hover:-translate-y-0.5 whitespace-nowrap min-h-[40px]"
        >
          {{ t('nav.cta') }}
          <ArrowRight class="w-3.5 h-3.5 shrink-0" />
        </RouterLink>
        <button
          type="button"
          class="grid h-10 w-10 place-items-center rounded-xl border border-ink/10 bg-white text-ink lg:hidden"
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
    <div
      v-if="menuOpen"
      id="mobile-primary-navigation"
      class="mt-2 grid gap-1 rounded-2xl border border-ink/[0.08] bg-white/95 p-2 shadow-[0_12px_30px_-12px_rgba(35,32,58,0.25)] backdrop-blur-md lg:hidden"
    >
      <RouterLink to="/student/portal" class="rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false">Student Portal</RouterLink>
      <RouterLink to="/teacher" class="rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false">Teacher Portal</RouterLink>
      <RouterLink to="/institute" class="rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false">Institute</RouterLink>
      <RouterLink to="/question-bank" class="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false"><BookOpen class="h-4 w-4" />Question Bank</RouterLink>
      <RouterLink to="/paper-import" class="rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false">Upload paper</RouterLink>
      <RouterLink to="/student/history" class="rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false">Student results</RouterLink>
      <RouterLink to="/about" class="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false"><Info class="h-4 w-4" />{{ t('nav.about') }}</RouterLink>
      <RouterLink to="/privacy" class="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink/75 hover:bg-paper" @click="menuOpen = false"><ShieldCheck class="h-4 w-4" />{{ t('nav.privacy') }}</RouterLink>
      <RouterLink to="/extract" class="mt-1 flex min-h-11 items-center justify-center gap-2 rounded-xl bg-pen px-4 py-2.5 text-sm font-bold text-white" @click="menuOpen = false">{{ t('nav.cta') }}<ArrowRight class="h-4 w-4" /></RouterLink>
    </div>
  </nav>
  <FeedbackFab />
</template>
