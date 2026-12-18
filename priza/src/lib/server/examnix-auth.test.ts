import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const req = (cookie?: string) => new Request("https://examnix.test/priza/api/lesson", { headers: cookie ? { cookie } : {} })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

describe("examnixMember (lifetime access)", () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.resetModules() // fresh in-memory cache per test
    vi.stubEnv("EXAMNIX_ORIGIN", "https://examnix.test")
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  const load = async () => (await import("./examnix-auth")).examnixMember

  it("is null for anonymous visitors without calling Examnix", async () => {
    const examnixMember = await load()
    expect(await examnixMember(req())).toBeNull()
    expect(await examnixMember(req("priza_usage=1.2.3.4.sig; other=x"))).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("recognises a signed-in teacher / institute user and forwards only Examnix cookies", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { user: { id: "u1", name: "Asha" }, memberships: [] }))
    const examnixMember = await load()
    expect(await examnixMember(req("tracker=abc; examnix_session=tok123"))).toEqual({ kind: "user", name: "Asha" })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://examnix.test/api/platform/me")
    expect(init.headers.cookie).toBe("examnix_session=tok123")
  })

  it("recognises a signed-in student", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { student: { name: "Ravi" } }))
    const examnixMember = await load()
    expect(await examnixMember(req("examnix_student=stu456"))).toEqual({ kind: "student", name: "Ravi" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://examnix.test/api/platform/student/me")
  })

  it("rejects an invalid or expired session", async () => {
    fetchMock.mockResolvedValue(json(401, { error: "Sign in is required." }))
    const examnixMember = await load()
    expect(await examnixMember(req("examnix_session=forged"))).toBeNull()
  })

  it("treats Examnix being unreachable as not signed in", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"))
    const examnixMember = await load()
    expect(await examnixMember(req("examnix_session=tok"))).toBeNull()
  })

  it("caches the answer so voice clips don't hit Examnix every time", async () => {
    fetchMock.mockResolvedValue(json(200, { user: { name: "Asha" } }))
    const examnixMember = await load()
    await examnixMember(req("examnix_session=tok"))
    await examnixMember(req("examnix_session=tok"))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("never trusts request headers for where Examnix lives in production", async () => {
    vi.stubEnv("EXAMNIX_ORIGIN", "")
    vi.stubEnv("NODE_ENV", "production")
    const examnixMember = await load()
    const r = new Request("https://evil.test/priza/api/lesson", { headers: { cookie: "examnix_session=x", host: "evil.test" } })
    expect(await examnixMember(r)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
