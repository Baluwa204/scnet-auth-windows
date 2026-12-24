import { execFile, spawn as spawnProcess } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, win32 } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { promisify } from "node:util"
import { LoginError } from "./browser-session.mjs"

const run = promisify(execFile)
const HOSTS = ["scnet.cn", ".scnet.cn", "www.scnet.cn", ".www.scnet.cn"]
const PATHS = ["/", "/acx", "/acx/"]
const COOKIE_NAME = /^[!#$%&'*+.^_`|~\w-]+$/
const BROWSERS = {
  "msedge.exe": "Microsoft Edge",
  "chrome.exe": "Google Chrome",
  "brave.exe": "Brave",
  "chromium.exe": "Chromium",
}

// Read the default browser through the same registry keys Windows uses, and
// fall back to the standard install locations of the supported browsers.
const DEFAULT_BROWSER_PROBE = [
  "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
  "$choice = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice' -ErrorAction SilentlyContinue",
  "if ($choice.ProgId) {",
  "  $command = Get-ItemProperty ('Registry::HKEY_CLASSES_ROOT\\' + $choice.ProgId + '\\shell\\open\\command') -ErrorAction SilentlyContinue",
  "  if ($command -and $command.'(default)') { $command.'(default)' }",
  "}",
].join("\n")

export function windowsBrowserPath(command) {
  const match = /^(?:"([^"]+\.exe)"|(.+?\.exe))(?:\s|$)/i.exec(String(command ?? "").trim())
  const path = (match?.[1] ?? match?.[2] ?? "").trim()
  return win32.isAbsolute(path) && Object.hasOwn(BROWSERS, win32.basename(path).toLowerCase()) ? path : undefined
}

function candidates(env) {
  const local = env.LOCALAPPDATA || env.LocalAppData
  const programFiles = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files"
  const programFilesX86 = env["ProgramFiles(x86)"] || env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)"
  const roots = [programFilesX86, programFiles, local].filter(Boolean)
  return [
    ...roots.map(root => win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe")),
    ...roots.map(root => win32.join(root, "Google", "Chrome", "Application", "chrome.exe")),
    ...roots.map(root => win32.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")),
    ...(local ? [
      win32.join(local, "Chromium", "Application", "chrome.exe"),
      win32.join(local, "Chromium", "Application", "chromium.exe"),
    ] : []),
  ]
}

export async function findWindowsBrowser({ execute = run, env = process.env, exists = existsSync } = {}) {
  let command = ""
  try {
    const { stdout } = await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", DEFAULT_BROWSER_PROBE],
      { encoding: "utf8", timeout: 15000, windowsHide: true, maxBuffer: 8192 })
    command = stdout
  } catch { /* Fall back to the standard install locations. */ }
  const preferred = windowsBrowserPath(command)
  if (preferred && exists(preferred)) {
    return { path: preferred, name: BROWSERS[win32.basename(preferred).toLowerCase()] }
  }
  for (const candidate of candidates(env)) {
    if (exists(candidate)) return { path: candidate, name: BROWSERS[win32.basename(candidate).toLowerCase()] }
  }
  throw new LoginError("未找到可用的 Edge、Chrome 或 Brave 浏览器，请安装其中之一后重试，或使用高级手动配置")
}

export function windowsBrowserArgs({ executable, profileDir, url }) {
  const edge = /^msedge\.exe$/i.test(win32.basename(executable))
  return [
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-extensions",
    "--window-size=1120,860",
    ...(edge ? ["--edge-skip-compat-layer-relaunch"] : []),
    url,
  ]
}

