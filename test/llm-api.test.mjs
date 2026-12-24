import assert from "node:assert/strict"
import { test, afterEach, mock } from "node:test"
import { LoginError } from "../browser-session.mjs"
import { LLM_KEY_NAME, NoLlmPack, claimNewcomerTokens, llmAccountInfo, resolveLlmAccount } from "../llm-api.mjs"

afterEach(() => mock.restoreAll())
const COOKIE = "session=test-session"
const PACK = {
  id: "pack-1", resourceType: "llmapi", resourceId: "GLM-5.3-Flash", purchaseCount: "100000000",
  balance: "100000000", status: "enable", expireTime: "2027-01-23T23:59:59",
}
const GENERAL_KEY = "sk-general-test-1234567890"

function mockApi(handlers) {
  const calls = []
  mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(url)
    const call = {
      path: parsed.pathname, search: parsed.search, method: init.method ?? "GET",
      body: init.body ? JSON.parse(init.body) : undefined, cookie: init.headers.Cookie, redirect: init.redirect,
    }
    calls.push(call)
    const handler = handlers[parsed.pathname]
    if (!handler) throw new Error(`unexpected request ${parsed.pathname}`)
    return handler(call)
  })
  return calls
}

const json = value => Response.json(value)
const baseHandlers = () => ({
  "/acx/user/users/current-user-info": () => json({ code: "0", data: { id: "u-1", userName: "测试账号" } }),
  "/acx/user/customer/group/curuser-group-list": () => json({ code: "0", data: [
    { accountId: "acct-member", groupId: "grp-member", accountStatus: "Normal", isGroupLeader: "Member" },
    { accountId: "acct-1", groupId: "grp-1", accountStatus: "Normal", isGroupLeader: "Leader" },
  ] }),
  "/home/subject/check-new-user": () => json({ success: true, code: 0, msg: "操作成功" }),
  "/home/subject/new-user-gift/received": () => json({ success: true, code: 0, data: [
    { giftId: 222640, giftType: "COMPUTE", received: false },
    { giftId: 222642, giftType: "MODEL", received: false },
  ] }),
  "/home/subject/new-user-gift/redeem": () => json({ success: true, code: 0, msg: "操作成功" }),
  "/acx/charge/account/llmapi/resource/list/statistics": () => json({ code: "0", data: { records: [
    { ...PACK, resourceId: "SCNet-Max", purchaseCount: "30000000", balance: "30000000", expireTime: "2026-12-31T23:59:59" },
    PACK,
  ] } }),
  "/acx/llm/api-key/create": () => json({ code: "0", data: { id: "key-1", apiKeyName: LLM_KEY_NAME, apiKey: GENERAL_KEY } }),
})

test("connecting the general API reads token packs, claims only the MODEL newcomer gift and creates one general key", async () => {
  const calls = mockApi(baseHandlers())
  const info = await llmAccountInfo(COOKIE, undefined)
  assert.equal(info.user, "测试账号")
  assert.equal(info.userId, "u-1")
  assert.equal(info.accountId, "acct-1")
  assert.equal(info.groupId, "grp-1")
  assert.equal(info.key, GENERAL_KEY)
  assert.equal(info.keyId, "key-1")
  assert.equal(info.keyName, LLM_KEY_NAME)
  assert.equal(info.newcomerGift, "claimed")
  assert.equal(info.plan.name, "大模型API 量包")
  assert.deepEqual(info.plan.models.split(",").sort(), ["GLM-5.3-Flash", "SCNet-Max"])
  for (const call of calls) {
    assert.equal(call.cookie, COOKIE)
    assert.equal(call.redirect, "error")
  }
  const redeem = calls.find(call => call.path === "/home/subject/new-user-gift/redeem")
  assert.equal(redeem.method, "POST")
  assert.deepEqual(redeem.body, { giftId: "222642", userId: "u-1", userName: "测试账号", identifies: "TJG" })
  const create = calls.find(call => call.path === "/acx/llm/api-key/create")
  assert.equal(create.method, "POST")
  assert.deepEqual(create.body, {
    createUser: "u-1", apiKeyName: "Magpie 量包", serviceTypes: ["model"],
    accessibleModelScope: "ALL", accountId: "acct-1", groupId: "grp-1",
  })
  const stats = calls.find(call => call.path === "/acx/charge/account/llmapi/resource/list/statistics")
  assert.deepEqual(stats.body, { accountId: "acct-1" })
})

