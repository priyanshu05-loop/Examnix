// Shared by the server (validation) and the app (labels). Teacher pay is not here: it is added up from Teacher pay.
export const EXPENSE_CATEGORIES = ["RENT", "ELECTRICITY", "INTERNET", "STATIONERY", "SALARY", "MARKETING", "MAINTENANCE", "TRAVEL", "FOOD", "OTHER"] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]
export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  RENT: "Rent", ELECTRICITY: "Electricity", INTERNET: "Internet & phone", STATIONERY: "Books & stationery",
  SALARY: "Office staff salary", MARKETING: "Marketing", MAINTENANCE: "Repairs & cleaning", TRAVEL: "Travel",
  FOOD: "Tea & snacks", OTHER: "Other",
}
