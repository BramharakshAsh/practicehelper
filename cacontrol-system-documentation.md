# CAControl (Firm Flow) — System & Product Documentation

> **Last Updated**: 2026-12-28
> **Repository**: `BramharakshAsh/practicehelper` (local working branch: `improvements`)
> **Production App URLs**: `cacontrol.online` · `app.cacontrol.online` · `api.cacontrol.online` · `firmflow-nu.vercel.app`

---

## 1. Product Overview

**CAControl** (internally referenced as `firm-flow` / `practicehelper`) is a multi-tenant **task, compliance, staff, client, audit, and billing management platform** built for Chartered Accountants (CAs) and finance practices in India.

### User Roles & Access Model
| Role | Primary Capabilities |
| :--- | :--- |
| **`partner`** | Full firm visibility & administration: clients, staff, tasks, audits, recurring rules, AutoTask, imports, settings, billing, automation logs, login-unlock/unreported resets. |
| **`manager`** | Team & client oversight: assigned staff and clients, task creation/review, recurring rules, AutoTask, imports, settings, recurring automation logs. |
| **`staff` / `paid_staff` / `articles`** | Execution view: assigned tasks, daily closures, time tracking, comments, documents, calendar, audits. |
| **Platform Superadmin** | Cross-firm subscription tier & custom limit management via `/superadmin` (requires `SUPERADMIN_PASSWORD`). |

---

## 2. Architecture & Tech Stack

### High-Level Topology

```mermaid
flowchart TB
    Browser["Browser (Marketing + SPA)"] --> Vercel["Vercel (firmflow, Hobby plan)"]
    Vercel --> MW["middleware.ts<br/>app.* / *firmflow* → /app/*"]
    MW --> Marketing["Next.js App Router Pages<br/>(/, /pricing, /blog, /guides, /tools, /templates, /compare, /calendar, /superadmin)"]
    MW --> SPA["Client SPA (/app/[[...slug]])<br/>React 18 + React Router 7 + Zustand"]
    Vercel --> API["Next.js API Routes (/api/*)<br/>Crons + Manual Recurring + Superadmin + Proxy"]
    SPA --> Supabase["Supabase (CA Manager / Postgres 17.6)<br/>Auth + PostgREST + Realtime + Storage"]
    API --> Supabase
    API --> Resend["Resend Email API"]
    Legacy["backend/ (Legacy Node/tsx worker)<br/>node-cron email_jobs queue"] --> Supabase
```

### Stack Details
- **Framework**: Next.js `16.1.6` (App Router) wrapping a React `18.3.1` + React Router `7.11.0` SPA under `src/app/app/[[...slug]]/`. *(Note: Vite `6.4.1` dev/build configs remain in the repo, though `index.html` is absent and Next.js is the active bundler.)*
- **Styling & Icons**: Tailwind CSS `3.4.1`, `lucide-react`.
- **State Management**: Zustand `5.0.9` stores under `src/store/*`.
- **Charts / Export / Print / Onboarding**: Recharts `3.6.0`, ExcelJS `4.4.0`, `file-saver`, `react-to-print`, `react-joyride`.
- **Dates & Timezones**: `date-fns-tz` `3.2.0` (firm timezone defaults to `Asia/Kolkata`, IST).
- **Database / Backend**: Supabase (`@supabase/supabase-js` `2.57.4`), PostgreSQL `17.6`, Realtime subscriptions, Storage bucket `firm-documents`.
- **Email**: Resend `6.9.2` (`CAControl <no-reply@cacontrol.online>`).
- **Hosting**:
  - **Vercel**: Project **`firmflow`** (`prj_Uc2C49PobMjuBAFMa4LPE6V8Uwm9`), team `ash-ketchums-projects-d96e9081`, **Hobby plan** (deploys from GitHub branch `main`).
  - **Supabase**: Project **`CA Manager`** (`ekartahcscinebxabmws`, `ap-southeast-2`, PostgreSQL `17.6`). *(Separate project `Audit-Suite` / `xuxqwypktygnxxyhgznf` exists in the same org and is unrelated to this app.)*

