# SCNet Token Plan for Magpie (Windows port)

[简体中文](README.md)

Connects your [SCNet (超算互联网) Token Plan](https://www.scnet.cn/help/docs/mainsite/mass/plans/token-plan.html) to [Magpie](https://usemagpie.ai). Sign in on SCNet's official page; the plugin picks up the account, its existing plan key, the plan's models and the Credits left, and every agent in Magpie can use those models.

This is a derivative of [bbingz/scnet-auth](https://github.com/bbingz/scnet-auth) (MIT, v0.3.6) that adds **Windows browser sign-in**, an **optional referral registration entry** and **大模型API Newcomer token packs**. It is not an official SCNet or Magpie plugin.

- **Windows browser sign-in:** opens a temporary Edge / Chrome / Brave window owned by the sign-in attempt, reads only that window's `scnet.cn` session over the local DevTools protocol, then closes the window and deletes the temporary profile. Your everyday browser is untouched.
- **macOS browser sign-in:** unchanged from upstream — the default browser's own SCNet session (with the Keychain prompt).
- **Optional referral registration:** a separate sign-in method that opens SCNet's official register page with the publisher's referral parameters only when you pick it. Normal sign-in never carries the referral link.
- **大模型API newcomer token packs:** a separate sign-in method for the account's general 大模型API Tokens packs (e.g. the 10,000,000 Tokens newcomer gift). It claims the 「大模型API」 newcomer gift, reads every available pack, and reuses or creates one general API key named 「Magpie 量包」.
- **Accounts and Credits:** accounts show as "超算互联网 · user · plan", with Credits left, a usage bar and the plan's end date; several accounts and in-plugin removal.
- **Inference:** streaming and tool calls; Magpie carries OpenAI Chat, Responses and Anthropic Messages clients to SCNet.

<img src="docs/account-quota.png" width="600" alt="Account and quota in Magpie">

*Example screenshot of a manually configured demo account with demo balances. Browser sign-in names accounts "超算互联网 · user · plan".*

## Install

In Magpie open **Plugins → Discover**, search for `scnet`, `超算` or `超算互联网`, and install `scnet-auth-windows` from the **Unofficial, on GitHub** section.

Or from the command line:

```sh
magpie plugin add github:Baluwa204/scnet-auth-windows
```

If the upstream `scnet-auth` is installed, remove it first with `magpie plugin rm github:bbingz/scnet-auth`: both plugins declare the same provider ID `scnet-token-plan` and would conflict. The provider ID is unchanged, so existing saved accounts keep working.

**Updating:** open **Plugins → Installed** and press **Update** on `scnet-auth-windows`. An update reloads the plugin host, so do it while no agent is mid-request.

> This repository is not a GitHub fork (Magpie's GitHub plugin list leaves forks out), but it keeps the upstream commit history and the original MIT `LICENSE`.

## Sign in

### Windows (new in this port)

1. Follow Magpie's prompt after installing, or open **Providers**:
   - first account: **Add a provider → From plugins → 超算互联网 · SCNet Token Plan**
   - more accounts: **Add another … account**
2. Choose **浏览器登录超算互联网（Windows 独立登录窗口）**.
3. The plugin opens a dedicated browser window directly on SCNet's official sign-in page. Password, SMS and QR sign-in all work.
4. Sign in there. Every 2.5 seconds the plugin reads `scnet.cn` cookies from that temporary window and checks the account, its existing plan key, the plan's models and Credits against SCNet's console.
5. On success the account is saved, the window closes and the temporary browser profile (`%TEMP%\scnet-auth-browser-*`) is deleted. The attempt lasts five minutes.

Notes:

- The window uses a **fresh temporary browser profile**; it neither reads nor changes your everyday browser session, so you sign in to SCNet once in the new window.
- The default browser is used when it is Edge, Chrome or Brave; otherwise the plugin tries installed Edge → Chrome → Brave. Only these Chromium browsers are supported.
- Closing the window before sign-in finishes ends the attempt at once with "登录窗口已关闭".
- If no supported browser is available or the window cannot start, use manual setup below.

### macOS (unchanged from upstream)

1. Open **Providers → Add a provider → From plugins → 超算互联网 · SCNet Token Plan** (or **Add another … account**).
2. Choose **浏览器登录超算互联网（macOS 默认浏览器）**. Magpie opens SCNet's official login page in your default browser; password, SMS and QR sign-in all work, and an existing website session is fine too.
3. When macOS asks for Keychain access, press **Allow**. The plugin needs it to decrypt the browser's SCNet session.
4. Wait. It usually finishes within a few seconds to half a minute; the account, models and Credits then appear in Magpie.

Notes:

- Supported: Chrome (including Beta/Dev/Canary), Edge and Brave on macOS, as the **default browser**, in a normal window. Private windows can't be read. Upstream only tried Chrome Beta with a real account.
- Whatever SCNet account the browser is signed in to is the one connected. Signing in again with the same user and plan updates that account. With no session after five minutes the attempt times out and saves nothing.

### Optional referral registration

**使用推荐链接注册新账号（可选）** is a separate sign-in entry:

- Only when you choose it does the plugin open SCNet's official register page carrying the publisher's referral parameters (inviter ID `11385253263`). Normal sign-in and manual setup never add the referral link.
- On Windows it opens in the temporary window; on macOS in the default browser. After registering and signing in, if the account has a Token Plan its plan, key and Credits are imported as with normal sign-in; if it has no Token Plan, the plugin switches to the 大模型API newcomer token pack flow instead.
- A newly registered account usually has no Token Plan; its welcome gift is the 「大模型API」 newcomer pack. The plugin claims that gift (never the CPU / GPU compute gifts), creates or reuses one general API key named 「Magpie 量包」, and shows the Tokens balance. While the account is still awaiting real-name verification or the pack to arrive, it keeps waiting up to 15 minutes; on timeout it shows a hint to complete real-name verification / claim the newcomer gift and saves nothing incomplete. On the activity page, clicking the newcomer gift's 「立即领取」 leads to real-name verification.
- Existing accounts do not need this entry; use normal sign-in.
- This is the publisher's invitation link. Any reward or Credits from registering follow SCNet's activity rules; the plugin itself promises none.

### Connect 大模型API newcomer token packs (general key)

**连接大模型API新人量包（自动创建通用 Key）** connects the account's general 「大模型API」 Tokens packs to Magpie as a separate account from Token Plan:

- Uses the same browser sign-in window. After sign-in it checks new-user eligibility and claims only the 「大模型API」 newcomer gift (never the CPU / GPU compute gifts).
- Reads every available general 大模型API Tokens pack for the account (for example the `GLM-5.3-Flash` newcomer gift and `SCNet-Max`), showing remaining Tokens, used / total and expiry. Packs of the same model are grouped.
- General API keys (`sk-`) and Token Plan keys (`sk-tp-`) are not interchangeable. This method saves a general key. If the account has no saved general key yet, the plugin creates one named 「Magpie 量包」 in the SCNet console (scope ALL) and never modifies existing keys; signing in again for the same account reuses the saved key instead of creating another.
- Only models with a remaining, unexpired pack are listed.
- The Token Plan account and the 「大模型API 量包」 account can coexist.
- Manual setup still never creates or resets any key.

## Manual setup (Windows / Linux / Safari / headless)

Choose **手动配置 API Key（高级 / 无桌面环境）** and answer the wizard:

| Step | What to enter |
| --- | --- |
| Account label | e.g. 主账号, shown as "超算互联网 · 主账号". Signing in again with the same label updates that account. |
| Models | **Event** for the DeepSeek event plan (`DeepSeek-V4.1-Flash-1017-Event`); otherwise **custom**, with the exact model IDs from your console, separated by commas or new lines. |
| Credits | **连接额度查询** to show Credits, or **暂不查询额度** to skip. |
| Console cookie | Only when showing Credits; see below. |
| Plan | The plan your API key belongs to. |
| API key | The plan's own key from the Token Plan page (starts with `sk-tp-`). A pay-as-you-go key doesn't draw on plan Credits. |

<details>
<summary>Getting the console cookie (manual setup only)</summary>

1. Sign in to the [Token Plan console](https://www.scnet.cn/ui/console/index.html#/llm/token-plan).
2. Open developer tools (`⌥⌘I` on macOS, `F12` elsewhere) → **Network**.
3. Reload and filter for `tokenplan/list`.
4. Open that request and copy the **value** of its `Cookie` request header (no `Cookie:` prefix, not `Set-Cookie`, not a whole cURL command).
5. Paste it into the wizard's masked field.

A cookie is a login credential: keep it out of issues, chats and screenshots.

</details>

## Models

- Browser sign-in uses the models included in your plan.
- The 大模型API pack account lists only models with a remaining, unexpired pack, e.g. `GLM-5.3-Flash` and `SCNet-Max`.
- Pick `scnet-token-plan/<model ID>` in an agent, e.g. `scnet-token-plan/DeepSeek-V4.1-Flash-1017-Event`.
- Only your plan's models are listed, not SCNet's whole catalog.
- SCNet publishes no context or output limits, so none are set (shown as 0, unspecified).

## Credits

Each account shows Credits left, used/total, a percentage and the plan's end date.

- Credits are SCNet's per-model conversion, not tokens.
- Credits are read for the plan chosen at sign-in. If you **buy a new plan** after one runs out, sign in through the browser again to follow it.
- A failed Credits read (expired website session, network) only affects the display, never model requests. Signing in again restores it.

The 大模型API pack account shows remaining Tokens, per-model used / total, percentage and each pack's expiry. A failed pack read also only affects the display and never blocks model requests.

## Removing an account

1. Open the SCNet provider and press **Add another … account**.
2. Choose **管理已保存账号（移除旧 KEY）** and pick the account.
3. Check its name or key ending and press **确认移除这个账号**. Cancel before that removes nothing.
4. After 「已移除」, press Cancel to close, then reopen the provider.

Only Magpie's local record is removed; SCNet's key and your other accounts are untouched. The first and the last account can both be removed.

To remove every account, or the plugin itself:

```sh
magpie plugin logout scnet-token-plan
magpie plugin rm github:Baluwa204/scnet-auth-windows
```

## Troubleshooting

**No Windows sign-in window?** Make sure Edge, Chrome or Brave is installed (Edge normally ships with Windows). When the default browser is something else, the plugin looks for installed Edge / Chrome / Brave. If it still fails, the error message points to manual setup.

**"登录窗口已关闭"?** The temporary window was closed before sign-in finished. Start again and let the plugin close it.

**The wrong account was connected?** On Windows the plugin connects the account signed in to its temporary window (not your everyday browser); on macOS the account in the default browser. Use account management to remove the one you don't want.

**Not found in the market?** Search under **Plugins → Discover**; it is in the **Unofficial, on GitHub** section. Magpie caches the GitHub list for about ten minutes; if the section says some plugins couldn't be read, press **Try again**.

**Credits say the console session expired?** SCNet's website session ended. Sign in through the browser again; model requests are unaffected.

**401 / 403 / 429 from requests?** Check whether the plan has ended or run out of Credits, and that the model ID is exact (case, date and `-Event` suffix). SCNet's errors reach Magpie unchanged.

**Usage terms.** SCNet allows a Token Plan only for the subscriber's own interactive use in AI tools, not for scripts, app backends or batch calls, and may ban keys that break this. See [SCNet's terms](https://www.scnet.cn/help/docs/mainsite/mass/plans/token-plan.html).

## Privacy and security

- **Read on Windows:** only `scnet.cn` cookies from the temporary browser window and one-off profile started by the plugin, read over the local DevTools protocol on a random `127.0.0.1` port and filtered in-process by host, path, unpartitioned and unexpired status. Your everyday browser data, other sites, passwords and history are not read; the browser is closed and the temporary profile deleted when the attempt ends.
- **Read on macOS:** only `scnet.cn` cookies from the default browser's last-used profile, filtered by host and path inside a read-only database query. No other profile is scanned, the cookie database isn't copied, and other sites, passwords and history aren't read. The Keychain secret lives only in memory for the attempt and is cleared after.
- **Stored:** the plan key or general key, SCNet console session, plan / account ID, key ID and model list, in Magpie's credential file `~/.config/magpie/plugin-auth.json` (or `$XDG_CONFIG_HOME/magpie/plugin-auth.json`; on Windows `%USERPROFILE%\.config\magpie\plugin-auth.json`).
- **Sent:** model requests only to `https://api.scnet.cn/api/llm/v1/chat/completions`; the console session only to fixed `https://www.scnet.cn` query URLs. Neither follows redirects, and neither is sent to the other.
- **Referral link:** opened only when **使用推荐链接注册新账号（可选）** is chosen, pointing at SCNet's official `https://www.scnet.cn/sso/register` page; keys and cookies are never sent to any other host.
- **Never:** manual setup creates or resets no keys; only when **连接大模型API新人量包（自动创建通用 Key）** is chosen and the account has no saved general key does the plugin create one general key named 「Magpie 量包」. It never resets or deletes existing keys, never buys plans, never auto-claims compute gifts, and never changes your everyday browser or system security settings.

## Technical details

| Item | Value |
| --- | --- |
| Provider ID | `scnet-token-plan` |
| Model base URL | `https://api.scnet.cn/api/llm/v1` |
| Credits endpoint | `https://www.scnet.cn/acx/charge/account/currentuser/tokenplan/list` (an internal console API that may change) |
| 大模型API pack endpoint | `https://www.scnet.cn/acx/charge/account/llmapi/resource/list/statistics` (an internal console API that may change) |
| General API key | `https://api.scnet.cn/api/llm/v1` (same base URL as Token Plan; keys are not interchangeable) |
| Windows sign-in | throwaway browser profile + `--remote-debugging-port=0` (loopback only) + DevTools `Storage.getCookies` |
| Referral link | `https://www.scnet.cn/sso/register?...` (see `referral.mjs`, inviter ID `11385253263`) |
| Runtime | Magpie's bundled Bun; Node.js ≥ 22.13 when run standalone |

See [docs/quota-api.md](docs/quota-api.md) for how sign-in and Credits work. The plugin uses Magpie's OpenCode plugin interface and hasn't been tried in OpenCode itself.

## Relationship to upstream

- Upstream: [bbingz/scnet-auth](https://github.com/bbingz/scnet-auth) v0.3.6 (MIT); original copyright and licence stay in `LICENSE`.
- Changes here: Windows temporary-window sign-in, optional referral registration entry, 大模型API newcomer token packs (general key), Windows unit tests and CI, documentation. macOS sign-in, Token Plan Credits and inference remain upstream's implementation.
- Provider ID and stored account shape are unchanged, so this replaces the upstream install in place.

## Verified on this machine (2026-12-24)

- Environment: Windows 11 Home 10.0.26300, Microsoft Edge 159.0.4402.72, Magpie 0.1.7220 (Bun 1.5.0).
- Through the real Magpie CLI (`magpie plugin login scnet-token-plan`, method **浏览器登录超算互联网（Windows 独立登录窗口）**), a real account signed in inside the temporary Edge window. Magpie picked up the account, plan model `DeepSeek-V4.1-Flash-1214-Event`, and the Credits query returned the remaining balance and expiry.
- `magpie provider test scnet-token-plan` succeeded through the plugin (a chat request finished in about 1.7 seconds).
- Through **连接大模型API新人量包（自动创建通用 Key）** a real sign-in claimed newcomer gift `giftId 222642` (`received: true`), read the `GLM-5.3-Flash` and `SCNet-Max` packs with about 150 million Tokens remaining, and created and saved one general key named 「Magpie 量包」. `magpie provider test scnet-token-plan GLM-5.3-Flash SCNet-Max` succeeded for both models (about 1.6 s). The Token Plan account and the pack account coexist.
- Once the sign-in finished, the temporary browser profile was removed automatically (about one second in a Bun check); `npm test` passes on Windows (72 passed, 1 skipped symlink case).
- The referral URL returned SCNet's official `Sign Up` page (HTTP 200), and the referral registration window opened from Magpie and cancelled cleanly. A complete registration with a brand-new account was **not** exercised end to end, because no second phone number / real-name identity was available; the no-Token-Plan fallback to the 大模型API newcomer pack, waiting for real-name / pack arrival, and the timeout hint are covered by unit tests with mocked SCNet replies.

## Development

```sh
npm ci --ignore-scripts
npm test                                   # unit tests (Linux, macOS, Windows)
npm pack --dry-run --ignore-scripts
# macOS with Magpie and Bun installed: real Magpie against a mock SCNet (upstream harness, macOS only)
SCNET_TEST_BUN=/absolute/path/to/bun npm run test:magpie
```

The integration run uses temporary directories, fake credentials and a macOS sandbox. It never reads or changes your Magpie accounts and never calls the real SCNet.

## References

- [SCNet Token Plan](https://www.scnet.cn/help/docs/mainsite/mass/plans/token-plan.html)
- [Magpie plugin guide](https://usemagpie.ai/docs/plugins)
- [Upstream bbingz/scnet-auth](https://github.com/bbingz/scnet-auth)
- [Changelog](CHANGELOG.md)
