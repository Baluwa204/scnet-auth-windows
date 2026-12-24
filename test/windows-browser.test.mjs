import assert from "node:assert/strict"
import { test } from "node:test"
import { EventEmitter } from "node:events"
import { existsSync, writeFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { LoginError } from "../browser-session.mjs"
import {
  createWindowsBrowserSession, findWindowsBrowser, scnetCookieHeader, sweepStaleProfiles, windowsBrowserArgs, windowsBrowserPath,
} from "../windows-browser.mjs"

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
const ENV = { LOCALAPPDATA: "C:\\Users\\fixture\\AppData\\Local", ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)" }

function fakeWindows({ cookies = () => [], writePort = true, connect: connectOverride } = {}) {
  const calls = { spawn: [], stopTree: [], connect: [], sends: [] }
  let child, profileDir
  const spawn = (file, args, options) => {
    calls.spawn.push({ file, args, options })
    profileDir = args.find(a => a.startsWith("--user-data-dir=")).slice("--user-data-dir=".length)
    child = new EventEmitter()
    child.pid = 4242
    if (writePort) setTimeout(() => {
      try { writeFileSync(join(profileDir, "DevToolsActivePort"), "9333\n/devtools/browser/fixture-browser\n") } catch { /* cleaned up early */ }
    }, 10)
    return child
  }
  const connect = async (endpoint, timeout) => {
    calls.connect.push({ endpoint, timeout })
    if (connectOverride) return connectOverride()
    return {
      async send(method) {
        calls.sends.push(method)
        if (method === "Storage.getCookies") return { cookies: typeof cookies === "function" ? cookies() : cookies }
        if (method === "Browser.close") {
          child.exitCode = 0
          child.emit("exit", 0)
          return {}
        }
        throw new Error("unexpected CDP method")
      },
      close() {},
    }
  }
  const options = {
    platform: "win32", url: "https://www.scnet.cn/fixture", env: ENV,
    execute: async () => ({ stdout: `"${EDGE}" --single-argument %1\n` }),
    spawn, exists: p => p.toLowerCase() === EDGE.toLowerCase(), connect,
    stopTree: pid => { calls.stopTree.push(pid); child.exitCode = 0; child.emit("exit", 0) },
    launchTimeoutMs: 2000, stopWaitMs: 20, sweep: async () => 0,
  }
  return { calls, options, profileDir: () => profileDir }
}

test("Windows sign-in uses a throwaway profile and reads only live SCNet cookies from the login window", async () => {
  const now = Date.now() / 1000
  const f = fakeWindows({ cookies: [
    { name: "session", value: "fixture-session", domain: ".scnet.cn", path: "/", session: true },
    { name: "console", value: "scoped", domain: "www.scnet.cn", path: "/acx", expires: now + 3600 },
    { name: "foreign", value: "never", domain: ".example.com", path: "/" },
    { name: "partitioned", value: "never", domain: ".scnet.cn", path: "/", partitionKey: { topLevelSite: "https://example.com" } },
    { name: "expired", value: "never", domain: ".scnet.cn", path: "/", expires: now - 10 },
    { name: "admin", value: "never", domain: ".scnet.cn", path: "/admin" },
  ] })
  const session = await createWindowsBrowserSession(f.options)
  assert.equal(session.name, "Microsoft Edge")
  const { file, args, options } = f.calls.spawn[0]
  assert.equal(file, EDGE)
  assert.equal(options.stdio, "ignore")
  assert.ok(args.includes(`--user-data-dir=${f.profileDir()}`))
  assert.ok(f.profileDir().includes("scnet-auth-browser-"))
  for (const flag of ["--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", "--no-first-run", "--no-default-browser-check", "--edge-skip-compat-layer-relaunch"]) {
    assert.ok(args.includes(flag), flag)
  }
  assert.equal(args.at(-1), "https://www.scnet.cn/fixture")
  assert.equal(f.calls.connect[0].endpoint, "ws://127.0.0.1:9333/devtools/browser/fixture-browser")
  assert.equal(await session.readCookie(), "console=scoped; session=fixture-session")
  assert.equal(await session.readCookie(), "console=scoped; session=fixture-session")
  await session.clear()
  assert.deepEqual(f.calls.sends.filter(method => method === "Browser.close"), ["Browser.close"])
  assert.equal(existsSync(f.profileDir()), false)
  assert.equal(await session.clear(), await session.clear())
  await assert.rejects(session.readCookie(), /结束/)
})

test("the default Windows browser is preferred and standard Edge, Chrome and Brave installs are fallbacks", async () => {
  const asked = []
  const execute = async (file, args, opts) => {
    asked.push({ file, args, opts })
    return { stdout: `"${CHROME}" --single-argument %1\n` }
  }
  const got = await findWindowsBrowser({ execute, env: ENV, exists: p => p === EDGE || p === CHROME })
  assert.deepEqual(got, { path: CHROME, name: "Google Chrome" })
  assert.equal(asked[0].file, "powershell.exe")
  assert.equal(asked[0].opts.windowsHide, true)
  const fallback = await findWindowsBrowser({ execute: async () => { throw new Error("no powershell") }, env: ENV, exists: p => p === EDGE })
  assert.deepEqual(fallback, { path: EDGE, name: "Microsoft Edge" })
  const brave = "C:\\Users\\fixture\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"
  assert.deepEqual(await findWindowsBrowser({ execute: async () => ({ stdout: "" }), env: ENV, exists: p => p === brave }), { path: brave, name: "Brave" })
  await assert.rejects(findWindowsBrowser({ execute: async () => ({ stdout: "" }), env: ENV, exists: () => false }), /未找到可用的 Edge/)
  assert.equal(windowsBrowserPath(`"${CHROME}" -- "%1"`), CHROME)
  assert.equal(windowsBrowserPath("C:\\Windows\\System32\\notepad.exe %1"), undefined)
})

test("Windows browser arguments isolate the profile and cover Edge's relaunch quirk", () => {
  const edgeArgs = windowsBrowserArgs({ executable: EDGE, profileDir: "C:\\Temp\\p", url: "https://www.scnet.cn/x" })
  assert.ok(edgeArgs.includes("--edge-skip-compat-layer-relaunch"))
  assert.ok(edgeArgs.includes("--user-data-dir=C:\\Temp\\p"))
  assert.equal(edgeArgs.at(-1), "https://www.scnet.cn/x")
  const chromeArgs = windowsBrowserArgs({ executable: CHROME, profileDir: "C:\\Temp\\p", url: "https://www.scnet.cn/x" })
  assert.equal(chromeArgs.includes("--edge-skip-compat-layer-relaunch"), false)
})

test("Windows cookie selection drops injectable, expired, partitioned and unrelated cookies", () => {
  const now = 1_800_000_000_000
  const seconds = now / 1000
  const cookies = [
    { name: "persistent", value: "future", domain: "scnet.cn", path: "/", expires: seconds + 60, session: false },
    { name: "bad; injected", value: "x", domain: ".scnet.cn", path: "/" },
    { name: "bad-value", value: "x; injected=1", domain: ".scnet.cn", path: "/" },
    { name: "expired", value: "old", domain: ".scnet.cn", path: "/", expires: seconds - 1, session: false },
    { name: "session", value: "live", domain: ".www.scnet.cn", path: "/acx/", expires: -1, session: true },
    { name: "sibling", value: "never", domain: ".scnet.cn.evil.example", path: "/" },
    { name: "partitioned", value: "never", domain: ".scnet.cn", path: "/", partitionKey: { topLevelSite: "https://evil.example" } },
  ]
  assert.equal(scnetCookieHeader(cookies, now), "session=live; persistent=future")
  assert.equal(scnetCookieHeader(cookies.filter(c => c.name === "expired"), now), "")
  assert.equal(scnetCookieHeader(undefined, now), "")
})

test("a window that never exposes a local debugging port fails cleanly and is torn down", async () => {
  const f = fakeWindows({ writePort: false })
  f.options.launchTimeoutMs = 120
  await assert.rejects(createWindowsBrowserSession(f.options), error => error instanceof LoginError && /没有打开登录窗口/.test(error.message))
  assert.deepEqual(f.calls.stopTree, [4242])
  assert.equal(existsSync(f.profileDir()), false)
})

test("closing or cancelling the sign-in window ends the attempt and removes the temporary profile", async () => {
  const f = fakeWindows({ connect: () => ({ async send() { throw new LoginError("登录窗口已关闭，请重新登录") }, close() {} }) })
  const session = await createWindowsBrowserSession(f.options)
  await assert.rejects(session.readCookie(), /登录窗口已关闭/)
  const profile = f.profileDir()
  const controller = new AbortController()
  await session.clear()
  assert.equal(existsSync(profile), false)

  const g = fakeWindows({ cookies: [] })
  const cancelled = await createWindowsBrowserSession({ ...g.options, signal: controller.signal })
  controller.abort()
  await cancelled.clear()
  assert.deepEqual(g.calls.sends.filter(method => method === "Browser.close"), ["Browser.close"])
  assert.equal(existsSync(g.profileDir()), false)
  await assert.rejects(cancelled.readCookie(), /结束|关闭/)
})

test("CDP failures are sanitized and the standalone window flow is Windows-only", async () => {
  const f = fakeWindows({ connect: () => ({ async send() { throw new Error("private cdp detail") }, close() {} }) })
  const session = await createWindowsBrowserSession(f.options)
  await assert.rejects(session.readCookie(), error => error instanceof LoginError && /暂时无法读取/.test(error.message) && !/private/.test(error.message))
  await session.clear()
  await assert.rejects(createWindowsBrowserSession({ platform: "darwin" }), /仅用于 Windows/)
})

test("stale throwaway profiles left by a slow shutdown are swept while recent and foreign folders stay", async t => {
  const root = await mkdtemp(join(tmpdir(), "scnet-sweep-test-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const old = new Date(Date.now() - 3600000)
  const now = new Date()
  for (const name of ["scnet-auth-browser-oldone", "scnet-auth-browser-recent", "other-folder"]) {
    await mkdir(join(root, name))
    await utimes(join(root, name), name === "scnet-auth-browser-oldone" ? old : now, name === "scnet-auth-browser-oldone" ? old : now)
  }
  assert.equal(await sweepStaleProfiles({ root, maxAgeMs: 600000 }), 1)
  assert.equal(existsSync(join(root, "scnet-auth-browser-oldone")), false)
  assert.equal(existsSync(join(root, "scnet-auth-browser-recent")), true)
  assert.equal(existsSync(join(root, "other-folder")), true)
})