// Only unpartitioned, unexpired scnet.cn cookies that reach /acx are kept.
// Cookie values never leave this process except in the request header.
export function scnetCookieHeader(cookies, now = Date.now()) {
  return (Array.isArray(cookies) ? cookies : [])
    .filter(c => c && typeof c.name === "string" && typeof c.value === "string" && typeof c.domain === "string")
    .filter(c => HOSTS.includes(c.domain) && PATHS.includes(c.path ?? "/"))
    .filter(c => !c.partitionKey?.topLevelSite)
    .filter(c => c.session === true || typeof c.expires !== "number" || c.expires <= 0 || c.expires * 1000 > now)
    .filter(c => COOKIE_NAME.test(c.name) && !/[\x00-\x20\x7f;,]/.test(c.value))
    .sort((a, b) => (b.path ?? "/").length - (a.path ?? "/").length)
    .map(c => `${c.name}=${c.value}`)
    .join("; ")
}

function connectCdp(endpoint, timeoutMs) {
  return new Promise((resolve, reject) => {
    let ws
    try { ws = new WebSocket(endpoint) } catch { reject(new LoginError("无法连接浏览器登录窗口，请重试或使用高级手动配置")); return }
    const pending = new Map()
    let next = 0
    let closed = false
    const failAll = error => { for (const slot of pending.values()) slot.reject(error); pending.clear() }
    const timer = setTimeout(() => {
      try { ws.close() } catch { /* already closed */ }
      reject(new LoginError("连接浏览器登录窗口超时，请重试或使用高级手动配置"))
    }, Math.max(1000, timeoutMs))
    ws.addEventListener("message", event => {
      let message
      try { message = JSON.parse(String(event.data)) } catch { return }
      const slot = pending.get(message.id)
      if (!slot) return
      pending.delete(message.id)
      if (message.error) slot.reject(new LoginError("浏览器登录窗口返回异常，请重试"))
      else slot.resolve(message.result)
    })
    ws.addEventListener("close", () => {
      closed = true
      clearTimeout(timer)
      failAll(new LoginError("登录窗口已关闭，请重新登录"))
    })
    ws.addEventListener("error", () => {
      clearTimeout(timer)
      reject(new LoginError("无法连接浏览器登录窗口，请重试或使用高级手动配置"))
    }, { once: true })
    ws.addEventListener("open", () => {
      clearTimeout(timer)
      resolve({
        send(method, params = {}) {
          if (closed) return Promise.reject(new LoginError("登录窗口已关闭，请重新登录"))
          const id = ++next
          return new Promise((done, fail) => {
            pending.set(id, { resolve: done, reject: fail })
            ws.send(JSON.stringify({ id, method, params }))
          })
        },
        close() { try { ws.close() } catch { /* already closed */ } },
      })
    }, { once: true })
  })
}

