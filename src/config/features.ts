// Switches for the app (client side). Server-side switches live in server/plans.ts.

/** Examnix plans & online payment (Razorpay). Off until VITE_BILLING_ENABLED=true is set at build time. */
export const BILLING_ENABLED = import.meta.env.VITE_BILLING_ENABLED === "true"
