# HelpOn v1.0 Scope & Quality Constraints

**Status:** Locked for v1.0 Stabilization (`fix/v1-launch-hardening`)  
**Last Updated:** 2026-12-01

## 1. Objective & v1.0 Core Emergency Loop

HelpOn v1.0 is strictly scoped to delivering a reliable, secure, end-to-end **Core Emergency Loop**:

```text
Auth -> One-Tap SOS -> AI Triage -> Live Map -> Atomic Accept (accept_emergency_v1) -> Realtime P2P Chat -> Resolve
```

### In-Scope Capabilities (v1.0)
- **Auth (`client/index.html`, `client/js/auth.js`)**: Email/password and Google OAuth login with unified root routing (`/`).
- **One-Tap SOS (`client/home.html`, `client/js/sos.js`)**: Seeker creates emergency alert (`medical`, `danger`, `lost`, `custom`) with geolocation, optional description, and optional image attachment.
- **AI Triage (`supabase/functions/triage-emergency`)**: Edge Function classifies severity (`high`, `medium`, `low`) and generates short triage analysis with deterministic keyword fallback.
- **Live Map (`client/map.html`, `client/js/map_manager.js`)**: Real-time geospatial view of active emergencies via Leaflet + OpenStreetMap + Supabase Realtime.
- **Atomic Accept (`accept_emergency_v1` RPC)**: Race-free `SELECT ... FOR UPDATE` acceptance returning structured JSONB (`E_SELF_ASSIGN`, `E_ALREADY_ACCEPTED`, `E_INVALID_STATE`, `E_NOT_FOUND`, `E_UNAUTHORIZED`) and writing to `emergency_audit_logs`.
- **Realtime P2P Chat & Inbox (`client/chat.html`, `client/inbox.html`)**: Direct messaging between seeker and accepted helper, plus resolution workflow.
- **Profile & Support (`client/profile.html`, `client/history.html`, `client/help.html`)**: Basic profile viewing, emergency history, and help/support.
- **PWA Core (`client/manifest.json`, `client/service-worker.js`, `client/js/pwa.js`)**: Installable offline-capable static shell with zero broken `/client/` paths.

### Out of Scope / Deferred to v1.5+ (Feature-Flagged, Not Deleted)
These pages remain in the repository behind `FEATURES` flags in `client/config.js` and are hidden from v1.0 primary navigation:
- **Rewards & Donations** (`client/rewards.html`, `client/redeem-success.html`, `client/donate-success.html`) — deferred until partner voucher fulfillment & payment verification are live.
- **Leaderboard** (`client/leaderboard.html`) — deferred with gamification rollout.
- **NGO Console** (`client/ngo.html`) — deferred until organization verification & invite workflows are finalized.
- **KYC Approval & Admin Moderation** (`client/kyc.html`, `client/admin.html`) — deferred until manual/automated reviewer portal and signed URL viewing are complete.

---

## 2. Non-Negotiable Quality Contract

### Floor (Always Enforced)
- **No suppression comments** added without explicit owner + expiry (`@ts-ignore`, `eslint-disable`).
- **No silent error swallowing** (`empty catch {}`) on critical auth, SOS, accept, or triage paths.
- **No secrets in git**: `.env`, `.env.local`, service role keys, and legacy credentials stay untracked and ignored.
- **Zero unescaped `innerHTML`**: All user-controlled fields (`type`, `description`, `full_name`, `email`, `id`, `image_url`) must pass through `escapeHtml()` and URL scheme validation (`https://`) before DOM insertion; prefer `textContent` and delegated event listeners.

### Enforced Gates

| Dimension | Hard Gate | Verification Command / Mechanism |
|---|---|---|
| **Database & RLS Security** | Zero RLS privilege escalations (`is_admin`, `is_blacklisted`, `helps_given`, `reports_count`, `kyc_status`, `verified`, `points` protected); `redeem_reward_secure` restricted to `service_role`; `get_admin_stats` admin-checked; `kyc_documents` private | SQL migration review (`code-review-and-quality/security-checklist.md`) + Supabase migration lint |
| **Static Security & Routing** | Zero `/client/` hardcoded paths, zero unescaped `innerHTML` patterns in core templates, zero leftover `CONFIG.API_BASE_URL` or `__SUPABASE_*__` placeholders in built deploy | `npm test` (static security guard + unit tests) |
| **Runtime & Accessibility** | Zero uncaught console errors or 404s on core pages; Service Worker activates cleanly; WCAG 2.2 AA critical/serious issues = 0 on `home.html`, `map.html`, `chat.html` | Chrome DevTools verification + accessibility audit |
| **CI/CD Pipeline** | `deploy.yml` passes `npm test`, Supabase CLI setup, Edge Function deployment, env injection verification, and Netlify production deploy | `.github/workflows/deploy.yml` |

### Boundaries
- **Always:** Run `npm test` after every code slice; make small atomic commits; keep v1.0 UI/UX consistent and accessible.
- **Ask First:** Adding external npm/CDN dependencies, changing database schema beyond `20260601000900_security_lockdown.sql`, or deleting deferred v1.5+ pages.
- **Never:** Commit `.env*` files, weaken CSP to `'unsafe-eval'`, expose `service_role` keys client-side, or bypass `accept_emergency_v1` with raw table updates.