function killTree(pid) {
  try {
    const killer = spawnProcess("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true })
    killer.on?.("error", () => {})
  } catch { /* the window is already gone */ }
}

// Profiles left behind by a Windows lock that outlasted a cleanup are removed
// on the next sign-in. Only directories with this plugin's own prefix and
// older than ten minutes are considered.
export async function sweepStaleProfiles({ root = tmpdir(), maxAgeMs = 10 * 60 * 1000 } = {}) {
  let names = []
  try { names = await readdir(root) } catch { return 0 }
  let removed = 0
  for (const name of names) {
    if (!/^scnet-auth-browser-[A-Za-z0-9]+$/.test(name)) continue
    const path = join(root, name)
    try {
      const info = await stat(path)
      if (!info.isDirectory() || Date.now() - info.mtimeMs < maxAgeMs) continue
      await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      removed++
    } catch { /* locked by a closing browser or already gone */ }
  }
  return removed
}

// Windows browser sign-in uses a throwaway browser profile owned by this
// attempt. Chromium locks the cookies database of the everyday profile while
// the browser runs, so instead the plugin opens its own window on SCNet's
// official page and reads only scnet.cn cookies through the local DevTools
// protocol (127.0.0.1, random port). The window and profile are removed when
// the attempt ends, whether it succeeds, times out or is cancelled.
export async function createWindowsBrowserSession({
  signal, url, platform = process.platform, env = process.env,
  execute = run, spawn = spawnProcess, exists = existsSync, readText = path => readFile(path, "utf8"),
  makeTempDir = () => mkdtemp(join(tmpdir(), "scnet-auth-browser-")),
  removeDir = path => rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }),
  connect = connectCdp, stopTree = killTree, launchTimeoutMs = 20000, stopWaitMs = 4000,
  sweep = sweepStaleProfiles,
} = {}) {
  if (platform !== "win32") throw new LoginError("独立登录窗口仅用于 Windows；此系统请使用高级手动配置")
  const browser = await findWindowsBrowser({ execute, env, exists })
  try { await sweep() } catch { /* best effort */ }
  let profileDir
  try { profileDir = await makeTempDir() } catch { throw new LoginError("无法创建临时登录目录，请重试或使用高级手动配置") }
  const args = windowsBrowserArgs({ executable: browser.path, profileDir, url })
  let child, cdp, closed = false, exited = false, cleaning
  const onAbort = () => { void clear() }
  signal?.addEventListener("abort", onAbort, { once: true })
  try {
    child = spawn(browser.path, args, { stdio: "ignore", windowsHide: false })
    child.on?.("error", () => { exited = true })
    child.on?.("exit", () => { exited = true })
  } catch {
    try { await removeDir(profileDir) } catch { /* nothing to clean */ }
    throw new LoginError(`无法启动 ${browser.name}，请重试或使用高级手动配置`)
  }
  async function clear() {
    if (cleaning) return cleaning
    cleaning = (async () => {
      closed = true
      signal?.removeEventListener("abort", onAbort)
      try { await Promise.race([cdp ? cdp.send("Browser.close").catch(() => {}) : Promise.resolve(), delay(1200)]) } catch { /* closing anyway */ }
      try { cdp?.close() } catch { /* already closed */ }
      const until = Date.now() + stopWaitMs
      while (!exited && Date.now() < until) await delay(100)
      if (!exited && child?.pid) stopTree(child.pid)
      await delay(800)
      try { await removeDir(profileDir) } catch { /* a later cleanup can finish */ }
    })()
    return cleaning
  }
  try {
    const portFile = join(profileDir, "DevToolsActivePort")
    let endpoint = ""
    const deadline = Date.now() + launchTimeoutMs
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new LoginError("本次登录已结束，请重新登录")
      if (exited) throw new LoginError(`${browser.name} 登录窗口已关闭，请重新登录`)
      let text = ""
      try { text = String(await readText(portFile)).trim() } catch { /* not written yet */ }
      const [port, path] = text.split(/\r?\n/)
      if (/^\d+$/.test(port) && /^\/devtools\/browser\/[\w-]+$/.test(path)) { endpoint = `ws://127.0.0.1:${port}${path}`; break }
      await delay(100)
    }
    if (!endpoint) throw new LoginError(`${browser.name} 没有打开登录窗口，请重试或使用高级手动配置`)
    let lastError
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new LoginError("本次登录已结束，请重新登录")
      if (exited) throw new LoginError(`${browser.name} 登录窗口已关闭，请重新登录`)
      try { cdp = await connect(endpoint, deadline - Date.now()); break }
      catch (error) { lastError = error; await delay(150) }
    }
    if (!cdp) throw lastError ?? new LoginError(`无法连接 ${browser.name} 登录窗口，请重试或使用高级手动配置`)
  } catch (error) {
    await clear()
    throw error instanceof LoginError ? error : new LoginError(`无法连接 ${browser.name} 登录窗口，请重试或使用高级手动配置`)
  }
  return {
    name: browser.name,
    profile: "临时登录窗口",
    async readCookie() {
      if (closed || signal?.aborted) throw new LoginError("本次登录已结束，请重新登录")
      if (exited) throw new LoginError("登录窗口已关闭，请重新登录")
      let result
      try { result = await cdp.send("Storage.getCookies") }
      catch (error) { throw error instanceof LoginError ? error : new LoginError("暂时无法读取登录窗口的 SCNet 会话，请重试") }
      if (closed || signal?.aborted) throw new LoginError("本次登录已结束，请重新登录")
      return scnetCookieHeader(result?.cookies)
    },
    clear,
  }
}
