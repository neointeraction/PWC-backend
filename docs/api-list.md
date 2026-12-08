# API List

Live source of truth for every HTTP endpoint in this service. **Update this file in
the same change as any route added, removed, or modified** — it's the quick-reference
companion to the interactive Swagger UI.

- Interactive docs (Swagger UI): `GET /docs`
- Raw OpenAPI spec: `GET /docs/openapi.json`
- Base path for all API routes below: `/api/v1` (except `/health`, which is unprefixed)
- Auth: **route-level auth is now enforced** — see "Authentication & roles" below.
  Most endpoints require an `Authorization: Bearer <accessToken>` header; a handful are
  intentionally public (auth, health, docs, parent forms).
- Phone numbers (`mobile`, `whatsappNumber`, `parentMobile`, `contactNumber`, ...): all go
  through the shared `phoneSchema` (`src/common/validators/shared.ts`), which strips a
  leading `+91`/`0091` before storing — so `+919876543210` and `9876543210` are stored and
  compared as the same value, `9876543210`. Non-Indian numbers are left as sent.

Last updated: 2026-09-21 (`POST /api/v1/sessions` — admin manual creation — now also fires the
`SESSION_SCHEDULED_CONFIRMATION_*` emails, as self-service booking always did; the three templates
gained an optional `sessionNumber`). Earlier the same day (`PATCH /api/v1/students/me` now also accepts `firstName`/`lastName`
— eleven fields — applied only while the student is still `DRAFT`, ignored afterwards). Earlier,
2026-09-20 (`POST /api/v1/projects/wizard` and the shared error handler no
longer answer bad input with a 500: impossible slot/project dates, NUL characters and
malformed JSON are now 400s, an oversized body is 413, transient DB timeouts are 503, and a
new counsellor whose email already belongs to any user is skipped rather than 409ing the
call — see the wizard entry below). Earlier, 2026-09-16: the wizard no longer rolls back
the whole call on one bad student row or one booked counsellor slot.

## Authentication & roles

Send the access token from `POST /auth/login` as `Authorization: Bearer <accessToken>`
on every non-public request. Guards live in `src/common/middlewares/auth.ts`
(`requireAuth`, `requireStudentOrStaff`, `requireStaff`, `requireAdmin`,
`authenticateStudentForm`). Failures: **401** (missing/invalid/expired token) and
**403** (authenticated but wrong role).

Role groups:
- **Student** — the student self-service flows (own assessment, own forms, session booking).
- **Staff** = `COUNSELLOR` + `ADMIN` + `SUPER_ADMIN` (+ `VIEW_ONLY_ADMIN` for reads) — operational access (view students, sessions, counsellor-chart, feedback, email).
- **Admin** = `ADMIN` + `SUPER_ADMIN` — management (create/edit/delete students & institutes, slot import, workflow override).
- **`VIEW_ONLY_ADMIN`** — sees everything staff/admins can see, but **every write is blocked**. It's in the read guards, but a global `blockViewOnlyWrites` middleware (`src/common/middlewares/auth.ts`, mounted after `/auth`) rejects any **non-GET** request from this role with **403** (`"View-only access…"`) — across every module, regardless of the route's own tier. It can still change its own password (auth self-service is exempt). Assign this role instead of `ADMIN` for a view-only app admin.

Access tiers:

| Tier | Who | Where |
|---|---|---|
| **Public** (no token) | anyone | `auth/*`, `GET /health`, `GET /docs` + `openapi.json`, and **parent forms** (`PRE_COUNSELLING_PARENT`, `FEEDBACK_PARENT`) — parents have no login; still project-window gated |
| **Any authenticated** | student or staff | career-library reads, assessment question bank |
| **Student or Staff** | `STUDENT` + staff | student forms (`*_STUDENT`), form-status, assessment attempts/result, session booking/join/reschedule/cancel |
| **Staff** | counsellor + admin | student reads, session management, counsellor-chart, feedback, email |
| **Admin** | admin + super admin | student create/update/delete + workflow-status, institutes writes, session slot import, manual session creation |

**Per-record ownership** is also enforced on the student-tier routes: a `STUDENT` token
may only act on *their own* records (matched via `Student.userId` = token `sub`). Acting
on another student's `studentId`/`attemptId`/session returns **403**; an unknown target
returns **404**. Staff bypass ownership (they act across students). Parent forms are
exempt (public, no owner). Guards: `ownStudentParam` / `ownStudentBody` /
`ownAttemptParam` / `ownSessionParam` / `ownStudentForm` in
`src/common/middlewares/ownership.ts`.

## Health

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Liveness check. Returns `{ status: "ok", timestamp }`. |

## Auth

JWT access token (short-lived, returned in the response body) + refresh token
(long-lived, httpOnly cookie, rotated on every use — `RefreshToken` table tracks
revocation). **No self-register endpoint** — every `User` (Student, Counsellor, Super
Admin) is created by an admin or seed script with a generated/configured temp
password, never by signing up. The one Super Admin login is bootstrapped by
`pnpm db:seed` (`SEED_SUPER_ADMIN_EMAIL`/`SEED_SUPER_ADMIN_PASSWORD` env vars, defaults
`superadmin@kreate.local` / `ChangeMe123!` — see `.env.example`).

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/auth/login` | Body: `{ email, password }`. 401 on wrong password, unknown email, or an inactive (`isActive: false`) user — same generic "Invalid email or password" message either way (doesn't leak which). 200 with `{ accessToken, user }`; sets the `refreshToken` httpOnly cookie (path `/api/v1/auth`). |
| POST | `/api/v1/auth/refresh` | No body — reads the `refreshToken` cookie. 401 if missing, expired, already used (rotation), or revoked (logged out). 200 with a new `{ accessToken, user }`; rotates the refresh token (new cookie, old one revoked — single use). |
| POST | `/api/v1/auth/logout` | No body — reads the `refreshToken` cookie, revokes it, clears the cookie. 204 either way — idempotent, doesn't error on a missing/already-invalid cookie. |
| POST | `/api/v1/auth/change-password` | **Requires `Authorization: Bearer`.** Body: `{ currentPassword, newPassword }` (new min 8 chars). 400 on wrong current password, too-short new, or new == current; 401 without a token. On success: 204, clears `mustChangePassword`, and **revokes all refresh sessions** (clears the cookie). |
| POST | `/api/v1/auth/forgot-password` | Public. Body: `{ email }`. Mints a single-use reset token (TTL `PASSWORD_RESET_EXPIRES_IN`, default 1h) and emails a `${APP_WEB_URL}/reset-password-confirm?token=...` link via the `PASSWORD_RESET` template. **Always 202** with the same message whether or not the email exists (no account enumeration). |
| POST | `/api/v1/auth/reset-password` | Public. Body: `{ token, newPassword }` (min 8). 400 if the token is unknown, already used, or expired. On success: 204, sets the new password, marks the token used (single-use), clears `mustChangePassword`, and revokes all refresh sessions. |

The access token payload is `{ sub: userId, role, email }`. Other modules' routes read
`req.user.role` via the guards described in "Authentication & roles" above.

## App Admins

Manage App Admin accounts (Users with role `ADMIN` or `VIEW_ONLY_ADMIN`). **SUPER_ADMIN
only** — and every operation is scoped to those two roles, so it can't touch students,
counsellors, or super admins, and can't create/escalate to `SUPER_ADMIN`. The `role`
field on create/update is the **view-only toggle** (`VIEW_ONLY_ADMIN` = read-only admin,
enforced by `blockViewOnlyWrites`).

Every admin object returned here carries `id, email, role, firstName, lastName,
isActive, mustChangePassword, lastLoginAt, createdAt, updatedAt`. `lastLoginAt` is
`null` until the admin's first successful login and is refreshed on each
`POST /auth/login` — render it as the "Last Active" column (`N/A` when `null`).

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/admins` | Create an App Admin. Body: `firstName, lastName, email, role?` (`ADMIN` \| `VIEW_ONLY_ADMIN`, default `ADMIN`). Returns the admin + one-time `tempPassword`. 400 if `role` isn't one of the two; 409 on duplicate email. |
| GET | `/api/v1/admins` | List App Admins (newest first). Query: `role?`. |
| GET | `/api/v1/admins/{id}` | Get one App Admin. **404 for any non-admin user id** (role-scoped). |
| PATCH | `/api/v1/admins/{id}` | Update `firstName?, lastName?, role?, isActive?`. `role` flips `ADMIN` ↔ `VIEW_ONLY_ADMIN`; `isActive:false` deactivates the login. |
| POST | `/api/v1/admins/{id}/regenerate-password` | Mint a fresh temporary password for an App Admin. Returns `{ admin, tempPassword }` — the new plaintext password is shown **once** (never stored in the clear) and `mustChangePassword` is set. 404 for a non-admin id. |
| DELETE | `/api/v1/admins/{id}` | Delete an App Admin (they own no dependent records). 404 for a non-admin id. |

## Cohorts

Read-only lookup for cohort dropdowns (e.g. selecting a cohort when creating a project).
`Cohort.code` (e.g. `CLASS_9_10`) is the canonical string that the cohort-scoped content
(forms, assessment questions/attempts) matches on — those columns stay plain strings, not
FKs, for now. `CLASS_9_10` and `CLASS_11_12` exist (11–12 has pre-counselling student/parent forms only; assessment questions and feedback forms are still 9–10). No CRUD yet — cohorts are managed via seed.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/cohorts` | List active cohorts (`{ id, code, name, displayOrder }`), ordered by `displayOrder`. Staff. |

## Languages

Read-only lookup for the language a project is delivered in (populates the project-creation
language dropdown). `English` is seeded as the default (`isDefault: true`) and is the only
option today — more can be added via seed. No CRUD yet.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/languages` | List active languages (`{ id, code, name, isDefault, displayOrder }`), ordered by `displayOrder`. Staff. |

## Projects

