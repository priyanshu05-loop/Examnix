import { createRouter, createWebHistory } from "vue-router"
import { appBase, appBrand } from "@/lib/brand"
import { toolRedirect } from "@/lib/useSession"

const Home = () => import("@/pages/Home.vue")
const Extract = () => import("@/pages/Extract.vue")

const Review = () => import("@/pages/Review.vue")
const Test = () => import("@/pages/Test.vue")
const Results = () => import("@/pages/Results.vue")
const About = () => import("@/pages/About.vue")
const Privacy = () => import("@/pages/Privacy.vue")
const PlatformSignIn = () => import("@/pages/PlatformSignIn.vue")
const Institute = () => import("@/pages/Institute.vue")
const StudentHistory = () => import("@/pages/StudentHistory.vue")
const StudentPortal = () => import("@/pages/StudentPortal.vue")
const TeacherPortal = () => import("@/pages/TeacherPortal.vue")
const AppWelcome = () => import("@/pages/AppWelcome.vue")
const Admin = () => import("@/pages/Admin.vue")
const ParentReport = () => import("@/pages/ParentReport.vue")

export const router = createRouter({
  history: createWebHistory(appBase),
  routes: [
    { path: "/", name: "home", component: appBrand ? AppWelcome : Home },
    { path: "/extract", name: "extract", component: Extract, alias: ["/ai-extractor"] },
    { path: "/review", name: "review", component: Review, alias: ["/review-interface"] },
    { path: "/cbt/test", redirect: "/test" },
    { path: "/cbt/interface", redirect: "/extract" },
    { path: "/test", name: "test", component: Test, alias: ["/give-exam"] },
    { path: "/results", name: "results", component: Results, alias: ["/cbt/results"] },
    { path: "/shared-results", name: "shared-results", component: Results },
    { path: "/about", name: "about", component: About },
    { path: "/privacy", name: "privacy", component: Privacy },
    { path: "/platform/sign-in", name: "platform-sign-in", component: PlatformSignIn },
    { path: "/institute", name: "institute", component: Institute },
    { path: "/student/history", name: "student-history", component: StudentHistory },
    { path: "/student/portal", name: "student-portal", component: StudentPortal },
    { path: "/teacher", name: "teacher-portal", component: TeacherPortal },
    { path: "/parent/report/:token", name: "parent-report", component: ParentReport },
    ...(appBrand ? [] : [{ path: "/admin", name: "admin", component: Admin }]),
  ],
  scrollBehavior() {
    return { top: 0 }
  },
})

router.beforeEach(async (to) => {
  const name = String(to.name)
  // A paused app shows only its first page. A test that was already running can still be finished.
  if (appBrand?.stopped && !["home", "test", "results", "shared-results"].includes(String(to.name))) return { name: "home", replace: true }
  if (to.name === "results" && sessionStorage.getItem("rpdf2cbt-shared-submitted") === "1") {
    return { name: "shared-results", replace: true }
  }
  // PDF to CBT is for the institute's staff. A test opened from a link stays open to everyone.
  const linkedTest = Boolean(to.query.exam || to.query.test || to.query.paper || new URLSearchParams(to.hash.slice(1)).get("exam"))
  if (name === "extract" || name === "review" || (name === "test" && !linkedTest)) {
    const instead = await toolRedirect(name === "extract" ? "extract" : "review", name === "extract" ? "/extract" : "/review")
    if (instead) return instead
  }
  // Guard review/test need data in localStorage/IDB — light check, allow but warn
  if ((to.name === "review" || to.name === "test") && typeof window !== "undefined") {
    const hasReview = !!localStorage.getItem("rpdf2cbt-review")
    const hasCurrent = !!localStorage.getItem("rpdf2cbt-current")
    if (to.name === "review" && !hasReview) {
      // allow, page will show empty state with CTA to /extract
    }
    if (to.name === "test" && !hasCurrent) {
      // allow similarly
    }
  }
  return true
})
