import { LoginError } from "./browser-session.mjs"
import { llmApiModels, llmApiPacks } from "./quota.mjs"

const ORIGIN = "https://www.scnet.cn"
export const LLM_KEY_NAME = "Magpie 量包"

class SignedOut extends LoginError {
  constructor(message) {
    super(message)
    this.signedOut = true
  }
}

export class NoLlmPack extends LoginError {}

async function request(url, cookie, { method = "GET", body, signal, failure } = {}) {
  let response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        Cookie: cookie,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)].filter(Boolean)),
    })
  } catch (error) {
    if (error?.name === "AbortError") throw error
    throw new LoginError(failure)
  }
  if ([401, 403].includes(response.status)) throw new SignedOut("登录已失效，请重新登录超算互联网")
  let payload
  try { payload = await response.json() } catch { throw new LoginError(failure) }
  if (["401", "403"].includes(String(payload?.code))) throw new SignedOut("请在浏览器中完成超算互联网登录")
  return { response, payload: payload ?? {} }
}

async function consoleJson(path, cookie, { signal, method = "GET", body, failure = "读取超算互联网账号信息失败，请检查网络后重试" } = {}) {
  const { response, payload } = await request(`${ORIGIN}/acx${path}`, cookie, { method, body, signal, failure })
  if (!response.ok) throw new LoginError(`${failure}（HTTP ${response.status}）`)
  if (String(payload.code) !== "0") throw new LoginError(failure)
  return payload.data
}

async function webJson(path, cookie, { signal, method = "GET", body, failure = "读取超算互联网活动信息失败，请稍后重试" } = {}) {
  const { response, payload } = await request(`${ORIGIN}${path}`, cookie, { method, body, signal, failure })
  if (!response.ok) throw new LoginError(`${failure}（HTTP ${response.status}）`)
  return payload
}

export async function resolveLlmAccount(cookie, signal) {
  const profile = await consoleJson("/user/users/current-user-info", cookie, { signal })
  if (!profile || typeof profile !== "object" || !(profile.id ?? profile.userId)) {
    throw new LoginError("超算互联网未返回账号身份，请重新登录")
  }
  const groups = await consoleJson("/user/customer/group/curuser-group-list?start=0&limit=50", cookie, {
    signal, failure: "读取超算互联网账号信息失败，请稍后重试",
  })
  const rows = Array.isArray(groups) ? groups : groups?.records ?? groups?.list ?? []
  const usable = rows.filter(group => group && typeof group === "object" && group.accountId && String(group.accountStatus || "").toLowerCase() !== "disable")
  const group = usable.find(item => item.isGroupLeader === "Leader") ?? usable[0]
  if (!group) throw new LoginError("未找到可用的超算互联网账号，请先在官网控制台完成账号初始化")
  return {
    user: String(profile.userName || profile.id || profile.userId),
    userName: String(profile.userName || ""),
    userId: String(profile.id ?? profile.userId),
    accountId: String(group.accountId),
    groupId: String(group.groupId ?? ""),
  }
}

const ok = res => res?.success === true || String(res?.code) === "0"
const giftReceived = gift => gift.received === true ||
  ["SUCCESS", "RECEIVED"].includes(String(gift.status || "").toUpperCase()) ||
  String(gift.resultCode || "") === "400075"

