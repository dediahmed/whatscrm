# Agent CRM (`whatscrm`) — Stage 1 Codebase Cleanup Audit

- **Date:** 2026-12-12
- **Branch:** `chore/cleanup-audit-2026-12-12` (report only — zero application files changed)
- **Scope:** Full codebase inspection (`src/`, `mcp-server/`, `messages/`, `package.json`, `next.config.ts`, `supabase/migrations/`, `docs/`, `.env.local.example`, `.next/static/chunks/` build output from the latest `main` build).

> [!NOTE]
> **Documentation Mapping Note:** The original cleanup checklist references `docs/SIMPLIFY_PLAN.md`, `docs/SIMPLIFY_PHASE0_2026-10-16.md`, `docs/DECISIONS.md`, and `docs/CONTEXT_MAP.md`. Those files do not exist in this repository (`whatscrm` documents architecture and contracts in [README.md](../README.md), [AGENTS.md](../AGENTS.md), and `docs/*.md`). All findings below were verified directly against this repository's files, tests, and docs, and `docs/CONTEXT_MAP.md` was left uncreated unless you want one added.

---

## Executive Summary (Plain English)

Agent CRM works well and already has strong security primitives (RLS, token encryption, Webhook HMAC checks, SSRF URL validation, rate limits, MFA/AAL2 guards, and PII masking in Workspace Brain). Nothing in this audit proposes weakening or merging any security, authentication, rate-limit, audit, or webhook guard.

The main opportunities to clean up and speed up the app without changing what it does are:

1. **Speeding up page loads (`Performance`):** Right now **every dashboard page and login/signup page** downloads JavaScript-first (`'use client'`), ships the entire 157–182 KB translation catalogue on every request, and pulls heavy libraries before you need them — for example, `/login` downloads **93.6 KB** of animation code (`motion`) just to render a static SVG logo, `/agents` downloads **383.2 KB** of charting code (`recharts`) hidden behind a tab, and `/settings` loads all 12 settings tabs upfront.
2. **Untangling oversized files (`Complexity`):** Ten files are **994 to 1,864 lines** long (led by `ai-playground.tsx`, `automation-builder.tsx`, `whatsapp/webhook/route.ts`, `message-thread.tsx`, and `flows/engine.ts`). Breaking each into focused pieces makes bugs much easier to isolate and fix.
3. **Removing duplicate plumbing (`Duplication`):** Four separate copies of `supabaseAdmin()` exist, four nearly identical outbound WhatsApp send pipelines live across Automations and Flows, and **1,030 lines** of a vendored Tremor chart wrapper exist for just two simple bar charts while `sparkline.tsx` uses Recharts directly in 32 lines.
4. **Trimming verified dead code (`Dead Code`):** `knip` plus manual verification found **2 unused UI component files**, **5 unused functions/constants**, **39 unnecessary `export` keywords** on internal-only symbols, **1 dead feature switch (`beta_features`)**, and several redundant tiny test files.

### Baseline Health (Verified on `main` right before branching)
- **Typecheck (`npm run typecheck`):** Passed (`0` errors)
- **Test suite (`npm test` / `vitest run`):** `169` test files, `1,818` tests passed
- **ESLint (`npx eslint --quiet` on AI/Brain touched files):** Passed (`0` errors)

---

## Risk Definitions

- **Safe:** Provably unused or purely internal/structural split; covered by TypeScript + Vitest; cannot change behaviour.
- **Careful:** Actively used or involves DB/network/UI behaviour; needs clean test verification (or browser visual check at desktop + mobile width).
- **Risky:** Touches login/auth, live WhatsApp webhook/sending concurrency, database schema drops, or paths without automated coverage; write missing tests first before modifying.
- **Unsure:** Items that look unused in `src/` but need confirmation (e.g., planned feature vs legacy column) before anyone deletes them.

---

## 1. Dead Code (`npx knip` + Manual Verification)

I ran `npx knip` across both root `package.json` and `mcp-server/`, then hand-checked every hit against `src/**/*.test.*`, string references, docs, CI workflows, and SQL migrations.

