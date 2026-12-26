import { computed, type Ref } from "vue"
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type LocationQueryRaw } from "vue-router"

/**
 * Keeps the open workspace page in the URL (?tab=fees), so refresh and the Back button work.
 * `mayLeave` can stop a move, for example when attendance is not saved yet.
 */
export function useWorkspaceTab(allowed: Ref<string[]>, mayLeave: () => boolean = () => true) {
  const route = useRoute()
  const router = useRouter()
  const tab = computed(() => {
    const wanted = String(route.query.tab || "home")
    return allowed.value.includes(wanted) ? wanted : "home"
  })
  const detail = (key: string) => computed(() => typeof route.query[key] === "string" ? route.query[key] as string : "")

  function go(next: string, extra: LocationQueryRaw = {}) {
    return router.push({ query: { ...(next === "home" ? {} : { tab: next }), ...extra } })
  }
  /** Drops one-time instructions such as ?action=add without adding a history entry. */
  function clear(...keys: string[]) {
    const query = { ...route.query }
    for (const key of keys) delete query[key]
    return router.replace({ query })
  }

  onBeforeRouteUpdate((to, from) => to.query.tab === from.query.tab || mayLeave())
  onBeforeRouteLeave(() => mayLeave())
  return { tab, detail, go, clear }
}
