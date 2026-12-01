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

## 2. Manual Supabase Dashboard Steps (Required Before Merging to `main`)

1. **Apply Migrations `000700`–`000900` in Order** (Supabase Dashboard -> SQL Editor, or `supabase db push` locally linked):
   - [ ] `supabase/migrations/20260601000700_fix_rls_sos_acceptance.sql`
   - [ ] `supabase/migrations/20260601000800_milestone_2_foundation.sql`
   - [ ] `supabase/migrations/20260601000900_security_lockdown.sql`
2. **Verify Admin Role**:
   - [ ] In **Table Editor -> `profiles`**, set `is_admin = true` on your operator account row (blocked from client-side updates by `restrict_profile_updates()`).
3. **Confirm Realtime Replication**:
   - [ ] In **Database -> Replication**, confirm `supabase_realtime` publication is enabled for `public.emergencies`, `public.profiles`, and `public.messages`.
4. **Confirm Auth Redirect Allowlist**:
   - [ ] In **Authentication -> URL Configuration**, confirm Site URL and Redirect URLs include `https://helpon.netlify.app/` (and `http://localhost:8000/` for local testing).
5. **Confirm Edge Function Secrets**:
   - [ ] Verify `OPENAI_API_KEY` is set in Supabase Edge Function secrets if AI vision triage is desired (note: priority keyword fallback still works automatically if unset).
6. **Confirm GitHub Actions Secrets** (Repo Settings -> Secrets and variables -> Actions):
   - [ ] `SUPABASE_ACCESS_TOKEN`
   - [ ] `SUPABASE_PROJECT_REF`
   - [ ] `SUPABASE_URL`
   - [ ] `SUPABASE_ANON_KEY`
   - [ ] `NETLIFY_AUTH_TOKEN`
   - [ ] `NETLIFY_SITE_ID`

---

## 3. Manual Security Check (Legacy Credentials & Local Hygiene)

- [ ] **Rotate Legacy Credentials**: Confirm old MongoDB Atlas and Vercel credentials exposed in legacy git commit `ffc094f3` have been rotated/revoked (and consider rewriting git history with `git filter-repo` if the repository is public).
- [ ] **Local Env Cleanup**: Verify `.env` and `.env.local` remain untracked (`.gitignore`), contain no active production secrets, and delete them from your local machine once verified.
- [ ] **Verify Private `kyc_documents` Bucket**: In Supabase Storage, confirm `kyc_documents` shows `Public: false` after migration `000900`.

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