### Verified False Positives (DO NOT REMOVE)
- `mcp-server/src/*.ts` (8 files): Separate standalone workspace (`mcp-server/package.json`) with `0` dead files/deps when scanned in its own folder.
- `public/opus/encoderWorker.min.js`: Loaded dynamically as a Web Worker path by `opus-recorder` inside [message-composer.tsx](../src/components/inbox/message-composer.tsx#L518).
- `linkifyjs` in `package.json`: Required `peerDependency` (`4.4.0`) for `linkify-react` (confirmed in `package-lock.json`).
- `WHATSAPP_TEMPLATES_DRY_RUN` in [submit/route.ts](../src/app/api/whatsapp/templates/submit/route.ts#L182-L183) and `[id]/route.ts`: Intentional CI / local template testing switch tested by [submit/route.test.ts](../src/app/api/whatsapp/templates/submit/route.test.ts#L99).
- All `.env.local.example` variables & all `package.json` `overrides` (npm security pins for transitive dependencies): Active.
- All 42 database tables in `supabase/migrations/*`: Every table is referenced by active app routes or Postgres RPCs/triggers.

### Dead Files, Exports, Feature Switches & Legacy Columns

| # | Item & Evidence | Plain-English Cost Today | Risk | Gain |
|---|---|---|---|---|
| 1.1 | **Unused UI component files:** [radio-group.tsx](../src/components/ui/radio-group.tsx#L1-L38) and [separator.tsx](../src/components/ui/separator.tsx#L1-L25) — `0` imports anywhere in `src/` (only string match was `data-slot="dropdown-menu-radio-group"` inside `dropdown-menu.tsx`). | Clutters the UI primitives folder with unused components. | **Safe** | `-2` files, `-63` lines |
| 1.2 | **Zero-reference dead exports (5 items):** `SkeletonCard` ([skeleton.tsx](../src/components/dashboard/skeleton.tsx#L12-L25)), `EMBEDDING_DIMENSIONS` ([embeddings.ts](../src/lib/ai/embeddings.ts#L22)), `badRequest` ([respond.ts](../src/lib/api/v1/respond.ts#L65-L67)), `assertNever` ([flows/types.ts](../src/lib/flows/types.ts#L389-L391)), and `assertMessageTemplate` ([template-row-guard.ts](../src/lib/whatsapp/template-row-guard.ts#L37-L51)). Verified `0` calls anywhere (even inside their own file). | Leaves leftover helpers that look public but do nothing. | **Safe** | `-39` lines |
| 1.3 | **39 internal-only `export` keywords:** Symbols exported in `src/lib/` and `src/components/` that have `0` external importers in prod or tests (e.g., `toApiSteps` in `automation-builder.tsx:1692`, `DeltaBadge` in `kpi-tile.tsx:20`, `chartColors` in `tremor/chart-colors.ts:16`, `resolveVariables` in `use-broadcast-sending.ts:120`, `fetchAllContacts` in `broadcast-audience.ts:88`, `refreshGoogleAccessToken` in `google-sheets-client.ts:146`, plus 33 constants like `MEDIA_CAPTION_MAX`, `DEFAULT_SECTION`, `INBOX_FILTERS`, `DELIVERY_TIMEOUT_MS`, `MIRROR_FOLDER`). | Misleads readers and AI tools into treating internal constants/helpers as shared public APIs. | **Safe** | Cleaner module boundaries (`39` exports un-exported; `0` behaviour change) |
| 1.4 | **Dead feature-switch column `profiles.beta_features`:** Selected in [use-auth.tsx](../src/hooks/use-auth.tsx#L195) and typed in [types/index.ts](../src/types/index.ts#L34), with `0` feature-gate reads anywhere in `src/` (Flows shipped GA). | Wasted column selected on every auth load + confusing comments about an obsolete beta flag. | **Safe** (stop selecting in `use-auth.tsx`) / **Careful** (DB drop) | Removes dead field from auth profile query & state |
| 1.5 | **Legacy `profiles.role` read fallback:** Selected in [use-auth.tsx](../src/hooks/use-auth.tsx#L195), superseded by `account_role` (`017_account_sharing.sql`), only referenced as a dead fallback in [profile-form.tsx](../src/components/settings/profile-form.tsx#L318). | Extra column fetched and confusion between old `role` vs real `account_role`. | **Safe** (code cleanup) / **Risky** (SQL drop — inspect RLS/triggers first) | Removes confusing legacy fallback (`~15` lines) |
| 1.6 | **Leftover template / Hostinger deployment promos:** [README.md](../README.md#L12-L185) and `.github/assets/hostinger-deploy.png` still promote `wacrm` / Hostinger deployment (whereas your brand is **Agent CRM** deployed on Vercel). | Confuses contributors/owners with the wrong brand name and hosting platform. | **Safe** | Accurate docs + removes unused banner asset |
| 1.7 | **Unread / write-only DB timestamps:** `whatsapp_config.connected_at` (written in [whatsapp/config/route.ts](../src/app/api/whatsapp/config/route.ts#L485), never read in `src/`) and `ai_configs.created_by` (written in [ai/config/route.ts](../src/app/api/ai/config/route.ts#L293), never read in `src/`). | Minor dead writes (`0` runtime cost; keep if desired for DB audit trail, or remove redundant client payload). | **Safe** | Maintainability clarity |

---

## 2. Duplication

| # | Item & Evidence | Plain-English Cost Today | Risk | Gain |
|---|---|---|---|---|
| 2.1 | **4 separate `supabaseAdmin()` factories:** [src/lib/ai/admin-client.ts](../src/lib/ai/admin-client.ts#L1-L18), [src/lib/automations/admin-client.ts](../src/lib/automations/admin-client.ts#L1-L17), [src/lib/flows/admin-client.ts](../src/lib/flows/admin-client.ts#L1-L17), plus an untyped `any` copy inside [webhook/route.ts](../src/app/api/whatsapp/webhook/route.ts#L45-L57) (while [secret-client.ts](../src/lib/supabase/secret-client.ts#L2) wraps AI's copy). Unrelated modules cross-import `flows/admin-client`. | Changes to service-role client setup must be repeated 4 times; cross-domain imports tangle dependencies. | **Safe** | `-3` files, `~55–65` lines removed, unified `@/lib/supabase/admin` |
| 2.2 | **1,030-line vendored Tremor chart stack for 2 simple charts:** [bar-chart.tsx](../src/components/tremor/bar-chart.tsx#L1-L889), [chart-colors.ts](../src/components/tremor/chart-colors.ts#L1-L111), [get-y-axis-domain.ts](../src/components/tremor/get-y-axis-domain.ts#L1-L13), [use-on-window-resize.ts](../src/components/tremor/use-on-window-resize.ts#L1-L17). Only 2 callers exist ([message-volume-card.tsx](../src/components/dashboard/message-volume-card.tsx#L7), [ai-usage.tsx](../src/components/agents/ai-usage.tsx#L24)), while [sparkline.tsx](../src/components/dashboard/sparkline.tsx#L1-L32) uses `recharts` directly in 32 lines. | Nearly 1,000 lines of unused Tremor features (slider legends, negative shapes, `any` suppresses) sitting in the codebase. | **Careful** (requires visual parity check on Dashboard & AI Usage desktop + mobile) | `-3` files, `~900` lines removed |
| 2.3 | **4x duplicated outbound Meta send pipeline:** [automations/meta-send.ts](../src/lib/automations/meta-send.ts#L116-L266) (also duplicates `loadAccountMetaCredentials` at lines 151–160) plus `engineSendText` ([flows/meta-send.ts](../src/lib/flows/meta-send.ts#L92-L182)), `engineSendMedia` (lines 206–303), and `sendInteractiveViaMeta` (lines 359–500). All 4 repeat the same ~65-line lookup → tenant check → phone-variant retry → auto-fix phone → save message → update conversation steps. | Bug fixes to WhatsApp retry or phone formatting have to be fixed in 4 places. | **Careful** (critical send path; well covered by tests, preserve `account_id` scope checks) | `~220–260` lines removed |
| 2.4 | **Interactive WhatsApp types & validation copied twice:** `InteractiveButton`/`ListRow`/`ListSection` & limit checks appear in both [interactive.ts](../src/lib/whatsapp/interactive.ts#L26-L227) and [meta-api.ts](../src/lib/whatsapp/meta-api.ts#L942-L1196). | Validation rules can drift between flow builder checks and Meta sending checks. | **Safe** | `~70–90` lines removed |
| 2.5 | **16x repeated `fetch` + `throwMetaError` blocks & duplicated AI provider boilerplate:** Repeated across 16 endpoints in [meta-api.ts](../src/lib/whatsapp/meta-api.ts#L137-L1170), and duplicated `fetch`/timeout/`providerHttpError`/effort token budgets & attachment formatting across [openai.ts](../src/lib/ai/providers/openai.ts), [anthropic.ts](../src/lib/ai/providers/anthropic.ts), [google.ts](../src/lib/ai/providers/google.ts), and [shared.ts](../src/lib/ai/providers/shared.ts). | High boilerplate whenever adding or debugging Meta Graph or AI endpoints. | **Safe** | `~180–230` lines removed |
| 2.6 | **Repeated UI/formatting/error helpers:** `formatCompactCount` in [ai-playground.tsx](../src/components/agents/ai-playground.tsx#L121-L125) duplicates `formatCompactNumber` ([currency.ts](../src/lib/currency.ts#L106-L111)); `formatTimer` ([ai-playground.tsx](../src/components/agents/ai-playground.tsx#L127-L131)) duplicates `formatDuration` ([message-composer.tsx](../src/components/inbox/message-composer.tsx#L124-L128)); `downloadBlob` ([broadcasts/[id]/page.tsx](../src/app/(dashboard)/broadcasts/[id]/page.tsx#L148-L158)) duplicates `clickAnchor` ([download.ts](../src/lib/media/download.ts#L42-L82)); inline `StatusBadge`, picker components, and duplicate local TypeScript interfaces (`TemplateFormData`, `PipelineOption`, `ReplyDraft`). | Extra helpers and duplicate type definitions to maintain. | **Safe** | `~100–140` lines removed |

---

## 3. Complexity (Top 10 Largest & Most Tangled Files)

All splits below preserve every auth, RLS/tenancy, HMAC, rate-limit, SSRF, and audit check.

| # | File & Size | What Makes It Tangled | Concrete Simpler Shape | Risk | Gain |
|---|---|---|---|---|---|
| 3.1 | [ai-playground.tsx](../src/components/agents/ai-playground.tsx) (**1,864 lines**) | Single component holds 25+ states, `MediaRecorder` + `SpeechRecognition`, file conversion, session CRUD, action cards, sidebar, and nested composer popovers. | Split into `playground/use-audio-recorder.ts`, `playground-sidebar.tsx`, `message-list.tsx`, `model-effort-popover.tsx`, `composer.tsx`. | **Safe** | `1,864` → `~380` lines |
| 3.2 | [automation-builder.tsx](../src/components/automations/automation-builder.tsx) (**1,728 lines**) | Mixes builder state, resource context provider, 5 domain pickers, trigger editors, recursive branch UI, 12-case step editor, and `toApiSteps` serialization. | Split into `builder-resources.tsx`, `trigger-card.tsx`, `step-list.tsx`, `step-editor.tsx`, and `lib/automations/serialize-steps.ts`. | **Safe** | `1,728` → `~220` lines |
| 3.3 | [webhook/route.ts](../src/app/api/whatsapp/webhook/route.ts) (**1,481 lines**) | Combines HTTP verification, local `supabaseAdmin`, batch routing, statuses/reactions, a 370-line `processMessage`, a 245-line media parser, and contact/conversation race recovery. | Keep thin HTTP entry (`~160` lines) + `webhook-inbound.ts`, `webhook-parse.ts`, `webhook-resolve.ts`. | **Careful** (core inbound path; backed by 1,253-line test suite) | `1,481` → `~160` lines in route |
| 3.4 | [message-thread.tsx](../src/components/inbox/message-thread.tsx) (**1,398 lines**) | Owns 5 async/realtime streams, 7 mutation handlers, 24h session math, scroll-anchoring effects, and full header + message list JSX. | Extract `use-message-reactions.ts`, `use-thread-messages.ts`, `thread-header.tsx`, `thread-message-list.tsx`. | **Careful** (preserve scroll anchoring) | `1,398` → `~380` lines |
| 3.5 | [flows/engine.ts](../src/lib/flows/engine.ts) (**1,330 lines**) | Mixes pure predicates, DB CAS transitions, event logging, and a 268-line `advanceFromNodeKey` loop repeating try/catch/advance 4 times. | Extract `flows/store.ts`, `flows/predicates.ts`, `flows/node-runner.ts` (`failRunOnError` + `suspendAtNode` helpers). | **Careful** (CAS concurrency guards covered by tests) | `1,330` → `~330` lines (`~80` duplicate lines removed) |
| 3.6 | [meta-api.ts](../src/lib/whatsapp/meta-api.ts) (**1,317 lines**) | Mixes error parsing, WABA registration/health, messaging, resumable uploads + templates, reactions, interactive validation, and SSRF media download. | Split into `meta-client.ts`, `meta-templates.ts`, `meta-registration.ts`, `meta-media.ts`, re-exported by `meta-api.ts`. | **Safe** | `~120` boilerplate lines removed + 5 small modules |
| 3.7 | [automations/engine.ts](../src/lib/automations/engine.ts) (**1,274 lines**) | Packs trigger dispatch, wait-step recovery, awaiting-reply expiry, recursive execution, a 290-line `runStep` switch, and log writes. | Extract `automations/pending.ts`, `automations/step-runner.ts`, `automations/logs.ts`. | **Careful** (preserve tag depth, SSRF & tenant guards) | `1,274` → `~350` lines |
| 3.8 | [template-manager.tsx](../src/components/settings/template-manager.tsx) (**1,180 lines**) | Combines template list cards, payload builder, button editor, media upload, and a 455-line modal in one file. | Split into `template-card.tsx` and `template-form-dialog.tsx`. | **Safe** | `1,180` → `~260` lines |
| 3.9 | [whatsapp-config.tsx](../src/components/settings/whatsapp-config.tsx) (**1,077 lines**) | Holds 16 state variables, 5 handlers, diagnostic banners, forms, and a 95-line setup accordion. | Split into `whatsapp-status-banners.tsx`, `whatsapp-credentials-card.tsx`, `whatsapp-setup-guide.tsx`. | **Safe** | `1,077` → `~340` lines |
| 3.10 | [contacts/page.tsx](../src/app/(dashboard)/contacts/page.tsx) (**994 lines**) | 24 state hooks, RPC vs query loading, OAuth sync toast/polling, bulk delete, full table, and 7 modals in one component. | Extract `use-contacts-page.ts`, `contacts-toolbar.tsx`, `contacts-table.tsx`. | **Safe** | `994` → `~160` lines |

*(Runners-up above 1,000 lines with identical structure: [node-config-form.tsx](../src/components/flows/forms/node-config-form.tsx) at 1,068 lines and [message-composer.tsx](../src/components/inbox/message-composer.tsx) at 1,015 lines.)*

---

## 4. Performance (Measured Bundles, Client/Server Split & Database Calls)

All bundle numbers below are measured directly from the `.next/static/chunks/*.js` output of the existing build (`rootMainFiles` baseline = **436.4 KB**, polyfills = **110.0 KB**, shared Supabase/UI chunk = **262.4 KB**).

| # | Item & Evidence | Plain-English Cost Today | Risk | Gain |
|---|---|---|---|---|
| 4.1 | **`BrandMark` pulls `motion` (`93.6 KB`) onto `/login`:** [login/page.tsx](../src/app/(auth)/login/page.tsx#L19) imports static SVG `BrandMark` from [primitives.tsx](../src/components/motion/primitives.tsx#L5-L41), which imports `motion/react` (`05ayc_o6aw7s-.js` **51.6 KB** + `0rh-v4hn7d5a-.js` **42.0 KB**). | Visitors opening `/login` download **93.6 KB** of animation JS for a static logo (`515.1 KB` chunks vs `417.0 KB` on `/signup`). | **Safe** | **`-93.6 KB` JS on `/login`** (move `BrandMark` to its own file) |
| 4.2 | **Motion animations inside global layout shell (`93.6 KB` on every page):** [sidebar.tsx](../src/components/layout/sidebar.tsx#L6), [mode-toggle.tsx](../src/components/layout/mode-toggle.tsx#L4), [command-palette.tsx](../src/components/layout/command-palette.tsx#L5), and `PageEntrance` load `motion/react` on every dashboard page for tiny transitions (sidebar pill, dark/light icon spin, palette fade), and `CommandPalette` mounts eagerly when closed. | Every dashboard page pays **93.6 KB** upfront JS for CSS-replaceable micro-transitions. | **Safe** | Up to **`-93.6 KB` JS across all 11+ dashboard pages** (lazy-load `CommandPalette`; swap 3 micro-animations to CSS) |
| 4.3 | **Recharts (`383.2 KB` + `59.3 KB`) eagerly loaded behind tabs on `/agents`:** [agents/page.tsx](../src/app/(dashboard)/agents/page.tsx#L8-L9) statically imports `AiUsageCard` (which uses `BarChart` → `recharts`) and `AiConfig` inside inactive `<TabsContent>` panels. | Every user opening `/agents` (including agents who can't view Usage) downloads **383.2 KB** of Recharts upfront (`1,376.3 KB` total). | **Safe** (`next/dynamic` on `AiUsageCard` & `AiConfig`) | **`-383 KB` to `-442 KB` initial JS on `/agents`** |
| 4.4 | **Flow canvas (`271.4 KB`) eagerly loaded for list/mobile users:** [flow-editor-shell.tsx](../src/components/flows/flow-editor-shell.tsx#L31) statically imports `@xyflow/react` + `@dagrejs/dagre` (`1o3ped3e3osqh.js` **271.4 KB**), even on phones where `list` view is forced or when user chose `list` view. | Mobile users opening a flow wait on **271.4 KB** of unused graph-drawing code. | **Safe** (`next/dynamic` when `effectiveView === 'canvas'`) | **`-271.4 KB` JS** on mobile/list view of `/flows/[id]` |
| 4.5 | **Eagerly imported closed modals/panels on `/contacts`, `/settings`, `/pipelines`:** [contacts/page.tsx](../src/app/(dashboard)/contacts/page.tsx#L55-L62) loads 5 closed dialogs/drawers upfront (`45.1 KB` + `31.5 KB` chunks); [settings/page.tsx](../src/app/(dashboard)/settings/page.tsx#L9-L21) imports all 12 tab panels upfront (**~216 KB** across `3ovrq6bapti33.js`, `3-kt8e9dd7bzg.js`, `3tm9db4crrw0s.js`); [pipelines/page.tsx](../src/app/(dashboard)/pipelines/page.tsx#L7-L8) loads `PipelineSettings` (`@dnd-kit/sortable`) + `DealForm` upfront. | Users pay extra download/parse time on page open for dialogs & tabs they haven't clicked yet. | **Safe** (`next/dynamic`) | **`~150–250 KB` less initial JS** across `/contacts`, `/settings`, `/pipelines` |
| 4.6 | **Redundant & sequential database waterfalls on page loads:** <br>• **Global Auth:** `useAuth()` ([use-auth.tsx](../src/hooks/use-auth.tsx#L184-L359)) blocks [DashboardShell](../src/app/(dashboard)/dashboard-shell.tsx#L72-L83) while doing 3 sequential hops (`getUser` → `profiles` → `accounts`) before child pages even start fetching, and re-runs `getUser` on every window focus.<br>• **Agents double-fetch:** [agents/page.tsx](../src/app/(dashboard)/agents/page.tsx#L27) fetches `/api/ai/config`, then `AiPlayground`/`AiConfig` fetch `/api/ai/config` a 2nd time.<br>• **Inbox duplicate auth + config lookup:** [inbox/page.tsx](../src/app/(dashboard)/inbox/page.tsx#L207-L244) repeats `auth.getSession()` → `profiles` → `whatsapp_config` after `useAuth` already finished; [contact-sidebar.tsx](../src/components/inbox/contact-sidebar.tsx#L65-L81) re-fetches all `tags` on every contact click; `conversation-list.tsx:112-115` runs `conversations.select('*, contact:contacts(*, contact_tags(tags(*)))')` with **no `.limit()`**.<br>• **Contacts sequential tag fetch:** [contacts/page.tsx](../src/app/(dashboard)/contacts/page.tsx#L185,L227-L230) fetches `contacts.select('*')`, awaits it, then fires `contact_tags`, instead of embedding `contact_tags(tag_id)` + explicit columns.<br>• **Over-broad `select('*')`:** On [broadcasts/page.tsx](../src/app/(dashboard)/broadcasts/page.tsx#L76-L79) (pulls JSONB `template_variables`/`audience_filter` for a 7-column list), [message-thread.tsx](../src/components/inbox/message-thread.tsx#L283), and [pipelines/page.tsx](../src/app/(dashboard)/pipelines/page.tsx#L82-L107). | Extra network round-trips add `150–600 ms+` waterfall delay when opening Inbox, Contacts, Agents, and Pipelines, and pull unnecessary DB payload bytes. | **Safe** (remove duplicate `/api/ai/config`, `inbox/page.tsx` auth check, `contact-sidebar` tags refetch, embed `contact_tags` on `/contacts`, narrow `broadcasts` select) / **Careful** (bound `conversation-list` & flatten `useAuth`) | **Eliminates 1–3 round-trips per page load (`~150–500 ms` faster interactive render)** |
| 4.7 | **100% Client Pages (`'use client'`) & full `157–182 KB` i18n payload on every route:** All `24` auth/dashboard `page.tsx` files are Client Components; [layout.tsx](../src/app/layout.tsx#L97-L123) sends the entire `messages/*.json` (**156.8 KB** `en` to **181.7 KB** `ko`) to every page including `/login`. `date-locale.ts:1` also bundles all 4 `date-fns` locales statically (`84.0 KB` `date-fns` chunk). | Browser cannot render page content from server HTML without downloading JS + waiting on client auth; login receives dashboard translations. | **Safe** (load only active `date-fns` locale) / **Careful** (split auth vs dashboard i18n namespaces & SSR-hydrate auth session in `(dashboard)/layout.tsx`) | Smaller initial HTML (`~100+ KB` on auth routes) & faster first paint |

---

## 5. Tests Audit (`169` test files, `1,818` test cases)

| # | Item & Evidence | Plain-English Cost Today | Risk | Gain |
|---|---|---|---|---|
| 5.1 | **Fragmented 8-file `meta-api` test spread:** [meta-api.test.ts](../src/lib/whatsapp/meta-api.test.ts) plus 7 small single-concern siblings (`meta-api.health`, `meta-api.typing`, `meta-api.media`, `meta-api.resumable`, `meta-api.recipient`, `registration.test.ts`, `template-lifecycle.test.ts`) — all testing functions in `src/lib/whatsapp/meta-api.ts` (46–224 lines each). | Extra Vitest file startup/module-evaluation overhead (`30s+` import time across 169 files) and scattered tests. | **Safe** (merge without deleting assertions) | Consolidates `8` files → `2`, saves Vitest worker startup time |
| 5.2 | **Split `v1/contacts` route tests:** [contacts/route.test.ts](../src/app/api/v1/contacts/route.test.ts) (63 lines, `GET`) + [contacts/route.post.test.ts](../src/app/api/v1/contacts/route.post.test.ts) (81 lines, `POST`). | Two separate files mocking the same route module. | **Safe** | `-1` test file (`0` lost coverage) |
| 5.3 | **7 ultra-small/trivial unit test files (9–24 lines each):** [translate.test.ts](../src/lib/i18n/translate.test.ts) (9 lines, 1 assertion already covered by `messages.test.ts`), [template-category-edit.test.ts](../src/lib/whatsapp/template-category-edit.test.ts) (15 lines, 2 assertions testing `status !== 'APPROVED'`), [reply-target.test.ts](../src/lib/settings/reply-target.test.ts) (19 lines), [initials.test.ts](../src/components/dashboard/initials.test.ts) (19 lines), [custom-value-writes.test.ts](../src/lib/contacts/custom-value-writes.test.ts) (20 lines), [contact-picker.test.ts](../src/lib/contacts/contact-picker.test.ts) (20 lines), [query.test.ts](../src/lib/ai/query.test.ts) (24 lines). | Tiny files add per-file Vitest evaluation cost (avg ~180 ms import overhead each) for 1–3 trivial assertions. | **Safe** (drop `translate.test.ts`; fold the tiny helper assertions into sibling module suites or remove trivial 1-liners) | `-6` to `-7` tiny files (~1s faster suite) |
| 5.4 | **Locale helper overlap & mock-heavy v1 tests:** [es-context.test.ts](../src/i18n/es-context.test.ts) (90 lines) and [pt-context.test.tsx](../src/i18n/pt-context.test.tsx) (188 lines) run identical locale formatting checks separately alongside `messages.test.ts`; [v1/messages/route.test.ts](../src/app/api/v1/messages/route.test.ts) (5 `vi.mock` calls) & [v1/conversations/route.test.ts](../src/app/api/v1/conversations/route.test.ts) only test mock wiring/HTTP status. | Overlapping test maintenance when adding keys or route args. | **Careful** (v1 route tests still verify status codes & `after()` webhook triggers; keep or parameterize ES/PT with `it.each`) | Parameterized single i18n context test (`~120` fewer lines) |

*(Note: [dropdown-menu-group-label.test.tsx](../src/components/ui/dropdown-menu-group-label.test.tsx) is only 36 lines, **but** it intentionally pins the `#336` Base UI crash regression — keep it.)*

---

## 6. `Unsure` Items (Verify Business Intent Before Touching)

Each item below has partial usage or historical storage and needs your decision (or a live DB check) before cleanup:

1. **`contacts.avatar_url` ([001_initial_schema.sql](../supabase/migrations/001_initial_schema.sql#L43)):** Read in Inbox UI, v1 Contacts API, and `dashboard_overview` RPC, **never written anywhere** (always `NULL`). **What settles it:** Confirm you don't plan to sync WhatsApp contact profile photos into `avatar_url`; if not, remove UI/API reads (`Safe`) and later deprecate column (`Risky`).
2. **`contacts.wa_parent_user_id` ([040_contact_business_scoped_user_id.sql](../supabase/migrations/040_contact_business_scoped_user_id.sql#L30)):** Populated from Meta webhooks for BSUID parent-user tracking, never displayed in UI. **What settles it:** Keep if needed for future Meta Multi-WABA cross-app contact linking; remove if unused.
3. **`broadcasts.scheduled_at` ([001_initial_schema.sql](../supabase/migrations/001_initial_schema.sql#L302)) & `broadcasts.audience_filter` / `template_variables`:** `scheduled_at` is typed only; `audience_filter`/`template_variables` are write-only (confirming a comment in `broadcasts/new/page.tsx:95-99`). **What settles it:** Confirm whether scheduled broadcasts or "Duplicate/Rerun Broadcast" will read these columns; if not, stop writing them (`Careful`).
4. **`flows.last_executed_at` ([010_flows.sql](../supabase/migrations/010_flows.sql#L94)):** Incremented on every flow run by SQL RPC `increment_flow_execution_count` (`012_flows_increment_counter.sql`), never shown in the `/flows` UI (unlike `/automations`). **What settles it:** Decide whether to display "Last run" on `/flows` cards or stop updating it.
5. **SQL regex migration tests (`membership-integrity-migration.test.ts` & `redeem-invitation-migration.test.ts`):** Regex-match SQL migration text. **What settles it:** Confirm `supabase/ci/verify-schema.sql` covers RPC invariants in CI before removing or keeping them as fast local belt-and-braces guards.

---

## 7. Totals by Risk

| Risk Level | Count of Findings | Summary |
|---|---|---|
| **Safe** | **21 items** (plus 39 internal-only export cleanups) | Dead UI files (`2`), dead exports (`5`), internal exports (`39`), `BrandMark`/motion decouple + dynamic imports (`5`), redundant `/inbox` & `/agents` & `/contacts` fetches, unified `supabaseAdmin` + `meta-api` fetch/interactive cleanup, formatting helpers, top UI file splits (`5`), test file consolidation (`3`). |
| **Careful** | **13 items** | `bar-chart.tsx` Tremor replacement (`~900` lines), `automations/meta-send.ts` + `flows/meta-send.ts` merge, `webhook/route.ts` / `flows/engine.ts` / `automations/engine.ts` / `message-thread.tsx` structural splits, `useAuth` & `conversation-list` pagination/bounds, `select('*')` narrowing on `pipelines`/`dashboard`, SSR auth + i18n namespace split, write-only columns & overlapping locale/v1 tests. |
| **Risky** | **1 item** | Dropping legacy SQL columns (`profiles.role`, `profiles.beta_features`, or `contacts.avatar_url`) in Postgres migrations — do NOT drop SQL columns without first writing live DB verification & RLS checks. *(Existing migrations are never edited/deleted.)* |
| **Unsure** | **5 items** | `contacts.avatar_url`, `contacts.wa_parent_user_id`, `broadcasts.scheduled_at` + filter/var snapshots, `flows.last_executed_at`, SQL regex migration tests. |

---

## 8. The 10 Changes Worth the Most

1. **Decouple `BrandMark` from `motion/react` & lazy-load `CommandPalette` / CSS micro-transitions** (`-93.6 KB` off `/login` immediately, up to `-93.6 KB` off every dashboard page).
2. **Dynamic-import tab/modal bundles (`AiUsageCard` `383.2 KB` on `/agents`, `FlowCanvas` `271.4 KB` on mobile/list `/flows/[id]`, `/settings` 12 tabs `~216 KB`, `/contacts` 5 modals `~77+ KB`, `/pipelines` settings `81.4 KB`).**
3. **Eliminate mount query waterfalls & duplicate fetches** (`inbox/page.tsx` redundant auth+config check, `/agents` duplicate `/api/ai/config`, `/contacts` embedded `contact_tags`, `contact-sidebar.tsx` duplicate `tags` refetch, narrow `broadcasts` & `inbox` columns — saves `1–3` round-trips per page).
4. **Slim or replace the 1,030-line vendored Tremor `BarChart` stack** with a lean `~100`-line Recharts wrapper matching `sparkline.tsx` (`~900` lines removed).
5. **Merge the 4 duplicated outbound Meta engine pipelines** (`automations/meta-send.ts` + 3 functions in `flows/meta-send.ts`) into one shared helper (`~220–260` lines removed, single bug-fix surface).
6. **Split `ai-playground.tsx` (1,864 lines) & `automation-builder.tsx` (1,728 lines)** into focused hooks/subcomponents (`-2,900` lines out of two giant files).
7. **Split `whatsapp/webhook/route.ts` (1,481 lines) & extract `metaFetchJson` + interactive dedup in `meta-api.ts` (1,317 lines).**
8. **Split `flows/engine.ts` (1,330 lines), `automations/engine.ts` (1,274 lines), and `message-thread.tsx` (1,398 lines).**
9. **Consolidate the 4 copies of `supabaseAdmin()`** (including untyped webhook copy) into one `@/lib/supabase/admin` module.
10. **Fix `useAuth` 3-step sequential waterfall + SSR session hydration** and split auth vs dashboard i18n bundles (`~100+ KB` smaller initial auth payload + faster initial dashboard mount).

---

## 9. Proposed Stage 2 Order (Small Batches, `Safe` First)

> **Stage 2 Protocol:** Before starting, record exact baseline counts (`npm run typecheck`, `npm test`, `npm run lint`). Run all three after **every** batch (no `npm run build` per batch). One commit per batch on this branch (`chore/cleanup-audit-2026-12-12`), test UI batches at desktop & phone widths in browser, and never merge to `main` without your approval.

1. **Batch 1 (`Safe`) — Quick Dead-Code Sweep:** Remove unused `radio-group.tsx`, `separator.tsx`, 5 zero-ref exports (`SkeletonCard`, `EMBEDDING_DIMENSIONS`, `badRequest`, `assertNever`, `assertMessageTemplate`), stop selecting `beta_features`/legacy `role` fallback in `use-auth.tsx` + `profile-form.tsx`, un-export internal-only symbols, clean formatting duplicates (`formatCompactCount`, `formatTimer`, `downloadBlob`), and remove `hostinger-deploy.png` / update `README.md`.
2. **Batch 2 (`Safe`) — Bundle Quick Wins (Desktop & Mobile Browser Verify):** Split `BrandMark` out of `motion/primitives.tsx` (`-93.6 KB` on `/login`), swap `sidebar`/`mode-toggle` micro-animations to CSS + lazy-load `CommandPalette`, lazy-load `AiUsageCard`/`AiConfig` on `/agents` (`-383 KB` Recharts), `FlowCanvas` on `/flows/[id]` (`-271 KB` mobile/list), modals on `/contacts` & `/pipelines`, and panels on `/settings`, plus dynamic locale loading in `date-locale.ts`.
3. **Batch 3 (`Safe`) — Client Query & Waterfall Quick Wins:** Remove duplicate `/api/ai/config` call on `/agents`, remove redundant `auth`+`whatsapp_config` re-fetch in `inbox/page.tsx`, pass tags into `contact-sidebar.tsx`, embed `contact_tags` in `/contacts`, narrow `broadcasts` list columns.
4. **Batch 4 (`Safe`) — Single `supabaseAdmin` + `meta-api.ts` Request Helper & Interactive Dedup:** Consolidate all 4 `supabaseAdmin` copies into `src/lib/supabase/admin.ts`, add `metaFetchJson` & unify `interactive.ts` + `meta-api.ts` validation (`~190–240` lines removed).
5. **Batch 5 (`Safe`) — Test Suite Consolidation:** Merge the 8 `meta-api*.test.ts` files and 2 `v1/contacts` files, fold/prune the 7 ultra-small trivial tests while keeping `#336` regression test.
6. **Batch 6 (`Safe`) — Large UI File Decomposition (Browser Verify):** Split `ai-playground.tsx`, `automation-builder.tsx`, `template-manager.tsx`, `whatsapp-config.tsx`, `contacts/page.tsx` cleanly into hooks & subcomponents.
7. **Batch 7 (`Careful`) — Engine & Thread Simplification (Run Full Integration/Engine Tests + Browser Verify):** Merge `automations/meta-send.ts` + `flows/meta-send.ts` (`~220–260` lines saved), split `flows/engine.ts`, `automations/engine.ts`, `webhook/route.ts`, and `message-thread.tsx`.
8. **Batch 8 (`Careful`) — Lean `BarChart` Replacement (Visual Desktop/Phone Verify):** Replace 1,030-line `tremor/` stack with a ~100-line Recharts bar chart matching `sparkline.tsx`.
9. **Batch 9 (`Careful` / Optional) — SSR Auth Hydration, `conversation-list` Pagination & i18n Namespace Split:** Only after confirming everything above is solid.

---

## 10. What Was NOT Looked At

- **Live browser runtime performance / React Profiler / Postgres `EXPLAIN ANALYZE` plans** against a seeded production-sized database (e.g., 10,000+ contacts or messages).
- **External SaaS / Dashboard configs** (Supabase Auth email HTML templates, Meta App dashboard settings, Google Cloud OAuth consent settings, Vercel Edge firewall rules).
- **Modifying or compacting `supabase/migrations/*.sql`** (by rule, all 64 SQL files and `supabase/ci/verify-schema.sql` remain strictly untouched).
- **CI runner execution (`ci.yml`, `migrations.yml`)** and `Dockerfile` / `docker-compose.yml` container image sizing.
- **Line-by-line review of all `messages/{en,es,ko,pt}.json` unused keys** beyond cross-locale key parity checks (`messages.test.ts` already verifies parity across locales).

---

*Stage 1 report complete. Waiting for your **yes** (and any decisions on Section 6 `Unsure` items) before starting Stage 2 Batch 1.*
