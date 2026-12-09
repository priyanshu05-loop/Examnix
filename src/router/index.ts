import { createRouter, createWebHistory } from "vue-router"

const Home = () => import("@/pages/Home.vue")
const Extract = () => import("@/pages/Extract.vue")
const PaperImport = () => import("@/pages/PaperImport.vue")
const PaperExam = () => import("@/pages/PaperExam.vue")
const BoardPaper = () => import("@/pages/BoardPaper.vue")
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
const QuestionBank = () => import("@/pages/QuestionBank.vue")

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: Home },
    { path: "/extract", name: "extract", component: Extract, alias: ["/ai-extractor"] },
    { path: "/paper-import", name: "paper-import", component: PaperImport },
    { path: "/paper-exam", name: "paper-exam", component: PaperExam },
    { path: "/board-paper", name: "board-paper", component: BoardPaper },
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
    { path: "/question-bank", name: "question-bank", component: QuestionBank },
    { path: "/question-bank/upload", name: "question-bank-upload", component: QuestionBank },
    { path: "/question-bank/questions", name: "question-bank-questions", component: QuestionBank },
    { path: "/question-bank/questions/:id", name: "question-bank-question", component: QuestionBank },
    { path: "/question-bank/generator", name: "question-bank-generator", component: QuestionBank },
    { path: "/question-bank/generated-papers", name: "question-bank-papers", component: QuestionBank },
  ],
  scrollBehavior() {
    return { top: 0 }
  },
})

router.beforeEach((to) => {
  if (to.name === "results" && sessionStorage.getItem("rpdf2cbt-shared-submitted") === "1") {
    return { name: "shared-results", replace: true }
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