---

## 3. Feature & Module Catalog

### 3.1 Dashboard & Health Scoring
- **Route**: `/dashboard` (`src/legacy-pages/DashboardPage.tsx`)
- Widgets: `DashboardStats`, `FirmHealthMeter`, `StaffHealthMeter`, `PartnerMorningFeed`, `StaffMorningFeed`, `UrgentTasksTable`, `RecentTasks`, `StaffLoadSnapshot`, `ClientDependencyWidget`, `StatutoryHeatmap`, `CriticalAlertBanner`, `QuickActions`, `InsightCards`.
- Daily health snapshots stored in `daily_firm_health` and `daily_staff_health` across 4 pillars: **Reporting Discipline (30 pts)**, **Deadline Control (35 pts)**, **Dependency Aging (20 pts)**, and **Workload Stability (15 pts)**.

### 3.2 Task Management & Daily Closure
- **Routes**: `/dashboard/tasks`, `/dashboard/completed-tasks`
- Status workflow: `assigned` → `in_progress` → `awaiting_client_data` → `ready_for_review` → `filed_completed` (plus `scheduled` for deferred AutoTasks).
- Features: Kanban board + list view, filters/search/sorting, bulk actions, task duplication, checklists & completion percentage, filing reference/date/proof URL, comments, status history, Supabase Realtime sync.
- **Completed Tasks Archive**: Active tasks view hides `filed_completed` tasks older than 24 hours; older completed tasks live in `CompletedTasksPage`.
- **Daily Closure**: Between `18:00` and `06:00` local time, `DailyClosureModal` prompts staff to submit daily progress updates; `morning-sweep` flags unclosed tasks as `is_unreported` and increments `unreported_days_count` / blocks logins (`login_blocked`).

### 3.3 AutoTask & Recurring Tasks
- **Route**: `/dashboard/auto-tasks` (`src/legacy-pages/AutoTasksPage.tsx`) — two tabs:
  1. **One-Time Auto Generate** (`AutoTaskModal.tsx`): Category/sub-compliance picker, period selection (Month / Indian FY Quarter / FY / Manual), client work-type filtering, `client_staff_relations` smart assignment (fallback: random active staff), immediate or `scheduled` execution mode.
  2. **Recurring Rules** (`RecurringRuleModal.tsx`, `recurring-task-engine.ts`):
     - **Compliance-driven schedule locking**: Standard compliance types automatically lock frequency and trigger mode and cap Day/Month dropdowns at the statutory due date (e.g., `GSTR-1 (Monthly)` → locked monthly, days `1–11`; `TDS Payment` → `1–7`; `Advance Tax` → locked quarterly in Mar/Jun/Sep/Dec, days `1–15`; `Tax Audit` → locked yearly, months `Jan–Sep`).
     - **Period semantics**:
       - Monthly: generates for the **previous calendar month** (e.g., Dec 5 → `November 2026`).
       - Quarterly (`post_quarter_end`): runs in **Jan, Apr, Jul, Oct** for the **previous Indian FY quarter** (e.g., Jan → `Q3 FY2026-27`).
       - Quarterly (`quarter_end_month` / Advance Tax): runs **1st–15th** of **Mar, Jun, Sep, Dec** for the active quarter.
       - Yearly: targets the **last completed Indian FY** (Jan–Mar runs target `year - 2`, e.g., Feb 2027 → `FY 2025-26`; Apr–Dec runs target `year - 1`, e.g., May 2027 → `FY 2026-27`).
     - **Day-of-month clamping**: Days `29–31` automatically clamp to the last day of shorter months (Feb 28/29, Apr/Jun/Sep/Nov 30).
     - **Idempotency & catch-up**: `next_run_date <= firmLocalToday` catches up missed runs; Postgres partial unique index `idx_tasks_recurring_idempotency` (`NULLS NOT DISTINCT`) prevents duplicates across retries/concurrent triggers.
     - **Live 3-run preview**, **Run Now** (Partner/Manager manual trigger), Pause/Activate toggle, Edit/Delete, and **Run History** modal reading `automation_logs`.
     - **New-Client Enrollment Popup** (`RecurringEnrollmentModal.tsx`): Creating a client whose `work_types` match active recurring rules prompts partners/managers Yes/No, then lets them pick specific matching rules grouped by category (e.g., GST → Monthly GSTR-1, Monthly GSTR-3B, Quarterly GSTR-1).