A counselling cycle/cohort run for an institute — a Project **is** the institute (there's no
separate Institute entity; `name`/`address`/`contactNumber`/`primaryEmail` live directly on
Project). Students, forms, assessments, sessions are all scoped to a Project. Reads = staff;
writes/management = admin.

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/projects` | Create a project. Body: `code, name, address?, contactNumber, primaryEmail, fromDate, toDate, status?` (`ACTIVE`\|`CLOSED`, default `ACTIVE`), `languageId?` (from `GET /languages`; **omitted → defaults to English**). `code` is a human-readable id (e.g. `P0001`) the admin assigns — **not auto-generated**. `address` optional, stored as `""` when omitted. `name`/`contactNumber`/`primaryEmail` are globally unique. 400 if `languageId` is unknown or `fromDate > toDate`; 409 on a duplicate `name`/`contactNumber`/`primaryEmail`/`code`. Responses include `code` and `language: { id, code, name }`. |
| GET | `/api/v1/projects` | List projects (with `_count` of students/counsellors/counsellorSlots, plus `hasFlaggedStudent` — true if any of the project's students is currently 🚩 flagged, same ageing/missed-session rule as a student's own `stageInfo.flagged`; see `docs/api-list.md` "Student stage & ageing"). Query: `status?`. **No `status` → excludes soft-deleted** (returns `ACTIVE` + `CLOSED`); `status=DELETED` lists only soft-deleted; `status=ACTIVE`/`CLOSED` filter exactly. **Counsellor-scoped:** a COUNSELLOR sees only projects they're assigned to (`ProjectCounsellor`) or where they have a session with a student, and `hasFlaggedStudent` then only counts *their* students (the same set `GET /students` scopes them to); `_count` stays project-wide. |
| GET | `/api/v1/projects/{id}` | Get one project (any status, incl. `DELETED`). 404 if unknown — and, for a COUNSELLOR, 404 for a project that isn't theirs (same rule as the list). |
| PATCH | `/api/v1/projects/{id}` | Update (partial): `name?, fromDate?, toDate?, status?, languageId?` (`status` writable values are `ACTIVE`/`CLOSED` only — use DELETE/restore for `DELETED`). Re-validates the effective date window (400 if merged `fromDate > toDate`); 400 if `languageId` is unknown. `status:CLOSED` is the soft-close — the project-window gate then rejects student/parent submissions. |
| DELETE | `/api/v1/projects/{id}` | **Soft-delete** — sets `status:DELETED` (reversible; **data is preserved**, no cascade). Returns the updated project (`200`). Hidden from the default list; its student/parent submissions are blocked (`reason:PROJECT_DELETED`). 404 if unknown. |
| DELETE | `/api/v1/projects/{id}/purge` | **Hard-delete, irreversible.** Only allowed once the project is already `CLOSED` or `DELETED` (400 otherwise). Permanently deletes the `Project` row and everything scoped to it — students and their `User` accounts, sessions, this project's counsellor slots, form submissions/answers, assessment attempts/answers/results, counsellor charts/notes, reports, and `ProjectCounsellor` links — in one transaction (students' `User` rows are deleted explicitly first, since that FK cascades in the User→Student direction only; the rest follows via `ON DELETE CASCADE`). **Does not** touch `Counsellor` records or their `User` accounts (counsellors are shared across the tenant and only the project-scoped link is removed). `204` on success, no body. 404 if unknown. Admin only. |
| PATCH | `/api/v1/projects/{id}/restore` | **Restore** a soft-deleted project — always back to `status:ACTIVE` (prior status isn't tracked). Returns the updated project. 404 if unknown. |
| POST | `/api/v1/projects/wizard` | **Combined "Finish" call for the create-project wizard** — creates the project, onboards its student roster, and imports its counsellor-availability sheet, in **one transaction**. `project` (code/name/contactNumber/primaryEmail) is still all-or-nothing — a conflict there rejects the whole call (409), nothing is created. `students[]` and `counsellorSlots[]` are each validated **per row inside the same transaction** and a conflicting row is **skipped, not fatal** — the rest of the roster/sheet still lands. Body: `{ project, students, counsellorSlots? }`. `project` is exactly the `POST /projects` body. `students[]` is the `POST /students` body minus `projectId` (implied) — **required, at least one row in the payload** (400 otherwise); a row whose `email`/`mobile`/`studentCode` already exists (or collides with another row in the same payload) is skipped and reported in `studentsSkipped`, and if literally every row conflicts the whole call 400s (mirrors the `students.min(1)` empty-roster case — a project can't end up with zero students). `counsellorSlots[]` is one row per bookable slot: `{ counsellorCode, firstName?, lastName?, email?, mobile?, meetingLink?, date, startTime, endTime }`, keyed by `counsellorCode` (not a Prisma id) — rows sharing a code are the same counsellor's slots. If that `counsellorCode` already exists it's matched and assigned to the project as-is (identity fields on the row are ignored); if it's new, **at least one row for that code** must carry `firstName`/`lastName`/`email`/`mobile` so a Counsellor + User can be created inline — if none does, or the identity's `email`/`mobile` is already taken, every row for that code is skipped (reported in `slotsSkipped`) instead of 400ing the call. An email that already belongs to **any** user (student/admin, not only a counsellor) or to a student in this same payload counts as "already taken" here. `date` must be a real calendar day (`2026-02-31` → 400). A slot row that collides with an existing `counsellorId`+`slotDate`+`startTime` booking (globally unique per counsellor, not per project — same constraint `addSlots`/`POST /sessions/slots/import` enforce), or duplicates another row in the same payload, is likewise skipped rather than fatal. **Counsellor project-assignment reflects only slots that actually landed** — a `counsellorCode` that resolved to a real counsellor but had every one of its slots skipped is not assigned to the project by this call. Sends the same `LOGIN_CREDENTIALS_STUDENT` email per created student as the standalone `POST /students`, but only after the transaction commits — `PRE_COUNSELLING_PARENT` still waits for each student's own `confirm-profile` call, same as the standalone flow. Response: `{ project, studentsCreated, studentsSkipped: [{ index, reason }], counsellorsAssigned, slotsImported, slotsSkipped: [{ counsellorCode, date, startTime, reason }] }` — `index` in `studentsSkipped` matches the row's position in the `students[]` array sent, same convention as `POST /students/check-duplicates`. Admin only. `counsellorSlots` is optional — onboarding counsellors individually afterward (via their own endpoints) still works — but `students` is not, since an empty roster is disallowed. |

## Students

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/students` | Create a student. Also creates a linked `User` (role `STUDENT`) with a temp password (from the `password?` body field if given, otherwise generated; `mustChangePassword` set), returned once in the response. Body: `firstName, lastName?, email, mobile, whatsappNumber?, alternateMobile?, alternateEmail?, studentCode, projectId, className, divisionName, stream?, subStream?, parentMobile?, parentEmail?, fatherWhatsapp?, fatherName?, fatherOccupation?, fatherEmployer?, motherName?, motherOccupation?, motherEmployer?` — `studentCode` (e.g. `S0001`) is a **required, admin-assigned** human-readable login id, **not auto-generated**; `lastName` is **optional** (stored as `""` when omitted or `null` — send nothing rather than repeating `firstName`; names in emails/reports then render as just the first name); `className`/`divisionName` are free-text strings (no institute-owned class/division lookup); `stream`/`subStream` are **Class 11/12 only** (see "Stream & sub-stream" below) — sent for a Class 9/10 student → 400; `parentMobile`/`parentEmail` are optional and not unique (siblings may share a parent's contact details) — leave them unset rather than falling back to the student's own `mobile`/`email`; the father/mother breakdown is optional (bulk imports may carry only a single parent contact); `fatherOccupation`, `motherName`, `motherOccupation` are stored as `null` when omitted (`fatherName` stored as `""`). Sends `LOGIN_CREDENTIALS_STUDENT` to the student's own email, best-effort (doesn't fail the request). `PRE_COUNSELLING_PARENT` is **not** sent here — see `POST /students/{id}/confirm-profile` below. |
| POST | `/api/v1/students/check-duplicates` | **Bulk pre-check for a file upload** (e.g. the project-creation wizard's student roster step), before any row is submitted via `POST /students`. Body: `{ students: [{ email?, studentCode?, mobile? }] }` — up to 2000 rows, each needing at least one of the three fields. Searches **across all projects** (unscoped by `projectId`), since `email`/`studentCode`/`mobile` are each globally unique (`@unique` on `User.email`/`Student.studentCode`/`Student.mobile`). Response: `{ results: [{ index, isDuplicate, matches: [{ field, value, studentId, projectId, projectName }] }] }`, one entry per input row **in the same order**, `matches` empty when `isDuplicate` is `false`. Staff only. |
| GET | `/api/v1/students` | List students, each with a computed **`stageInfo`** (see "Student stage & ageing" below). Query: `projectId?, className?, divisionName?, workflowStatus?` plus the derived-stage/ageing filters `stage?` (derived-stage dropdown key), `flagged?` (`true`/`false` — the 🚩 follow-up toggle), and `discontinued?` (`true`/`false` — filter by `isDiscontinued`; omitted = no filtering). Staff only. **A `COUNSELLOR` caller is scoped to only the students they have a booked `Session` with** — not every student in a project they're assigned to; `ADMIN`/`SUPER_ADMIN`/`VIEW_ONLY_ADMIN` still see everything the query matches. |
| GET | `/api/v1/students/me` | **Student self-service.** The logged-in student's own record (with user, project, `className`/`divisionName`, `studentCode`, `workflowStatus`, contacts, `stream`/`subStream` (+ `streamLabel`/`subStreamLabel`; `null` for Class 9/10 and for 11/12 students who haven't picked yet), and the active `cohort: { code, name }`). This is the entry point every student-facing page needs — it hands the frontend the `Student.id`, `projectId` and `cohort` that all downstream `:studentId`-keyed routes (forms, assessment, sessions) require. 404 for a non-student account (staff have no `Student` row). |
| PATCH | `/api/v1/students/me` | **Student self-service edit.** The logged-in student updates their own name and contact/parent details. Partial body, **sixteen** whitelisted fields: `firstName`, `lastName`, `stream`, `subStream`, `whatsappNumber`, `alternateMobile`, `alternateEmail`, `parentMobile`, `parentEmail`, `fatherWhatsapp`, `fatherName`, `fatherOccupation`, `fatherEmployer`, `motherName`, `motherOccupation`, `motherEmployer`. `firstName` (trimmed, non-empty — empty/whitespace-only → 400) / `lastName` (trimmed; `""` or `null` clears it) update the linked `User` row in the same transaction, but **only while `workflowStatus` is `DRAFT`** (before `confirm-profile`); after that they are **silently ignored** (still 200, the other fields still apply — no 409/403), and a value equal to the current one is a no-op. **`stream`/`subStream` follow the same DRAFT-only rule**: Class 11/12 only (a Class 9/10 student sending them → 400), must be sent together (400 otherwise), and a listed `subStream` must belong to the `stream` (400); any other non-empty `subStream` (≤100 chars) is a custom "Others" value stored as typed. Codes or display labels are accepted; codes are stored/returned — see "Stream & sub-stream" below. `POST /students/{id}/confirm-profile` returns 400 for a Class 11/12 student with no stream/sub-stream set. `email`, primary `mobile`, `studentCode`, `className`/`divisionName`, `projectId`, `workflowStatus` are **not** editable here — those stay admin-only via `PATCH /students/{id}`. The other twelve contact/parent fields are allowed at any workflow stage. Returns the same enriched shape as `GET /students/me` (`user.firstName`/`user.lastName` reflect the new name). 404 for a non-student account. |
| GET | `/api/v1/students/{id}` | Get one student (with user, project, `className`/`divisionName`, `stream`/`subStream`). Includes `workflowStatus`. Staff only — students read themselves via `/students/me`. A `COUNSELLOR` caller gets a 404 (not 403, to avoid leaking existence) unless they have a booked `Session` with this student. |
| PATCH | `/api/v1/students/{id}` | Update a student (partial body, incl. `className`/`divisionName` and `stream`/`subStream`, same pair rules as above, not DRAFT-gated for admins). Changing `className` to a 9/10 class clears the stored stream/sub-stream. |
| DELETE | `/api/v1/students/{id}` | Delete a student (deletes the linked `User` too, which cascades). Also releases any `CounsellorSlot` still `BOOKED` by the student's sessions back to `OPEN` before the cascade deletes those `Session` rows — otherwise the slot would be stranded (`ON DELETE SET NULL` clears its `sessionId` but not its `status`), permanently unbookable. |
| POST | `/api/v1/students/{id}/confirm-profile` | Student confirms **their own** profile data (father/mother details, parent contact) is correct — or staff on their behalf (a student confirming another student's profile is `403`). Advances `workflowStatus` `DRAFT → PROFILE_COMPLETED`. 409 if not currently `DRAFT`. This is what sends the parent their `PRE_COUNSELLING_PARENT` email (when `parentEmail` is set) — not student creation — with a link straight to their form (`${APP_WEB_URL}/forms/PRE_COUNSELLING_PARENT/students/{id}`); best-effort, doesn't fail the request. |
| PATCH | `/api/v1/students/{id}/workflow-status` | Admin/ops override — sets `workflowStatus` directly (**not** forward-only, unlike the automatic triggers in the table below). Body: `{ workflowStatus }`. Every stage now has a real trigger, so this is a correction tool, not the normal path. |
| POST | `/api/v1/students/{id}/discontinue` | Marks a student inactive — dropped out of the project mid-way (transferred schools, opted out, ...). Body: `{ reason? }`. **Not a delete** — the `User`/`Student` rows and all history are preserved; this only sets `isDiscontinued:true` + `discontinuedAt` + `discontinuedReason`, independent of `workflowStatus` (which is untouched). Once discontinued, `stageInfo.stage` reads `DISCONTINUED` and is never ageing/missed-session flagged. Admin only. 409 if already discontinued. |
| POST | `/api/v1/students/{id}/reinstate` | Reverses `/discontinue` — clears `isDiscontinued`/`discontinuedAt`/`discontinuedReason`, and the student's stage resumes from their (untouched) `workflowStatus`. Admin only. 409 if not currently discontinued. |

### Workflow stage triggers

All 12 `WorkflowStatus` stages advance automatically. The helper
(`advanceWorkflowStatus`, `src/common/workflow/workflowStatus.ts`) is **forward-only and
idempotent** — it no-ops if the student is already at or past the target, and it jumps
straight to the target rather than stepping through intermediate stages.

| Stage | What advances it |
|---|---|
| `DRAFT` | initial state on `POST /students` |
| `PROFILE_COMPLETED` | `POST /students/{id}/confirm-profile` |
| `PRE_COUNSELLING_FORMS_SUBMITTED` | **both** pre-counselling forms submitted (student + parent) |
| `ASSESSMENT_PENDING` | `POST /assessment/attempts` (attempt started) |
| `ASSESSMENT_COMPLETED` | `POST /assessment/attempts/{id}/submit` |
| `SESSION_SCHEDULED` | session booked / rebooked |
| `SESSION_1_COMPLETED` | Session 1: both parties joined — the second `POST /sessions/{id}/join` auto-completes it |
| `COUNSELLOR_FEEDBACK_REPORT` | `PUT /counsellor-chart/students/{id}` with real content |
| `SESSION_2_COMPLETED` | Session 2: both parties joined, same as above |
| `COUNSELLOR_FEEDBACK` | `POST /counsellor-chart/students/{id}/finalize` |
| `STUDENT_PARENT_FEEDBACK` | **both** feedback forms submitted (student + parent) |
| `CLOSED` | the **student** fetches their own report (`GET /reports/students/{id}/assessment`) — a staff fetch never closes a case, and the close only fires from `STUDENT_PARENT_FEEDBACK`, so an early fetch can't skip the tail of the lifecycle |

### Student stage & ageing (`stageInfo`)

`GET /students`, `GET /students/{id}` and `GET /students/me` each attach a computed
`stageInfo` — the **derived display stage** (finer-grained than `workflowStatus`; it splits
the "— Student/— Parent" halves) plus **ageing** and the **🚩 follow-up flag**. It is
computed live from existing data (form/assessment/session timestamps) and **never stored** —
ageing changes with the clock, so persisting it would go stale. Implemented in
`src/modules/students/studentStage.ts`.

```jsonc
"stageInfo": {
  "stage": "PRE_COUNSELLING_STUDENT",     // derived-stage key (use as the `stage` filter)
  "stageLabel": "Pre-Counselling — Student",
  "stageEnteredAt": "2026-08-11T09:00:00.000Z", // the timestamp ageing is measured from
  "ageDays": 4,                           // calendar days (IST) idle in this stage
  "flagged": true,
  "flagReason": "IDLE"                    // "IDLE" | "MISSED_SESSION" | null
}
```

- **`DRAFT` splits into `INVITED`/`LOGIN_ACTIVATED`** — driven by `User.passwordChangedAt`
  (returned as `user.passwordChangedAt` on the student row), not a new `workflowStatus`
  value. `null` → `INVITED` (credentials issued, no successful login/password change yet),
  clock from `Student.createdAt`. Non-null → `LOGIN_ACTIVATED` (logged in and changed the
  default password, profile not yet confirmed), clock from `passwordChangedAt` itself. Set
  by `POST /auth/change-password` and the forgot-password reset confirm — both already
  clear `mustChangePassword`.
- **Idle flag** — set when the stage awaits a student/parent action and `ageDays` **>
  2** calendar days (`AGEING_FLAG_THRESHOLD_DAYS`). Actionable stages: `INVITED`,
  `LOGIN_ACTIVATED`, `PROFILE_COMPLETED`, `PRE_COUNSELLING_STUDENT/PARENT`,
  `ASSESSMENT_PENDING`, `ASSESSMENT_COMPLETED`, `FEEDBACK_STUDENT/PARENT`.
- **Missed-session flag** — set when a booked session's date has passed while still
  `SCHEDULED`, or the student was marked no-show. This is how the session stages surface a
  flag; they are **never** ageing-flagged.
- **Never flagged**: `SESSION_BOOKED` (except missed), `SESSION_1/2_COMPLETED`, the
  counsellor-feedback stages, `CLOSED` (staff-side or terminal), and `DISCONTINUED`.
- **`DISCONTINUED`** — set by `POST /students/{id}/discontinue`; overrides every other
  stage regardless of `workflowStatus` (which is left untouched underneath, so
  `POST /students/{id}/reinstate` resumes exactly where the student left off).
  `stageEnteredAt`/`ageDays` are measured from `discontinuedAt`.
- **Filters**: `?stage=<key>` matches `stageInfo.stage`; `?flagged=true` returns only
  flagged students (the admin follow-up list). Both are computed in the service, not SQL.

## Counsellors

Admin-managed CRUD for counsellor accounts (each backed by a `User` with role
`COUNSELLOR`). Reads = staff; writes/assignment = admin.

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/counsellors` | Create a counsellor. Also creates a linked `User` (role `COUNSELLOR`) with a temp password (from the `password?` body field if given — e.g. carried in an import sheet — otherwise generated), returned once. `mustChangePassword` is set so it's changed at first login. Also best-effort emails the counsellor their login credentials (`LOGIN_CREDENTIALS_COUNSELLOR` — login id + temp password + login link, same layout as the student credentials email); failure to send doesn't fail the request. Body: `firstName, lastName, email, mobile, counsellorCode, password?, projectIds?, meetingLink?` — `counsellorCode` (e.g. `C0001`) is a **required, admin-assigned** human-readable login id, **not auto-generated**. Counsellors are a flat, tenant-wide directory: `projectIds` (if given) can be any set of projects. `meetingLink` is the counsellor's one fixed meeting room (plain opaque URL, no Calendly/Google Meet integration) — every session assigned to them uses this same link; sessions have no link of their own. 400 if any `projectId` doesn't exist; 409 on duplicate `email`/`mobile`/`counsellorCode`. |
| GET | `/api/v1/counsellors` | List counsellors (with user, assigned projects). Query: `projectId?` (filters to counsellors assigned to that project). Each `projects[]` entry also carries workload counts: `totalAllotted` (this counsellor's `CounsellorSlot` rows in that project, any status), `session1Balance` / `session2Balance` (`SESSION_1` / `SESSION_2` sessions on this counsellor for that project's students that are still `SCHEDULED`/`RESCHEDULED` — not completed or cancelled). Computed with two grouped queries for the whole list, not per counsellor. Same fields on `GET /counsellors/{id}` and `/counsellors/me`. |
| GET | `/api/v1/counsellors/me` | **Counsellor self-service.** The logged-in counsellor's own record (with user, assigned projects). The entry point every counsellor-facing page needs — it hands the frontend the `Counsellor.id` that `:counsellorId`-keyed routes (sessions, my-students, feedback score) require, the same role `/students/me` plays for students. 404 for a non-counsellor account (admins have no `Counsellor` row). |
| GET | `/api/v1/counsellors/{id}` | Get one counsellor (same `projects[]` workload counts as the list). 404 if unknown. |
| PATCH | `/api/v1/counsellors/{id}` | Update. Body (partial): `firstName?, lastName?, mobile?, isActive?, meetingLink?`. `isActive:false` deactivates the login without deleting. `meetingLink: null` clears it — every session currently assigned to this counsellor reflects the change immediately (it's resolved live, not copied). |
| DELETE | `/api/v1/counsellors/{id}` | Delete (removes the linked `User`, cascading the counsellor, its slots, and project links). **409 if the counsellor has any `Session`** (would orphan session history) — deactivate with `isActive:false` instead; `error.details.sessionCount` is returned. |
| POST | `/api/v1/counsellors/{id}/projects` | Assign the counsellor to a project (`ProjectCounsellor`). Body: `{ projectId }`. The same counsellor can be assigned to any number of projects concurrently. 400 if `projectId` is unknown; 409 if already assigned. Returns the updated counsellor. |
| DELETE | `/api/v1/counsellors/{id}/projects/{projectId}` | Unassign from a project. 404 if not currently assigned. Returns the updated counsellor. |

## Forms

Serves the seeded pre-counselling and feedback form templates (question content —
see `docs/db-design.md` for the full schema notes).

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/forms/{formType}` | Get a form template with its questions, ordered. `formType`: `PRE_COUNSELLING_STUDENT` \| `PRE_COUNSELLING_PARENT` \| `FEEDBACK_STUDENT` \| `FEEDBACK_PARENT` (the student profile is captured at `POST /students`, not via the forms API — `STUDENT_PROFILE` is rejected with 400). Query: `cohort` (required, e.g. `CLASS_9_10`), `version?` (defaults to the active version), `studentId?`. When `studentId` is the caller's own (or the caller is staff) the response also carries `prefill` — for `PRE_COUNSELLING_STUDENT` on a Class 11/12 student it's `{ academic_record_table: { stream: { subject, c11, c12 } } }` from the profile's stream/sub-stream (first language isn't stored, so it isn't prefilled); `{}` otherwise. Apply it only where the student has no saved draft answer. 404 if no template exists for that formType+cohort. |
| GET | `/api/v1/forms/{formType}/students/{studentId}` | Get a student's (or parent's) submission for a form, with answers. Query: `cohort` (required), `version?`. 404 if no submission exists yet. |
| PUT | `/api/v1/forms/{formType}/students/{studentId}` | Save/update in-progress answers ("Save as Draft"). Body: `cohort, version?, answers: [{ fieldKey, answer }]`. Upserts a `FormSubmission` + `FormAnswer` rows; idempotent, callable repeatedly. 400 on an unknown `fieldKey`. 409 if the form was already submitted (locked). |
| POST | `/api/v1/forms/{formType}/students/{studentId}/submit` | Finalize a submission. Same body shape as the draft `PUT` (answers here are merged with any existing draft). Validates every `isRequired` question has a non-empty answer — 400 with `{ missingFieldKeys }` if not — then sets `submittedAt` and locks the submission. 409 if already submitted. Submitting **both** halves of a pair advances the workflow: pre-counselling → `PRE_COUNSELLING_FORMS_SUBMITTED`, feedback → `STUDENT_PARENT_FEEDBACK`. |
| GET | `/api/v1/forms/students/{studentId}/status` | Per-form submission flags for reminder/link logic (e.g. "has the parent submitted their forms?"). Returns `forms.{preCounsellingStudent, preCounsellingParent, feedbackStudent, feedbackParent}` — each `{ submitted, submittedAt }` (a form counts only once **finalized**, not while a draft) — plus roll-ups `preCounsellingComplete` and `feedbackComplete` (both student+parent submitted). 404 if the student doesn't exist. |

