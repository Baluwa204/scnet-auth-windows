// SCNet's console uses a session cookie, separate from the inference API key.
const URL = "https://www.scnet.cn/acx/charge/account/currentuser/tokenplan/list"
const LLMAPI_STATS_URL = "https://www.scnet.cn/acx/charge/account/llmapi/resource/list/statistics"
const number = (row, fields) => {
  for (const field of fields) {
    const raw = row[field]
    if (typeof raw !== "number" && typeof raw !== "string") continue
    if (typeof raw === "string" && !raw.trim()) continue
    const value = Number(raw)
    if (Number.isFinite(value) && value >= 0) return value
  }
}
const format = (value) => value.toLocaleString("en-US", { maximumFractionDigits: 6 })
export const formatTokens = (value) => {
  if (!Number.isFinite(value)) return "-"
  if (value >= 100000000) return `${format(value / 100000000)} 亿`
  if (value >= 10000) return `${format(value / 10000)} 万`
  return format(value)
}
const TOTAL = ["totalAmount", "All", "planCredits", "monthlyCredits", "totalCredits"]
const USED = ["usedAmount", "used", "usedCredits", "consumeCredits", "consumedCredits", "consume", "usage"]
export const hasCredits = (row) => { const total = number(row, TOTAL), used = number(row, USED); return total > 0 && used !== undefined && used < total }
export const planId = (row) => String(row.resourceAccountId ?? "")
export const planName = (row) => row.name || row.resourceName || row.packageName || "Token Plan"

export function date(value) {
  if (!value || typeof value !== "string") return undefined
  // Console timestamps without an offset are China Standard Time.
  const text = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value)
    ? value.replace(" ", "T") + "+08:00" : value
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

export function cookieError(value) {
  if (typeof value !== "string" || !value.trim()) return "请粘贴 SCNet 控制台请求的 Cookie，或返回选择暂不查询额度"
  if (/[\r\n]/.test(value) || !/^[^\s=;:]+=[^;]+/.test(value.trim()) || value.length > 16384) {
    return "只填写 Cookie 请求头的值（名称=值; 名称=值），不要包含 Cookie:、换行或整段请求"
  }
}

export async function plans(cookie) {
  const invalid = cookieError(cookie)
  if (invalid) throw new Error(invalid)
  let response
  try {
    response = await fetch(URL, {
      headers: { Accept: "application/json", Cookie: cookie.trim() },
      redirect: "error", signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new Error("额度查询网络失败或超时，请稍后刷新；模型调用不受影响")
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error("控制台会话已失效，请重新连接额度查询；模型 API Key 无需更换")
  }
  if (!response.ok) throw new Error(`额度服务暂不可用（HTTP ${response.status}），请稍后刷新`)
  let body
  try { body = await response.json() } catch { throw new Error("额度接口返回了无法识别的数据，请稍后刷新") }
  if (["401", "403"].includes(String(body?.code))) {
    throw new Error("控制台会话已失效，请重新连接额度查询；模型 API Key 无需更换")
  }
  if (String(body?.code) !== "0") throw new Error("额度服务返回异常，请在 SCNet 控制台核对")
  const rows = body.data
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("额度接口结构已变化，请在 SCNet 控制台核对")
  }
  return rows
}

// 大模型API（通用 API Key）的量包列表。resourceId 是量包对应的模型 ID，
// balance / purchaseCount 的单位是 Tokens（例如 1 亿 = 100000000）。
export function llmApiPacks(rows, now = Date.now()) {
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("大模型API 量包接口结构已变化，请在 SCNet 控制台核对")
  }
  return rows
    .filter(row => row.resourceType === undefined || row.resourceType === "llmapi")
    .filter(row => !row.status || String(row.status).toLowerCase() === "enable")
    .map(row => {
      const purchase = number(row, ["purchaseCount"])
      const balance = number(row, ["balance"])
      const until = date(row.expireTime || row.endTime)
      return { id: row.id ? String(row.id) : "", model: String(row.resourceId ?? "").trim(), purchase, balance, until }
    })
    .filter(pack => pack.model && pack.purchase !== undefined && pack.purchase > 0 &&
      pack.balance !== undefined && pack.balance >= 0 && (!pack.until || Date.parse(pack.until) > now))
}

export function llmApiModels(packs) {
  return [...new Set(packs.filter(pack => pack.balance > 0).map(pack => pack.model))]
    .filter(model => /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(model))
}

