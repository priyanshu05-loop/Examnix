import { PrismaClient } from "../generated/prisma/index.js"
import { getEnv } from "./core.js"

if (!process.env.DATABASE_URL) {
  const databaseUrl = getEnv("DATABASE_URL")
  if (databaseUrl) process.env.DATABASE_URL = databaseUrl
}

const globalForPrisma = globalThis as typeof globalThis & {
  examnixPrisma?: PrismaClient
}

export const prisma = globalForPrisma.examnixPrisma ?? new PrismaClient()

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.examnixPrisma = prisma
}