`submittedByRole` (`STUDENT` vs `PARENT`) is derived automatically from `formType` —
not a request parameter — since each form type is filled by exactly one role.

`STUDENT_PROFILE` currently returns an empty question list on `GET .../{formType}` —
that content was modeled as first-class `Student` columns (father/mother details,
primary contact) instead of generic form questions; see `docs/db-design.md`.

**Workflow side effect**: finalizing (submit) both `PRE_COUNSELLING_STUDENT` and
`PRE_COUNSELLING_PARENT` for the same student advances their `workflowStatus` to
`PRE_COUNSELLING_FORMS_SUBMITTED` (only once both are in — submitting just one has no
effect).

**Project-window gate**: these forms are filled through a no-login link, so the write
endpoints (draft `PUT` and `submit`) are gated on the student's **Project window**. If
the project is `CLOSED` or past its `toDate` (end date — **inclusive of the whole day**,
so writes stay open through the end of that date and close at the start of the next day),
they return **403** with
`error.details.reason` = `PROJECT_CLOSED` \| `PROJECT_DELETED` \| `PROJECT_EXPIRED` (plus `projectId`,
`toDate`). Reads (`GET` template/submission/status) stay open so ended-cycle data is
still viewable.

## Assessment

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/assessment/questions` | List assessment questions for a cohort, ordered. Query: `cohort` (optional when a student is in scope — a STUDENT login, or staff passing `studentId` — then derived from the student's class/stream; staff without `studentId` must pass it), `studentId?` (staff), `section?` (`RIASEC` \| `BIG_FIVE` \| `APTITUDE` \| `COGNITIVE`). **`correctOption` is never included in the response** — it's the aptitude answer key and must not be exposed to whoever is taking the assessment. |
| GET | `/api/v1/assessment/stream-weights` | List every `StreamWeight` row (`id, mainStream, subStream, coreSubjects, electiveSubjects, explanation`), sorted by `mainStream, subStream`. `weights` (internal scoring config) is omitted. Read-only reference lookup backing the Counsellor Chart's Career Direction "Add Row" **Stream Fit** dropdown. Any authenticated user. |
| GET | `/api/v1/assessment/graduate-stream-weights` | List every `GraduateStreamWeight` row (`id, clusterHead, mainStream, subStream, specialisations, eligibility, keyExams, explanation`), sorted by `mainStream, subStream`. `weights` omitted. Backs the Career Direction "Add Row" **Graduation Fit** dropdown. Any authenticated user. |
| POST | `/api/v1/assessment/score-preview` | **Staff, dev/QA only.** Run the scoring engine over ad-hoc answers with **no student/attempt/persistence** — purely to inspect the report a given answer pattern produces. Body: `cohort, answers: [{ fieldKey, response, timeTakenMs? }]` (partial OK — unanswered Likert defaults to neutral, aptitude to incorrect), `durationMinutes?` (feeds the ORI band, default 30). Supplying `timeTakenMs` on every aptitude answer exercises Time-Consistency/composite ARI. Returns the full computed report. Backs the browser tester below. 404 for an unknown cohort. |
| POST | `/api/v1/assessment/attempts` | Start a new attempt, or resume the student's existing `IN_PROGRESS` one for the given cohort. Body: `studentId`, `cohort?` (omit it: the server picks the student's bank — see below). 200 either way (not 201 — may resume rather than create). 409 if the student already has a `SUBMITTED` attempt for this cohort. |
| GET | `/api/v1/assessment/attempts/{attemptId}` | Get an attempt with its answers (questions included, `correctOption` excluded). |
| PUT | `/api/v1/assessment/attempts/{attemptId}/answers` | Save/update answers ("Save Progress"). Body: `answers: [{ fieldKey, selectedOption, timeTakenMs? }]`. Upserts `AssessmentAnswer` rows; idempotent. 400 on an unknown `fieldKey`. 409 if the attempt is already submitted (locked). `timeTakenMs` (optional, non-negative int) is per-question elapsed time — send it on every aptitude question to enable Time-Consistency and the composite ARI. Omitting it on a later save of the same answer preserves the stored value; sending `null` clears it. |
| POST | `/api/v1/assessment/attempts/{attemptId}/submit` | Finalize an attempt. Validates every question in the cohort has an answer — 400 with `{ missingFieldKeys }` if not — then sets `status: SUBMITTED` + `submittedAt`, locks it, **and runs the scoring engine to compute + store the `AssessmentResult`**. 409 if already submitted. |
| GET | `/api/v1/assessment/attempts/{attemptId}/result` | Get the computed scoring report for a submitted attempt: 18 trait scores + grades, RIASEC/Big Five/Aptitude/Cognitive layer breakdowns with flags, Dominant Career Style (DCS) & Dominant Personality Style (DPS), Stream Fit (top 3), Graduation Pathways (top 3), Career Fit (top-6 domains with a representative career + top-3 industries), and the reliability dashboard (RVS, ACI, ORI, DC, and — once every aptitude answer carries `timeTakenMs` — TC and the composite ARI). 404 until the attempt is submitted. |

On submit, the scoring engine computes an `AssessmentResult` (see
`src/modules/assessment/scoring/`). **Fully computed today**: RIASEC / Big Five /
Aptitude / Cognitive trait scores, grades, tie-breaks and flags; DCS; DPS; Stream Fit;
Graduation Pathways; Career Fit (top-6 domains, each with a representative career picked
by highest AI-resilience, plus a top-3 industry rollup); and the RVS, ACI, ORI and
Difficulty-Consistency (DC) reliability measures. The reliability dashboard's Time-
Consistency (TC) and composite ARI (`DC×0.6 + TC×0.4`) activate as soon as every
aptitude answer on the attempt carries a `timeTakenMs`; until then they stay `null` and
`meta.pending` lists `"ari"`. See `docs/db-design.md`.

**Scoring tester (dev only):** with the API running (`pnpm dev`), open
`http://localhost:4000/dev/assessment` in a browser — a single self-contained page that
logs in, loads the question bank, lets you fill answers (with quick-fill / randomise
buttons), and renders the full computed report from `POST /assessment/score-preview`. No
student/attempt/DB writes. Served only when `NODE_ENV !== production`
(`public/assessment-tester.html`).

