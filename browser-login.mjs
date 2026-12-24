import { createBrowserSession, LoginError } from "./browser-session.mjs"
import { createWindowsBrowserSession } from "./windows-browser.mjs"
import { llmAccountInfo, NoLlmPack } from "./llm-api.mjs"
import { setTimeout as delay } from "node:timers/promises"
import { date, hasCredits, planId, planName } from "./quota.mjs"

const ORIGIN = "https://www.scnet.cn"
export const LOGIN_URL = "https://www.scnet.cn/ac/api/auth/loginSsoRedirect.action?originalUrl=" + encodeURIComponent("https://www.scnet.cn/ui/console/index.html#/llm/token-plan")
const PATHS = {
  profile: "/user/users/current-user-info",
  plans: "/charge/account/currentuser/tokenplan/list",
  key: "/llm/api-key/token-plan/query",
  catalog: "/llm/api/package/overview?packageType=TokenPlan",
}

class SignedOut extends LoginError {
  constructor(message) {
    super(message)
    this.signedOut = true
  }
}
export class NoTokenPlan extends LoginError {}

async function json(path, cookie, signal) {
  let response, body
  try {
    response = await fetch(`${ORIGIN}/acx${path}`, {
      headers: { Accept: "application/json", Cookie: cookie }, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    if ([401, 403].includes(response.status)) throw new SignedOut("登录已失效，请重新登录超算互联网")
    if (!response.ok) throw new LoginError(`超算互联网暂时无法读取账号信息（HTTP ${response.status}），请重试`)
    body = await response.json()
  } catch (error) {
    if (error instanceof LoginError) throw error
    throw new LoginError("读取超算互联网账号信息失败，请检查网络后重新登录")
  }
  if (["401", "403"].includes(String(body?.code))) throw new SignedOut("请在浏览器中完成超算互联网登录")
  if (String(body?.code) !== "0") throw new LoginError("超算互联网返回异常，请稍后重新登录")
  return body.data
}

function modelList(value) {
  if (typeof value !== "string") return ""
  const ids = value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)
  return ids.length && ids.every(id => /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) ? [...new Set(ids)].join(",") : ""
}

function list(value) {
  return Array.isArray(value) ? value : value?.list ?? value?.records ?? value?.packages ?? []
}

const expiry = row => date(row.maxExpireTime || row.expireTime || row.endTime)

// Read only existing credentials. Never create/reset a key or subscribe to a plan.
export async function accountInfo(cookie, signal) {
  const profile = await json(PATHS.profile, cookie, signal)
  if (!profile || typeof profile !== "object" || !(profile.id ?? profile.userId)) {
    throw new LoginError("超算互联网未返回账号身份，请重新登录")
  }
  const rows = await json(PATHS.plans, cookie, signal)
  if (!Array.isArray(rows)) throw new LoginError("套餐接口结构已变化，请更新插件后重试")
  const active = rows.filter(row => row && planId(row) && (!row.status || row.status === "enable") &&
    (!expiry(row) || Date.parse(expiry(row)) > Date.now()))
  if (!active.length) throw new NoTokenPlan("此账号没有可用的 Token Plan 套餐；新用户请使用「连接大模型API新人量包」，已有套餐请在超算互联网开通或续订")
  if (new Set(active.map(planId)).size !== active.length) throw new LoginError("套餐标识重复，无法安全选择，请在超算互联网核对")
  // SCNet holds one Token Plan per account. An exhausted plan can sit beside
  // the next one bought, so prefer Credits left, then the plan ending first.
  const left = active.filter(hasCredits)
  const row = (left.length ? left : active).toSorted((a, b) =>
    (Date.parse(expiry(a)) || Infinity) - (Date.parse(expiry(b)) || Infinity))[0]
  const keyData = await json(PATHS.key, cookie, signal)
  const raw = typeof keyData === "string" ? keyData : keyData?.apiKey ?? keyData?.apikey ?? keyData?.key ?? keyData?.secret ?? keyData?.token
  if (typeof raw !== "string" || !raw.trim() || /[\s*…]/.test(raw.trim())) {
    throw new LoginError("未能读取现有套餐密钥，请在超算互联网 Token Plan 页面确认密钥可用后重试；插件不会创建或重置密钥")
  }
  let models = modelList(row.models)
  if (!models) {
    let catalog = []
    try { catalog = list(await json(PATHS.catalog, cookie, signal)) } catch { /* Try the plan's own code below. */ }
    let matches = catalog.filter(p => String(p.code) === String(row.resourceId))
    if (!matches.length && row.resourceId) {
      try { matches = list(await json(`${PATHS.catalog}&code=${encodeURIComponent(row.resourceId)}`, cookie, signal)).filter(p => String(p.code) === String(row.resourceId)) } catch { /* Reported below. */ }
    }
    if (matches.length === 1) models = modelList(matches[0].models)
  }
  if (!models) throw new LoginError("未能读取此套餐的模型列表，请稍后重新登录，或使用高级手动配置填写模型 ID")
  return { user: String(profile.userName || profile.id || profile.userId), userId: String(profile.id ?? profile.userId), key: raw.trim(),
    plan: { id: planId(row), name: planName(row), models } }
}

// macOS: Magpie opens the official website in the default browser and the
// plugin reads that browser's own SCNet session. Windows: the plugin opens a
// throwaway browser window on the official page and reads its session over
// the local DevTools protocol. Either way there is nothing else to confirm.
export async function startBrowserLogin({
  timeoutMs = 300000, pollMs = 2500, browserSession, platform = process.platform,
  url = LOGIN_URL, referral = false, mode = "tokenplan", account,
} = {}) {
  const abort = new AbortController()
  const windows = platform === "win32"
  const llmapi = mode === "llmapi"
  const browser = browserSession ?? (windows
    ? await createWindowsBrowserSession({ signal: abort.signal, url, platform })
    : await createBrowserSession({ signal: abort.signal }))
  let ended = false, started = false, resolve, lastProblem
  const result = new Promise(done => { resolve = done })
  const finish = value => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    abort.abort()
    // Let a browser-backed attempt finish closing its window and removing its
    // temporary profile before the result reaches Magpie. An injected test
    // session returns undefined here and resolves on the next microtask.
    Promise.resolve()
      .then(() => browser.clear())
      .catch(() => {})
      .finally(() => resolve(value))
  }
  const timer = setTimeout(() => finish({ type: "failed", error: lastProblem ?? "登录已超时，请重新登录超算互联网" }), timeoutMs)
  async function watch() {
    try {
      while (!ended) {
        const cookie = await browser.readCookie()
        if (ended) return
        if (cookie) {
          try {
            let info, kind = llmapi ? "llmapi" : "tokenplan"
            if (llmapi) {
              info = await llmAccountInfo(cookie, abort.signal, { account })
            } else {
              try {
                info = await accountInfo(cookie, abort.signal)
              } catch (error) {
                if (!(referral && error instanceof NoTokenPlan)) throw error
                // A brand-new referred account usually has no Token Plan yet;
                // its welcome gift is a general 大模型API token pack instead.
                try {
                  info = await llmAccountInfo(cookie, abort.signal, { account })
                  kind = "llmapi"
                } catch (fallbackError) {
                  if (fallbackError instanceof NoLlmPack) {
                    lastProblem = "注册成功；尚未检测到可用的 Token Plan 或大模型API 量包。请在 SCNet 活动页完成实名认证并领取「大模型API」新人礼包，插件会继续等待。"
                    throw new NoTokenPlan(lastProblem)
                  }
                  throw fallbackError
                }
              }
            }
            const metadata = kind === "llmapi"
              ? {
                  email: `超算互联网 · ${info.user} · ${info.plan.name}`,
                  scnetUserId: info.userId, models: info.plan.models, plan: "llmapi", quota: "llmapi",
                  consoleCookie: cookie, llmAccountId: info.accountId, llmGroupId: info.groupId,
                  llmKeyId: info.keyId, llmKeyName: info.keyName, newcomerGift: info.newcomerGift,
                }
              : {
                  email: `超算互联网 · ${info.user} · ${info.plan.name}`,
                  scnetUserId: info.userId, models: info.plan.models, plan: "custom", quota: "console", consoleCookie: cookie, quotaPlan: info.plan.id,
                }
            return finish({ type: "success", key: info.key, metadata })
          } catch (error) {
            if (error instanceof SignedOut || error?.signedOut === true) { /* keep polling */ }
            // A new account created through the referral link may need a moment
            // on SCNet to claim its Token Plan; keep watching instead of failing.
            else if (referral && error instanceof NoTokenPlan) lastProblem = error.message
            else throw error
          }
        }
        await delay(pollMs, undefined, { signal: abort.signal })
      }
    } catch (error) {
      if (!ended) finish({ type: "failed", error: error instanceof LoginError ? error.message : "读取官网登录结果失败，请重新登录" })
    }
  }
  const minutes = Math.max(1, Math.round(timeoutMs / 60000))
  const action = llmapi
    ? "自动读取账号下的大模型API Tokens 量包（如新人礼包，符合条件时会自动领取大模型API 新人礼包），并在 SCNet 控制台创建一把名为「Magpie 量包」的通用 API Key 存入 Magpie（不改动你已有的 Key）"
    : referral
      ? "自动读取新账号的 Token Plan 套餐；如果没有 Token Plan，则改为连接大模型API 新人量包（自动领取「大模型API」新人礼包，并创建一把名为「Magpie 量包」的通用 API Key 存入 Magpie，不改动你已有的 Key）"
      : "自动读取账号、现有套餐密钥和额度并完成连接"
  const referralHint = referral ? "新账号注册后请在活动页完成实名认证（可点击新人礼包的「立即领取」按页面引导认证），插件会自动领取「大模型API」新人礼包并等待到账。" : ""
  const instructions = windows
    ? `已打开一个仅供本次登录使用的 ${browser.name} 独立窗口${referral ? "（超算互联网推荐链接注册页）" : "（超算互联网官网登录页）"}。请在窗口中完成注册或登录；${referralHint}插件只读取这个临时窗口里 scnet.cn 的会话，不影响你日常浏览器的登录状态。成功后${action}，无需复制 Cookie，随后自动关闭窗口并删除临时登录资料。${minutes} 分钟内有效。`
    : `${referral ? "请在 " + browser.name + " 中完成超算互联网推荐链接的注册或登录。" : "请在 " + browser.name + " 的官网页面登录。"}${referralHint}插件仅只读获取此浏览器当前资料（${browser.profile || "当前资料"}）中 scnet.cn 的会话；macOS 如弹出钥匙串提示，请允许本次读取。登录后${action}，无需复制 Cookie 或安装扩展。${minutes} 分钟内有效。`
  return { url, opened: windows, method: "auto", instructions,
    callback() { if (!started && !ended) { started = true; void watch() }; return result },
  }
}
