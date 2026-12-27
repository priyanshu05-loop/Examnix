// Shared by the server (validation) and the app (labels).
export const ENQUIRY_STATUSES = ["NEW", "CONTACTED", "VISITED", "JOINED", "LOST"] as const
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number]
export const ENQUIRY_STATUS_LABEL: Record<EnquiryStatus, string> = {
  NEW: "New", CONTACTED: "Contacted", VISITED: "Visited", JOINED: "Joined", LOST: "Not joining",
}
/** Still worth a call. */
export const isOpenEnquiry = (status: string) => status !== "JOINED" && status !== "LOST"

export const ENQUIRY_SOURCES = ["WALK_IN", "PHONE", "REFERRAL", "ONLINE", "OTHER"] as const
export type EnquirySource = (typeof ENQUIRY_SOURCES)[number]
export const ENQUIRY_SOURCE_LABEL: Record<EnquirySource, string> = {
  WALK_IN: "Came to the office", PHONE: "Phone call", REFERRAL: "Told by someone", ONLINE: "Online", OTHER: "Other",
}

export type Enquiry = {
  id: string; name: string; phone: string; parentName: string | null; standard: string | null; subjects: string | null
  source: EnquirySource; status: EnquiryStatus; nextFollowUp: string | null; notes: string | null
  studentProfileId: string | null; joinedAt: string | null; recordedByName: string; createdAt: string
}