**Workflow side effect**: starting a student's first attempt for a cohort advances
`workflowStatus` to `ASSESSMENT_PENDING`; submitting it advances to
`ASSESSMENT_COMPLETED`.

**Project-window gate**: like the forms flow, the assessment is taken without a login, so
the write endpoints (start attempt, save answers, submit) are gated on the student's
Project window — **403** (`error.details.reason` = `PROJECT_CLOSED` \| `PROJECT_DELETED` \| `PROJECT_EXPIRED`)
once the project is closed or past its `toDate`. Reads (`GET` attempt/result) stay open.

## Career Library

Retrieval/search over the imported career library data (see `docs/db-design.md` →
"Career Library workbook import" for the data model and cross-table mapping). Reads =
any authenticated user; entry writes = staff, but only an admin's write reaches
`career_library_entries` directly (a counsellor's is staged in `CareerLibraryEntryProposal`
— see "Job role proposals" below).

Entries have a `status` (`DRAFT`\|`ACTIVE`). An admin's new entry defaults to `DRAFT` and is
hidden from the default (ACTIVE-only) list until published by `PATCH`-ing `status:ACTIVE` (a
job role proposal is always published `ACTIVE` on approval instead — see below).

**Normalized links (select-or-add).** Entrance exams, courses, and institutions/colleges
are **canonical lookup tables** linked to each career (many-to-many). On create/update,
`entranceExams` / `courses` / `institutions` each take an array where every item is
**either** an existing row `{ id }` **or** a new one `{ name, … }` (find-or-create). Feed
the dropdowns from the typeahead endpoints below. A `{ name, … }` item accepts the **full**
canonical field set — exams take `fullForm, conductingBody, officialWebsite, examMode,
frequency, applicableFor, subjectRequirements12th, applicationWindow`; courses take
`fullForm, durationYears, stream12thRequirements, relevantEntranceExams, programmesOffered,
topColleges, furtherStudyOptions`; institutions take `shortName, city, state, type, website,
entranceExamsRequired, programmesOffered, ranking, approxPlacementCtc`. On a name that **already exists** those
fields fill only columns that are still blank — an inline add while editing one job role never
overwrites reference data another role shares. (Editing a canonical row outright isn't exposed
yet; see the note in `docs/career-library-normalization-spec.md`.) (`topCompanies` and `certifications*`
remain free-text arrays for now; the old `String[]` exam/course columns are still
dual-written during the transition — see `docs/career-library-normalization-spec.md`.)

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/career-library` | Search/list entries. Query: `search?` (free text across jobRole/oneLineDescription and the taxonomy names), `clusterId?, industryId?, domainId?` (filter by taxonomy id at any level; combining `clusterId`+`industryId` ANDs them), `aiResilienceGrade?` (`LOW`\|`MEDIUM`\|`HIGH`\|`VERY_HIGH`), `status?` (`DRAFT`\|`ACTIVE`, defaults to `ACTIVE` — pass `DRAFT` to see an admin's own unpublished entries), `studentId?` (job roles published from a given student's Counsellor Chart — see `POST /api/v1/career-library` below), `page?` (default 1), `pageSize?` (default 20, max 100). Each entry includes its `domain` chain (`domain.industry.cluster`) so the cluster/industry/domain names are still present. Returns `{ data, pagination: { page, pageSize, total, totalPages } }`. **A counsellor-submitted job role is never in this table** — see `GET /career-library/proposals` below. |
| GET | `/api/v1/career-library/filters` | Filter-dropdown source, now backed by the taxonomy tables (live rows only): `clusters` / `industries` / `domains` as `{id, name}` objects (industries carry `clusterId`, domains carry `industryId` for cascading) plus the fixed `aiResilienceGrades` list. For a fully nested picker use `GET /career-taxonomy/tree`. |
| GET | `/api/v1/career-library/entrance-exams` | **Typeahead dropdown.** Canonical entrance exams. Query: `search?`, `level?` (`UG`\|`PG`), `domainId?`, `limit?` (default 50). `domainId` scopes the list to exams already linked to job roles in that domain ("what this domain already has"); 400 if it isn't a live domain. Omit it for the global list. Add `status?` (`DRAFT`\|`ACTIVE`, default `ACTIVE`) for the admin review queue — pickers show active rows only. Each row carries `status` + `submittedBy`. |
| GET | `/api/v1/career-library/institutions` | **Typeahead dropdown.** Canonical institutions/colleges. Query: `search?`, `domainId?`, `limit?`. Institutions are curated per job role — `domainId` scopes to institutions already linked to job role(s) in that domain ("what this domain's own job roles already have"); 400 if it isn't a live domain. Add `status?` (`DRAFT`\|`ACTIVE`, default `ACTIVE`) for the admin review queue — pickers show active rows only. Each row carries `status` + `submittedBy`. |
| GET | `/api/v1/career-library/courses` | **Typeahead dropdown.** Canonical courses. Query: `search?`, `level?`, `domainId?`, `limit?`. Courses are curated per job role — `domainId` scopes to courses already linked to job role(s) in that domain; 400 if it isn't a live domain. Add `status?` (`DRAFT`\|`ACTIVE`, default `ACTIVE`) for the admin review queue — pickers show active rows only. Each row carries `status` + `submittedBy`. |
| POST | `/api/v1/career-library/entrance-exams` | **Staff.** Propose a canonical entrance exam. Body: `{ name, level, … }` (same detail fields as the inline link item). A counsellor's lands `DRAFT`; an admin's is `ACTIVE` immediately. An existing row is reused + blank-filled, never duplicated. |
| POST | `/api/v1/career-library/courses` | **Staff.** Propose a canonical course. Body: `{ name, level?, … }`. Same publish rules. |
| POST | `/api/v1/career-library/institutions` | **Staff.** Propose a canonical institution. Body: `{ name, … }`. Same publish rules. |
| POST | `/api/v1/career-library/{entrance-exams\|courses\|institutions}/{id}/approve` | **Admin.** Publish a `DRAFT` row (flips it to `ACTIVE`). 409 if already active, 404 if missing. |
| POST | `/api/v1/career-library/{entrance-exams\|courses\|institutions}/{id}/reject` | **Admin.** Reject a `DRAFT` row — **hard delete**, no body. 409 if it's already `ACTIVE` (unpublish it first) or still linked to a job role (unlink first — the join table would cascade away silently). 404 if missing. |
| PATCH | `/api/v1/career-library/{entrance-exams\|courses\|institutions}/{id}` | **Admin.** Directly edit a canonical row — e.g. fixing a value entered wrong via the inline "add new" (unlike the find-or-create resolvers, this always writes every provided field, not just blank ones). All fields optional (same shape as the corresponding submit/link-item schema, minus `id`); omit a field to leave it unchanged. Includes `status` (`DRAFT`\|`ACTIVE`) as a manual publish/unpublish toggle. 409 on a clash with the entity's unique constraint (`name+level` for exams/courses, `name` for institutions), 404 if missing. |
| POST | `/api/v1/career-library` | **Staff.** Create an entry. Required: `domainId` (a live `CareerDomain` leaf — cluster/industry are derived from it; 400 if unknown or soft-deleted), `jobRole, aiResilienceGrade, aiResilienceComment, oneLineDescription`. Optional: `studentId` (added from that student's Counsellor Chart — the service 404s if the student doesn't exist and derives `projectId` from `Student.projectId` server-side; omit for the standalone Career Library admin screen), salary/qualification fields (incl. `qualification10th12th` and its `qualification10th12thExplanation`, `qualificationGraduationDefined`, `qualificationPGDefined`), `roleOverview`, `keySkills` (string list), `topCompanies`, `certifications*`, `status` (default `DRAFT`, admin-only meaning — see below), and the normalized links `entranceExams` / `courses` / `institutions` / `educationEntries` (each `[{ id } \| { name, … }]`; exam items need `level` when added by name, education items are `[{ id } \| { level, programme, description? }]`). Every one of these four link types is curated **per job role** — `courses`/`institutions` link straight onto this entry alone, same as `entranceExams`/`educationEntries` (see `docs/career-library-normalization-spec.md` §10). **Two different destinations through this one route:** an admin's payload is written straight into `career_library_entries` with whatever `status` they asked for (so `status:"ACTIVE"` puts it in the library in one call), and the response is the assembled entry; a counsellor's payload never touches that table at all — it's staged as a `CareerLibraryEntryProposal` instead (`status` is ignored), and the response is the proposal (see below). Either way, a given `studentId`/`projectId` is stamped on the row so `GET /api/v1/career-library?studentId=` (once published) and `GET /api/v1/career-library/proposals?studentId=` (while pending) can re-list "job roles added from this chart". |
| PATCH | `/api/v1/career-library/{id}` | **Admin.** Partial update (any create field, incl. `status` toggle). A provided `entranceExams`/`courses`/`institutions`/`educationEntries` array **replaces that entry's own links only** — never a sibling job role's, even under the same cluster/industry; omitting an array leaves it unchanged. Removing an id from any of these four arrays also deletes that master row (`EntranceExam`/`Course`/`Institution`/`EducationEntry`) if no job role anywhere still links it. **Clearing a value:** omitting a scalar leaves it unchanged, sending `null` clears it — accepted for every nullable column (`salaryIndia*`/`salaryGlobal*` text **and** numeric, `roleOverview`, `qualification10th12thExplanation`, `qualification10th12th`, `qualificationGraduation(Defined)`, `qualificationPG(Defined)`, `entranceExamsUGDescription`). Empty strings are still rejected; clear with `null`. `jobRole`, `domainId`, `aiResilienceGrade`, `aiResilienceComment` and `oneLineDescription` are NOT NULL and reject `null`. Clear a list by sending `[]`. 400 on an unknown link `id`. Sets `updatedBy`. 404 if not found. |
| DELETE | `/api/v1/career-library/{id}` | **Admin.** Delete an entry (cascades its own entrance-exam/course/institution/education links). Any of those master rows left with no remaining link on any job role is deleted too. 404 if not found. |
| GET | `/api/v1/career-library/{id}` | Get one entry. Includes the `domain` chain (`domain.industry.cluster`), the curated normalized links `linkedEntranceExams` / `linkedCourses` / `linkedInstitutions` / `linkedEducationEntries` — all four scoped to this job role alone — plus the legacy broad value-match view `relatedInstitutions` (by `domain.industry.name`) / `relatedCourses` (by `domain.industry.cluster.name`) / `relatedEntranceExams` (kept during transition). An admin's `DRAFT` entry is visible to staff only — a student fetching one gets 404. 404 if not found. |
| GET | `/api/v1/career-library/proposals` | **Staff.** List counsellor-submitted job role proposals awaiting review. Query: `search?`, `domainId?`, `studentId?` (scope to one Counsellor Chart), `page?`, `pageSize?`. **An admin sees every proposal (the review queue); a counsellor always sees only their own** (`submittedBy` = their own user id), regardless of `studentId` — this is how a chart re-lists "job roles I already added here" on a later visit. **Gated by Session 2 completion for the admin view only:** a proposal whose `studentId` points at a student who hasn't reached `workflowStatus: SESSION_2_COMPLETED` (or later) yet is excluded from what an admin sees — it never reaches the review-queue API surface until then; a proposal with no `studentId` (submitted outside the chart flow) is never gated. The submitting counsellor's own view is never gated, so a chart can keep re-listing its own pending submissions before Session 2 has happened. Each row is hydrated with `domain` (the taxonomy chain), `linkedEntranceExams`/`linkedCourses`/`linkedInstitutions`/`linkedEducationEntries` resolved from the ids the counsellor picked, `submittedBy` (the counsellor's user id) plus `submittedByName` (resolved `"First Last"`, server-side), `projectName` (the `Student.projectId` project's name, resolved server-side; `null` if `studentId` is null), and `session2Completed` (boolean; `null` if `studentId` is null) — `studentId`/`projectId` are plain columns already present on the row. Returns `{ data, pagination }`. |
| GET | `/api/v1/career-library/proposals/{id}` | **Staff.** Get one proposal, hydrated the same way as the list. 404 if not found. |
| PATCH | `/api/v1/career-library/proposals/{id}` | **Staff.** Edit a still-pending job role proposal — same body shape as `POST /api/v1/career-library`, minus `studentId` (fixed at submission) and `status` (meaningless for a proposal). The counsellor who submitted it may edit their own; an admin may edit any of them. 403 for any other counsellor. Link arrays (`entranceExams`/`courses`/`institutions`/`educationEntries`) are re-resolved the same way as on create — a provided array replaces the proposal's own id list, omitting one leaves it unchanged. Returns the updated (hydrated) proposal. 404 if not found. |
| DELETE | `/api/v1/career-library/proposals/{id}` | **Staff.** Withdraw a still-pending job role proposal. The counsellor who submitted it may delete their own; an admin may delete any of them. 403 for any other counsellor. Returns 204. 404 if not found. |
| POST | `/api/v1/career-library/proposals/{id}/approve` | **Super Admin.** Approve a job role proposal — one level up from a regular Admin, who may still add entries straight to the library themselves. Copies it into a **new** `career_library_entries` row (fresh id, `status:ACTIVE`, `createdBy` = the original submitter, `studentId`/`projectId` carried over unchanged), materializes `CareerEntranceExam`/`CareerCourse`/`CareerInstitution`/`CareerEducationEntry` for it directly (all four scoped to this new entry alone), then deletes the proposal. Returns the assembled entry (not the proposal). 404 if the proposal id doesn't exist (either already decided, or it was never a proposal — e.g. an admin's own entry id). |
| POST | `/api/v1/career-library/proposals/{id}/reject` | **Super Admin.** Reject a job role proposal — one level up from a regular Admin. **Deletes it permanently** (no body, nothing retained) — any canonical exam/course/institution the submission created along the way stays behind, reviewed on its own via the reference-data endpoints above. Returns `{ id, deleted: true }`. 404 if missing. |

## Career Taxonomy

Admin-managed classification hierarchy behind the career library: **Cluster → Industry → Domain**.
A `CareerLibraryEntry` references a `domainId` (the leaf). Reads = any authenticated user (feeds the
pickers); writes = **Admin**. Nodes are **soft-deleted** (`deletedAt`): a deleted node drops out of
the default lists/tree but its FK stays intact so existing job roles still resolve; restore reverses
it. Default lists show live rows only; pass `?includeDeleted=true` for admin management views.
Name uniqueness is enforced among **live** siblings, so a soft-deleted name can be reused (which then
makes restoring the original **409**). Ids may be cuid or uuid (backfilled rows).

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/career-taxonomy/tree` | Full live hierarchy `clusters → industries → domains` (nested `{id, name, …}`), for the cascading "add job role" picker. |
| GET | `/api/v1/career-taxonomy/clusters` | List clusters. Query: `includeDeleted?`. |
| POST | `/api/v1/career-taxonomy/clusters` | **Admin.** Create. Body: `{ name }`. 409 if a live cluster has that name. |
| PATCH | `/api/v1/career-taxonomy/clusters/{id}` | **Admin.** Rename (`{ name? }`). Renames propagate to all entries via the relation. 409 on clash, 404 if missing/deleted. |
| DELETE | `/api/v1/career-taxonomy/clusters/{id}` | **Admin.** Soft-delete. Returns the node with `deletedAt` set. |
| POST | `/api/v1/career-taxonomy/clusters/{id}/restore` | **Admin.** Clear `deletedAt`. 409 if a live cluster now holds the name. |
| GET | `/api/v1/career-taxonomy/industries` | List industries. Query: `clusterId?, includeDeleted?`. |
| POST | `/api/v1/career-taxonomy/industries` | **Admin.** Create. Body: `{ clusterId, name }`. 404 if the cluster is missing/deleted; 409 on duplicate name within the cluster. |
| PATCH | `/api/v1/career-taxonomy/industries/{id}` | **Admin.** Rename and/or re-parent (`{ clusterId?, name? }`). 409 on clash within the target cluster. |
| DELETE | `/api/v1/career-taxonomy/industries/{id}` | **Admin.** Soft-delete. |
| POST | `/api/v1/career-taxonomy/industries/{id}/restore` | **Admin.** Restore. 409 on name clash. |
| GET | `/api/v1/career-taxonomy/domains` | List domains. Query: `industryId?, includeDeleted?`. |
| POST | `/api/v1/career-taxonomy/domains` | **Admin.** Create. Body: `{ industryId, name }`. 404 if the industry is missing/deleted; 409 on duplicate name within the industry. |
| PATCH | `/api/v1/career-taxonomy/domains/{id}` | **Admin.** Rename and/or re-parent (`{ industryId?, name? }`). 409 on clash within the target industry. |
| DELETE | `/api/v1/career-taxonomy/domains/{id}` | **Admin.** Soft-delete. |
| POST | `/api/v1/career-taxonomy/domains/{id}/restore` | **Admin.** Restore. 409 on name clash. |