// Claims only the new-user "大模型API" Tokens gift (identifies=TJG), never the
// compute gifts. This is called only when the user explicitly connects the
// 大模型API method. Any refusal (not eligible, already received, activity
// ended, endpoint changed) is non-fatal and reported as a short status.
export async function claimNewcomerTokens(cookie, identity, signal) {
  let checked
  try { checked = await webJson("/home/subject/check-new-user?identifies=TJG", cookie, { signal }) }
  catch (error) { if (error instanceof LoginError && error.signedOut) throw error; return "unavailable" }
  if (String(checked.code) === "400076") return "not-eligible"
  if (!ok(checked)) return "unavailable"
  let gifts
  try { gifts = await webJson(`/home/subject/new-user-gift/received?userId=${encodeURIComponent(identity.userId)}&identifies=TJG`, cookie, { signal }) }
  catch (error) { if (error instanceof LoginError && error.signedOut) throw error; return "unavailable" }
  const modelGifts = (Array.isArray(gifts.data) ? gifts.data : [])
    .filter(gift => gift && typeof gift === "object" && String(gift.giftType || "").toUpperCase() === "MODEL")
  if (!modelGifts.length) return "unavailable"
  if (modelGifts.every(giftReceived)) return "already"
  const giftId = String(modelGifts.find(gift => !giftReceived(gift))?.giftId ?? "")
  if (!/^\d+$/.test(giftId)) return "unavailable"
  let result
  try {
    result = await webJson("/home/subject/new-user-gift/redeem", cookie, {
      method: "POST", body: { giftId, userId: identity.userId, userName: identity.userName, identifies: "TJG" }, signal,
    })
  } catch (error) { if (error instanceof LoginError && error.signedOut) throw error; return "unavailable" }
  if (ok(result)) return "claimed"
  const code = String(result.code)
  if (["400075", "400115"].includes(code)) return "already"
  if (code === "400076") return "not-eligible"
  if (["400078", "400098"].includes(code)) return "ended"
  return "unavailable"
}

async function createGeneralKey(cookie, identity, signal) {
  const data = await consoleJson("/llm/api-key/create", cookie, {
    method: "POST", signal, failure: "SCNet 未能创建通用 API Key，请稍后重试或到控制台手动创建",
    body: {
      createUser: identity.userId,
      apiKeyName: LLM_KEY_NAME,
      serviceTypes: ["model"],
      accessibleModelScope: "ALL",
      accountId: identity.accountId,
      ...(identity.groupId ? { groupId: identity.groupId } : {}),
    },
  })
  const holder = data && typeof data === "object" ? data : {}
  const raw = typeof data === "string" ? data : holder.apiKey ?? holder.key ?? holder.token ?? holder.secret ?? ""
  const key = typeof raw === "string" ? raw.trim() : ""
  if (!/^sk-[A-Za-z0-9._-]{16,}$/.test(key) || key.startsWith("sk-tp-") || /[\s*…]/.test(key)) {
    throw new LoginError("未能从 SCNet 取得新创建的通用 API Key，请稍后重试或到控制台创建后手动接入")
  }
  return { key, id: String(holder.id ?? holder.apiKeyId ?? ""), name: String(holder.apiKeyName ?? LLM_KEY_NAME) }
}

// Reads the account's general "大模型API" token packs, claims the new-user
// Tokens gift when available, and returns a general API key saved in Magpie.
// An existing saved key is reused on re-sign-in and no extra key is created.
export async function llmAccountInfo(cookie, signal, { account } = {}) {
  const identity = await resolveLlmAccount(cookie, signal)
  const newcomerGift = await claimNewcomerTokens(cookie, identity, signal)
  const data = await consoleJson("/charge/account/llmapi/resource/list/statistics", cookie, {
    method: "POST", body: { accountId: identity.accountId }, signal, failure: "读取大模型API 量包失败，请稍后重试",
  })
  if (!data || !Array.isArray(data.records)) throw new LoginError("大模型API 量包接口结构已变化，请更新插件后重试")
  const packs = llmApiPacks(data.records)
  const models = llmApiModels(packs)
  if (!models.length) {
    throw new NoLlmPack("此账号没有剩余可用的大模型API Tokens 量包；如新人礼包尚未领取，请先在 SCNet 活动页「新人礼包」领取「大模型API」后再连接")
  }
  const saved = account?.type === "api" && typeof account.key === "string" && account.metadata?.quota === "llmapi" &&
    String(account.metadata?.scnetUserId) === identity.userId && String(account.metadata?.llmAccountId) === identity.accountId
    ? { key: account.key.trim(), id: String(account.metadata?.llmKeyId ?? ""), name: String(account.metadata?.llmKeyName ?? "") }
    : null
  let key = saved?.key ?? ""
  let keyId = saved?.id ?? ""
  let keyName = saved?.name ?? ""
  if (!saved) {
    const created = await createGeneralKey(cookie, identity, signal)
    key = created.key
    keyId = created.id
    keyName = created.name
  }
  return { ...identity, key, keyId, keyName, newcomerGift, plan: { name: "大模型API 量包", models: models.join(",") } }
}