- **Client-Staff Relations** (`DefineClientStaffRelation.tsx`): Shared default assignee mapping used by both AutoTask and Recurring Tasks.

### 3.4 Clients, Staff, Calendar & Meetings
- **Clients** (`/dashboard/clients`): Client CRUD (PAN/GSTIN unique per firm), work-type tagging, legal form, client group, instructions/"to remember", manager allocation (`ClientAllocation`), soft delete (blocked when active tasks exist), Excel import.
- **Staff** (`/dashboard/staff`): Staff CRUD, role assignment, manager hierarchy, active status, password generation & welcome emails, workload summary, login unblock / permanent deletion.
- **Calendar** (`/dashboard/calendar`): Deadlines and scheduled client meetings (`MeetingModal`).

### 3.5 Audits, Documents, Time Tracking & Billing
- **Audits** (`/dashboard/audits`): Statutory audit plans (`audit_plans`), hierarchical checklists (`audit_checklist_items`), reusable templates (`audit_plan_templates`, `audit_template_items`), `AuditWorkspace`.
- **Documents** (`/dashboard/documents`): Upload/filter/version client & task documents in Supabase Storage bucket `firm-documents`.
- **Time Tracking**: Floating `TimerWidget` in layout, billable vs non-billable `time_entries`, manual & timer modes.
- **Billing & Invoicing** (`/dashboard/billing`): Draft/sent/paid/overdue/void invoices, service + reimbursement items, 18% GST (`intra`/`inter`), billable time-entry import, templates, themes (`classic`/`modern`/`minimal`), print preview, payments.

### 3.6 Imports, Communications, Auth & Marketing
- **Excel Import** (`/dashboard/import`): `exceljs`-based template generator & importer for Clients, Staff, and Tasks.
- **Communications** (`/dashboard/communications` — legacy/email templates): `email_templates`, `client_email_schedules`.
- **Auth & Onboarding**: Login (email or username fallback), Forgot/Reset Password (Edge Function + recovery hash redirect), Organization Registration (`RegisterOrganizationModal`), Idle Session Check, single-session tracking (`current_session_id`), and **Guided App Tour** (`react-joyride`, per-user `hasSeenWalkthrough:<userId>` persistence + Auto Tasks / Recurring Rules step).
- **Public Marketing / SEO**: `/`, `/pricing`, `/blog`, `/calendar`, `/compare`, `/guides`, `/templates`, `/tools`, `/privacy`, `/terms`, `robots.ts`, `sitemap.ts`.
- **Superadmin**: `/superadmin` (list firms, counts, edit subscription tier/status and custom user/client limits).

---

## 4. Subscription Tiers & Limits