### Education Path

> **Publish model.** Education Path entries do **not** use the exam/course/institution review
> workflow. They carry the same `DRAFT`/`ACTIVE` flag a career entry does: a counsellor's
> addition lands `DRAFT`, an admin's is `ACTIVE`, and publishing is `PATCH { status: "ACTIVE" }`
> — there is no approve/reject pair and no rejection reason. Pickers show `ACTIVE` only; pass
> `status=DRAFT` to see what's unpublished.

The qualifications/programmes that lead into a career. A **global canonical lookup**, exactly
like entrance exams / courses / institutions: one row per `(level, programme)`, attached to job
roles through a join table, and **not** owned by a taxonomy node. `level` is one of
`CLASS_10_PLUS_2` \| `GRADUATE` \| `POST_GRADUATE` \| `CERTIFICATION_STUDENT` \| `CERTIFICATION_UG`.
`status` is the same `DRAFT` \| `ACTIVE` publish flag a career entry carries — `DRAFT` is not
offered in the pickers, and publishing is a plain `PATCH { status: "ACTIVE" }` (there is no
approve/reject review flow, and no soft delete: `DELETE` is permanent and cascades the links
from every job role using it). `(level, programme)` is unique in the database. The flat
`qualification*` /
`certifications*` strings on a career entry are the older free-text layer and are left untouched —
they hold descriptive prose, not a list.

Seeded from the career-library workbook: `pnpm db:seed:education` derives **439 programmes and
14,283 role links** (all `ACTIVE`) from the flat `qualification*`/`certifications*` columns.
`description` is filled per level from the matching explanation column —
`qualification10th12thExplanation`, `qualificationGraduationDefined`, `qualificationPGDefined`;
the two certification levels have no such column and carry none (see
`prisma/seed-education-path.ts` for exactly which columns are mined and which are skipped as
boilerplate). So a job role fetched from this API already carries its `linkedEducationEntries`.

