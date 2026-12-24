# Changelog

## 0.6.0 — 2026-12-24

- **New-account referral sign-in continues into the 大模型API newcomer pack.** When a newly registered account has no Token Plan, the referral method switches to the general 大模型API flow: claims the `MODEL` newcomer gift (never compute gifts), reads the token packs, and creates or reuses the `Magpie 量包` general key.
- **Waits for real-name verification and gift arrival.** If the account is not yet real-named or the token pack has not arrived, the referral flow keeps polling for up to 15 minutes (previously 10) and shows an actionable real-name / claim hint on timeout. Instructions now tell new users to complete real-name verification (clicking the newcomer gift's 立即领取 leads to it).
- Unit tests for the new-account fallback, waiting through real-name / pack arrival, and the timeout hint.
- The referral registration link itself, opening its register page and closing the temporary window were exercised for real; a full registration with a brand-new account was not, because no second phone number / real-name identity was available.

## 0.5.0 — 2026-12-24

- **General 大模型API token packs (new sign-in method).** A second account type, **连接大模型API新人量包（自动创建通用 Key）**, connects the account's general 大模型API packages (e.g. the 1000 万 Tokens newcomer gift for `GLM-5.3-Flash`, or other packs such as `SCNet-Max`). It uses the same browser sign-in window, claims the **大模型API** newcomer gift (`identifies=TJG`, MODEL gift only, never the compute gifts) when eligible, reads the token packs for the account, and saves a general `sk-` key. If no general key is saved for this account yet, the plugin creates one named `Magpie 量包` in the SCNet console (scope ALL, service type model); existing keys are not modified, and later sign-ins reuse the saved key instead of creating another. Manual API-key setup is unchanged and still never creates keys.
- **Token pack quota.** The account shows remaining Tokens, used / total, percentage and expiry per model (packs of the same model are grouped), e.g. `GLM-5.3-Flash 量包`, `SCNet-Max 量包`. A failed read only affects the display and keeps the sign-in.
- **Model list from token packs.** Only models with a remaining, unexpired pack are exposed, so `GLM-5.3-Flash` and `SCNet-Max` appear next to the Token Plan model.
- **Windows temp profile cleanup.** Sign-in now waits for the browser window and temporary profile to be removed before finishing; stale `scnet-auth-browser-*` folders older than ten minutes are swept on the next sign-in.
- Unit tests for the general API flow, quota mapping, gift claiming and stale profile sweeping; docs updated.

## 0.4.0 — 2026-12-24 (Windows port)

- **Windows browser sign-in.** On Windows the plugin now opens its own temporary Microsoft Edge, Google Chrome or Brave window on SCNet's official page (default browser first, standard installs as fallback). After sign-in it reads only `scnet.cn` cookies through the local DevTools protocol (`127.0.0.1`, random port), saves the account, closes the window and deletes the temporary profile. Your everyday browser profile is not touched.
- **Optional referral registration.** A second browser sign-in method opens the publisher's SCNet referral registration link (`inviterId=11385253263`) for new accounts. It is optional; existing accounts keep using the normal sign-in, and the plugin never applies the referral link unless that method is chosen. While a newly registered account has not claimed a Token Plan yet, the referral flow keeps waiting instead of failing at once.
- macOS behaviour is unchanged: default browser plus Keychain, reading the browser's own SCNet session.
- Windows unit tests, including the throwaway-profile session and cookie filtering; test suite and CI now also run on Windows.
- Package renamed to `scnet-auth-windows`; provider ID stays `scnet-token-plan`, so existing Magpie accounts are kept.

## 0.3.6 — 2026-10-25

- The plugin market card shows SCNet's own mark (the red "SCNet" of its website icon) instead of a generic puzzle piece; it is set in `package.json`'s `magpie.icon`. The provider and its accounts use the same picture in place of the blue "S" drawn for 0.2.0.

## Documentation — 2026-10-25

- Rewrite the Chinese and English READMEs around installing, signing in, Credits and removing accounts, and turn `docs/quota-api.md` into a plain description of how sign-in and Credits work.

## 0.3.5 — 2026-10-25

- Browser sign-in finishes by itself: once SCNet accepts the browser's session, the account, key, plan and models are saved. The local "连接到 Magpie" confirmation page is gone.
- SCNet allows one Token Plan per account, so the plan is chosen automatically: enabled, not expired, with Credits left, ending first. If its models can't be read, sign-in fails and points to manual setup.
- All Token Plan models are marked as supporting reasoning (SCNet lists every one with deep thinking); only DeepSeek models were before.
- Remaining English error text is now Chinese, and the hint for accounts without Credits no longer sends manual users to the macOS browser sign-in.

## 0.3.4 — 2026-10-24

- Add **管理已保存账号（移除旧 KEY）** to the sign-in methods: pick a saved SCNet account and confirm to remove it, including the first or the only one, which Magpie's own account list doesn't offer. Only Magpie's local record is removed.

## 0.3.3 — 2026-10-24

- Open SCNet's desktop login page (the one its homepage uses) instead of the compact mobile-style page.
- Add a Chinese GitHub description so searching 超算 or 超算互联网 in Magpie's plugin market finds the plugin.

## 0.3.2 — 2026-10-24

- Sign in on SCNet's official page in the default browser and read that browser's SCNet session (macOS Chrome, Edge, Brave), with the macOS Keychain prompt. Replaces the local SMS form of 0.3.1.

## 0.3.1 — 2026-10-24

- Sign in through a local SMS page opened in the default browser, replacing the separate browser window of 0.3.0. Remove the Playwright dependency.

## 0.3.0 — 2026-10-24

- Browser sign-in becomes the default: sign in on SCNet in a separate browser window, and the account name, existing key, plan models and Credits are filled in automatically.

## 0.2.0 — 2026-10-24

- Chinese setup wizard with account labels, Event or custom models, and optional Credits through the console cookie.
- Accounts and the provider are named 超算互联网, with their own icon.

## Rename — 2026-10-24

- Rename the package and repository to `scnet-auth` (still 0.1.0). The provider ID stays `scnet-token-plan`, so existing accounts keep working.

## 0.1.0 — 2026-10-24

- First release: the `scnet-token-plan` provider with API-key sign-in, per-account model IDs (default `DeepSeek-V4.1-Flash-1017-Event`), streaming and tool calls, sending requests only to SCNet's Chat Completions endpoint.