test("an existing saved general key for the same account is reused without creating another key", async () => {
  const handlers = baseHandlers()
  handlers["/home/subject/check-new-user"] = () => json({ success: false, code: "400076", msg: "不符合新人条件" })
  handlers["/acx/llm/api-key/create"] = () => { throw new Error("must not create another key") }
  const calls = mockApi(handlers)
  const account = {
    type: "api", key: "sk-general-saved-1234567890",
    metadata: { quota: "llmapi", scnetUserId: "u-1", llmAccountId: "acct-1", llmKeyId: "key-9", llmKeyName: "Magpie 量包" },
  }
  const info = await llmAccountInfo(COOKIE, undefined, { account })
  assert.equal(info.key, "sk-general-saved-1234567890")
  assert.equal(info.keyId, "key-9")
  assert.equal(info.newcomerGift, "not-eligible")
  assert.equal(calls.some(call => call.path === "/acx/llm/api-key/create"), false)
  assert.equal(calls.some(call => call.path === "/home/subject/new-user-gift/received"), false)
  assert.equal(calls.some(call => call.path === "/home/subject/new-user-gift/redeem"), false)
})

test("an already claimed newcomer gift is not redeemed again", async () => {
  const handlers = baseHandlers()
  handlers["/home/subject/new-user-gift/received"] = () => json({ success: true, code: 0, data: [
    { giftId: 222640, giftType: "COMPUTE", received: false },
    { giftId: 222642, giftType: "MODEL", received: true },
  ] })
  handlers["/home/subject/new-user-gift/redeem"] = () => { throw new Error("must not redeem twice") }
  mockApi(handlers)
  const identity = { user: "测试账号", userName: "测试账号", userId: "u-1", accountId: "acct-1", groupId: "grp-1" }
  assert.equal(await claimNewcomerTokens(COOKIE, identity), "already")
})

test("gift claim refusals never block connecting existing packs", async () => {
  for (const [redeem, status] of [
    [{ success: false, code: "400099", msg: "领取失败，请稍后重试" }, "unavailable"],
    [{ success: false, code: "400078", msg: "活动已结束" }, "ended"],
    [{ success: false, code: "400115", msg: "已领取同类资源" }, "already"],
  ]) {
    const handlers = baseHandlers()
    handlers["/home/subject/new-user-gift/redeem"] = () => json(redeem)
    mockApi(handlers)
    const info = await llmAccountInfo(COOKIE, undefined)
    assert.equal(info.newcomerGift, status)
    assert.equal(info.key, GENERAL_KEY)
    mock.restoreAll()
  }
})

test("no remaining or unexpired packs fails with the newcomer gift hint", async () => {
  const handlers = baseHandlers()
  handlers["/home/subject/new-user-gift/received"] = () => json({ success: true, code: 0, data: [] })
  handlers["/acx/charge/account/llmapi/resource/list/statistics"] = () => json({ code: "0", data: { records: [
    { ...PACK, balance: "0" },
    { ...PACK, resourceId: "SCNet-Max", expireTime: "2000-01-01T00:00:00" },
    { ...PACK, resourceId: "GLM-5.3-Flash", status: "disable" },
  ] } })
  mockApi(handlers)
  await assert.rejects(llmAccountInfo(COOKIE, undefined), error => error instanceof NoLlmPack && /新人礼包/.test(error.message))
})

test("masked or missing keys from the create call never get saved as credentials", async () => {
  for (const data of [{ apiKey: "sk-****" }, {}, "sk-tp-not-a-general-key", null]) {
    const handlers = baseHandlers()
    handlers["/home/subject/check-new-user"] = () => json({ success: false, code: "400076" })
    handlers["/acx/llm/api-key/create"] = () => json({ code: "0", data })
    mockApi(handlers)
    await assert.rejects(llmAccountInfo(COOKIE, undefined), /未能从 SCNet 取得/)
    mock.restoreAll()
  }
})

test("a plain string key from the create call is accepted and signed-out console replies are marked for polling", async () => {
  const handlers = baseHandlers()
  handlers["/home/subject/check-new-user"] = () => json({ success: false, code: "400076" })
  handlers["/acx/llm/api-key/create"] = () => json({ code: "0", data: GENERAL_KEY })
  mockApi(handlers)
  assert.equal((await llmAccountInfo(COOKIE, undefined)).key, GENERAL_KEY)
  mock.restoreAll()

  mockApi({ "/acx/user/users/current-user-info": () => json({ code: "401", msg: "用户未登录" }) })
  await assert.rejects(resolveLlmAccount(COOKIE), error => error instanceof LoginError && error.signedOut === true)
})

test("a missing group or malformed pack list fails explicitly without leaking upstream bodies", async () => {
  mockApi({
    "/acx/user/users/current-user-info": () => json({ code: "0", data: { id: "u-1", userName: "测试账号" } }),
    "/acx/user/customer/group/curuser-group-list": () => json({ code: "0", data: [] }),
  })
  await assert.rejects(resolveLlmAccount(COOKIE), /未找到可用的超算互联网账号/)
  mock.restoreAll()

  const handlers = baseHandlers()
  handlers["/home/subject/check-new-user"] = () => json({ success: false, code: "400076" })
  handlers["/acx/charge/account/llmapi/resource/list/statistics"] = () => json({ code: "0", data: { secret: "server detail" } })
  mockApi(handlers)
  await assert.rejects(llmAccountInfo(COOKIE, undefined), error => /接口结构已变化/.test(error.message) && !/server/.test(error.message))
})
