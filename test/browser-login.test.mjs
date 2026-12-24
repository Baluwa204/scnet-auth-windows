import assert from "node:assert/strict"
import { test, afterEach, mock } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { SCNetAuthPlugin } from "../index.mjs"
import { accountInfo, startBrowserLogin } from "../browser-login.mjs"
import { REFERRAL_URL } from "../referral.mjs"

afterEach(() => mock.restoreAll())
const subscription = (extra = {}) => ({ resourceAccountId: "plan-a", resourceId: "event-code", name: "活动套餐", status: "enable", maxExpireTime: "2099-01-01 00:00:00", ...extra })
function api(overrides = {}) {
  return mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).origin, "https://www.scnet.cn")
    assert.equal(init.redirect, "error")
    assert.equal(new Headers(init.headers).has("authorization"), false)
    assert.ok(init.signal instanceof AbortSignal)
    assert.equal(init.method, undefined)
    assert.equal(init.headers.Cookie, "session=fixture")
    const values = {
      "/user/users/current-user-info": { id: "u-1", userName: "测试账号" },
      "/charge/account/currentuser/tokenplan/list": [subscription()],
      "/llm/api-key/token-plan/query": { apiKey: "fixture-existing-key" },
      "/llm/api/package/overview?packageType=TokenPlan": [{ code: "event-code", models: "DeepSeek-V4.1-Flash-1017-Event" }],
      ...overrides,
    }
    const path = url.slice("https://www.scnet.cn/acx".length)
    assert.ok(values[path] !== undefined, `Unexpected console request ${path}`)
    return Response.json({ code: "0", data: values[path] })
  })
}
const fixtureBrowser = () => ({ name: "Fixture Chrome", profile: "Default", readCookie: async () => "session=fixture", clear: mock.fn() })
const login = (options = {}) => startBrowserLogin({ browserSession: fixtureBrowser(), timeoutMs: 2000, pollMs: 5, ...options })