export async function resourcePacks(cookie, accountId) {
  const invalid = cookieError(cookie)
  if (invalid) throw new Error(invalid)
  if (typeof accountId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(accountId)) {
    throw new Error("缺少大模型API 账号标识，请重新连接")
  }
  let response
  try {
    response = await fetch(LLMAPI_STATS_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", Cookie: cookie.trim() },
      body: JSON.stringify({ accountId }),
      redirect: "error", signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new Error("大模型API 量包查询网络失败或超时，请稍后刷新；模型调用不受影响")
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error("控制台会话已失效，请重新连接大模型API；通用 API Key 无需更换")
  }
  if (!response.ok) throw new Error(`量包服务暂不可用（HTTP ${response.status}），请稍后刷新`)
  let body
  try { body = await response.json() } catch { throw new Error("量包接口返回了无法识别的数据，请稍后刷新") }
  if (["401", "403"].includes(String(body?.code))) {
    throw new Error("控制台会话已失效，请重新连接大模型API；通用 API Key 无需更换")
  }
  if (String(body?.code) !== "0") throw new Error("量包服务返回异常，请在 SCNet 控制台核对")
  const rows = body?.data?.records
  if (!Array.isArray(rows)) throw new Error("量包接口结构已变化，请在 SCNet 控制台核对")
  return rows
}

export async function usage(getAuth) {
  const auth = await getAuth()
  const md = auth?.metadata ?? {}
  // A console failure must never mark a valid inference key as signed out.
  const base = { user: md.email || "", signIn: "kept" }
  if (auth?.type === "api" && md.quota === "llmapi") {
    if (!md.consoleCookie || !md.llmAccountId) {
      return { ...base, error: "未连接大模型API 量包额度 · 重新连接后显示剩余 Tokens" }
    }
    try {
      const packs = llmApiPacks(await resourcePacks(md.consoleCookie, String(md.llmAccountId)))
      if (!packs.length) throw new Error("当前没有可用的大模型API 量包，请在 SCNet 控制台核对")
      const remaining = packs.reduce((sum, pack) => sum + pack.balance, 0)
      const grouped = new Map()
      for (const pack of packs) {
        const group = grouped.get(pack.model) ?? { model: pack.model, purchase: 0, balance: 0, count: 0, until: undefined }
        group.purchase += pack.purchase
        group.balance += pack.balance
        group.count += 1
        if (pack.until && (!group.until || Date.parse(pack.until) < Date.parse(group.until))) group.until = pack.until
        grouped.set(pack.model, group)
      }
      return {
        ...base, plan: "大模型API 量包", balance: `${formatTokens(remaining)} Tokens`,
        windows: [...grouped.values()].map(group => {
          const used = Math.max(0, group.purchase - group.balance)
          const expiry = group.until ? group.until.slice(0, 10) : "未提供"
          return {
            name: `${group.model} 量包`, used: group.purchase > 0 ? used / group.purchase * 100 : 0,
            amount: used, limit: group.purchase, unit: "Tokens",
            display: `已用 ${formatTokens(used)} / ${formatTokens(group.purchase)} Tokens · 剩余 ${formatTokens(group.balance)} Tokens · 到期 ${expiry}${group.count > 1 ? `（${group.count} 个量包）` : ""}`,
          }
        }),
      }
    } catch (error) {
      return { ...base, error: error.message }
    }
  }
  if (auth?.type !== "api" || md.quota !== "console" || !md.consoleCookie || !md.quotaPlan) {
    return { ...base, error: "未连接账号额度 · 重新登录并连接额度查询后显示 Credits" }
  }
  try {
    const matches = (await plans(md.consoleCookie)).filter(row => planId(row) === md.quotaPlan)
    if (matches.length !== 1) throw new Error("找不到唯一的已选套餐，请重新连接额度并选择套餐")
    const row = matches[0]
    const total = number(row, TOTAL)
    const used = number(row, USED)
    if (total === undefined || total <= 0 || used === undefined) {
      throw new Error("套餐未返回完整 Credits 用量，请在 SCNet 控制台核对")
    }
    const until = date(row.maxExpireTime || row.expireTime || row.endTime)
    const plan = String(planName(row))
    if (until && Date.parse(until) <= Date.now()) return { ...base, plan, until, error: "所选套餐已到期，请在 SCNet 控制台核对续订状态" }
    if (row.status && row.status !== "enable") return { ...base, plan, until, error: "所选套餐当前未启用，请在 SCNet 控制台核对" }
    const remaining = Math.max(0, total - used)
    return {
      ...base, plan, until, balance: `${format(remaining)} Credits`,
      windows: [{
        name: "套餐 Credits", used: used / total * 100,
        amount: used, limit: total, unit: "Credits",
        display: `已用 ${format(used)} / ${format(total)} · 剩余 ${format(remaining)} Credits`,
        resetsAt: date(row.resetTime || row.resetAt || row.nextResetTime || row.monthResetTime),
      }],
    }
  } catch (error) {
    return { ...base, error: error.message }
  }
}