Pass `?domainId=` to scope the picker to entries **already used by job roles in that domain** —
the same usage-based filter the exam/course/institution lookups take. That replaces the old
per-domain ownership: a domain no longer *owns* entries, it just has roles that link some.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/career-library/education` | List education path entries. Query: `search?`, `level?`, `status?` (`DRAFT` \| `ACTIVE`, default `ACTIVE`), `domainId?` (scope to entries used by roles in that domain — 400 if it isn't a live domain), `limit?` (default 50). Ordered by level then programme. |
| POST | `/api/v1/career-library/education` | **Staff.** Add an entry. Body: `{ level, programme, description?, status? }`. A counsellor's lands `DRAFT` and stays out of the pickers until an admin approves it (below); an admin's is `ACTIVE` immediately. 409 if that programme already exists at that level. |
| PATCH | `/api/v1/career-library/education/{entryId}` | **Admin.** Update `{ level?, programme?, description?, status? }` — this is also the publish step (`status: "ACTIVE"`). `description: null` clears it. 409 on a clash with another entry at that level, 404 if missing. |
| POST | `/api/v1/career-library/education/{entryId}/approve` | **Admin.** Approve a proposed entry — publishes the `DRAFT` to `ACTIVE` so it appears in the pickers. Equivalent to `PATCH … {status:"ACTIVE"}`, but the verb the review screen calls. 409 if already `ACTIVE`, 404 if missing. |
| POST | `/api/v1/career-library/education/{entryId}/reject` | **Admin.** Reject a proposed entry — **deletes it permanently**. Returns `{ id, deleted: true }`. 409 if it is already `ACTIVE` (unpublish it first) or if any job role still links to it (the `CareerEducationEntry` rows would cascade away silently — unlink them first). 404 if missing. |
| DELETE | `/api/v1/career-library/education/{entryId}` | **Admin.** **Permanent** delete — the `CareerEducationEntry` links from every job role using it cascade away. Returns `{ id, deleted: true }`. 404 if missing. |

## Sessions

Implements the blind, first-available-slot booking flow resolved in
`docs/session-scheduling-use-cases.md`. Institutes upload counsellor availability as a
discrete, per-date slot sheet once at project creation; Session 1 & 2 are booked
together, blind (no counsellor shown), with Session 2 locked to Session 1's assigned
counsellor and at least 2 calendar days later. No auth/role gating is implemented yet —
these endpoints are open like the rest of the API.

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/sessions/slots/import` | One-time bulk import of a project's counsellor slot sheet. Body: `projectId, slots: [{ counsellorId, date, startTime, endTime }]`. 409 if the project already has slots imported (single upload, ever). 400 if any `counsellorId` isn't assigned to the project via `ProjectCounsellor`. |
| POST | `/api/v1/sessions/slots` | Add slots to an existing project's inventory after the initial import (e.g. a counsellor assigned later needs availability). Body: `projectId, counsellorId, slots: [{ date, startTime, endTime }]`. A row colliding with an existing slot for that counsellor (globally unique `counsellorId`+`slotDate`+`startTime`, not per-project) or duplicated within the payload is **skipped, not fatal** — the rest of the batch still lands. Response: `{ added, skipped: [{ date, startTime }] }`. 400 if the counsellor isn't assigned to the project. Admin-only. |
| GET | `/api/v1/sessions/slots` | List counsellor slots (oversight). Query: `projectId?, counsellorId?, status?` (`OPEN`\|`BOOKED`). Nests `counsellor: { id, counsellorCode, mobile, user }`. |
| DELETE | `/api/v1/sessions/slots/:id` | Delete a single open slot. Admin-only. |
| GET | `/api/v1/sessions/students/{studentId}/booking-options` | Blind Session 1 options — deduped `{ slotDate, startTime, endTime }` list across all open slots for the student's project. Query: `sessionNumber` (`SESSION_1`\|`SESSION_2`). For `SESSION_2`, pass either `session1Date, session1StartTime` (resolves the counsellor that pick would assign — first-available, upload order — and returns only that counsellor's remaining open slots at least 2 calendar days after `session1Date`) **or** `rescheduleSessionId` (an existing `SESSION_2` belonging to this student, for rebooking it solo once Session 1 is already booked — the `session1Date`/`session1StartTime` form can't discover the counsellor at that point since Session 1's own slot is `BOOKED`, not `OPEN`; locks to that Session 2's already-assigned counsellor's other open slots, ≥2 calendar days after the student's active Session 1 — 404 if the session isn't this student's `SESSION_2`, 400 if Session 1 isn't booked yet). For `SESSION_1`, optionally pass `rescheduleSessionId` (an existing `SESSION_1` belonging to this student) to lock the preview to that session's already-assigned counsellor's other open slots (plus the 2-day gap against Session 2, if booked) instead of the blind fresh-booking list — 404 if the session isn't this student's `SESSION_1`. |
| POST | `/api/v1/sessions/students/{studentId}/book` | Book Session 1 & 2 together, atomically. Body: `session1: { date, startTime }, session2: { date, startTime }`. Blind-assigns the counsellor from the first-available slot matching the Session 1 pick; Session 2's pick must belong to that same counsellor and be ≥2 calendar days later. Requires `workflowStatus >= ASSESSMENT_COMPLETED` — 400 otherwise. 409 if the student already has an **active** (non-`CANCELLED`) session, or if either slot was claimed by someone else in a race. If both existing sessions are `CANCELLED` (see `/restart` below), reactivates those rows in place instead of erroring — a fresh start: `studentRescheduleUsed` and no-show flags are all cleared. Advances `workflowStatus` to `SESSION_SCHEDULED`. Sends `SESSION_SCHEDULED_CONFIRMATION_STUDENT`/`_PARENT`/`_COUNSELLOR` emails. |
| GET | `/api/v1/sessions/students/{studentId}` | List a student's sessions (dashboard cards). |
| POST | `/api/v1/sessions/students/{studentId}/restart` | **Option B** (`docs/Session Handling_Cancellation  Rescheduling.pdf` §1) — cancels Session 1 and Session 2 together, releasing both slots, so the student can rebook fresh via `booking-options`/`book` above (a brand-new blind counsellor assignment, not locked to the old one). 404 if there's no Session 1; 409 if Session 1 has already started (`COMPLETED`, or either party has a join timestamp) or both sessions are already `CANCELLED`. Sends `SESSION_CANCELLED_STUDENT`/`_PARENT`/`_COUNSELLOR` for each session cancelled. |
| POST | `/api/v1/sessions/students/{studentId}/detach` | **Admin only.** Detaches a student from their counsellor so both sessions can be reassigned — cancels Session 1 and Session 2 together (Session 2 must stay with Session 1's counsellor), releases both slots, and rolls `workflowStatus` back to `ASSESSMENT_COMPLETED`. Unlike `/restart` it works even after Session 1 has started or been `COMPLETED`, but only while `workflowStatus` is between `SESSION_SCHEDULED` and `COUNSELLOR_FEEDBACK_REPORT` (Session 2 not done yet) — 409 from `SESSION_2_COMPLETED` onward (incl. the feedback stages), if Session 2 is `COMPLETED`, or if there are no active sessions. Reactivating the cancelled rows on rebooking also clears `notes` and `dayReminderSentAt`. Doesn't touch the `CounsellorChart` (per student, not per counsellor). Sends `SESSION_CANCELLED_*` for each session cancelled. |
| GET | `/api/v1/sessions/counsellors/{counsellorId}` | List a counsellor's sessions (dashboard). Query: `status?`. |
| GET | `/api/v1/sessions/counsellors/{counsellorId}/my-students` | "My Students" — every student across the projects this counsellor is assigned to (via `ProjectCounsellor`), **not** just students they already have a booked session with. Query: `projectId?` (400 if the counsellor isn't assigned to it), `workflowStatus?`. Each entry: `id, studentCode, firstName, lastName, email, mobile, class, division, fatherName, motherName, parentMobile, parentEmail, workflowStatus, formsSubmitted, totalForms (4), assessmentSubmitted, sessions` (`sessions` is scoped to this counsellor — empty until they're actually assigned via a booked session). `formsSubmitted`/`totalForms` count `PRE_COUNSELLING_STUDENT`/`PRE_COUNSELLING_PARENT`/`FEEDBACK_STUDENT`/`FEEDBACK_PARENT` submissions — `STUDENT_PROFILE` isn't included (it's tracked via `workflowStatus`, not a form submission). |
| POST | `/api/v1/sessions` | Admin manual creation for edge cases outside self-service booking — bypasses the slot inventory entirely. Body: `studentId, counsellorId, sessionNumber, date, startTime, endTime`. If the student already has a `CANCELLED` session for that `sessionNumber`, this **reactivates that row in place** (new counsellor/date/time allowed, cancellation + join/no-show fields cleared) rather than inserting a second row — `@@unique([studentId, sessionNumber])` only allows one row per session number, so this is how an admin re-books after a cancellation with a different counsellor. 409 if an existing `SCHEDULED`/`COMPLETED` session for that number is still active. **Emails** (after the row commits, best-effort — an email failure never fails the request; nothing is sent on a 400/409): `SESSION_SCHEDULED_CONFIRMATION_STUDENT` to the student, `_PARENT` to `parentEmail` (skipped if unset), `_COUNSELLOR` to the assigned counsellor — the same three `POST /sessions/students/{studentId}/book` sends. Sent for `SESSION_2` and for a reactivated `CANCELLED` row too; the copy says which session number. |
| GET | `/api/v1/sessions` | Admin oversight list. Query: `projectId?, studentId?, counsellorId?, status?, from?, to?` (date range on `scheduledDate`), `noShow?` (`STUDENT`\|`COUNSELLOR` — filters to sessions where that party's no-show flag is set; the operational-metric read for the monthly availability review). Every session response (this and every other session read/write endpoint) nests `student: { id, studentCode, mobile, whatsappNumber, parentEmail, parentMobile, user }` — `whatsappNumber` falls back to `mobile` when the student has no separate WhatsApp number recorded, rather than coming back `null`. It also nests `counsellor: { id, counsellorCode, meetingLink, mobile, user }` directly — `mobile` is included here (not just on `GET /counsellors?projectId`) so a session/slot's counsellor contact is available even for a manually-booked session whose counsellor was never formally assigned to the project via `ProjectCounsellor` and therefore wouldn't appear in that directory response. |
| GET | `/api/v1/sessions/{id}` | Get one session. Staff, or the session's own student (e.g. resolving the counsellor/report link from a report-generation page — not gated on Session 2 or Feedback). |
| POST | `/api/v1/sessions/{id}/join` | "Join Now" — records `studentJoinedAt`/`counsellorJoinedAt` and returns `meetingLink`, always the assigned counsellor's own `Counsellor.meetingLink` (no per-session link — there's no `PATCH .../meeting-link` route; set it once on the counsellor instead). Body: `{ role }` (`STUDENT`\|`COUNSELLOR`). Window: from 10 minutes before `startTime` through `endTime`; 400 outside that window. Joining `SESSION_2` 409s until the student has a `studentJoinedAt` on their `SESSION_1` row — **not** until `SESSION_1.status === "COMPLETED"`. **Whichever join is second marks the session `COMPLETED` and advances `workflowStatus`** (`SESSION_1_COMPLETED`/`SESSION_2_COMPLETED`) inline, in the same request/transaction as that join write — see `.../complete` below, which this supersedes as the normal path. A `STUDENT` join also emails the parent (`SESSION_JOINED_PARENT`); a `COUNSELLOR` join doesn't notify anyone. Completing Session 2 this way also fires the same `FEEDBACK_REQUEST_PARENT` email as `.../complete`. |
| POST | `/api/v1/sessions/{id}/complete` | Marks the session `COMPLETED` and advances `workflowStatus` to `SESSION_1_COMPLETED`/`SESSION_2_COMPLETED` — **superseded by `.../join` above as the normal trigger** (a session completes as soon as both parties join, no separate call needed); kept as a manual staff/admin correction tool. **Idempotent**: a no-op (200, session returned unchanged) if the session is already `COMPLETED`, rather than a 409. Same `SESSION_2` needs-Session-1-attended 409 as `.../join` otherwise. Completing Session 2 also emails the parent (`FEEDBACK_REQUEST_PARENT`) a link to their feedback form — parents have no login, so this is their only way in; there's no equivalent auto-send to the student, who sees the pending form in-app once logged in. |
| PATCH | `/api/v1/sessions/{id}/notes` | Counsellor adds/updates session notes — independent of the booking/join flow. Body: `{ notes }`. |
| POST | `/api/v1/sessions/{id}/reschedule` | Move to a new date/time for the same (already-locked) counsellor. Body: `{ date, startTime, initiatedBy }` (`STUDENT`\|`ADMIN` — no `COUNSELLOR` option; a counsellor who needs a session moved contacts Admin manually, who reschedules on their behalf via `ADMIN`). `STUDENT`-initiated requests are rejected within 24 hours of the current `startTime`, **and** rejected if `studentRescheduleUsed` is already true ("only 1 self-service reschedule per session" — `docs/Session Handling_Cancellation  Rescheduling.pdf` §1 Option A; contact Admin for further changes). Neither check applies when reactivating a `CANCELLED` session (its old date is no longer meaningful) or to `ADMIN`-initiated moves. Re-validates the ≥2-day gap against the student's other session — direction-aware, not just an absolute gap: `SESSION_1`'s new date must stay ≥2 days *before* `SESSION_2`'s, and `SESSION_2`'s must stay ≥2 days *after* `SESSION_1`'s, so a reschedule can't invert which physical session is chronologically first (`sessionNumber` is a fixed curriculum-stage label, never recomputed from date — see `completeSession`'s workflow-status mapping and the "Session 2 locked until Session 1 complete" rule, both keyed off the label). 400 if the move would invert the order. Releases the old slot back to `OPEN`, claims the new one. Also works on a `CANCELLED` session — reactivates it back to `SCHEDULED` (clearing `cancellationReason`/`cancellationNotes`, and resetting `studentRescheduleUsed` to false — a fresh start), still locked to the same counsellor. 409 if the session is `COMPLETED`. Sends `SESSION_RESCHEDULED_STUDENT`/`_PARENT`/`_COUNSELLOR` — the assigned counsellor is notified regardless of who initiated the move. |
| POST | `/api/v1/sessions/{id}/cancel` | Cancels a session and releases its slot back to `OPEN`. Body: `{ reason, notes?, initiatedBy }` (`initiatedBy`: `STUDENT`\|`COUNSELLOR`\|`ADMIN`; `reason`: `STUDENT_UNAVAILABLE`\|`COUNSELLOR_UNAVAILABLE`\|`INSTITUTION_REQUEST`\|`OTHER`). Sends `SESSION_CANCELLED_STUDENT`/`_PARENT`/`_COUNSELLOR` — the assigned counsellor is notified regardless of who initiated the cancellation. |
| POST | `/api/v1/sessions/{id}/no-show` | **Staff.** Explicitly mark a party as having missed the session — "the counsellor marks 'Student did not join' from their session screen at or after the scheduled time" (`docs/Session Handling_Cancellation  Rescheduling.pdf` §2/§4). Body: `{ party }` (`STUDENT`\|`COUNSELLOR`). 400 before the session's `startTime`; 409 if the session isn't `SCHEDULED`. Doesn't change `status` — a no-show is a fact about what happened, not a cancellation. Idempotent per party (a repeat call is a no-op, no duplicate alerts). `party: STUDENT` emails `ADMIN_NOTIFICATION_EMAIL` (`SESSION_STUDENT_NO_SHOW_ADMIN`) and stops there — the reschedule prompt waits for the next endpoint. `party: COUNSELLOR` emails Admin (`SESSION_COUNSELLOR_NO_SHOW_ADMIN`) **and** immediately emails the student an apology + reschedule prompt (`SESSION_COUNSELLOR_NO_SHOW_STUDENT`) — no Admin gate, so the student isn't left waiting. |
| POST | `/api/v1/sessions/{id}/no-show/reschedule-prompt` | **Admin only.** "Once Admin permits, the system triggers a reschedule prompt to the student" — this call *is* that permission (no separate persisted approval flag). 400 if the session isn't flagged `studentNoShow`. Sends `SESSION_MISSED_STUDENT` to the student. Re-callable (each call re-sends). |
| POST | `/api/v1/sessions/{id}/send-day-reminder` | Manually triggers the same-day reminder email to student + parent + counsellor (`SESSION_1_DAY_REMINDER_*` / `SESSION_2_DAY_REMINDER_*`, `*` = `STUDENT`\|`PARENT`\|`COUNSELLOR`). No scheduler/cron exists to fire this automatically — same gap as the rest of the Email module. Body: `{ portalLink? }`. |

**No-show tracking**: `studentNoShow`/`counsellorNoShow` are reconciled lazily — the
first read of a `SCHEDULED` session after its `endTime` has passed, with no matching
join timestamp, flips the flag (best-effort, doesn't block the read).

**Note**: `meetingLink` is a static field set once on the `Counsellor` record, not
generated per session — there's no Calendly/Google Meet integration and none is
planned.

## Counsellor Chart

The counsellor's working chart for a student — assembled live from the student profile,
both pre-counselling questionnaires (student + parent, side by side), the assessment
result, and flagged mirror pairs — plus the counsellor's own saved inputs. See
`docs/6.Class 910_Counsellor Form Chart.pdf`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/counsellor-chart/students/{studentId}` | **Student-or-staff**, ownership-guarded (a student may only read their own chart; staff may read any). Assemble the full chart: `ourChampion` (profile), `academicRecord`, `preCounselling` (4 sections of student-vs-parent parameter rows), `assessment` (the computed report), `flaggedMirrorPairs` (strong/gap-0 contradictions only), `entranceExamsTable`/`collegesTable` (counsellor-edited if saved, else computed live — see below), and `counsellor` (saved notes/SCRI/ratings/roadmap grid/career DNA narrative/why-this-stream text/the 4 other Career Direction tables). It's all the student's own data — no different from what `POST /accept` already hands back to them in full once the chart is finalized — this just makes the same read available earlier too. For MCQ_SINGLE/MCQ_MULTI/MATRIX pre-counselling questions, `parameters[].student`/`.parent` are resolved against `FormQuestion.options` — option labels, not raw stored codes (a MATRIX sub-field is resolved against that sub-field's own options). Lazily creates an empty chart row if none exists. 404 if the student doesn't exist. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| PUT | `/api/v1/counsellor-chart/students/{studentId}` | Partial save of counsellor-authored content. Body (all optional): `notes` (`[{ code: "A1".."H4", body }]`, ≤10 lines each), `scri` (`{ confidence, reasonedThinking, reducedAnxiety, selfAwareness, careerCuriosity, decisionOwnership }`, each 1–4 — band recomputed), `academicTrend`, `alignmentRating`, `strengths`/`hobbies`/`careerShortlist`, `roadmapGrid` (9 plain strings: `nowSkills, nowActivities, nowHabits, c11Stream, c11Exams, c11Electives, afterDegrees, afterCertifications, afterAbroad`), `careerDnaNarrative` (5 plain strings: `dnaDefinition, careerStyleReveals, personalityStyleReveals, thinkingModeReveals, aptitudeProfileReveals`), `whyThisStream` (`{ whyThisStream1, whyThisStream2 }`), `lastEditedBy`, and the 6 Career Direction tables — `entranceExamsTable`, `collegesTable`, `streamFitTable`, `graduationTable`, `careerCompassClusterTable`, `careerCompassTable` (each the **entire resulting array** — system rows that survived a counsellor's delete plus any added rows; "last full array wins", no per-row diffing; an empty array is a valid "all rows deleted" state, not an omission — see below). Each row may carry `isManualEntry: true` (free-text, not picked from the career library); a manual-entry row without an `addedAt` gets one stamped with the current server time on this save, and a row that already has one keeps it — so `addedAt` reflects when that specific row was added, not the chart's last-save time (surfaced on `GET /counsellor-chart/manual-entries` above). These three text groups are free-text pass-throughs — no scoring or cross-validation. A save carrying **real content** advances the student's workflow to `COUNSELLOR_FEEDBACK_REPORT` (a save with only `lastEditedBy` does not). **409 once the student has accepted the report/chart** (`CounsellorChart.acceptedAt` set) — acceptance locks the chart from further edits, no staff override; nothing else is written on a locked save. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| POST | `/api/v1/counsellor-chart/students/{studentId}/finalize` | Finalize the chart: stamps `finalizedAt` (surfaced as `meta.finalized` on the report) and advances the workflow to `COUNSELLOR_FEEDBACK`. Body (optional): `{ finalizedBy }` — same audit stamp as `lastEditedBy`. **Idempotent** — re-finalizing keeps the original timestamp. 400 if the chart has no counsellor content yet. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| POST | `/api/v1/counsellor-chart/students/{studentId}/accept` | **Student-only — no staff bypass**, unlike most student self-service endpoints (ownership-guarded on top: a student may only accept their own chart). The student's acknowledgement of the finalized chart — stamps `acceptedAt` (returned as `counsellor.acceptedAt`, alongside `counsellor.finalizedAt`). Distinct from `finalizedAt`: that's the counsellor's "I'm done" stamp, this is the student's own. **This is what gates the chart's career-library job-role proposals into the Super Admin's pending queue** — see `GET /career-library/proposals` above — **and locks the chart from any further counsellor edits** (`PUT` above 409s afterward; no admin unlock). **Idempotent** — re-accepting keeps the original timestamp. 400 if the chart hasn't been finalized yet. 403 for any non-`STUDENT` caller. |
| POST | `/api/v1/counsellor-chart/students/{studentId}/mirror-pair-amendments` | Amend a flagged mirror-pair answer. Body: `{ questionCode, amendedOption (1–5), counsellorId? }`. Overrides the student's response (original preserved) and **re-runs the full scoring engine**, returning the recomputed `AssessmentResult`. 400 if `questionCode` isn't a mirror-pair question; 404 if the student has no submitted assessment. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| DELETE | `/api/v1/counsellor-chart/students/{studentId}/mirror-pair-amendments/{questionCode}` | Revert an amendment to the student's original answer and re-score. Returns the recomputed `AssessmentResult`. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| GET | `/api/v1/counsellor-chart/manual-entries` | **Super Admin only.** Flat array of every free-text (`isManualEntry: true`) row a counsellor has added across the 6 Career Direction tables (below), across **all** students — `{ id, studentId, studentName, tableLabel, fields, addedBy, addedAt }`, where `tableLabel` is one of the 6 table titles verbatim, `fields` is the row's own fields minus `id`/`isManualEntry`/`addedAt`, `addedBy` is `chart.lastEditedBy`, and `addedAt` is the row's own server-stamped timestamp (see the `PUT` below) — falls back to `chart.updatedAt` only for rows written before this per-row stamp existed. No pagination. |
| DELETE | `/api/v1/counsellor-chart/manual-entries/{id}` | **Super Admin only.** The "Close" action on a manual-entry review row — `{id}` is the row's own `id` from the flat list above. Scans all 6 Career Direction tables across every student for a row with that id and `isManualEntry: true`, and removes just that row from its array (the rest of the array, and every other column, is untouched). `204` on success, `404` if the id isn't found in any student's arrays (already deleted, or a bad id). |

**Career Direction tables (Step 3 / Section C).** 6 tables, each a counsellor-edited JSON array on `CounsellorChart`: "Career Compass (Indicative Clusters)" (`careerCompassClusterTable` — add-disabled by design, delete only), "Career Compass (Target Roles & Compensation)" (`careerCompassTable`), "Assessment Result View — Stream Fit & Pathways" (`streamFitTable`), "Graduation Fit" (`graduationTable`), "Colleges After Class 11&12" (`collegesTable`), "Entrance Exams" (`entranceExamsTable`). `null`/absent (returned under `counsellor.*` for the last 4) means no counsellor edits yet; `entranceExamsTable`/`collegesTable` are the two exceptions — returned at the top level of the GET response, computed live from `assessment.careerFit.top3Industries` (not `graduationPathways` — its `mainStream`/`subStream` taxonomy has no live link into the Career Library) by resolving each top industry to its `CareerIndustry` row and pulling ACTIVE `EntranceExam`s linked to that industry's job roles and ACTIVE `Institution`s linked to the industry directly, deduped across the top 3, capped to the top 6 of each (ranked by their industry's fit-order, then alphabetically — same top-N treatment as `top6Domains`), until the counsellor's first edit is saved (`src/modules/counsellor-chart/entrance-exams-colleges.ts`); empty (not null) until the student has a submitted assessment with library data to score `careerFit` against. Item shapes: `entranceExamsTable` — `{ id, fullName, conductingBody, level, applicableFor, subjectRequirements, examMonth, urlLink, isManualEntry? }`; `collegesTable` — `{ id, collegeName, location, type, course, entranceExam, ranking, website, isManualEntry? }`; `streamFitTable` — `{ id, mainStream, subStream, coreSubjects, electives, explanation?, streamRequirement?, gradingLevel?, meaning?, isManualEntry? }`; `graduationTable` — `{ id, cluster, mainStream, subStream, specialization, reasoning, keyExams, isManualEntry? }`; `careerCompassClusterTable` — `{ id, cluster, industry, domain, streamRequirement, gradingLevel, meaning, isManualEntry? }` (this table itself stays counsellor-edited, not server-computed like the two above, but `assessment.careerFit.top3Industries` now carries a `streamRequirement` string per entry — see `docs/frontend-integration-guide.md` — for the frontend to prefill this column when seeding rows from the assessment); `careerCompassTable` — `{ id, domain, role, whyItFits, topEmployers, aiResilience, salaryIndia, salaryAbroad, isManualEntry? }`. No max-rows-per-table validation server-side — the frontend gates that.

## SCRI Band Guidance

Static reference data (4 rows, one per SCRI band) — not scoped to a student, so a
standalone lookup rather than embedded in every Counsellor Chart response. The frontend
independently computes a student's `band`/`label` from their SCRI total (see
`counsellor.scri` on the Counsellor Chart GET above); this endpoint only supplies the
guidance text per band. Any logged-in role; a good candidate for the frontend to fetch
once and cache client-side.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/scri-band-guidance` | `{ data: [{ band, score: { min, max }, label, labelMeaning, forStudents, tipsForStudents, tipsForParent }] }`, one row per band (1–4), ordered by band. `score.min`/`score.max` are the real numeric SCRI-total cutoffs from `src/modules/counsellor-chart/scri.ts` (`SCRI_BANDS`) — band 1 is `6–10`, not `0–10`. |

## Feedback (Counsellor Satisfaction Score)

Computes the Counsellor Satisfaction Score from the post-counselling feedback forms
(submitted via the Forms API as `FEEDBACK_STUDENT` / `FEEDBACK_PARENT`). Read-only —
the numbers are derived on demand from submitted forms per
`docs/10.Class 910_Feedback Form_Rating Methodology.pdf`; nothing is stored. Student
feedback is weighted 80%, parent 20%; each form's sections carry fixed weights.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/feedback/students/{studentId}/score` | One student's **Final Score %**. Returns section-by-section breakdown (average, %) for both forms, `student`/`parent` weighted score %, `finalPercent` (student×0.8 + parent×0.2), and the mapped `band` + `incentive`. **Both** feedback forms must be *submitted*; if not, returns `{ complete: false, missingForms: [...] }` (200, not an error). 404 only if the student doesn't exist. |
| GET | `/api/v1/feedback/counsellors/{counsellorId}/score` | The counsellor's **Overall Score %** — the average of their students' complete-pair Final Score %s (students linked via `Session`). Returns `totalStudents`, `includedStudents`, `excludedStudents` (incomplete pairs, excluded), the per-student `sessions` list, and `overall` (`overallPercent` + `band` + `incentive`), or `overall: null` if no student has a complete pair. |

Performance bands (applied to Final/Overall %): **90–100** Top Performer (₹1,000) ·
**80–89** Strong Performer (₹750) · **70–79** Needs Improvement (₹500) · **<70**
Critical (₹0). Lower-inclusive/upper-exclusive, top band fully inclusive.

## Reports

Assembles the student assessment report as one structured JSON payload — the frontend
renders the print/PDF view from it. Nothing new is computed here; it composes the already-
stored `AssessmentResult` report, the counsellor-authored `CounsellorChart` narrative, and
the feedback score into the report's sections. Access: student-or-staff, and a `STUDENT`
token may only read their own (it's the student-facing deliverable).

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/reports/students/{studentId}/assessment` | The full student assessment report. Returns `student` (name, code, institute/class/division, workflowStatus), `championProfile` (DCS + DPS), `traitMap` (RIASEC / Big Five / Aptitude / Cognitive layers + flat 18-trait map), `careerCompass` (Career Fit top-6 domains with representative careers + top-3 industries — any job role a counsellor added to this student's Counsellor Chart takes a priority seat in the top-6, ahead of and bumping the lowest-priority computed fits, flagged `addedByCounsellor:true`), `streamFit`, `graduationPathways`, `reliability` (RVS/ACI/ORI/DC, plus TC and the composite ARI once every aptitude answer carries `timeTakenMs`), `counsellorNarrative` (chart strengths/hobbies/shortlist/SCRI/notes, or `null` if none authored), `feedback` (score or `{ complete:false }`), `accepted`/`acceptedAt` (the student/parent's acceptance of the report — see `POST .../accept` below), and `meta` (cohort, `assessmentSubmittedAt`, `finalized`, engine `pending` list). **404 until the student has a computed assessment result.** When the **student** fetches their own report and they are at `STUDENT_PARENT_FEEDBACK`, the case is closed (`workflowStatus` → `CLOSED`) — receiving the report is the last step. A staff fetch is a read, and never closes a case. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| GET | `/api/v1/reports/students/{studentId}/summary` | **Student dashboard.** Compact read-only slice of the same report: `{ studentId, workflowStatus, available, finalized, accepted, acceptedAt, assessmentSubmittedAt, championProfile, topIndustries, topCareers, topStreams, topGraduationPathways }` (`topIndustries` = `careerCompass.top3Industries`, `topCareers` = `careerCompass.top6Domains` (each card carries a `cardKey` — `industry|domain|jobRole`, lower-cased; also on the full report's `careerCompass.top6Domains` — used by the portfolio wish list), `topStreams` = `streamFit.top3`, `topGraduationPathways` = `graduationPathways.top3` — counsellor chart edits included). **Never closes the case** (unlike a student's fetch of `/assessment`), so it's safe to call on every dashboard load. Before the assessment is scored: `200` with `available:false`, `championProfile:null` and empty arrays (not 404). Student (own only, 403 otherwise) or staff. **A COUNSELLOR login is limited to students it has a session with (the same set `GET /students` returns); any other student is a `404`.** |
| POST | `/api/v1/reports/students/{studentId}/accept` | **Student-only — no staff bypass** (403 otherwise), same as `POST /counsellor-chart/students/{id}/accept`: this is deliberately not a staff-callable action, since accepting also locks the chart. The student accepts the finalized report. Returns `{ acceptedAt }`. 404 if there's no computed assessment result yet (same "not ready" condition as the GET above); 400 if the counsellor hasn't finalized the chart yet (`POST /counsellor-chart/students/{id}/finalize`). Idempotent — re-accepting returns the original `acceptedAt` rather than erroring. Backed by the same `CounsellorChart.acceptedAt` stamp as `POST /counsellor-chart/students/{id}/accept` — accepting the report and accepting the chart are the same student action, and both routes read/write the one field, and both lock the chart. |

## Career News

Career Library dashboard news feed. Every logged-in user reads; only the **Super Admin** posts or deletes.

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/career-news` | Any authenticated user. All items, newest first: `[{ id, heading, description, link (`""` when none), imageUrl, postedAt }]`. Search/featured-item logic is client-side. |
| POST | `/api/v1/career-news` | **Super Admin.** Body `{ heading (≤140), description, imageUrl, link? }`. `link` is optional (omit, `null` or `""` = no link, returned as `""`); when given it must be `http(s)://` (anything else → 400). `imageUrl` is an `http(s)` URL **or** a small (~2MB) `data:image/(png\|jpeg\|webp\|gif);base64,…` URL — there's no file storage yet, so the UI's uploaded file goes through as a data URL (SVG is rejected). `postedAt` is set by the server. `201` with the item. |
| DELETE | `/api/v1/career-news/{id}` | **Super Admin.** `204`; `404` if unknown. No edit endpoint (the UI has none). |

## Ask Us

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/ask-us` | **Student or Counsellor** (other roles 403). Body `{ question }` (required, ≤500). Records the question and emails it to the Ask Us inbox (`ASK_US_INBOX_EMAIL`, default `contact@designdestiny.org`) via the `ASK_US_QUESTION` template with the asker's **login email as reply-to**. `201` `{ id, submittedAt, replyTo }`. `429` after 5 questions in an hour from one login. `502` if the email couldn't be sent — the question is still stored (`emailSentAt` null) but the UI must not show "we'll reply". No read endpoint: answers happen by email. |

## Career Portfolio

The logged-in student's own portfolio, **student-only** (other roles 403). Always "me" — resolved from the token, no student id in the path. Mounted at `/api/v1/students/me/portfolio` (declared before `/students/:id`).

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/students/me/portfolio` | `{ items: [{ id, category, title, description, tags, date }], wishList: [key, key] }`. Items newest first. `wishList` is always two strings, `""` = empty slot. |
| POST | `/api/v1/students/me/portfolio/items` | Body `{ category, title, description?, tags?, date }`. `category`: `certifications` \| `projects` \| `competitions` \| `skills` \| `activities` \| `achievements` (lowercase, as the UI uses). `title` 1–80, `description` ≤240 (default `""`; optional for skills), ≤6 unique `tags` (≤40 chars each), `date` = `YYYY-MM`. Max 200 entries per student (400 beyond). `201` with the item. |
| PATCH | `/api/v1/students/me/portfolio/items/{itemId}` | Any subset of `title`/`description`/`tags`/`date` (at least one). **Category can't change.** `404` for another student's entry. |
| DELETE | `/api/v1/students/me/portfolio/items/{itemId}` | `204`; `404` for another student's entry or an unknown id. |
| PUT | `/api/v1/students/me/portfolio/wish-list` | Body `{ wishList: [key, key] }` — exactly two strings, `""` = empty slot, the same non-empty key can't fill both (400). Replaces the whole list; returns `{ wishList }`. Each key is a career card's **`cardKey`** (see Reports → summary). Keys aren't validated against the report, so a card the counsellor later removes just stops matching. |

## Email

Sends transactional email via a configurable provider (`EMAIL_PROVIDER` env var —
`console` logs instead of sending, the local-dev default; `mailgun` sends for real
through Mailgun's API). 40 templates: the 9 kREATE lifecycle communications from
`docs/11.Class 910_Communication EMail Templates.pdf`, plus 31 reminder/session-status
templates that are the email equivalents of `docs/Class 910_Workflow Prompts for
Watsapp.xlsx` (that sheet is WhatsApp copy — WhatsApp sending itself isn't
implemented). **Full reference, including every `templateKey` and its required `data`
fields: [`src/modules/email/README.md`](../src/modules/email/README.md).**

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/email/templates` | List all 37 available `templateKey` values. |
| POST | `/api/v1/email/send` | Render a template with merge `data` and send it. Body: `to` (email), `templateKey`, `data` (object — fields vary per template; 400 with `error.details.fieldErrors` if `data` doesn't match). Returns `202` with `{ providerMessageId, subject, provider }`. |

## Docs

| Method | Path | Description |
|---|---|---|
| GET | `/docs` | Swagger UI. |
| GET | `/docs/openapi.json` | Raw OpenAPI 3.0 spec. |

## Not yet built

For context on what's deliberately missing — see `CLAUDE.md` → "What's not built yet"
and `docs/db-design.md` → "Deliberate scope gaps". Notably: counsellor CRUD, project
CRUD, career library create/edit/delete, report generation, and any route-level role-based access control (the Auth module issues
tokens, but nothing checks them yet). (Assessment scoring and the Counsellor Chart —
including mirror-pair amendments — are now built.)


## Stream & sub-stream (Class 11/12)

Stored on `Student.stream` / `Student.subStream` as **stable codes** (labels live in `src/common/constants/streams.ts`; input also accepts the label, case-insensitively, and is normalised to the code).

| `stream` | `subStream` codes (label) |
|---|---|
| `SCIENCE` ("Science") | `PCM`, `PCB`, `PCMB`, `PCM_COMPUTER_SCIENCE` (PCM + Computer Science), `PCM_ECONOMICS`, `PCB_PSYCHOLOGY` |
| `COMMERCE` ("Commerce") | `COMMERCE_WITH_MATHS`, `COMMERCE_WITHOUT_MATHS`, `COMMERCE_INFORMATICS_PRACTICES`, `COMMERCE_COMPUTER_SCIENCE` |
| `HUMANITIES` ("Humanities / Arts") | `HUMANITIES_ECONOMICS`, `HUMANITIES_PSYCHOLOGY`, `HUMANITIES_MATHS`, `HUMANITIES_LEGAL_STUDIES`, `HUMANITIES_FINE_ARTS`, `HUMANITIES_MASS_MEDIA` |

- **Custom sub-stream ("Others")**: a `subStream` that isn't a listed code/label is accepted as free text (trimmed, 1–100 chars; empty/whitespace → 400) and stored/returned **exactly as typed** — it is not normalised, and `subStreamLabel` echoes it. It is accepted under whichever of the three `stream`s was sent (the "must belong to stream" 400 only applies to listed sub-streams); `stream` itself stays restricted to the three codes/labels. Downstream it degrades gracefully: the assessment uses the stream's bank (`CLASS_11_12_<STREAM>`) with the untagged + stream-level questions, `streamFit.current` is `null` unless the text matches a stream-weight row, and every display surface (chart `ourChampion`, report `student`, My Students, pre-counselling prefill) shows the raw text.
- Class is read from the free-text `className` (`Class 11`, `Grade 12 B`, `XI`, …); only 11/12 are "senior".
- `firstLanguage` (optional free text, Class 11/12 only, ignored for 9/10) is accepted by the same endpoints and returned on student records; it pre-fills the pre-counselling form's First Language row (see `prefill` on `GET /forms/{formType}`).
- Accepted by `POST /students`, the project-wizard `students[]` rows, `PATCH /students/{id}` and `PATCH /students/me`. Returned (as codes) by every student read, the counsellor chart `ourChampion`, the assessment report `student` block and the My Students list (`stream`, `subStream` beside `class`).
- **Assessment banks by class/stream**: Class 9/10 uses bank `CLASS_9_10` (73 questions). Class 11/12 has one 87-question bank **per stream** — `CLASS_11_12_SCIENCE` / `_COMMERCE` / `_HUMANITIES` (RIASEC 30, Big Five 25, Aptitude 20, Cognitive & Decision Style 12 incl. the new Decision Confidence trait) — chosen from `Student.className` + `Student.stream`. Until a bank is seeded the student falls back to `CLASS_9_10`. The attempt's `cohort` is the bank code, and scoring uses that bank's own reverse-keyed items and mirror pairs (`scoring/config.ts` → `scoringKeysFor`). Class 11/12 scoring follows `3.Class 1112_Assessment Tool_Construct.pdf`: 20 reverse-keyed items / 20 mirror pairs, a 4th cognitive trait (Decision Confidence, measured directly in Career Fit), the 33–43 min ORI benchmark, stream-fit / graduation grading as `Aligned` / `Fairly Aligned` / `Worth Exploring` / `Needs Deeper Conversation` (each band carries a `parentExplanation`), Career Fit's lowest band renamed `Explore with Guidance`, and `streamFit.current` — the alignment of the student's own sub-stream. Seed with `pnpm db:sync:questions --apply` (or `db:seed`).
- **Assessment questions**: `AssessmentQuestion.streams[]` / `subStreams[]` tag the students a question applies to (both empty = everyone; `subStreams` wins over `streams`). For a Class 11/12 student, `GET /assessment/questions?cohort=…` (a STUDENT login is scoped to themselves automatically; staff may pass `studentId`) and the whole attempt flow (`POST /assessment/attempts`, save answers, submit) use only the matching questions. A Class 11/12 student with no sub-stream gets **409 `Profile stream not set`** on those calls. Class 9/10 are never filtered. Re-scoring an already-submitted attempt (counsellor amendments) never 409s.
