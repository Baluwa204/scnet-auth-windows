# How sign-in and Credits work

SCNet has no public OAuth or quota API for third-party tools. This plugin reads the SCNet session your own browser already holds and uses the same console endpoints SCNet's web console calls. Those endpoints are internal and may change without notice. Endpoint paths and fields were checked against SCNet's public console bundles on 2026-10-24.

## Endpoints

All console requests go to `https://www.scnet.cn/acx` with the session cookie, a ten-second timeout and `redirect: "error"`. None carries the inference key.

| Request | Used for |
| --- | --- |
| `GET /user/users/current-user-info` | User ID and name |
| `GET /charge/account/currentuser/tokenplan/list` | The account's Token Plan subscriptions and their Credits |
| `GET /llm/api-key/token-plan/query` | The existing Token Plan key (read only; never created or reset) |
| `GET /llm/api/package/overview?packageType=TokenPlan` (optionally `&code=`) | The models of a plan, matched by its `resourceId` |
| `GET /user/customer/group/curuser-group-list?start=0&limit=50` | The team account id (`accountId`) used by the 大模型API calls |
| `POST /charge/account/llmapi/resource/list/statistics` (body `{accountId}`) | The account's general 大模型API token packs (balance / purchaseCount in Tokens) |
| `POST /llm/api-key/create` | Creates one general `sk-` key named `Magpie 量包` when no general key is saved for this account |
| `GET /home/subject/check-new-user?identifies=TJG`, `GET /home/subject/new-user-gift/received`, `POST /home/subject/new-user-gift/redeem` | New-user eligibility, gift status and claiming (only the `MODEL` gift is ever redeemed) |

Responses are expected as `{code: "0", data: ...}`. A business code `401`/`403` means signed out; any other shape fails with a Chinese message, without echoing the upstream body. An anonymous request to these paths returns code `401` ("用户未登录").