Defined in [subscription.service.ts](file:///e:/Development/Antigravity/practicehelper/practicehelper/src/services/subscription.service.ts) and enforced (for recurring rules) at the DB level via `trg_enforce_recurring_rule_tier_limit`:

| Capability | Free Tier | Growth Tier |
| :--- | :--- | :--- |
| Max Users | `5` *(custom override supported)* | `25` *(custom override supported)* |
| Max Clients | `25` *(custom override supported)* | `150` *(custom override supported)* |
| Audits / Month | `1` | Unlimited |
| Manual AutoTask Interval | Once every `3 months` | Unlimited |
| Excel Imports | `1` (lifetime) | Unlimited |
| Active Recurring Rules | **`2`** (any 2 rule types, DB trigger enforced) | Unlimited |

---

## 5. Database Schema Inventory (`CA Manager` — 36 Live Tables)

| Domain | Tables (`public.*`, column counts) |
| :--- | :--- |
| **Core Tenancy & Auth** | `firms` (23), `users` (15), `staff` (19), `clients` (20), `client_staff_relations` (5), `client_work_types` (5) |
| **Tasks & Compliance** | `tasks` (35), `compliance_types` (12), `task_comments` (6), `task_status_updates` (6), `recurring_task_rules` (24), `recurring_rule_clients` (4) |
| **Health & Telemetry** | `daily_firm_health` (10), `daily_staff_health` (11), `audit_logs` (12), `automation_logs` (6), `notifications` (10) |
| **Audits** | `audit_plans` (12), `audit_checklist_items` (11), `audit_plan_templates` (7), `audit_template_items` (7) |
| **Billing & Time** | `invoices` (19), `invoice_items` (9), `invoice_templates` (10), `payments` (10), `time_entries` (13) |
| **Docs & Calendar** | `documents` (19), `meetings` (14) |
| **Email & Scheduling** | `email_jobs` (11), `email_templates` (9), `client_email_schedules` (10) |
| **SBH Compliance Module** | `sbh_profiles` (4), `sbh_clients` (9), `sbh_compliance` (23), `sbh_due_dates` (6), `sbh_audit_trail` (6) |

### Key Shared Logic
- `src/utils/compliance-schedule.ts` is the single source of truth for day clamping, period computation, statutory due dates, `getRuleScheduleConstraints()`, `previewUpcomingRuns()`, `clientHasWorkType()`, and `pickStaffForClient()` — shared by `TaskModal`, `AutoTaskModal`, `RecurringRuleModal`, `recurring-tasks.service.ts`, and `recurring-task-engine.ts`.

---

## 6. API Routes, Cron Jobs & Edge Functions

### Next.js API Routes
| Endpoint | Method | Schedule / Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `/api/cron/morning-sweep` | `GET` | `0 1 * * *` (`06:30 IST`) · `CRON_SECRET` *(fail-open bug!)* | Marks unreported tasks, increments penalty/blocks login, calculates firm & staff health scores. |
| `/api/cron/recurring-tasks` | `GET` | `15 1 * * *` (`06:45 IST`) · `CRON_SECRET` *(fail-closed)* | Runs due recurring rules in firm timezone (`?dryRun=true` supported). *(Pending deploy to `main`.)* |
| `/api/cron/evening-reminder` | `GET` | `30 12 * * *` (`18:00 IST`) · `CRON_SECRET` *(fail-open bug!)* | Emails staff with unclosed tasks. |
| `/api/cron/daily-digest` | `GET` | `30 13 * * *` (`19:00 IST`) · `CRON_SECRET` *(fail-open bug!)* | Sends daily task summaries to all active users via Resend. |
| `/api/recurring-tasks/run` | `POST` | Supabase JWT + `partner`/`manager` | Manual "Run Now" / dry-run preview for a single recurring rule in caller's firm. |
| `/api/superadmin/firms` | `GET` | `SUPERADMIN_PASSWORD` *(missing on Vercel!)* | List all firms with staff/client counts. |
| `/api/superadmin/firms/[id]` | `PATCH` | `SUPERADMIN_PASSWORD` *(missing on Vercel!)* | Update firm subscription tier/status/limits. |
| `/api/supabase/[...slug]` | `ALL` | None (Edge proxy) | Proxies requests to Supabase backend *(unrestricted path allowlist — see known issues)*. |
| `/api/debug-unreported` | `GET` | **None** | **Unauthenticated debug endpoint** *(remove)*. |

### Supabase Edge Functions (`supabase/functions/`)
- `request-password-reset` — sends password reset link.
- `send-client-mail` — client communication emails.
- `send-scheduled-client-emails` — scheduled client email dispatch.
- `send-staff-welcome-email` — welcome email on staff creation.
- `generate-recurring-tasks` — **DEPRECATED (`410 Gone`)**; replaced by `/api/cron/recurring-tasks`.

---

## 7. Recent Changes Implemented (Current Uncommitted Work on `improvements`)

1. **Recurring Tasks End-to-End** — migration `20261228000000_upgrade_recurring_tasks.sql` (**already applied live to `CA Manager`**), `compliance-schedule.ts` (+ 11 unit tests), `recurring-task-engine.ts`, `/api/cron/recurring-tasks`, `/api/recurring-tasks/run`, `vercel.json` cron entry, `RecurringRuleModal.tsx`, `AutoTasksPage.tsx` two-tab UI, `RecurringEnrollmentModal.tsx` (new-client enrollment popup), and `scheduled`-status exclusion fix across `morning-sweep`, `evening-reminder`, and `cron-task-service`.
2. **Compliance-Driven Schedule Locking** — `getRuleScheduleConstraints()` in `compliance-schedule.ts` locks frequency/quarter-mode for standard compliance types, caps Day/Month dropdowns at statutory due dates, enforces bounds in `recurring-tasks.service.ts`, and surfaces amber warnings for unconfirmed DB entries.
3. **Guided App Tour Fix** — removed `'hasSeenWalkthrough'` from `APP_DATA_KEYS` in `supabase.ts`, switched to per-user `localStorage` persistence with legacy migration + `ACTIONS.CLOSE` handling in `WalkthroughProvider.tsx`, and added the **Auto Tasks & Recurring Rules** tour step (`DashboardLayout.tsx`, `steps.ts`).

---

## 8. Current Known Issues & Risks

For the full risk-classified audit with exact file/line references and remediation steps, see [audit-report.md](file:///C:/Users/piush/.gemini/antigravity/brain/6b343be8-0c34-4a92-8c16-4d16dc5ab899/audit-report.md).

### Summary of Open Issues
| Severity | Issue | Location / Scope |
| :--- | :--- | :--- |
| 🔴 Critical | **RLS disabled** on `users`, `firms`, `email_jobs`, `sbh_due_dates`, `sbh_audit_trail` | Live DB `CA Manager` |
| 🔴 Critical | **`delete_user_permanent(uuid)`** callable by `anon` with no auth/firm checks | Live DB `CA Manager` |
| 🔴 Critical | **Self-service Free → Growth tier bypass** (`upgradeToGrowth` writes directly from client) | `subscription.service.ts` |
| 🔴 Critical | **Billing integrity**: JS floats, non-atomic invoice numbering, unchecked `time_entries` update, hard delete of invoices, missing validation | `billing.service.ts`, `CreateInvoiceModal.tsx` |
| 🔴 Critical | **Broken Task Excel import**: uses `staffMember.id` instead of `staffMember.user_id` | `ImportPage.tsx` |
| 🟠 High | Fail-open `CRON_SECRET` & fake `'re_123456789'` fallback; `daily-digest` lacks idempotency | Existing cron routes |
| 🟠 High | Manager with 0 clients crashes Tasks page (`client_id.in.()`) | `tasks.service.ts` |
| 🟠 High | Unauthenticated `/api/debug-unreported` & unrestricted `/api/supabase/[...slug]` proxy | `src/app/api/**` |
| 🟠 High | `evening-reminder` uses UTC 6 AM (`11:30 AM IST`) instead of IST 6 AM | `evening-reminder/route.ts` |
| 🟠 High | 54 overlapping permissive RLS policies defeat manager/staff scoping | Live DB `CA Manager` |
| 🟠 High | `SUPERADMIN_PASSWORD` missing on Vercel; unvalidated limit numbers | `superadmin/**` |
| 🟠 High | Exposed `SECURITY DEFINER` functions, 4 mutable `search_path` functions, Leaked Password Protection disabled | Live DB `CA Manager` |
| 🟠 High | Unvalidated document uploads & orphaned storage blobs on DB insert failure | `documents.service.ts` |
| 🟡 Medium | Orphaned Auth users on failed staff creation; hardcoded `'demo-firm-id'` in `audit.service.ts`; `morning-sweep` `> 2` vs `>= 2` and UTC due-date check; 56 unindexed FKs; 51 `auth_rls_initplan` warnings; 3 zero-policy tables (`sbh_clients`, `sbh_compliance`, `task_status_updates`); `NUMERIC(10,2)` cap; missing `outputFileTracingRoot` in `next.config.js`; 22 pre-existing `typecheck` errors; `middleware.ts` rewrites all routes on `*firmflow*` hosts | Various |
| 🟢 Low | Only 1 unit test file in repo; 111 `any` usages; 7 unused indexes; 2 empty `catch` blocks in `supabase.ts`; per-browser-only walkthrough flag; two overlapping cron/worker systems (`backend/` vs Next.js); deprecated `middleware.ts` convention in Next.js 16 | Various |

### Unconfirmed `compliance_types` Entries in `CA Manager`
These 6 entries need manual confirmation before locking their due months/frequencies:
1. **`MSME1` (Form MSME-1)** — currently `frequency: 'as_needed'`, `due_day: 30`.
2. **`MGT7` (Form MGT-7)** — currently `frequency: 'yearly'`, `due_day: 60` (not a valid calendar day) and no due month.
3. **`TRUST_AUDIT` (Trust Audit 10B)** — `yearly`, `due_day: 30`, no confirmed due month.
4. **`DIR3_KYC` (DIR-3 KYC)** — `yearly`, `due_day: 30`, no confirmed due month.
5. **`AOC4` (Form AOC-4)** — `yearly`, `due_day: 30`, no confirmed due month.
6. **`GSTR1_Q` / `GSTR3B_Q`** — quarterly `due_day: 13` / `22`, but shared Q4 due month currently uses **May** (TDS) rather than **April** (GST QRMP).

---

## 9. Operational Runbook

### Required Vercel Environment Variables (`firmflow`)
Already present: `CRON_SECRET`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_URL`, `VITE_*`, `GMAIL_*`, `PORT`.
Optional / Missing: `SUPERADMIN_PASSWORD` (required for `/superadmin`), `SUPABASE_BACKEND_URL` (recommended so server/proxy code never depends on a hardcoded URL or relative `NEXT_PUBLIC_SUPABASE_URL`).

### Common Commands
```powershell
# Run recurring-task schedule unit tests (11/11 passing)
.\backend\node_modules\.bin\tsx.cmd --test src\utils\compliance-schedule.test.ts

# Lint modified files
.\node_modules\.bin\eslint.cmd src\utils\compliance-schedule.ts src\components\Tasks\RecurringRuleModal.tsx

# TypeScript check
npm.cmd run typecheck
```

### Deployment & Smoke-Test Checklist
1. Local uncommitted changes are currently on branch `improvements` (note: `main` is ahead by PR merges `#17`–`#31`). Reconcile/merge into `main` and push — Vercel auto-deploys `firmflow` from `main` and registers `/api/cron/recurring-tasks` (`15 1 * * *`).
2. Smoke-test cron safely without writing rows:
   ```powershell
   curl.exe -H "Authorization: Bearer <CRON_SECRET>" "https://cacontrol.online/api/cron/recurring-tasks?dryRun=true"
   ```
3. Before onboarding external paying firms, resolve the **Critical (C1–C5)** items listed in [audit-report.md](file:///C:/Users/piush/.gemini/antigravity/brain/6b343be8-0c34-4a92-8c16-4d16dc5ab899/audit-report.md).