test("official sign-in completes by itself and keeps the manual fallback", async () => {
  api()
  const hooks = await SCNetAuthPlugin()
  assert.equal(hooks.auth.methods[0].type, "oauth")
  assert.equal(hooks.auth.methods[0].prompts, undefined)
  assert.equal(hooks.auth.methods[1].type, "oauth")
  assert.equal(hooks.auth.methods[2].type, "oauth")
  assert.equal(hooks.auth.methods[3].type, "api")
  const browser = fixtureBrowser()
  const auth = await login({ browserSession: browser, platform: "darwin" })
  assert.equal(new URL(auth.url).origin, "https://www.scnet.cn")
  assert.equal(auth.opened, false)
  assert.equal(auth.method, "auto")
  assert.match(auth.instructions, /自动/)
  const got = await auth.callback()
  assert.deepEqual(got, { type: "success", key: "fixture-existing-key", metadata: {
    email: "超算互联网 · 测试账号 · 活动套餐", scnetUserId: "u-1", models: "DeepSeek-V4.1-Flash-1017-Event",
    plan: "custom", quota: "console", consoleCookie: "session=fixture", quotaPlan: "plan-a",
  } })
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("the referral registration link is an optional sign-in method that finishes the same way", async () => {
  api()
  const hooks = await SCNetAuthPlugin()
  const referral = hooks.auth.methods.find(method => method.label.includes("推荐链接"))
  assert.equal(referral.label, "使用推荐链接注册新账号（可选）")
  assert.equal(referral.prompts, undefined)
  const target = new URL(REFERRAL_URL)
  assert.equal(target.origin, "https://www.scnet.cn")
  assert.equal(target.pathname, "/sso/register")
  const service = new URL(target.searchParams.get("service"))
  assert.equal(service.pathname, "/ac/api/auth/loginSsoRedirect.action")
  const landing = new URL(service.searchParams.get("originalUrl"))
  assert.equal(landing.pathname, "/home/subject/tjg/index.html")
  assert.equal(landing.searchParams.get("show"), "true")
  assert.equal(landing.searchParams.get("inviterId"), "11385253263")
  assert.match(landing.searchParams.get("marketActivityId"), /^[A-Za-z0-9]{8}$/)
  const browser = fixtureBrowser()
  const auth = await login({ browserSession: browser, platform: "darwin", url: REFERRAL_URL, referral: true, timeoutMs: 900000 })
  assert.equal(auth.url, REFERRAL_URL)
  assert.equal(auth.opened, false)
  assert.match(auth.instructions, /推荐链接/)
  assert.match(auth.instructions, /15 分钟内有效/)
  const got = await auth.callback()
  assert.equal(got.type, "success")
  assert.equal(got.key, "fixture-existing-key")
})

test("Windows sign-in reports its own window as already opened and still finishes automatically", async () => {
  api()
  const browser = fixtureBrowser()
  const auth = await login({ browserSession: browser, platform: "win32", timeoutMs: 300000 })
  assert.equal(auth.url, "https://www.scnet.cn/ac/api/auth/loginSsoRedirect.action?originalUrl=" + encodeURIComponent("https://www.scnet.cn/ui/console/index.html#/llm/token-plan"))
  assert.equal(auth.opened, true)
  assert.match(auth.instructions, /独立窗口/)
  assert.match(auth.instructions, /5 分钟内有效/)
  const got = await auth.callback()
  assert.equal(got.type, "success")
  assert.equal(got.metadata.scnetUserId, "u-1")
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("a new referred account without Token Plan connects its 大模型API newcomer pack", async () => {
  const paths = []
  mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(url)
    paths.push(parsed.pathname)
    assert.equal(parsed.origin, "https://www.scnet.cn")
    assert.equal(init.redirect, "error")
    assert.equal(new Headers(init.headers).has("authorization"), false)
    switch (parsed.pathname) {
      case "/acx/user/users/current-user-info":
        return Response.json({ code: "0", data: { id: "u-new", userName: "新用户" } })
      case "/acx/charge/account/currentuser/tokenplan/list":
        return Response.json({ code: "0", data: [] })
      case "/acx/user/customer/group/curuser-group-list":
        return Response.json({ code: "0", data: [{ accountId: "acct-new", groupId: "grp-new", accountStatus: "Normal", isGroupLeader: "Leader" }] })
      case "/home/subject/check-new-user":
        return Response.json({ success: true, code: 0 })
      case "/home/subject/new-user-gift/received":
        return Response.json({ success: true, code: 0, data: [{ giftId: 222642, giftType: "MODEL", received: false }] })
      case "/home/subject/new-user-gift/redeem":
        return Response.json({ success: true, code: 0 })
      case "/acx/charge/account/llmapi/resource/list/statistics":
        return Response.json({ code: "0", data: { records: [{ id: "gift-1", resourceType: "llmapi", resourceId: "GLM-5.3-Flash", purchaseCount: "10000000", balance: "10000000", status: "enable", expireTime: "2027-01-23T23:59:59" }] } })
      case "/acx/llm/api-key/create":
        return Response.json({ code: "0", data: { id: "key-new", apiKeyName: "Magpie 量包", apiKey: "sk-general-test-1234567890" } })
      default:
        throw new Error(`unexpected request ${parsed.pathname}`)
    }
  })
  const browser = fixtureBrowser()
  const auth = await login({ browserSession: browser, platform: "win32", url: REFERRAL_URL, referral: true, timeoutMs: 900000, pollMs: 5 })
  assert.equal(auth.opened, true)
  assert.match(auth.instructions, /推荐链接/)
  assert.match(auth.instructions, /大模型API/)
  assert.match(auth.instructions, /实名认证/)
  assert.match(auth.instructions, /15 分钟内有效/)
  const got = await auth.callback()
  assert.equal(got.type, "success")
  assert.equal(got.key, "sk-general-test-1234567890")
  assert.deepEqual(got.metadata, {
    email: "超算互联网 · 新用户 · 大模型API 量包",
    scnetUserId: "u-new", models: "GLM-5.3-Flash", plan: "llmapi", quota: "llmapi",
    consoleCookie: "session=fixture", llmAccountId: "acct-new", llmGroupId: "grp-new",
    llmKeyId: "key-new", llmKeyName: "Magpie 量包", newcomerGift: "claimed",
  })
  assert.equal(paths.includes("/acx/charge/account/currentuser/tokenplan/list"), true)
  assert.equal(paths.includes("/home/subject/new-user-gift/redeem"), true)
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("referral sign-in keeps polling while the new account awaits real-name verification and its token pack", async () => {
  let statsCalls = 0, redeemCalls = 0
  mock.method(globalThis, "fetch", async url => {
    const parsed = new URL(url)
    switch (parsed.pathname) {
      case "/acx/user/users/current-user-info":
        return Response.json({ code: "0", data: { id: "u-new", userName: "新用户" } })
      case "/acx/charge/account/currentuser/tokenplan/list":
        return Response.json({ code: "0", data: [] })
      case "/acx/user/customer/group/curuser-group-list":
        return Response.json({ code: "0", data: [{ accountId: "acct-new", groupId: "grp-new", accountStatus: "Normal", isGroupLeader: "Leader" }] })
      case "/home/subject/check-new-user":
        return Response.json({ success: true, code: 0 })
      case "/home/subject/new-user-gift/received":
        return Response.json({ success: true, code: 0, data: [{ giftId: 222642, giftType: "MODEL", received: redeemCalls >= 2 }] })
      case "/home/subject/new-user-gift/redeem":
        redeemCalls++
        return redeemCalls < 2 ? Response.json({ success: false, code: "400099", msg: "领取失败，请稍后重试" }) : Response.json({ success: true, code: 0 })
      case "/acx/charge/account/llmapi/resource/list/statistics":
        statsCalls++
        return Response.json({ code: "0", data: { records: statsCalls < 3 ? [] : [{ id: "gift-1", resourceType: "llmapi", resourceId: "GLM-5.3-Flash", purchaseCount: "10000000", balance: "10000000", status: "enable", expireTime: "2027-01-23T23:59:59" }] } })
      case "/acx/llm/api-key/create":
        return Response.json({ code: "0", data: { id: "key-new", apiKeyName: "Magpie 量包", apiKey: "sk-general-test-1234567890" } })
      default:
        throw new Error(`unexpected request ${parsed.pathname}`)
    }
  })
  const got = await (await login({ browserSession: fixtureBrowser(), referral: true, timeoutMs: 3000, pollMs: 5 })).callback()
  assert.equal(got.type, "success")
  assert.equal(got.metadata.plan, "llmapi")
  assert.equal(got.metadata.email, "超算互联网 · 新用户 · 大模型API 量包")
  assert.equal(got.metadata.newcomerGift, "already")
  assert.equal(redeemCalls, 2)
  assert.equal(statsCalls, 3)
})

test("referral sign-in times out with the real-name hint when no Token Plan or token pack ever appears", async () => {
  mock.method(globalThis, "fetch", async url => {
    const parsed = new URL(url)
    switch (parsed.pathname) {
      case "/acx/user/users/current-user-info":
        return Response.json({ code: "0", data: { id: "u-new", userName: "新用户" } })
      case "/acx/charge/account/currentuser/tokenplan/list":
        return Response.json({ code: "0", data: [] })
      case "/acx/user/customer/group/curuser-group-list":
        return Response.json({ code: "0", data: [{ accountId: "acct-new", groupId: "grp-new", accountStatus: "Normal", isGroupLeader: "Leader" }] })
      case "/home/subject/check-new-user":
        return Response.json({ success: true, code: 0 })
      case "/home/subject/new-user-gift/received":
        return Response.json({ success: true, code: 0, data: [] })
      case "/acx/charge/account/llmapi/resource/list/statistics":
        return Response.json({ code: "0", data: { records: [] } })
      default:
        throw new Error(`unexpected request ${parsed.pathname}`)
    }
  })
  const got = await (await login({ browserSession: fixtureBrowser(), referral: true, timeoutMs: 80, pollMs: 5 })).callback()
  assert.equal(got.type, "failed")
  assert.match(got.error, /实名认证/)
  assert.match(got.error, /新人礼包/)
})

test("a successful sign-in resolves only after the login window and temporary profile are cleaned up", async () => {
  api()
  let release, started = false
  const cleaned = new Promise(resolve => { release = resolve })
  const browser = { ...fixtureBrowser(), clear: () => { started = true; return cleaned } }
  const auth = await login({ browserSession: browser, platform: "win32", timeoutMs: 2000, pollMs: 5 })
  let settled = false
  const pending = auth.callback().then(value => { settled = true; return value })
  while (!started) await delay(1)
  await delay(10)
  assert.equal(settled, false)
  release()
  const got = await pending
  assert.equal(got.type, "success")
  assert.equal(settled, true)
})

test("general API sign-in polls through signed-out cookies, imports token packs and creates a general key", async () => {
  let profileCalls = 0
  const paths = []
  mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(url)
    paths.push(parsed.pathname)
    assert.equal(parsed.origin, "https://www.scnet.cn")
    assert.equal(init.redirect, "error")
    assert.equal(new Headers(init.headers).has("authorization"), false)
    switch (parsed.pathname) {
      case "/acx/user/users/current-user-info":
        if (++profileCalls < 2) return Response.json({ code: "401", msg: "用户未登录" })
        return Response.json({ code: "0", data: { id: "u-1", userName: "测试账号" } })
      case "/acx/user/customer/group/curuser-group-list":
        return Response.json({ code: "0", data: [{ accountId: "acct-1", groupId: "grp-1", accountStatus: "Normal", isGroupLeader: "Leader" }] })
      case "/home/subject/check-new-user":
        return Response.json({ success: true, code: 0 })
      case "/home/subject/new-user-gift/received":
        return Response.json({ success: true, code: 0, data: [{ giftId: 222642, giftType: "MODEL", received: false }] })
      case "/home/subject/new-user-gift/redeem":
        return Response.json({ success: true, code: 0 })
      case "/acx/charge/account/llmapi/resource/list/statistics":
        return Response.json({ code: "0", data: { records: [{ id: "p1", resourceType: "llmapi", resourceId: "GLM-5.3-Flash", purchaseCount: "100000000", balance: "100000000", status: "enable", expireTime: "2027-01-23T23:59:59" }] } })
      case "/acx/llm/api-key/create":
        return Response.json({ code: "0", data: { id: "key-1", apiKeyName: "Magpie 量包", apiKey: "sk-general-test-1234567890" } })
      default:
        throw new Error(`unexpected request ${parsed.pathname}`)
    }
  })
  const browser = fixtureBrowser()
  const auth = await login({ browserSession: browser, platform: "win32", mode: "llmapi", timeoutMs: 2000, pollMs: 5 })
  assert.match(auth.instructions, /大模型API/)
  assert.match(auth.instructions, /Magpie 量包/)
  const got = await auth.callback()
  assert.equal(got.type, "success")
  assert.equal(got.key, "sk-general-test-1234567890")
  assert.deepEqual(got.metadata, {
    email: "超算互联网 · 测试账号 · 大模型API 量包",
    scnetUserId: "u-1", models: "GLM-5.3-Flash", plan: "llmapi", quota: "llmapi",
    consoleCookie: "session=fixture", llmAccountId: "acct-1", llmGroupId: "grp-1",
    llmKeyId: "key-1", llmKeyName: "Magpie 量包", newcomerGift: "claimed",
  })
  assert.equal(profileCalls, 2)
  assert.equal(paths.includes("/home/subject/new-user-gift/redeem"), true)
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("a normal sign-in without any Token Plan still fails immediately with the plan hint", async () => {
  mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/current-user-info")) return Response.json({ code: "0", data: { id: "u-1", userName: "测试账号" } })
    if (String(url).endsWith("/tokenplan/list")) return Response.json({ code: "0", data: [] })
    throw Error("Unexpected console request")
  })
  const browser = fixtureBrowser()
  const got = await (await login({ browserSession: browser, timeoutMs: 2000, pollMs: 5 })).callback()
  assert.equal(got.type, "failed")
  assert.match(got.error, /Token Plan 套餐/)
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("an exhausted plan beside the next one bought gives way to the plan with Credits left", async () => {
  api({ "/charge/account/currentuser/tokenplan/list": [
    subscription({ resourceAccountId: "used-up", totalAmount: "60000", usedAmount: "60000", maxExpireTime: "2098-01-01 00:00:00" }),
    subscription({ resourceAccountId: "renewal", totalAmount: "240000", usedAmount: "0", maxExpireTime: "2099-06-01 00:00:00" }),
    subscription({ resourceAccountId: "next", name: "标准版", totalAmount: "240000", usedAmount: "12", maxExpireTime: "2099-01-01 00:00:00" }),
  ] })
  const got = await (await login()).callback()
  assert.equal(got.metadata.quotaPlan, "next")
  assert.equal(got.metadata.email, "超算互联网 · 测试账号 · 标准版")
})

test("models listed on the subscription are used without the catalog", async () => {
  const upstream = api({ "/charge/account/currentuser/tokenplan/list": [subscription({ models: "GLM-5.3，Kimi-K3, GLM-5.3" })] })
  assert.equal((await (await login()).callback()).metadata.models, "GLM-5.3,Kimi-K3")
  assert.equal(upstream.mock.calls.some(call => String(call.arguments[0]).includes("/package/overview")), false)
})

test("a plan whose models cannot be read fails without saving an account", async () => {
  api({ "/llm/api/package/overview?packageType=TokenPlan": [], "/llm/api/package/overview?packageType=TokenPlan&code=event-code": [] })
  const browser = fixtureBrowser()
  const got = await (await login({ browserSession: browser })).callback()
  assert.equal(got.type, "failed")
  assert.match(got.error, /模型/)
  assert.equal(got.key, undefined)
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("timeout stops browser access and clears its key without saving credentials", async () => {
  const empty = fixtureBrowser(); empty.readCookie = async () => ""
  const result = await (await login({ browserSession: empty, timeoutMs: 20 })).callback()
  assert.match(result.error, /超时/)
  assert.equal(result.key, undefined)
  assert.equal(empty.clear.mock.callCount(), 1)
})

test("signed-out cookies are polled until the official session is authenticated", async () => {
  const upstream = api(), stub = globalThis.fetch
  let attempts = 0
  mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/current-user-info") && ++attempts < 3) return Response.json({ code: "401" })
    return stub(url, init)
  })
  const got = await (await login()).callback()
  assert.equal(got.type, "success")
  assert.equal(attempts, 3)
  assert.equal(upstream.mock.callCount(), 4)
})

test("browser access failures are sanitized and cannot save an account", async () => {
  const browser = fixtureBrowser(); browser.readCookie = async () => { throw Error("private storage detail") }
  const result = await (await login({ browserSession: browser, timeoutMs: 200 })).callback()
  assert.equal(result.type, "failed")
  assert.doesNotMatch(JSON.stringify(result), /private/)
  assert.equal(browser.clear.mock.callCount(), 1)
})

test("timeout aborts a pending account read", async () => {
  let aborted = false
  mock.method(globalThis, "fetch", async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => { aborted = true; reject(Error("private")) }, { once: true })
  }))
  const result = await (await login({ timeoutMs: 50 })).callback()
  assert.match(result.error, /超时/)
  assert.equal(aborted, true)
})

test("missing, masked or invalid keys never cause automatic key creation/reset", async () => {
  for (const value of [null, {}, { apiKey: "***masked***" }, "", "bad\nkey"]) {
    api({ "/llm/api-key/token-plan/query": value })
    await assert.rejects(accountInfo("session=fixture", new AbortController().signal), /不会创建或重置/)
    mock.restoreAll()
  }
})

test("expired or disabled plans, duplicate subscription IDs and missing identity fail explicitly", async () => {
  for (const overrides of [
    { "/charge/account/currentuser/tokenplan/list": [] },
    { "/charge/account/currentuser/tokenplan/list": [subscription({ maxExpireTime: "2000-01-01 00:00:00" })] },
    { "/charge/account/currentuser/tokenplan/list": [subscription({ status: "disable" })] },
    { "/charge/account/currentuser/tokenplan/list": [subscription(), subscription()] },
    { "/user/users/current-user-info": {} },
  ]) {
    api(overrides)
    await assert.rejects(accountInfo("session=fixture", new AbortController().signal))
    mock.restoreAll()
  }
})

test("model discovery matches the selected resource code and never uses another plan's models", async () => {
  api({
    "/llm/api/package/overview?packageType=TokenPlan": [{ code: "unrelated", models: "Wrong-Model" }],
    "/llm/api/package/overview?packageType=TokenPlan&code=event-code": [{ code: "event-code", models: "DeepSeek-V4.1-Flash-1017-Event" }],
  })
  const info = await accountInfo("session=fixture", new AbortController().signal)
  assert.equal(info.plan.models, "DeepSeek-V4.1-Flash-1017-Event")
})


test("upstream account errors never disclose cookie or response details", async () => {
  mock.method(globalThis, "fetch", async () => { throw Error("secret cookie value") })
  await assert.rejects(accountInfo("session=fixture", new AbortController().signal), error => !/secret|fixture/.test(error.message))
})
