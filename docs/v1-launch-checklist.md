# HelpOn v1.0 Pre-Launch Go/No-Go Checklist

**Branch:** `fix/v1-launch-hardening`  
**Target:** `main`  
**Scope:** Core Emergency Loop (`Auth -> One-Tap SOS -> AI Triage -> Live Map -> accept_emergency_v1 -> Realtime P2P Chat -> Resolve`)

---

## 1. Automated Verification Status (Verified Locally)

- [x] **Unit & Security Smoke Suite (`npm test`)**: 19/19 tests passing (`tests/sos.test.mjs`, `tests/utils.test.mjs`, `tests/ui.test.mjs`, `tests/security-guard.test.mjs`).
- [x] **Static Security Guards**: Zero `/client/` hardcoded paths, zero dead `CONFIG.API_BASE_URL` references, zero unescaped emergency/user `innerHTML` interpolations.
- [x] **Accessibility Audit (`@axe-core/cli@4.13.0`)**: 0 violations on `client/map.html` and `client/index.html`; WCAG 2.2 AA contrast, heading hierarchy, landmarks, ARIA labels, and modal focus restoration remediated across `home.html`, `map.html`, `chat.html`, and `index.html`.
- [x] **PWA & Runtime Console/Network**: Service Worker (`/service-worker.js`) activates cleanly (`helpon-v6`), `/manifest.json` returns `200 OK` (`start_url: "/home.html"`, `scope: "/"`), all 18 `STATIC_ASSETS` exist, zero uncaught JS exceptions, zero 404s.
- [x] **Asset Optimization**: Removed 167 KB unused `supabase-sdk.js` and `rewards.js`; replaced 1.22 MB `logo.png` with `logo-header.png` (2.7 KB), `logo-192.png` (30.5 KB), and `logo-512.png` (246 KB); self-hosted `assets/audio/sos-alert.wav` (26.5 KB).

---

## 2. Live Supabase & CI Pre-Launch Status (`yatmmbytwhpngzofiukt`)

1. **Apply Migrations `000700`–`000900` in Order** (Applied & verified via `supabase_mcp:list_migrations`):
   - [x] `supabase/migrations/20260601000700_fix_rls_sos_acceptance.sql`
   - [x] `supabase/migrations/20260601000800_milestone_2_foundation.sql`
   - [x] `supabase/migrations/20260601000900_security_lockdown.sql`
2. **Verify Admin Role**:
   - [x] Verified `public.profiles` row for `praveen2004india@gmail.com` has `is_admin = true` (and `is_admin` column default is `false`, protected from client-side updates by `restrict_profile_updates()`).
3. **Confirm Realtime Replication**:
   - [x] Verified `supabase_realtime` publication includes `public.emergencies`, `public.profiles`, and `public.messages`.
4. **Confirm Auth Redirect Allowlist**:
   - [x] Operator confirmed `https://helpon.netlify.app/` is added in **Authentication -> URL Configuration -> Redirect URLs**.
5. **Confirm Edge Function Secrets** *(optional)*:
   - [ ] Verify `OPENAI_API_KEY` is set in Supabase Edge Function secrets if AI vision triage is desired (priority keyword fallback works automatically if unset).
6. **Confirm GitHub Actions Secrets** (Operator confirmed set in `SoulkingPK/HelpOn`):
   - [x] `SUPABASE_ACCESS_TOKEN`
   - [x] `SUPABASE_PROJECT_REF`
   - [x] `SUPABASE_URL`
   - [x] `SUPABASE_ANON_KEY`
   - [x] `NETLIFY_AUTH_TOKEN`
   - [x] `NETLIFY_SITE_ID`

---

## 3. Security Hygiene & Credential Cleanup

- [x] **Rotate Legacy Credentials**: Operator confirmed legacy MongoDB Atlas and Vercel credentials exposed in commit `ffc094f3` have been rotated.
- [x] **Local Env Cleanup**: Deleted stale local `.env` and `.env.local` files.
- [x] **Verify Private `kyc_documents` Bucket**: Verified `storage.buckets` shows `kyc_documents` with `public = false` (and `accept_emergency_v1` executable by `authenticated` only; `redeem_reward_secure` revoked from `authenticated` and `anon`).

---

## 4. Hosting Evaluation: Netlify vs. Cloudflare Pages

| Criterion | Netlify (Current Setup) | Cloudflare Pages (Fallback) |
|---|---|---|
| **Current Integration** | Pre-configured in `netlify.toml` (CSP, headers, SPA redirect) and `.github/workflows/deploy.yml` | Requires `_headers` + `_redirects` file in `client/` and Cloudflare API token/account ID in GitHub Actions |
| **Build / Bandwidth Limits** | Free tier uses a **300 monthly credit** quota (deploys + bandwidth draw down credits; frequent CI pushes can consume credits) | **Unlimited static bandwidth** and 500 builds/month on Free tier (zero credit exhaustion risk for static SPAs) |
| **Recommendation** | **Go with Netlify for v1.0 launch** (zero migration friction, headers & deploy workflow already verified). Watch the 300-credit meter in Netlify Billing; if traffic or deploy frequency approaches the cap, switch static hosting to Cloudflare Pages (`wrangler pages deploy _deploy`) with zero backend changes. |

---

## 5. Rollback Plan

- **Frontend / CSP Regression**: Re-publish the previous green Netlify deploy in **Netlify Dashboard -> Deploys -> Publish deploy** (< 1 minute) or `git revert <commit>` and push to `main`.
- **Edge Function Regression**: Re-deploy previous revision via `supabase functions deploy <fn> --project-ref <ref>`.
- **Database**: Never blindly drop tables; `20260601000900_security_lockdown.sql` is additive/policy-replacement only.

---

## 6. v1.0 Launch Status & Live 2-Account Smoke Test Checklist

- **Database Migrations (`yatmmbytwhpngzofiukt`)**: All migrations `20260601000100`–`20260601000900` applied and verified.
- **Deployment Pipeline**: `fix/v1-launch-hardening` merged fast-forward into `main` and pushed to trigger `.github/workflows/deploy.yml` (`Deploy HelpOn` -> Supabase Edge Functions + Netlify Production at `https://helpon.netlify.app/`).

### Live 2-Account Smoke Test (Run Once `Deploy HelpOn` Turns Green)
1. **Account A — Sign In & Send SOS**: Open `https://helpon.netlify.app/` in Browser Profile A, sign in, open `/home.html`, and submit a One-Tap SOS (or detailed SOS). Confirm zero console errors and the emergency appears with `pending` status.
2. **Verify AI Triage Enrichment**: Confirm `triage-emergency` Edge Function updates the emergency row with `severity` and `ai_analysis` (or keyword-fallback triage if `OPENAI_API_KEY` is unset).
3. **Account B — Accept on `/map.html` via `accept_emergency_v1`**: Open `https://helpon.netlify.app/map.html` in Browser Profile B (second account), locate Account A's SOS marker/card within range, click Accept, and verify `accept_emergency_v1` transitions status to `active` (`helper_id` = Account B) while a second/self-accept click is rejected cleanly.
4. **Realtime P2P Chat**: On both profiles, open `/chat.html` for the active emergency, exchange messages in both directions, and confirm messages appear in real time without page reload (`supabase_realtime` -> `messages`).
5. **Resolve Emergency**: From Account B (or Account A), resolve the emergency, confirm status updates to `resolved` in real time, and confirm `emergencies` / `profiles` reflect completion cleanly.