Source of the paths and fields: the console bundle `https://www.scnet.cn/ui/console/static/js/16.a21f8a46.js` declares `GET /charge/account/currentuser/tokenplan/list` under `/acx`; `68.c5b19b0a.js` renders its total, used and expiry fields; `2938.13931614.js` scopes usage by `resourceAccountId`. The first lead came from [Ronnie-Young/dsh-scnet-plan](https://github.com/Ronnie-Young/dsh-scnet-plan/blob/main/docs/scnet-api.md); no code was taken from it.

## Browser sign-in

### macOS (upstream flow, unchanged)

1. Magpie opens `https://www.scnet.cn/ac/api/auth/loginSsoRedirect.action?originalUrl=<Token Plan console>` in the default browser. This is the desktop SSO entry SCNet's homepage uses; the user signs in there, and the plugin never sees a password or code.
2. The plugin asks macOS (NSWorkspace) for the default browser. Chrome (stable, Beta, Dev, Canary), Edge and Brave are supported; anything else gets a message pointing to manual setup.
3. It reads the browser's `Local State` for the last-used profile, and opens only that profile's `Cookies` database, read-only. The SQL selects only rows for `scnet.cn`, `.scnet.cn`, `www.scnet.cn` and `.www.scnet.cn`, on paths `/`, `/acx` or `/acx/`, that are unpartitioned; expired rows are dropped. Other profiles, sites and tables are never read and the database is never copied.
4. If those rows are encrypted, the browser's "Safe Storage" secret is read from the macOS Keychain through the normal authorization prompt. Values are decrypted as Chromium does on macOS (`v10`, AES-128-CBC with a PBKDF2 key, and the host hash check of schema 24+; see [Chromium](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/components/os_crypt/sync/os_crypt_mac.mm)). The secret and derived key stay in memory and are cleared when the attempt ends. A refused prompt ends the attempt.
5. Every 2.5 seconds the cookies are read again and checked against the profile endpoint until SCNet accepts them. Then the plan, key and models are read and the account is saved. There is no local page or listener. With no accepted session after five minutes, the attempt times out and nothing is saved.

### Windows (this port)

Chromium locks the `Cookies` SQLite database of the running everyday profile on Windows, so the macOS database-copy-free approach cannot read it while the user is signing in. Instead:

1. The plugin finds the default Windows browser through the `UserChoice` registry key, preferring Edge, Chrome or Brave, and falls back to their standard install locations. Only these Chromium browsers are supported.
2. It creates a throwaway profile under the system temp folder (`scnet-auth-browser-*`), launches the browser with `--user-data-dir=<temp>`, `--remote-debugging-port=0` (loopback only) and `--no-first-run` (plus `--edge-skip-compat-layer-relaunch` for Edge), and opens the given SCNet URL in that window. When the default browser is not one of the three, the standard install locations are tried as fallbacks.
3. It reads `DevToolsActivePort` from the temporary profile and connects to the browser-level WebSocket on `127.0.0.1` with the random path Chromium generated. Only `Storage.getCookies` and `Browser.close` are called; there is no local HTTP server and no page injection.
4. Cookies are filtered in-process to the same hosts (`scnet.cn`, `.scnet.cn`, `www.scnet.cn`, `.www.scnet.cn`), paths (`/`, `/acx`, `/acx/`), unpartitioned and unexpired rows, with names and values validated against header injection before a `Cookie` header is built.
5. Every 2.5 seconds the cookie header is checked against the profile endpoint until SCNet accepts it. Then the plan, key and models are read and saved exactly as on macOS. When the attempt ends (success, timeout, cancel or window closed) the plugin asks the browser to close, falls back to `taskkill /T /F` on Windows, and deletes the temporary profile. Only the plugin's own temporary window is read; the everyday browser is untouched.

The normal Windows entry opens the Token Plan SSO URL (`LOGIN_URL` in `browser-login.mjs`). `opened: true` tells Magpie the plugin already opened its window, so Magpie does not open the URL a second time.

### Optional referral registration link

A second `oauth` method, **使用推荐链接注册新账号（可选）**, opens `REFERRAL_URL` from `referral.mjs` (SCNet's official `/sso/register` page carrying `inviterId=11385253263` and the activity landing page) with the same platform flow: a temporary Edge/Chrome/Brave window on Windows, the default browser on macOS. The normal login entry never carries the referral parameters, and manual setup is unaffected.

Referral sign-in first tries the Token Plan account. When the account has no active Token Plan (`NoTokenPlan`), it switches to the general 大模型API flow (`llmAccountInfo`): claims the `MODEL` newcomer gift when eligible, reads the token packs, and returns a `llmapi` account. While the account is still awaiting real-name verification or its gift pack, `NoLlmPack` keeps polling up to the 15-minute limit and the last reason is shown on timeout. A normal (non-referral) sign-in still fails at once when there is no active Token Plan. This fallback is covered by unit tests with mocked SCNet replies; it has not been run with a real newly registered account.

### General 大模型API token packs

The second `oauth` method, **连接大模型API新人量包（自动创建通用 Key）**, connects the account's general 「大模型API」 Tokens packs (`mode: "llmapi"` in `browser-login.mjs`, implemented in `llm-api.mjs`):

1. It resolves the user and picks the team account from `curuser-group-list` (the `Leader` group first, otherwise the first enabled one).
2. It checks `check-new-user?identifies=TJG`. When eligible, it reads `new-user-gift/received` and redeems only the `MODEL` gift (e.g. `giftId 222642`, 10,000,000 Tokens for `GLM-5.3-Flash`). Compute gifts are left untouched. Already received, not eligible, ended or unavailable are non-fatal and recorded as `newcomerGift`.
3. It reads `llmapi/resource/list/statistics` and keeps packs that are enabled, have a positive `resourceId`, positive `purchaseCount`, non-negative `balance` and an expiry in the future. Models with remaining Tokens become the account's model list.
4. It saves the account with `plan: "llmapi"`, `quota: "llmapi"`, `consoleCookie`, `llmAccountId`, `llmGroupId`, `llmKeyId`, `llmKeyName` and `newcomerGift`. If the same SCNet user + account already has a saved general key, that key is reused and no new key is created. Otherwise one general key named `Magpie 量包` (`serviceTypes: ["model"]`, `accessibleModelScope: "ALL"`) is created and its `sk-` value saved. Masked or missing keys fail instead of being stored.

Usage for these accounts calls the same statistics endpoint and reports remaining Tokens, per-model used / total, percentage and expiry (packs of the same model are grouped). A failed read returns an error in the usage card with `signIn: "kept"`; the inference key is never affected.

### Choosing the plan

SCNet allows one Token Plan per account at a time and one key per subscription. The plugin keeps subscriptions that are enabled and not expired, and refuses duplicate IDs. Among those it prefers one with Credits left (an exhausted plan can sit beside a newly bought one), and then the one that ends first. If that plan's models can't be read, from the subscription row or from the catalog by its `resourceId`, sign-in fails and points to manual setup; models are never guessed.

### What is saved

The account is saved as an API-key sign-in with this metadata:

| Field | Value |
| --- | --- |
| `email` | `超算互联网 · <user> · <plan>`, the display name; Magpie uses it to update the same account on a later sign-in |
| `scnetUserId` | SCNet user ID |
| `models` | The plan's model IDs, comma-separated |
| `quota`, `consoleCookie`, `quotaPlan` | `console`, the SCNet session cookie, and the plan's `resourceAccountId` |

General 大模型API accounts are saved the same way, with `key` being the general `sk-` key and metadata `plan: llmapi`, `quota: llmapi`, `consoleCookie`, `llmAccountId`, `llmGroupId`, `llmKeyId`, `llmKeyName`, `newcomerGift` instead of `quotaPlan`.

## Credits

`usage` reads `tokenplan/list` with the saved cookie and takes the one subscription whose `resourceAccountId` equals `quotaPlan`. A missing or duplicated match fails rather than showing another plan.

- Total is the first of `totalAmount`, `All`, `planCredits`, `monthlyCredits`, `totalCredits`; used is the first of `usedAmount`, `used`, `usedCredits`, `consumeCredits`, `consumedCredits`, `consume`, `usage`. Missing, negative, non-numeric or empty values are not read as zero.
- Remaining is `max(total - used, 0)`; usage can exceed 100%.
- Times without a zone are China Standard Time (UTC+08:00). The end date doesn't imply renewal; a reset time is shown only when SCNet returns one.
- An expired or disabled plan is reported as such, not as a balance.
- Every result carries `signIn: "kept"`, so a failed Credits read never marks the inference key as signed out.

Because `quotaPlan` is fixed at sign-in, a plan bought later is followed only after signing in again.

## Inference

The loader allows only `https://api.scnet.cn/api/llm/v1/chat/completions`. It drops any client `Authorization`, `x-api-key`, `cookie` and similar headers, sets the account's current key as a Bearer token, refuses redirects, and passes the body, stream, tool calls and cancellation through unchanged. Magpie translates Responses and Anthropic clients to Chat Completions.

## Why this approach

Earlier versions tried an isolated browser (0.3.0) and a local SMS form (0.3.1); both were rejected in favour of signing in on SCNet's own page in the user's browser (0.3.2). A local confirmation page after sign-in was removed in 0.3.5. SCNet's CAS refused a localhost callback service, and community plugins such as WorkBuddy rely on vendor login-state APIs that SCNet doesn't offer, so reading the browser's own session is the remaining way to finish sign-in without copying cookies.

On Windows the everyday browser's cookie database is exclusively locked while the browser runs and recent Chromium builds may encrypt cookies with app-bound keys, so a database import is not usable in practice. Other Magpie community plugins (for example TeleAI MaaS and InkStone) use the same temporary-profile-plus-DevTools-protocol pattern on Windows; Windows here follows it while macOS keeps upstream's Keychain flow.

## Not verified

- Real accounts on Edge, Brave and Chrome channels other than Beta
- A fresh website sign-in followed by the browser's cookie write, end to end with a real account (session import was verified with an already signed-in Chrome Beta)
- Windows with Chrome or Brave (only Microsoft Edge on Windows was verified with a real account; unit tests use fakes)
- Completing the referral registration with a brand-new SCNet account end to end (the link, registration window and fallback/polling paths are verified/unit-tested, but real registration needs another phone number and real-name identity, which was unavailable)
- How long SCNet's website session lasts
- Running in OpenCode itself
