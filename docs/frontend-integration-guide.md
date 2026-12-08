# Frontend Integration Guide

For the frontend team integrating against this API. Covers what exists today, exact
request/response shapes, and — just as important — what doesn't exist yet so you
don't build against endpoints that aren't there. This is a companion to
[`docs/api-list.md`](./api-list.md) (terse endpoint reference, kept up to date on
every change) and the interactive Swagger UI; start here for the "how do I actually
call this" details, use those for the day-to-day quick lookup.

**Status: pre-alpha backend.** Login/refresh/logout exist (§2), but **no other route
requires a token yet** — every endpoint below still works with no credentials at all.
Some write flows (career library management, reports, counsellor/project CRUD) don't
exist yet, and the shapes below can still change as we build out the remaining
modules. Treat this as a moving target — check `docs/api-list.md`'s "Last updated"
line and re-read before starting new integration work.

---

## 1. Base setup

- **Local dev base URL**: `http://localhost:4000` (port from `PORT` env var, default
  `4000`)
- **All API routes are prefixed `/api/v1`**, except `GET /health` which is
  unprefixed.
- **Content type**: `application/json` for all request bodies and responses.
- **Auth**: `POST /auth/login` exists and returns a real access token + sets a refresh
  cookie (§2) — but **no other route checks it**. You can build login UI against it
  now; just don't expect it to gate access to anything else yet.
- **CORS**: allowed origin is controlled by the backend's `CORS_ORIGIN` env var
  (defaults to `http://localhost:3000` in dev). Tell the backend team your dev server
  port if it's different.
- **Interactive docs**: `GET /docs` (Swagger UI), raw spec at `GET /docs/openapi.json`
  — useful for exploring request/response schemas interactively, though the
  descriptions there are intentionally terse; this doc has the fuller picture.

---

## 2. Auth

Base path: `/api/v1/auth`. JWT access token (short-lived, returned in the response
body — put it in an `Authorization: Bearer <token>` header once routes actually start
checking it) + refresh token (long-lived, httpOnly cookie, rotated on every use — you
never read or store it directly, the browser just carries the cookie).

**No self-register endpoint.** Every `User` — Student, Counsellor, Super Admin — is
created by an admin action or a seed script with a generated/configured temp password,
never by a public signup form. Don't build a "create account" screen against this API.

### 2.1 Login

`POST /login` — body `{ "email": "...", "password": "..." }`.
```json
{
  "accessToken": "eyJhbGciOi...",
  "user": {
    "id": "cm...",
    "email": "superadmin@kreate.local",
    "role": "SUPER_ADMIN",
    "firstName": "Super",
    "lastName": "Admin",
    "mustChangePassword": true
  }
}
```
Also sets an httpOnly `refreshToken` cookie (path `/api/v1/auth`, so it's only ever
sent back on `/refresh` and `/logout` calls — make sure your HTTP client sends cookies,
e.g. `credentials: "include"` with `fetch`). **401** on wrong password, unknown email,
or a deactivated (`isActive: false`) account — same generic "Invalid email or
password" message in every case, don't build UI that tries to distinguish them.

`mustChangePassword` is `true` for every admin/seed-created account (including the
seeded Super Admin) — there's no forced-password-change endpoint yet, so treat this as
a flag to show a "please change your password" nudge, not something the backend
enforces.

### 2.2 Refresh

`POST /refresh` — no body, relies entirely on the `refreshToken` cookie. Returns a new
`{ accessToken, user }` and rotates the cookie. **401** if the cookie is missing,
expired, or was already used once (rotation makes each refresh token single-use) — on
401 here, treat the session as fully logged out and send the user back to login, don't
retry.

### 2.3 Logout

`POST /logout` — no body, reads the `refreshToken` cookie, revokes it, clears the
cookie. **204** always, even with no cookie present (idempotent — safe to call from a
generic "sign out" button without checking session state first).

### 2.4 Auth is now enforced — send the token

Route-level auth is **live**. Send `Authorization: Bearer <accessToken>` on every request
except the public set below. Two failure codes to handle:
- **401** — no token, or an invalid/expired one. Refresh (§2.2) then retry; if refresh
  also 401s, send the user back to login.
- **403** — the token is valid but the role isn't allowed. Show "not permitted"; don't retry.

**Public (no token needed):** `POST /auth/login|refresh|logout`, `GET /health`, `GET /docs`,
and the **parent forms** (`PRE_COUNSELLING_PARENT`, `FEEDBACK_PARENT`) — parents have no
login and reach those via a shared link (still project-window gated).

**Role tiers** (see `docs/api-list.md` → "Authentication & roles" for the full table):
- *Student or Staff*: student's own forms (`*_STUDENT`), form-status, assessment attempts/result, session booking.
- *Staff* (`COUNSELLOR`/`ADMIN`/`SUPER_ADMIN`): student reads, session management, counsellor-chart, feedback, email.
- *Admin* (`ADMIN`/`SUPER_ADMIN`): student & institute writes, slot import, workflow override.
- *Any authenticated*: career-library, assessment question bank.
- `VIEW_ONLY_ADMIN`: same **read** access as staff/admin, but **every write returns 403**
  (`"View-only access…"`). Use the `role` on the login response to render a read-only UI
  (hide/disable create/edit/delete). It can still change its own password.

**Per-record ownership is enforced.** A `STUDENT` token may only touch their *own*
records — their own forms, form-status, assessment attempts, and sessions. Targeting
another student's `studentId`/`attemptId`/session id returns **403** (an unknown id
returns **404**). Staff tokens are exempt (they act across students), and parent forms
stay public. So build the student UI to only ever pass the logged-in student's own ids.

**Password change & reset are live** (§2.5).

### 2.5 Password change & reset

- **First-login change** — after login, if `user.mustChangePassword` is `true`, send the
  user to a change-password screen: `POST /auth/change-password` with `{ currentPassword, newPassword }`
  and the access token. On 204 the flag is cleared and **all sessions are revoked** — the
  refresh cookie is gone, so log the user in again with the new password (or re-login
  transparently). `newPassword` must be ≥ 8 chars; wrong current / too-short / same-as-old → 400.
- **Forgot password** — `POST /auth/forgot-password` `{ email }` → always **202** (never
  reveals whether the email exists). The user gets an email with a
  `${APP_WEB_URL}/reset-password-confirm?token=...` link.
- **Reset** — your `/reset-password` page reads `token` from the query and calls
  `POST /auth/reset-password` `{ token, newPassword }`. 204 on success; 400 if the token is
  invalid/expired/already used. The token is single-use and expires in 1h by default.

## 3. Error response contract

Every non-2xx response has this shape:

```json
{
  "error": {
    "message": "Human-readable summary",
    "details": {}
  }
}
```

`details` is optional and varies by error type:

- **400 — Zod validation failure** (malformed/missing request fields):
  ```json
  {
    "error": {
      "message": "Validation failed",
      "details": {
        "formErrors": [],
        "fieldErrors": { "cohort": ["Required"] }
      }
    }
  }
  ```
- **400 — business-rule failure** (e.g. missing required form answers), `details`
  shape is specific to the endpoint — documented per-endpoint below, e.g.
  `{ "missingFieldKeys": [...] }`.
- **404 — not found**: `{ "error": { "message": "Student not found" } }` (no `details`).
- **409 — conflict**: duplicate unique field, or an already-locked
  submission/attempt being written to again. `details` may include which field
  conflicted, e.g. `{ "fields": ["primaryEmail"] }`.
- **400 — malformed body**: invalid JSON (`"Request body is not valid JSON"`) or a
  string containing a NUL (`\u0000`) character anywhere in the body. Impossible calendar
  dates (`2026-02-31`, `2026-13-45`) and project dates outside years 1900–2999 fail Zod
  validation as well — none of these reach the database.
- **413**: body over the 10 MB limit (`"Request body is too large"`).
- **503**: transient database failure (transaction timeout, deadlock, connection pool
  exhausted) — safe to retry; `{ "error": { "message": "The database is busy or the request took too long — please retry" } }`.
- **500**: `{ "error": { "message": "Internal server error" } }` (plus a `stack` field
  outside production, for debugging — never present in prod).

**Practical implication**: always branch on HTTP status first, then read
`error.message` for display and `error.details` for field-level handling (e.g.
highlighting which form fields are missing).

## 4. Conventions to know before you start

- **IDs** are `cuid`s (opaque strings like `"cmsegbt740000v0t3mleia6yv"`), not
  sequential integers. Never parse or assume structure — treat as opaque.
- **Dates & times** come in two flavours:
  - **User-facing date/time fields** are pre-formatted for display, in **IST
    (Asia/Kolkata)**, so you can render them as-is:
    - calendar dates → `"01 Aug 2026"` (fields: `slotDate`, `scheduledDate`,
      `rescheduledFromDate`, `fromDate`, `toDate`)
    - instants → `"01 Aug 2026 14:30"` (24-hour clock; fields: `studentJoinedAt`,
      `counsellorJoinedAt`, `submittedAt`, `startedAt`, `finalizedAt`, `generatedAt`,
      `reviewedAt`, `overriddenAt`)
  - **Audit timestamps** (`createdAt`, `updatedAt`) and token expiries stay **ISO 8601
    UTC** (`"2026-08-05T13:26:24.340Z"`) — parse these if you need to sort/compute.
  - **On the way in**, date inputs still accept ISO `"YYYY-MM-DD"`; the session
    booking/reschedule endpoints *also* accept the display form `"01 Aug 2026"`, so a
    slot taken straight from a booking-options response can be sent back unchanged.
    Session times (`startTime`/`endTime`) remain `"HH:mm"` 24-hour strings.
- **Phone numbers** must be E.164 format on the way in (`+919876543210`) — the API
  rejects anything else with a 400.
- **Enums** are UPPER_SNAKE_CASE strings — see each module's enum list below. Match
  them exactly (case-sensitive) when sending values.
- **List endpoints** mostly return a bare array — **except** Career Library, which is
  paginated (`{ data, pagination }`). Check each endpoint below.
- **Nothing is soft-deleted** unless documented — `DELETE` endpoints are real deletes
  (with cascades noted per-endpoint).

---

## 5. Projects (the institute lives here now)

There is no separate Institutes API — a **Project is the institute**. What used to be a
standalone `Institute` record (name/address/contact) now lives directly on `Project`
alongside its cohort dates. There's also no institute-owned class/division lookup
anymore — students carry `className`/`divisionName` as plain free-text fields (§6).

Base path: `/api/v1/projects`

| Method | Path | Body / Query |
|---|---|---|
| POST | `/` | `{ code, name, address?, contactNumber, primaryEmail, fromDate, toDate, status?, languageId? }` — `code`/`name`/`contactNumber`/`primaryEmail` all unique; `address` optional (stored as `""` if omitted) |
| GET | `/` | query: `status?` (no filters otherwise) |
| GET | `/{id}` | — |
| PATCH | `/{id}` | any subset of the POST body fields |
| DELETE | `/{id}` | soft-delete (`status: DELETED`), reversible via `PATCH /{id}/restore` |
| DELETE | `/{id}/purge` | hard-delete, irreversible — only once `CLOSED`/`DELETED` |
| PATCH | `/{id}/restore` | back to `status: ACTIVE` |

**Counsellor logins** get a scoped view from the two reads: `GET /` returns only the
projects they're assigned to or have a session in, `hasFlaggedStudent` only reflects *their*
students (the ones `GET /students` returns to them), and `GET /{id}` 404s for any other
project. `_count` is still the whole project's. Admin responses are unchanged.

**Create request example:**
```json
{
  "code": "P0001",
  "name": "Sunrise Public School — 2026 Batch",
  "address": "12 MG Road, Bengaluru",
  "contactNumber": "+919876543210",
  "primaryEmail": "admin@sunrisepublic.example",
  "fromDate": "2026-09-01",
  "toDate": "2027-03-31"
}
```

**Response** (POST/GET single):
```json
{
  "id": "cm...",
  "code": "P0001",
  "name": "Sunrise Public School — 2026 Batch",
  "address": "12 MG Road, Bengaluru",
  "contactNumber": "+919876543210",
  "primaryEmail": "admin@sunrisepublic.example",
  "fromDate": "2026-09-01T...",
  "toDate": "2027-03-31T...",
  "status": "ACTIVE",
  "language": { "id": "cm...", "code": "en", "name": "English" },
  "createdAt": "2026-08-05T...",
  "updatedAt": "2026-08-05T..."
}
```

Each project has a **delivery language**: `POST /projects` accepts an optional
`languageId`, and **omitting it defaults to English** — the only language seeded today.
Populate the picker from `GET /api/v1/languages` (staff; returns
`{ id, code, name, isDefault, displayOrder }`), and project responses include
`language: { id, code, name }`. Selecting a non-English language is wired end-to-end but
there's only English to choose for now.

### 5.1 Create-project wizard: one call for "Finish"

If your create-project flow is a multi-step wizard (institute details → students →
counsellor availability) that submits everything together on a final "Finish" step,
use `POST /api/v1/projects/wizard` instead of sequencing `POST /projects` → N ×
`POST /students` → counsellor matching calls → `POST /sessions/slots/import` yourself.
It does all of that **in one transaction** — if anything fails (a duplicate email, an
unrecognized counsellor code with no identity given), nothing is created, including the
project itself, so you never end up with a half-onboarded project to clean up.

```json
POST /api/v1/projects/wizard
{
  "project": {
    "code": "P0001",
    "name": "Sunrise Public School — 2026 Batch",
    "address": "12 MG Road, Bengaluru",
    "contactNumber": "+919876543210",
    "primaryEmail": "admin@sunrisepublic.example",
    "fromDate": "2026-09-01",
    "toDate": "2027-03-31"
  },
  "students": [
    {
      "firstName": "Aditi", "lastName": "Rao",
      "email": "aditi.rao@example.com", "mobile": "+919876500001",
      "studentCode": "S0001", "className": "Grade 9", "divisionName": "A",
      "parentMobile": "+919876500003", "parentEmail": "parent-aditi@example.com"
    }
  ],
  "counsellorSlots": [
    {
      "counsellorCode": "C001",
      "firstName": "Anil", "lastName": "Iyer",
      "email": "anil.iyer1@outlook.com", "mobile": "+919876543211",
      "date": "2026-09-10", "startTime": "10:00", "endTime": "10:30"
    },
    {
      "counsellorCode": "C001",
      "date": "2026-09-10", "startTime": "11:00", "endTime": "11:30"
    }
  ]
}
```

Notes on the shape:
- `students` is exactly the `POST /students` body, minus `projectId` (it's implied).
  Each still gets its own `LOGIN_CREDENTIALS_STUDENT` email, sent only after the whole
  thing commits — same as calling `POST /students` yourself. `PRE_COUNSELLING_PARENT`
  is **not** sent here either (§6) — it waits for that student's own
  `POST /students/{id}/confirm-profile` call, same as the standalone flow.
- `counsellorSlots` is **one row per bookable slot**, not one row per counsellor — a
  counsellor with 5 open slots is 5 rows sharing the same `counsellorCode`. This is the
  same "Counsellor ID, Date, Start Time, End Time" shape as the standalone
  `POST /sessions/slots/import` sheet, just extended with optional identity fields.
- **Matching an existing counsellor**: if `counsellorCode` already exists
  (`GET /counsellors` to check beforehand, or just try it — unrecognized codes fail
  clearly), only `counsellorCode` + `date`/`startTime`/`endTime` are needed; any
  `firstName`/`email`/`mobile` on that row are ignored, and the existing counsellor is
  assigned to the new project automatically.
- **A brand-new counsellor**: if the code doesn't exist yet, **at least one row** for
  that code must carry `firstName`, `lastName`, `email`, and `mobile` (as in the `C001`
  example above — only the first of its two rows needs them) so a Counsellor + User can
  be created. Omitting identity entirely for an unrecognized code is a `400`.
- Both `students` and `counsellorSlots` can be empty arrays or omitted — nothing stops
  you from creating just the project here and onboarding students/counsellors
  individually afterward through their own endpoints, same as today.

**Response:**
```json
{
  "project": { "id": "cm...", "code": "P0001", "name": "...", "...": "..." },
  "studentsCreated": 1,
  "counsellorsAssigned": 1,
  "slotsImported": 2
}
```

---

## 6. Students

Base path: `/api/v1/students`

| Method | Path | Body / Query |
|---|---|---|
| POST | `/` | see below (admin) |
| POST | `/check-duplicates` | **bulk pre-check before upload (§6.0.2)** — `{ students: [{ email?, studentCode?, mobile? }] }`, up to 2000 rows, searches across all projects (staff) |
| GET | `/me` | **student self-service — start here (§6.0)**; no params, resolves the caller from their token |
| PATCH | `/me` | **student self-service edit (§6.0.1)** — partial body, contact/parent fields only; resolves the caller from their token |
| GET | `/` | query: `projectId?`, `className?`, `divisionName?`, `workflowStatus?`, `stage?`, `flagged?`, `discontinued?` (staff) |
| GET | `/{id}` | staff only — students use `/me` |
| PATCH | `/{id}` | partial body, same fields as create minus `email`/`studentCode`/`projectId` (immutable) (admin) |
| DELETE | `/{id}` | deletes the linked `User` too (cascades) — also releases any `CounsellorSlot` the student's sessions had booked back to `OPEN`, so deleting a student never strands a slot (admin) |
| POST | `/{id}/confirm-profile` | no body — the student confirms **their own** profile data is correct (or staff on their behalf); a student confirming another student's profile is 403 |
| PATCH | `/{id}/workflow-status` | `{ workflowStatus }` — admin/ops override, see below |
| POST | `/{id}/discontinue` | `{ reason? }` — marks the student inactive, **not** a delete (admin); see §6.3 |
| POST | `/{id}/reinstate` | no body — reverses `/discontinue` (admin); see §6.3 |

### 6.0 Student self-service: `GET /students/me` — the entry point for every student page

A student's login (§2) returns only their **User** (`id`, `role`, `email`, name). But
every student-facing route below — forms (§7), assessment (§8), sessions (§10) — is keyed
off the **`Student.id`** (and needs `projectId` + `cohort`). `GET /students/me` bridges
that gap: call it right after login (once `mustChangePassword` is cleared) to get the
logged-in student's own record.

```
GET /api/v1/students/me      Authorization: Bearer <accessToken>
```

Response is the same nested student shape as `GET /{id}`, **plus** an active `cohort`:
```json
{
  "id": "cm...",                     // ← the studentId every downstream route needs
  "studentCode": "S0001",
  "workflowStatus": "DRAFT",
  "project": { "id": "cm...", "name": "..." },
  "className": "Grade 9",
  "divisionName": "A",
  "user": { "id": "cm...", "email": "...", "firstName": "...", "lastName": "...", "isActive": true, "passwordChangedAt": null },
  "cohort": { "code": "CLASS_9_10", "name": "Class 9 & 10" }
}
```
Cache `id`, `project.id` and `cohort.code` in the client — pass `cohort.code` as the
`cohort` query/body param wherever the forms and assessment routes ask for it. Called by a
non-student account (staff) it returns **404** (staff have no `Student` row).

### 6.0.1 Student self-service edit: `PATCH /students/me`

The student profile edit-and-save screen posts here. Like `GET /me`, it resolves the
Student row from the caller's token — **no id in the path, no ownership check needed**.
The body is a **partial** update (send only the changed fields) and accepts **eleven**
fields: the student's name plus their contact/parent details:

```
PATCH /api/v1/students/me     Authorization: Bearer <accessToken>
```
```json
{
  "firstName": "Aditi",
  "lastName": "Rao",
  "whatsappNumber": "+919876500002",
  "parentMobile": "+919876500003",
  "parentEmail": "parent-aditi@example.com",
  "fatherName": "Ramesh Rao",
  "fatherOccupation": "Engineer",
  "fatherEmployer": "Acme Corp",
  "motherName": "Sunita Rao",
  "motherOccupation": "Doctor",
  "motherEmployer": "City Hospital"
}
```

Those eleven fields are the **only** ones a student may change. `email`, primary `mobile`,
`studentCode`, `className`/`divisionName`, `projectId` and `workflowStatus` are **not
accepted here** (unknown keys are stripped by validation); they remain admin-only via
`PATCH /students/{id}`. Render those as read-only on the student screen.

**`firstName` / `lastName` are editable only while `workflowStatus` is `DRAFT`** — i.e.
before `POST /{id}/confirm-profile` moves the student to `PROFILE_COMPLETED`. This is the
student's one chance to fix their name; afterwards only an admin can change it.

- `firstName` is a trimmed, non-empty string — empty/whitespace-only is a **400**, and
  nothing in the request is saved. `lastName` is **optional**: `""` or `null` clears it (same rules
  as the admin `PATCH /students/{id}`).
- **After `DRAFT` the name fields are silently ignored — the request is _not_ rejected.**
  You still get **200**, the other fields in the body are applied, and `user.firstName` /
  `user.lastName` in the response are simply the unchanged current values. There is no 409
  or 403 for this, so the "save profile → confirm profile" flow needs no new error
  handling. If you need to know whether the name took effect, compare the response's
  `user.firstName`/`user.lastName` with what you sent.
- A name equal to the current one is also a no-op (no write). Sending only one of the two
  updates just that one; sending both on every submit, as the profile form does, is fine.
- Splitting a full name into the two fields is the frontend's job (there is no `fullName`
  field). Neither field has a maximum length.

The response is the same enriched shape as `GET /students/me` (nested student + `cohort`),
with `user.firstName` / `user.lastName` reflecting the saved name, so the client can refresh
its cached copy from the response directly. **404** for a non-student account. Contact/parent
details remain editable at **any** workflow stage. The name is not cached or duplicated
anywhere else (reports, the counsellor chart, session emails and `GET /students` read it live
from the same `User` row), and it is not in the access token, so no re-login is needed.

### 6.0.2 Bulk duplicate pre-check: `POST /students/check-duplicates`

For the project-creation wizard's student roster upload (parses an Excel/CSV into rows,
one per prospective student) — call this **before** the wizard submits anything, so a
row that collides with a student already in the system anywhere (not just the project
being created) can be flagged in the UI instead of surfacing as a raw 409 mid-submit.
`email` (`User.email`), `studentCode`, and `mobile` (`Student`) are each globally unique,
so this checks across **all projects**, unscoped by `projectId`.

```
POST /api/v1/students/check-duplicates     Authorization: Bearer <accessToken>
```
```json
{
  "students": [
    { "email": "aditi@example.com", "studentCode": "S0001", "mobile": "+919876500001" },
    { "email": "new-student@example.com", "studentCode": "S0042" }
  ]
}
```
At least one of `email`/`studentCode`/`mobile` is required per row; up to 2000 rows per
call. Response has one entry per input row, **in the same order**:
```json
{
  "results": [
    {
      "index": 0,
      "isDuplicate": true,
      "matches": [
        { "field": "email", "value": "aditi@example.com", "studentId": "cm...", "projectId": "cm...", "projectName": "Greenwood High 2026" },
        { "field": "studentCode", "value": "S0001", "studentId": "cm...", "projectId": "cm...", "projectName": "Greenwood High 2026" }
      ]
    },
    { "index": 1, "isDuplicate": false, "matches": [] }
  ]
}
```
A row can have more than one `matches` entry (e.g. its email matches one existing student
and its studentCode matches a different one) — surface all of them rather than assuming a
single cause. This is a read-only check; it doesn't reserve or lock anything, so a genuine
duplicate can still be caught again as a 409 if two uploads race.

**Create request** — all fields required unless marked optional:
```json
{
  "firstName": "Aditi",
  "lastName": "Rao",                  // optional — omit for single-name students; don't repeat firstName
  "email": "aditi.rao@example.com",
  "mobile": "+919876500001",
  "whatsappNumber": "+919876500002",
  "studentCode": "S0001",
  "projectId": "cm...",
  "className": "Grade 9",
  "divisionName": "A",
  "parentMobile": "+919876500003",
  "parentEmail": "parent-aditi@example.com",
  "fatherName": "Ramesh Rao",
  "fatherOccupation": "Engineer",
  "fatherEmployer": "Acme Corp",
  "motherName": "Sunita Rao",
  "motherOccupation": "Doctor",
  "motherEmployer": "City Hospital"
}
```
`whatsappNumber`, `fatherEmployer`, `motherEmployer` are optional. `studentCode` (e.g.
`S0001`) is a **required, admin-assigned** human-readable login id — it is not
auto-generated. Everything else is required.

**Create response** — note the shape is `{ student, tempPassword }`, not just the
student:
```json
{
  "student": {
    "id": "cm...",
    "studentCode": "S0001",
    "mobile": "+919876500001",
    "whatsappNumber": "+919876500002",
    "parentMobile": "+919876500003",
    "parentEmail": "parent-aditi@example.com",
    "fatherName": "Ramesh Rao",
    "fatherOccupation": "Engineer",
    "fatherEmployer": "Acme Corp",
    "motherName": "Sunita Rao",
    "motherOccupation": "Doctor",
    "motherEmployer": "City Hospital",
    "workflowStatus": "DRAFT",
    "user": { "id": "cm...", "email": "aditi.rao@example.com", "firstName": "Aditi", "lastName": "Rao", "isActive": true },
    "project": { "id": "cm...", "name": "..." },
    "className": "Grade 9",
    "divisionName": "A"
  },
  "tempPassword": "aB3xK9pQ..."
}
```
**`tempPassword` is shown exactly once**, in this response — there's no "forgot
password"/resend flow yet (§2.4). Creation also sends the `LOGIN_CREDENTIALS_STUDENT`
email (login ID + this same temp password) to the student's own email, best-effort —
it doesn't fail the request if the send fails. There's no resend endpoint yet — if both
the on-screen value and the email are lost, someone will need to regenerate the password
directly against the DB for now. `parentEmail` does **not** get anything at creation
time — the `PRE_COUNSELLING_PARENT` email (their pre-counselling form link) only goes
out once the student calls `POST /students/{id}/confirm-profile` (§6.1) and
`workflowStatus` reaches `PROFILE_COMPLETED`, also best-effort. Sending it any earlier
would hand the parent a link before there's a confirmed profile behind it. The link
itself deep-links straight to the parent's form
(`${APP_WEB_URL}/forms/PRE_COUNSELLING_PARENT/students/{studentId}` — parents have no
login, so this is their only way in) rather than the bare app URL. Until the profile is
confirmed the parent has no prompt at all; after that, the idle-nudge reminder cycle
(`SCHEDULER_ENABLED`) picks it up if the form stays unsubmitted.

`workflowStatus` is one of: `DRAFT`, `PROFILE_COMPLETED`,
`PRE_COUNSELLING_FORMS_SUBMITTED`, `ASSESSMENT_PENDING`, `ASSESSMENT_COMPLETED`,
`SESSION_SCHEDULED`, `SESSION_1_COMPLETED`, `COUNSELLOR_FEEDBACK_REPORT`,
`SESSION_2_COMPLETED`, `COUNSELLOR_FEEDBACK`, `STUDENT_PARENT_FEEDBACK`, `CLOSED` — a
strictly forward-moving sequence.

GET responses use the same shape (`user`, `project`, `className`, `divisionName`) minus
`tempPassword`.

### 6.1 Workflow status — how it advances

The first five stages now advance automatically as real actions happen — you don't
call anything extra, just watch `workflowStatus` change on subsequent `GET`s:

| Stage reached | What triggers it |
|---|---|
| `DRAFT` | Student created (§6, `POST /`) |
| `PROFILE_COMPLETED` | Student calls `POST /students/{id}/confirm-profile` |
| `PRE_COUNSELLING_FORMS_SUBMITTED` | Both `PRE_COUNSELLING_STUDENT` and `PRE_COUNSELLING_PARENT` forms submitted (§7.2) |
| `ASSESSMENT_PENDING` | Student's first assessment attempt started (§8.2) |
| `ASSESSMENT_COMPLETED` | Assessment attempt submitted (§8.3) |
| `SESSION_SCHEDULED` | Both sessions booked, `POST /sessions/students/{studentId}/book` (§10.4) |
| `SESSION_1_COMPLETED` | Both parties have joined Session 1 — the second `POST /sessions/{id}/join` call auto-completes it (§10.7) |
| `SESSION_2_COMPLETED` | Both parties have joined Session 2, same as above (§10.7) |

**`POST /students/{id}/confirm-profile`** — no body. 200 with the updated student on
success. **409** if `workflowStatus` isn't currently `DRAFT` (i.e. already confirmed —
this is a one-time action, not idempotent-safe to call blindly; check the current
status first if you're not sure). This is also the trigger for the parent's
`PRE_COUNSELLING_PARENT` email (§6, `parentEmail` best-effort) — nothing is sent to the
parent before this call succeeds.

The remaining 4 stages (`COUNSELLOR_FEEDBACK_REPORT`, `COUNSELLOR_FEEDBACK`,
`STUDENT_PARENT_FEEDBACK`, `CLOSED`) depend on modules that don't exist yet (Counsellor
Chart/Feedback, Reports — see §13) — nothing advances them automatically. Until those
are built, **`PATCH /students/{id}/workflow-status`** (body: `{ "workflowStatus":
"COUNSELLOR_FEEDBACK_REPORT" }`, any valid enum value) is the only way to move a
student through them — this is an unrestricted admin/ops override (not forward-only
like the automatic triggers), meant for manual ops use, not something to wire into a
normal student/parent-facing UI.

**Counsellor scoping**: when the caller is a `COUNSELLOR`, `GET /students` only returns
students they have a booked `Session` with (not every student in a project they're
assigned to), and `GET /students/{id}` 404s for a student they have no session with. Admin
roles are unaffected. Build the counsellor's student list/dashboard against this endpoint
as-is — no client-side filtering needed.

### 6.2 Stage, ageing & the 🚩 follow-up flag (`stageInfo`)

`GET /students` (and `GET /students/{id}`, `GET /students/me`) attaches a computed
`stageInfo` to each student. This is what backs the **Stage** column, the ageing 🚩, and
the "All Stages" / flag filters. **Don't compute ageing on the client** — the backend owns
the rule and returns the result.

```jsonc
"stageInfo": {
  "stage": "PRE_COUNSELLING_STUDENT",     // derived-stage key — pass to the `stage` filter
  "stageLabel": "Pre-Counselling — Student", // ready to render
  "stageEnteredAt": "2026-08-11T09:00:00.000Z",
  "ageDays": 4,                           // calendar days idle in this stage
  "flagged": true,
  "flagReason": "IDLE"                    // "IDLE" | "MISSED_SESSION" | null
}
```

- `stage` is **finer than `workflowStatus`** — it splits `Pre-Counselling`/`Feedback` into
  `_ — Student` / `_ — Parent` depending on which side has submitted. Render `stageLabel`
  directly; use `stage` as the dropdown value.
- Show the 🚩 purely from `flagged`. `flagReason` tells you *why* for the tooltip: `IDLE`
  (student/parent idle > 2 calendar days on an actionable stage) or `MISSED_SESSION` (a
  booked session's date passed uncompleted, or a no-show).
- **Not every row can be flagged.** `SESSION_BOOKED`, `SESSION_1/2_COMPLETED`, the
  counsellor-feedback stages and `CLOSED` always come back `flagged: false` unless there's
  a missed session — they're waiting on a scheduled date or on staff, not idle students.
- **`INVITED` vs `LOGIN_ACTIVATED`** — the old single `DRAFT`-backed stage is now two: a
  student comes back as `INVITED` (record created, credentials issued, no successful
  login/password change yet) until they log in and change their default password, then
  flips to `LOGIN_ACTIVATED` (profile still not confirmed). The signal is
  `user.passwordChangedAt` on the student row (`null` = still `INVITED`) — use it directly
  if you need the raw "did it happen"/"when" rather than the derived stage string.

**Filters** (combine with `projectId` / `className` / `divisionName`):
- `GET /students?stage=PRE_COUNSELLING_STUDENT` — the "All Stages" dropdown. Valid keys:
  `INVITED`, `LOGIN_ACTIVATED`, `PROFILE_COMPLETED`, `PRE_COUNSELLING_STUDENT`,
  `PRE_COUNSELLING_PARENT`, `ASSESSMENT_PENDING`, `ASSESSMENT_COMPLETED`, `SESSION_BOOKED`,
  `SESSION_1_COMPLETED`, `COUNSELLOR_FEEDBACK_REPORT`, `SESSION_2_COMPLETED`,
  `COUNSELLOR_FEEDBACK`, `FEEDBACK_STUDENT`, `FEEDBACK_PARENT`, `FEEDBACK_PENDING`,
  `CLOSED`.
- `GET /students?flagged=true` — the 🚩 toolbar toggle: only students needing follow-up.

### 6.3 Discontinuing a student

This backs the Projects UI's **"Discontinue Student"** action (student follow-up modal) —
for a student who drops out of a project before completing it (transferred schools,
opted out, ...). It is **not a delete**: the `User`/`Student` rows and all their
history (forms, assessment, sessions, chart) are preserved, and `workflowStatus` is left
untouched underneath.

**`POST /students/{id}/discontinue`** — body: `{ "reason": "Transferred schools" }`
(`reason` optional). 200 with the updated student. **409** if already discontinued (call
`/reinstate` first to undo, rather than re-calling this to change the reason).

**`POST /students/{id}/reinstate`** — no body. Clears the discontinued state; the
student's stage resumes from wherever `workflowStatus` already was. **409** if not
currently discontinued.

The student object gains three fields, and `stageInfo.stage` overrides to `"DISCONTINUED"`
(never flagged) while `isDiscontinued` is true:

```jsonc
{
  // ...usual student fields...
  "isDiscontinued": true,
  "discontinuedAt": "2026-09-01T10:00:00.000Z",
  "discontinuedReason": "Transferred schools",   // or null
  "stageInfo": {
    "stage": "DISCONTINUED",
    "stageLabel": "Discontinued",
    "stageEnteredAt": "2026-09-01T10:00:00.000Z", // = discontinuedAt
    "ageDays": 0,
    "flagged": false,
    "flagReason": null
  }
}
```

`GET /students?discontinued=false` returns only active students (hide these from the
default follow-up list); `?discontinued=true` returns only discontinued ones. Omit the
param for no filtering (today's default behavior, unchanged).

---

## 7. Forms

Base path: `/api/v1/forms`. Covers the pre-counselling and feedback questionnaires —
**not** a generic CMS; content is fixed per `formType` + `cohort`.

`formType` values: `STUDENT_PROFILE`, `PRE_COUNSELLING_STUDENT`,
`PRE_COUNSELLING_PARENT`, `FEEDBACK_STUDENT`, `FEEDBACK_PARENT`.
Seeded cohorts: `"CLASS_9_10"` (all four form types) and `"CLASS_11_12"` (pre-counselling
student + parent only — **no feedback forms for 11–12 yet**, so keep requesting
`FEEDBACK_*` with `cohort=CLASS_9_10`; the feedback questions are shared). This is a
free-text string, not an enum. The 11–12 student form has 23 questions / 6 sections
(~10–12 min) and the parent form 23 questions / 5 sections
(~12–15 min); question codes/`fieldKey`s differ from 9–10 where the content differs, so
always render from the fetched template, never from hardcoded keys. The strengths grid
has 19 rows on 11–12 (18 on 9–10), and the parent grid uses a 3-point scale
(`clearly`/`somewhat`/`not_really`).

`STUDENT_PROFILE` has **no questions** — that content lives on the `Student` record
directly (father/mother details, contact info — see §6), not as a form. Fetching it
returns a template with `questions: []`; don't render an empty form, just skip it.

### 7.1 Get a form template (the questions to render)

`GET /{formType}?cohort=CLASS_9_10`

```json
{
  "id": "cm...",
  "formType": "PRE_COUNSELLING_STUDENT",
  "cohort": "CLASS_9_10",
  "version": 1,
  "isActive": true,
  "createdAt": "2026-08-04T...",
  "questions": [
    {
      "id": "cm...",
      "order": 1,
      "questionCode": "Q1",
      "fieldKey": "academic_record_table",
      "sectionLabel": "Section 1 — My Academic Record",
      "questionText": "Fill in your marks or grade for the last three years.",
      "helpText": "This is not to evaluate you based on marks, but to know what you may like or dislike.",
      "questionType": "MATRIX",
      "options": { "rows": [...], "fields": [...] },
      "allowOtherText": false,
      "otherTextFieldKey": null,
      "isRequired": true
    }
  ]
}
```

`questionType` — how to render each question:

| Type | Render as | `options` shape |
|---|---|---|
| `MCQ_SINGLE` | radio group | `[{ value, label }]` |
| `MCQ_MULTI` | checkbox group | `[{ value, label }]` |
| `SHORT_TEXT` | single-line input | `null` |
| `OPEN_TEXT` | textarea | `null` |
| `NUMBER` | number input | `null` |
| `SCALE` | 1–5 rating scale | `[{ value: "1"..."5", label }]` |
| `MATRIX` | table/grid | `{ rows?: [{key,label,optional?}], fields: [{key,label,type,options?}] }` — see below |

`MATRIX` questions represent a whole table as **one** question. If `options.rows` is
present, it's a grid (cross product of rows × fields — e.g. one row per subject, one
column per data point). If `rows` is absent, `fields` are just several related inputs
grouped together (e.g. "favourite subject" + "why"). Either way, the **answer you
submit for a MATRIX question is a single JSON object** keyed by the sub-field keys
(see 6.2). A row with `optional: true` (e.g. `academic_record_table`'s "Other subject"
row) is excluded from the on-`/submit` completeness check — it can be left blank even
when the question overall `isRequired: true`.

`allowOtherText: true` means the question (or, for `MATRIX`, one of its `options.fields`
entries) has an "Any Other: ___" choice. The option that triggers it carries
`isOtherOption: true` in its `options` entry. For a normal selection, `answer` is the
plain value as usual (string, or array for `MCQ_MULTI`). Only when the `isOtherOption`
choice is picked does `answer` need to become `{ value, other }` — `value` the same
selected value(s) as before, `other` the free text (`otherTextFieldKey` is just a
suggested name for that input, not a separate fieldKey to submit). If that option is
selected and `other` is blank, the question counts as **unanswered** — it'll show up in
`missingFieldKeys` on submit if `isRequired`.

### 7.2 Save a draft / submit answers

Answers are always submitted the same shape — an array of `{ fieldKey, answer }`.
`fieldKey` must match a `fieldKey` from the template's `questions[]`.

- **`MCQ_SINGLE`**: `answer` = the selected option's `value` string.
- **`MCQ_MULTI`**: `answer` = array of selected `value` strings.
- **`SHORT_TEXT` / `OPEN_TEXT`**: `answer` = string.
- **`NUMBER`**: `answer` = number.
- **`SCALE`**: `answer` = the selected value string (e.g. `"4"`).
- **`MATRIX`**: `answer` = a single JSON object keyed by the sub-field key(s) from
  that question's `options`.
  - **No `rows`** (a flat compound question, e.g. "favourite subject" + "why"):
    key directly by each field's `key`.
    ```json
    { "fieldKey": "fav_subject_block", "answer": { "fav_subject": "Mathematics", "fav_subject_reason": "a" } }
    ```
    If the student instead picks the `isOtherOption` choice for `fav_subject_reason`
    (e.g. value `"e"`, "Any Other Reason"), that sub-field's value becomes an object:
    ```json
    { "fieldKey": "fav_subject_block", "answer": { "fav_subject": "Mathematics", "fav_subject_reason": { "value": "e", "other": "I like the teacher" } } }
    ```
  - **With `rows`** (a grid, e.g. per-subject marks table): key by row `key`, each
    value itself an object keyed by field `key`.
    ```json
    {
      "fieldKey": "academic_record_table",
      "answer": {
        "english": { "c7": "78", "c8": "82", "c9": "85" },
        "maths":   { "c7": "65", "c8": "70", "c9": "74" }
      }
    }
    ```
    Rows the student leaves blank can simply be omitted from the object — you don't
    need to send every row, only the ones with data.

**Save draft** (idempotent, call as often as you like):
```
PUT /{formType}/students/{studentId}
```
```json
{
  "cohort": "CLASS_9_10",
  "answers": [
    { "fieldKey": "career_in_mind", "answer": "Still Exploring" },
    { "fieldKey": "fav_subject_reason", "answer": "b" }
  ]
}
```
Returns the updated `FormSubmission` with `submittedAt: null` and its `answers[]`
(each answer includes the full `question` object nested, so you can re-render without
a second fetch).

**Submit (finalize + lock)**:
```
POST /{formType}/students/{studentId}/submit
```
Same body shape as the draft `PUT` — answers here are merged with anything already
saved as a draft. On success, `submittedAt` is set and the submission is **locked**:
any further `PUT` or `POST .../submit` to it returns **409**.

**Project-window gate (no-login expiry).** Because these forms are filled via a shared
link with no login, both writes — draft `PUT` and `POST .../submit` — are gated on the
student's **Project window**. Once the project is `CLOSED` or past its end date (`toDate`,
inclusive — writes stay open through the whole of the end date and close the next day),
they return **403**:
```json
{ "error": { "message": "This project has ended — submissions are closed (ended 2025-12-31).",
  "details": { "reason": "PROJECT_EXPIRED", "projectId": "...", "toDate": "31 Dec 2025", "status": "CLOSED" } } }
```
`reason` is `PROJECT_EXPIRED` (past `toDate`), `PROJECT_CLOSED` (manually closed), or
`PROJECT_DELETED` (soft-deleted). Show
an "this link has expired" screen — don't retry. Reads (template/submission/status) stay
open. The same gate applies to the assessment write endpoints (§8.3).

If any `isRequired` question has no answer, you get **400**:
```json
{
  "error": {
    "message": "Missing required answers",
    "details": { "missingFieldKeys": ["career_in_mind", "programme_expectations"] }
  }
}
```
Use that list to highlight the specific unanswered fields.

**Fetch an existing submission** (to resume a draft, or display a submitted form
read-only):
```
GET /{formType}/students/{studentId}?cohort=CLASS_9_10
```
Returns the same shape as the write endpoints. **404 if nothing's been saved yet** —
treat that as "show a blank form", not an error state.

`submittedByRole` (`STUDENT` vs `PARENT`) is inferred automatically from `formType` —
you never send it.

### 7.3 Form submission status (for reminders / parent links)

```
GET /forms/students/{studentId}/status
```
One call tells you which forms a student and their parent have **submitted** (finalized
— a saved-but-not-submitted draft counts as *not* submitted). Use it to decide whether
to send/remind the parent's pre-counselling or feedback link.

```json
{
  "studentId": "cm...",
  "forms": {
    "preCounsellingStudent": { "submitted": true,  "submittedAt": "05 Aug 2026 18:56" },
    "preCounsellingParent":  { "submitted": false, "submittedAt": null },
    "feedbackStudent":       { "submitted": false, "submittedAt": null },
    "feedbackParent":        { "submitted": false, "submittedAt": null }
  },
  "preCounsellingComplete": false,
  "feedbackComplete": false
}
```
`preCounsellingComplete` / `feedbackComplete` are `true` only when **both** the student
and parent side are submitted. 404 if the student doesn't exist.

> **Cohort is derived server-side.** For forms and the assessment you can omit `cohort`
> and the server uses the student's class (11/12 → `CLASS_11_12`, else `CLASS_9_10`); the
> public parent link can fetch the template with `?studentId=` instead. Assessment banks
> are further split by stream for Class 11/12 (`CLASS_11_12_SCIENCE` / `_COMMERCE` /
> `_HUMANITIES`, 87 questions incl. a Decision Confidence cognitive trait) — each question
> and attempt carries the bank code in `cohort`, and a 11/12 report's cognitive layer has
> 4 traits instead of 3. Feedback forms are shared and stay on `CLASS_9_10`.

---

## 8. Assessment

Base path: `/api/v1/assessment`. The psychometric assessment (RIASEC, Big Five,
Aptitude, Cognitive sections), cohort `"CLASS_9_10"` currently seeded, 73 questions
total.

### 8.1 Get the question bank

`GET /questions?cohort=CLASS_9_10&section=APTITUDE` (`section` optional: `RIASEC` |
`BIG_FIVE` | `APTITUDE` | `COGNITIVE`)

Returns a flat array, ordered:
```json
[
  {
    "id": "cm...",
    "cohort": "CLASS_9_10",
    "section": "APTITUDE",
    "order": 45,
    "questionCode": "Q45",
    "fieldKey": "aptitude_numerical_nr1",
    "questionText": "A shopkeeper sells a pen for ₹30, making a profit of 20%...",
    "format": "MCQ_SINGLE",
    "options": [{ "value": "A", "label": "A. ₹22" }, ...],
    "trait": "NUMERICAL",
    "traitCode": "NR1",
    "difficulty": "EASY",
    "weight": 1
  }
]
```
`format` is `LIKERT_5` (render a 1–5 agreement scale, `options` is `null` — the scale
is always fixed, label it yourself: 1 Strongly Disagree → 5 Strongly Agree) or
`MCQ_SINGLE` (render the given `options`).

**`correctOption` is deliberately never included in this response** — don't expect
it, and don't build any "check my answer" UI against this endpoint; there's no
scoring yet (see §13).

### 8.2 Start / resume an attempt

```
POST /attempts
```
```json
{ "studentId": "cm...", "cohort": "CLASS_9_10" }
```
Returns **200** either way — this call is idempotent-ish: if the student already has
an `IN_PROGRESS` attempt for that cohort, you get that same one back (resume);
otherwise a new one is created. **409** if the student already has a `SUBMITTED`
attempt for this cohort — the assessment can only be taken once.

```json
{
  "id": "cm...",
  "studentId": "cm...",
  "cohort": "CLASS_9_10",
  "status": "IN_PROGRESS",
  "startedAt": "05 Aug 2026 18:56",
  "submittedAt": null,
  "answers": []
}
```

### 8.3 Save answers / submit

```
PUT /attempts/{attemptId}/answers
```
```json
{ "answers": [{ "fieldKey": "riasec_realistic_r1", "selectedOption": "3", "timeTakenMs": 4200 }] }
```
`selectedOption` is a Likert value string (`"1"`–`"5"`) or an MCQ option letter
(`"A"`–`"E"`, where `"E"` = "Not sure"). Idempotent, call repeatedly as the student
progresses (implements "Save Progress"). 409 if the attempt is already `SUBMITTED`.

`timeTakenMs` is **optional** but **please send it for aptitude questions** — it's the
time the student spent on that question, and it powers the Time-Consistency half of the
aptitude reliability score (ARI). It is now accepted and stored: send it and ARI is
computed on submit; omit it and ARI/Time-Consistency stay `null` while everything else
still scores. ARI activates only when **every** aptitude answer carries a value, so send
it for all of them or none.

Timing follows the usual partial-save semantics: **omitting** `timeTakenMs` on a later
save of the same answer leaves the stored value untouched (so a "change my answer"
re-save doesn't wipe the original timing), while sending `null` explicitly clears it.
Negative values are rejected with 400.

```
POST /attempts/{attemptId}/submit
```
No body. Validates **every** question in the cohort has an answer (unlike Forms,
there's no per-question "optional" flag — all 73 are required) — 400 with
`{ missingFieldKeys: [...] }` if incomplete, otherwise sets `status: "SUBMITTED"`,
locks it, **and computes + stores the scoring report**.

**Project-window gate (no-login expiry).** Starting an attempt (§8.2), saving answers,
and submitting are all gated on the student's Project window — same **403** contract as
Forms (§7.2): `reason` = `PROJECT_EXPIRED` \| `PROJECT_CLOSED` once the project is past
`toDate` or closed. Reads stay open.

```
GET /attempts/{attemptId}
```
Fetch current state (answers include the nested `question`, `correctOption` still
excluded). Use this to resume/render a saved attempt.

### 8.4 Results

```
GET /attempts/{attemptId}/result
```
Available once the attempt is `SUBMITTED` (404 before that). Returns the computed
report backing the Career kREATE output:

```json
{
  "attemptId": "cm...",
  "traitScores": { "REALISTIC": 60, "INVESTIGATIVE": 80, "...": "... all 18 traits" },
  "recommendedStreams": ["Humanities with Psychology", "...", "..."],
  "dominantCareerStyle": "Technical Investigator",
  "dominantPersonalityStyle": "Innovative Planner",
  "report": {
    "riasec":    { "scores": [{ "trait": "REALISTIC", "score": 60, "level": "Fairly Good", "traitName": "Applied Thinker", "..." : "..." }], "ranking": ["INVESTIGATIVE", "..."], "flags": [] },
    "bigFive":   { "scores": ["..."], "ranking": ["..."], "flags": [] },
    "aptitude":  { "scores": ["..."], "ranking": ["..."], "flags": [] },
    "cognitive": { "scores": ["..."], "ranking": ["..."], "flags": [] },
    "dominantCareerStyle":     { "code": "RIA", "style": "Technical Investigator", "description": "...", "explanation": "..." },
    "dominantPersonalityStyle":{ "code": "O-C", "style": "Innovative Planner", "description": "...", "explanation": "..." },
    "streamFit": { "top3": [{ "subStream": "...", "fitScore": 72.5, "level": "Good Fit", "..." : "..." }], "ranked": ["... all sub-streams"] },
    "graduationPathways": { "top3": [{ "subStream": "B.Des", "fitScore": 76.75, "level": "Strong Fit", "keyExams": "...", "eligibility": "...", "..." : "..." }], "ranked": ["... all 72"] },
    "careerFit": {
      "top3Industries": [{ "cluster": "...", "industry": "Design, Animation & Graphics", "domain": "Animation", "fitScore": 76.5, "level": "Strong Fit", "streamRequirement": "...", "..." : "..." }],
      "top6Domains": [{
        "industry": "Design, Animation & Graphics", "domain": "Animation", "fitScore": 76.5, "level": "Strong Fit",
        "representativeCareer": { "jobRole": "...", "cluster": "...", "domain": "...", "aiResilienceGrade": "HIGH", "aiResilienceComment": "...", "oneLineDescription": "...", "topCompanies": ["..."], "salaryIndiaRangeText": "...", "salaryGlobalRangeText": "..." }
      }],
      "rankedDomains": ["... all scorable domains"]
    },
    "reliability": {
      "ari": { "dc": 100, "tc": null, "ari": null, "timingAvailable": false },
      "aci": { "dkPercent": 0, "level": "High Confidence", "..." : "..." },
      "ori": { "completionMinutes": 30, "level": "High Reliability", "..." : "..." },
      "rvs": { "score": 90, "level": "Highly Consistent Profile", "contradictionCount": 1, "mildCount": 0, "strongCount": 1, "pairs": ["... per-pair breakdown"], "..." : "..." }
    },
    "meta": { "computedAt": "2026-08-10T...", "timingAvailable": false, "pending": ["timeConsistency", "ari", "careerFit"] }
  }
}
```

**Career Compass and counsellor-added job roles.** The report's `careerCompass` field
(`GET /reports/students/:id/assessment`) is not simply `report.careerFit` — the service
layer overlays any job role a counsellor has added to this student's Counsellor Chart
(a `CareerLibraryEntry` with `studentId` set, `status:ACTIVE`, added via the career-library
counsellor-chart integration). Those roles always take a seat in `top6Domains`, ahead of
the assessment's computed fits, each flagged `addedByCounsellor:true`; a computed fit is
bumped to make room (lowest-priority first) and dropped entirely if it shares the
counsellor role's industry, so the card count stays at 6 (or fewer, same as the unmodified
computed list). A counsellor-added card carries `fitScore:null` and
`level:"Counsellor Recommended"` instead of a computed Fit Score/level, since it wasn't
algorithmically scored. Every other computed card is unaffected and keeps
`addedByCounsellor:false`.

**What's live.** Everything the report needs is computed: trait scores + grades, DCS,
DPS, Stream Fit, **Graduation Pathways**, **Career Fit** (top-6 domains each with a
`representativeCareer`, plus a top-3 industry rollup for the "Industry Choice" table),
the RVS (EIM) / ACI / ORI / Difficulty-Consistency measures, and — when the attempt
carried per-question timing — the composite **ARI**. Each `top3Industries` entry also
carries a `streamRequirement` string, resolved from the ACTIVE courses linked (per job role,
via `CareerCourse`) to any job role under that industry's cluster
(`Course.stream12thRequirements`, semicolon-joined and deduped across every such job role's
course list) — the source for the "Career Compass (Indicative Clusters)" table's
`streamRequirement` column; empty string if no linked course has that field set.

The example above is an attempt saved **without** `timeTakenMs`, which is why `tc`/`ari`
are `null`, `timingAvailable` is `false` and `meta.pending` lists `timeConsistency`/`ari`.
Send timing on every aptitude answer (§8.3) and the same attempt returns
`"ari": { "dc": 100, "tc": 100, "ari": { "score": 100, "level": "...", "meaning": "..." },
"timingAvailable": true }` with `meta.pending` no longer listing them. Either way, render
the ARI tile defensively (hide when `ari.ari` is `null`) — `meta.pending` is the flag to
branch on. `careerFit` is `null` only if the career library is empty.

**Fit-qualifying threshold (recommendations).** The surfaced recommendation lists —
`streamFit.top3`, `graduationPathways.top3`, and `careerFit.top6Domains` /
`careerFit.top3Industries` — only include options whose **Fit Score is ≥ 60** ("Good Fit"
or "Strong Fit"). Per the report methodology, a "Weak Fit" option (< 60) "would not have
been considered", so weak fits are dropped from these lists. This means each list can be
**shorter than its name suggests** — `top3` may return 0–3 items and `top6Domains` may
return 0–6. `recommendedStreams` mirrors `streamFit.top3` and can likewise be shorter than
3 (or empty). Drive your UI off the array length, don't assume a fixed count, and handle
the empty case (no qualifying recommendation → prompt for counsellor review). The full,
unfiltered lists are still available under `streamFit.ranked`, `graduationPathways.ranked`,
and `careerFit.rankedDomains` if you need to show every scored option with its grade.

**Counsellor scoping.** A COUNSELLOR login can only read/act on a student it has a session with — the same set `GET /students` returns. That covers the full report, the report PDF, the summary, and every `/counsellor-chart/students/:id` route (read, PDF, save, finalize, mirror-pair amend/revert). Any other student is a `404 Student not found`. Admins and the student themselves are unaffected.

**Student dashboard → `GET /reports/students/:id/summary`, not the full report.** A
student's own fetch of `GET /reports/students/:id/assessment` is the "report delivered"
trigger that closes the case (`STUDENT_PARENT_FEEDBACK` → `CLOSED`), so don't call it on a
dashboard that loads on every visit — use the summary instead, and call the full report
only when the student actually opens it. The summary never changes the workflow status and
works before the assessment is scored:

```json
{
  "studentId": "cm...",
  "workflowStatus": "SESSION_2_COMPLETED",
  "available": true,
  "finalized": true,
  "accepted": false,
  "acceptedAt": null,
  "assessmentSubmittedAt": "2026-11-20T09:15:00.000Z",
  "championProfile": { "dominantCareerStyle": { "code": "ISA", "..." : "..." }, "dominantPersonalityStyle": { "..." : "..." } },
  "topIndustries": [{ "cluster": "...", "industry": "...", "domain": "...", "fitScore": 78.5, "level": "Strong Fit", "streamRequirement": "..." }],
  "topCareers": [{ "industry": "...", "domain": "...", "fitScore": 78.5, "representativeCareer": { "jobRole": "...", "..." : "..." }, "addedByCounsellor": false }],
  "topStreams": [{ "mainStream": "...", "subStream": "...", "..." : "..." }],
  "topGraduationPathways": [{ "mainStream": "...", "subStream": "...", "..." : "..." }]
}
```

Before the assessment is scored it's `available: false`, `championProfile: null`, every
list `[]`, and the timestamps `null` — still `200`, so one call drives the "not ready yet"
state. The lists are the same (possibly short) lists as the full report — see the
Fit-qualifying note above.

### 8.5 SCRI Band Guidance

`GET /api/v1/scri-band-guidance` — static reference data (4 rows, one per SCRI band),
not scoped to a student, so it's a standalone endpoint rather than embedded in every
Counsellor Chart response. Any logged-in role.

```json
{
  "data": [
    { "band": 1, "score": { "min": 6, "max": 10 }, "label": "Pre-Exploration", "labelMeaning": "...", "forStudents": "...", "tipsForStudents": "...", "tipsForParent": "..." },
    { "band": 2, "score": { "min": 11, "max": 15 }, "label": "Early Exploration", "...": "..." },
    { "band": 3, "score": { "min": 16, "max": 20 }, "label": "Active Exploration", "...": "..." },
    { "band": 4, "score": { "min": 21, "max": 24 }, "label": "Career Ready", "...": "..." }
  ]
}
```

You already independently compute a student's own `band`/`label` from their SCRI total
(same thresholds as `score.min`/`score.max` above — 6 counsellor-rated indicators,
1–4 each, so the total range is **6–24, not 0–24**); this endpoint only supplies the
guidance text (`labelMeaning`, `forStudents`, `tipsForStudents`, `tipsForParent`) per
band. It's static and tiny — fetch once and cache client-side rather than refetching
per student. A student's actual SCRI rating (raw indicators + computed total/band) comes
back on the Counsellor Chart read (`counsellor.scri`), not from this endpoint.

---

## 9. Career Library

Base path: `/api/v1/career-library`. Read-only browse/search over ~1,300 career
entries plus related UG/PG institution, course, and entrance-exam reference data.

### 9.1 Search / list

`GET /?search=&clusterId=&industryId=&domainId=&aiResilienceGrade=&status=&page=&pageSize=`

All query params optional. **Classification is filtered by taxonomy id now, not name** —
`clusterId` / `industryId` / `domainId` (get the ids from `GET /filters` or the taxonomy
endpoints in §9.4). Combining `clusterId`+`industryId` ANDs them. `search` does a free-text
match across job role, description, and the cluster/industry/domain **names**. `status`
defaults to `ACTIVE` (the other value is `DRAFT`). `page` defaults to `1`, `pageSize`
defaults to `20` (max `100` — requesting more returns 400).

```json
{
  "data": [
    {
      "id": "cm...",
      "domainId": "cm...",
      "domain": {
        "id": "cm...",
        "name": "Data Science",
        "industry": {
          "id": "cm...",
          "name": "Data Science & Artificial Intelligence",
          "cluster": { "id": "cm...", "name": "Information Technology & Digital" }
        }
      },
      "jobRole": "Data Scientist",
      "aiResilienceGrade": "MEDIUM",
      "aiResilienceComment": "...",
      "oneLineDescription": "...",
      "roleOverview": "In this role, a Data Scientist builds predictive models and extracts insights ...",
      "keySkills": ["Data Analysis & Statistical Reasoning", "Analytical & Problem-Solving Skills", "..."],
      "topCompanies": ["Google", "Amazon", "..."],
      "salaryIndiaRangeText": "₹6–25 LPA",
      "salaryIndiaMinLPA": 6,
      "salaryIndiaMaxLPA": 25,
      "salaryGlobalRangeText": "$70k–$160k",
      "salaryGlobalMinUSD": 70000,
      "salaryGlobalMaxUSD": 160000,
      "qualification10th12th": "12th (PCM/Commerce with Maths)",
      "qualification10th12thExplanation": "Minimum aggregate as per the respective institution's admission norms",
      "qualificationGraduation": "Graduation in CS/IT/Maths/Statistics.",
      "qualificationGraduationDefined": "BTech / BSc / BCA / Statistics / Maths, Recommended focus: ...",
      "qualificationPG": "...",
      "qualificationPGDefined": "MSc Data Science, MBA Business Analytics, MTech Data Science, ...",
      "entranceExamsUGDescription": "...",
      "entranceExams": ["BITSAT", "CUET UG", "JEE Main"],
      "entranceExamsPG": ["GATE", "CAT/XAT"],
      "certificationsStudent": ["..."],
      "certificationsUG": ["..."],
      "topCourses": ["BSc CS", "BTech CSE", "..."],
      "status": "ACTIVE",
      "createdBy": "seed:career-library-import",
      "updatedBy": null,
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1317, "totalPages": 66 }
}
```
**⚠️ Breaking change (taxonomy normalization)**: the flat `cluster` / `industry` / `domain`
**string** fields are gone. Classification is now a nested `domain` object
(`domain.industry.cluster`) plus a `domainId` scalar. Read names from `entry.domain.name`,
`entry.domain.industry.name`, `entry.domain.industry.cluster.name`. Filtering and entry
create/update use ids (see §9.4).

**Important**: `salaryIndiaMinLPA`/`salaryIndiaMaxLPA`/`salaryGlobalMinUSD`/
`salaryGlobalMaxUSD` can be **`null`** — the source data has non-numeric ranges (e.g.
"0–Limitless", "$0–Millions"). Always fall back to displaying the corresponding
`*RangeText` field when the parsed numbers are null; never assume they're populated.

### 9.2 Filter options (for building dropdown UI)

`GET /filters`
```json
{
  "clusters": [{ "id": "cm...", "name": "Creative Arts, Design & Media" }, ...],
  "industries": [{ "id": "cm...", "name": "Actuarial Science", "clusterId": "cm..." }, ...],
  "domains": [{ "id": "cm...", "name": "...", "industryId": "cm..." }, ...],
  "aiResilienceGrades": ["LOW", "MEDIUM", "HIGH", "VERY_HIGH"]
}
```
Now backed by the taxonomy tables (live rows only), each level is `{id, name}` — industries
carry `clusterId`, domains carry `industryId`, so you can cascade the dropdowns. Pass the
selected `id` as `clusterId`/`industryId`/`domainId` to the list endpoint. For a single nested
payload instead of three flat lists, use `GET /api/v1/career-taxonomy/tree` (§9.4).

### 9.3 Single entry with related data

`GET /{id}` — 404 if not found.

Returns everything from the list shape above (including the nested `domain` chain), plus
three related-data arrays (matched by value — the derived industry/cluster names and
exam-name — not a strict foreign key, so an empty array is possible and valid, not a bug):

```json
{
  "...": "all fields from 8.1",
  "relatedInstitutions": [{ "id": "cm...", "name": "IIT Madras", "city": "Chennai", "industry": "Data Science & Artificial Intelligence", "...": "..." }],
  "relatedCourses": [{ "id": "cm...", "courseName": "BCA", "level": "UG", "careerCluster": "Information Technology & Digital", "...": "..." }],
  "relatedEntranceExams": [{ "id": "cm...", "examName": "JEE Main", "fullForm": "...", "...": "..." }]
}
```

### 9.4 Career taxonomy (managing Cluster → Industry → Domain)

Base path: `/api/v1/career-taxonomy`. This is the admin-managed classification behind the
library. Reads are open to any authenticated user (build the "add job role" cascading picker
from `GET /career-taxonomy/tree`); writes are **Admin**.

- `GET /tree` → nested `[{ id, name, industries: [{ id, name, domains: [{ id, name }] }] }]`
  (live rows only) — the cascading picker source.
- `GET /clusters`, `GET /industries?clusterId=`, `GET /domains?industryId=` — flat lists;
  add `?includeDeleted=true` for admin management views.
- `POST /clusters` `{ name }`, `POST /industries` `{ clusterId, name }`,
  `POST /domains` `{ industryId, name }` — 409 on a duplicate live name within the parent.
- `PATCH /{clusters|industries|domains}/{id}` — rename (and re-parent industries/domains via
  `clusterId`/`industryId`). A rename propagates everywhere automatically (entries reference the
  node, not a copy of the name).
- `DELETE /{...}/{id}` — **soft delete**: the node disappears from the pickers but existing job
  roles keep resolving; `POST /{...}/{id}/restore` reverses it (409 if the name was reused).

**Creating/updating a job role** (`POST`/`PATCH /api/v1/career-library`) now takes a `domainId`
(the leaf), not cluster/industry/domain strings — resolve it from the cascading picker. An
unknown or soft-deleted `domainId` returns 400.

**Education Path** is a **global lookup** (⚠️ **changed** — it used to hang off a domain, and
the endpoints have moved from `career-taxonomy` to `career-library`). One row per
`(level, programme)`, shared by every job role that uses it, exactly like exams/courses/colleges:

- `GET /api/v1/career-library/education?search=&level=&status=&domainId=&limit=`
  → entries ordered by level then programme. `status` is `DRAFT` \| `ACTIVE` and defaults to
  `ACTIVE`, so the picker never shows unpublished rows. Pass `domainId` to pre-populate the
  "add job role" tick-list with what roles in that domain already use; omit it for the full
  list. An unknown `domainId` returns 400.
- `POST /api/v1/career-library/education` `{ level, programme, description?, status? }`
  (**Staff**) — a counsellor's lands `DRAFT` and stays out of the picker; an admin's is
  `ACTIVE` immediately. 409 if that programme already exists at that level.
- `PATCH /api/v1/career-library/education/{entryId}` `{ level?, programme?, description?, status? }`
  (**Admin**) — this is also the **publish** step: send `status: "ACTIVE"` to put a DRAFT entry
  into the pickers. `description: null` clears it.
- `DELETE /api/v1/career-library/education/{entryId}` (**Admin**) — **permanent**. Every job
  role linked to that programme loses the link (cascade), so check usage first.

⚠️ **Also changed:** Education Path no longer uses the approve/reject review flow that
exams/courses/institutions use — there are no `/approve` or `/reject` endpoints for it, no
`reviewedBy`/`reviewedAt`/`rejectionReason` fields, and no soft delete/`restore`. It uses the
same `DRAFT`→`ACTIVE` publish flag a career entry does.

`description` is prose about the requirement at that level (seeded from the workbook's
explanation columns); certification-level entries have none.

Because entries are global, the same `{ level, programme }` resolves to one row no matter which
role or domain names it, and an `{ id }` from any domain's picker is linkable to any role — the
old "belongs to a different career domain" 400 is gone.

`level` is `CLASS_10_PLUS_2` | `GRADUATE` | `POST_GRADUATE` | `CERTIFICATION_STUDENT` |
`CERTIFICATION_UG`.

### 9.5 Entry writes: exams / courses / colleges, and clearing values

**Select existing or add new.** `entranceExams`, `courses` and `institutions` on
`POST`/`PATCH /api/v1/career-library` each take a list where every item is **either** an
existing canonical row **or** a new one to find-or-create:

```jsonc
{
  "entranceExams": [{ "id": "cm..." }, { "name": "New Exam", "level": "UG", "conductingBody": "NTA" }],
  "courses":       [{ "id": "cm..." }, { "name": "B.Tech Robotics", "level": "UG", "durationYears": "4" }],
  "institutions":  [{ "id": "cm..." }, { "name": "New College", "city": "Pune", "state": "MH" }],
  "educationEntries": [{ "id": "cm..." }, { "level": "GRADUATE", "programme": "B.Tech CSE" }]
}
```

Exactly one of `id`/`name` per item (`id`/`programme` for education entries). `level` is
required when adding an **exam** or an **education entry** by name; courses default to `UG`.
An unknown `id` returns 400. On `PATCH`, a provided array **replaces** that entry's links;
omitting it leaves them unchanged.

> ℹ️ **All four link types — `entranceExams`, `courses`, `institutions`, `educationEntries` —
> are curated per job role.** Editing one job role's `courses`/`institutions` never affects a
> sibling job role's list, even under the same cluster/industry — each is its own independent
> list, same as exams already were. (An earlier design briefly made `courses`/`institutions`
> shared per-cluster/industry instead; it was reverted — see
> `docs/career-library-normalization-spec.md` §9–10 if you're looking at code or tickets from
> that window.) Concretely:
> - On `POST` (create) and `PATCH`, a provided `courses`/`institutions` array sets/replaces
>   only **this** entry's own links. Omitting the array leaves it unchanged; `[]` clears it.
> - Moving a job role to a different `domainId` doesn't touch its courses/institutions at
>   all — they stay linked to this entry regardless of which domain it's parented under.
> - Removing an id from any of the four arrays deletes that canonical row (`EntranceExam`/
>   `Course`/`Institution`/`EducationEntry`) if no job role anywhere still links it.

**A `{ name, … }` item takes the full field set** — send everything your form collects:

| List | Fields accepted alongside `name` |
|---|---|
| `entranceExams` | `level` (required), `fullForm`, `conductingBody`, `officialWebsite`, `examMode`, `frequency`, `applicableFor`, `subjectRequirements12th`, `applicationWindow` |
| `courses` | `level`, `fullForm`, `durationYears`, `stream12thRequirements`, `relevantEntranceExams`, `programmesOffered`, `topColleges`, `furtherStudyOptions` |
| `institutions` | `shortName`, `city`, `state`, `type`, `website`, `entranceExamsRequired`, `programmesOffered`, `ranking` |
| `educationEntries` | `level` (required), `programme` (in place of `name`), `description` |

Websites are plain strings, not validated URLs — `"www.nta.ac.in"` is accepted.

> ⚠️ Two things to know. **(1)** Fields outside those lists are still **silently dropped**
> (Zod strips unknown keys), so a typo'd field name fails quietly — the request returns
> 201/200. **(2)** When the name **already exists**, these fields fill only columns that are
> still blank; they never overwrite an existing value, because canonical rows are shared
> across job roles. There is no endpoint yet for editing a canonical row outright, so a
> value that was entered wrong the first time currently needs a DB fix.

### Adding a job role: two different destinations

`POST /api/v1/career-library` is **Staff**, and who calls it decides where the row lands —
this is the part that changed: a counsellor's submission is no longer a `PENDING` row sitting
in the same table as published ones, it's a wholly separate object.

1. **Admin / super admin — straight into the library.** The entry is created in
   `career_library_entries` with whatever `status` was sent, so posting
   `{ …, "status": "ACTIVE" }` publishes it in one call. Omit `status` and it lands `DRAFT`
   for the usual publish-later step. The response is the entry, same shape as `GET /{id}`.
2. **Counsellor — staged as a proposal.** Same payload, same route, but nothing is written to
   `career_library_entries` at all — the response is a `CareerLibraryEntryProposal` instead
   (`status` in the payload is ignored). It has its own id space, so **don't reuse a proposal
   id as a career-library entry id** — `GET /career-library/{id}` will 404 on one. An admin
   decides its fate:
   - `GET /api/v1/career-library/proposals` (**Staff**) — the review queue. Query:
     `search?, domainId?, page?, pageSize?`. Each row is hydrated with `domain` and
     `linkedEntranceExams`/`linkedCourses`/`linkedInstitutions`/`linkedEducationEntries`
     resolved from the ids the counsellor picked (see the normalized-links section above),
     plus `submittedBy` (the counsellor's user id — a raw id, not a display name),
     `submittedByName` (resolved `"First Last"` string, server-side, so the review queue can
     show the counsellor's name without a separate lookup), `projectName` (resolved from
     `Student.projectId`, `null` if there's no `studentId`), and `session2Completed`
     (`null` if there's no `studentId`). `studentId`/`projectId` are plain columns already
     on the row, no lookup needed.
     **For an admin/super-admin caller, this list is gated by Session 2 completion**: a
     proposal tied to a student whose `workflowStatus` hasn't reached `SESSION_2_COMPLETED`
     yet is excluded entirely — it never shows up in the Super Admin's queue until Session 2
     is done. A proposal with no `studentId` is never gated. A counsellor's own view
     (self-scoped by `submittedBy`) is never gated, so their chart keeps re-listing pending
     submissions regardless. `GET /api/v1/career-library/proposals/{id}` fetches one the
     same way, ungated (fetching by id is a direct lookup, not the review-queue list).
   - `DELETE /api/v1/career-library/proposals/{id}` (**Staff**) — withdraw a still-pending
     proposal. The counsellor who submitted it may delete their own; an admin may delete any
     of them. 403 for any other counsellor. Returns 204.
   - `POST /api/v1/career-library/proposals/{id}/approve` (**Super Admin** — one level up from
     a regular Admin, who may still add entries straight to the library themselves) — copies
     it into a **new** `career_library_entries` row (a fresh id, not the proposal's id) with
     `status: "ACTIVE"`, links its picked exams/courses/institutions/education entries onto
     that new entry alone, and deletes the proposal. Returns the newly created entry.
   - `POST /api/v1/career-library/proposals/{id}/reject` (**Super Admin**, no body) —
     **deletes the proposal**. Returns `{ id, deleted: true }`. Nothing is retained, so build
     the UI as a confirm-then-delete, not an "undo later".

   Both approve/reject 404 if the id isn't a live proposal — either already decided, or it was
   never a proposal (e.g. you passed an admin-created entry's id by mistake).

### Adding a job role from a Counsellor Chart

When the "add job role" form is opened from a student's Counsellor Chart (rather than the
standalone Career Library admin screen), pass that student's id as `studentId` on the same
`POST /api/v1/career-library` call above. The service validates the student exists (404 if
not) and derives `projectId` from `Student.projectId` itself — never send `projectId`, it's
ignored. Both ids are stamped onto whatever gets created (the proposal for a counsellor, the
entry directly for an admin), and carried over unchanged if a proposal is later approved —
so the job role stays associated with that chart whether it's still pending or already
published.

To re-list "job roles I already added" when the counsellor reopens the same chart, call both:

- `GET /api/v1/career-library/proposals?studentId={studentId}` — still pending. **A
  counsellor only ever sees their own submissions here**, even scoped to this `studentId` —
  the query is always further filtered by `submittedBy` for a non-admin caller. An admin
  sees everyone's.
- `GET /api/v1/career-library?studentId={studentId}&status=ACTIVE` — already approved and
  published (any staff can see these, same as any other published entry).

To edit one still-pending: `PATCH /api/v1/career-library/proposals/{id}` — same body shape
as the create call, minus `studentId` (fixed at submission) and `status` (meaningless for a
proposal); a provided link array (`entranceExams`/`courses`/`institutions`/`educationEntries`)
replaces that proposal's own picks, omitting one leaves it unchanged. Only the counsellor who
submitted it may edit it (403 for any other counsellor); an admin may edit any of them. Once
a proposal is approved it becomes a normal `career_library_entries` row and further edits go
through the admin-only `PATCH /api/v1/career-library/{id}` instead.

### Proposing reference data as a counsellor

A counsellor can also propose the individual reference rows on their own, without a job role —
**Staff**, same field sets as the inline "add new". Unlike the job-role flow above, these three
stay in their real tables (`EntranceExam`/`Course`/`Institution`) — only the job role itself
gets staged separately:

- `POST /api/v1/career-library/entrance-exams` `{ name, level, … }`
- `POST /api/v1/career-library/courses` `{ name, level?, … }`
- `POST /api/v1/career-library/institutions` `{ name, … }`
- `POST /api/v1/career-library/education` `{ level, programme, description? }` — lands `DRAFT`,
  the same flag the three above use (all four are on one `CareerLibraryStatus` flag now)

A counsellor's submission comes back `status: "DRAFT"` and **won't appear in the pickers**
until an admin publishes it; an admin's own submission is `ACTIVE` immediately. Every row
carries `status` and `submittedBy` — no reviewer/rejection audit columns, since a rejected row
is deleted, not kept.

Admin review (all **Admin**):

- `POST /career-library/{entrance-exams|courses|institutions}/{id}/approve` — flips `DRAFT` to
  `ACTIVE`. 409 if already active.
- `POST /career-library/{entrance-exams|courses|institutions}/{id}/reject` — no body,
  **deletes the row**. 409 if it's already `ACTIVE` (unpublish first) or still linked to a
  job role (unlink first — the join table would cascade the link away silently). Re-proposing
  the same name after a rejection creates a **fresh** row, not the same id — there's nothing
  left to reopen.
- `POST /career-library/education/{entryId}/approve` — publishes the `DRAFT` to `ACTIVE`
  (identical to `PATCH /career-library/education/{entryId}` `{ status: "ACTIVE" }`, just the
  verb the review screen calls). `POST …/reject` **deletes** the entry and 409s if it's
  already `ACTIVE` or if any job role still links to it.

Build the review queue off the existing list endpoints with `?status=DRAFT`. One behaviour
worth designing around: an admin naming a **draft** row while adding a job role implicitly
publishes it. Submitting a name that already exists never creates a duplicate — it reuses the
row and fills its blank columns.

The career entry's `linkedEntranceExams` / `linkedCourses` / `linkedInstitutions` /
`linkedEducationEntries` each include `status`, so if an admin links something still `DRAFT`,
flag it in the UI rather than assuming everything linked is published.

**Education entries are domain-scoped.** A `{ level, programme }` item is created under the
job role's own domain and immediately appears in that domain's tick-list (§9.4) for every
future role. An `{ id }` that belongs to a *different* domain is a **400** — read ids from
`GET /career-taxonomy/domains/{domainId}/education`, not from another domain's list.

**Typeahead endpoints** feeding those pickers — any authenticated user:

- `GET /api/v1/career-library/entrance-exams?search=&level=&domainId=&limit=`
- `GET /api/v1/career-library/institutions?search=&domainId=&limit=`
- `GET /api/v1/career-library/courses?search=&level=&domainId=&limit=`

- `GET /api/v1/career-library/education?search=&level=&domainId=&limit=`

All four take the same shape — Education Path joined them when it stopped being domain-owned
(§9.4).

`domainId` scopes the result to rows **already linked to job roles in that domain** — the
"existing entries pulled from this Domain" tick-list. All four lookups (exams, courses,
institutions, education entries) are curated per job role, so this means the same thing for
all of them: what the job role(s) actually in this domain have linked, not a
cluster/industry-wide list. Omit it for the global list. Entry status is ignored (a draft
role's exams still count as the domain's data).
400 if the domain doesn't exist or is soft-deleted. Use it to pre-populate the picker, and
let the user fall back to the global (un-scoped) search to add something the domain hasn't used
yet.

**Clearing a value on `PATCH`.** Omitting a field leaves it unchanged; sending `null`
clears it. `null` is accepted for every nullable column:

| Clearable with `null` | Rejects `null` (NOT NULL) |
|---|---|
| `roleOverview`, `salaryIndiaRangeText`, `salaryIndiaMinLPA`, `salaryIndiaMaxLPA`, `salaryGlobalRangeText`, `salaryGlobalMinUSD`, `salaryGlobalMaxUSD`, `qualification10th12th`, `qualification10th12thExplanation`, `qualificationGraduation(Defined)`, `qualificationPG(Defined)`, `entranceExamsUGDescription` | `domainId`, `jobRole`, `aiResilienceGrade`, `aiResilienceComment`, `oneLineDescription` |

Empty strings are **not** a way to clear — `""` fails validation. Send `null`. Clear a
list field (`keySkills`, `topCompanies`, `certifications*`) by sending `[]`.

`GET /career-library/{id}` returns the curated links flattened as `linkedEntranceExams`,
`linkedCourses`, `linkedInstitutions` and `linkedEducationEntries`. A soft-deleted education
entry stays in `linkedEducationEntries` (with `deletedAt` set) so an existing role keeps
rendering it — grey it out rather than dropping it.

This is what makes an edited salary range actually take effect: null out
`salaryIndiaMinLPA`/`MaxLPA` alongside the new `salaryIndiaRangeText`, and the display
falls back to the text per §9.1.

---

## 10. Sessions

Base path: `/api/v1/sessions`. Implements the blind, first-available-slot booking flow
from `docs/session-scheduling-use-cases.md`. **No auth/role checks yet** — like every
other module, any caller can act as any role via the `role`/`initiatedBy` body fields.

### 10.1 Slot import (Admin, once per project)

`POST /slots/import` — body `{ projectId, slots: [{ counsellorId, date, startTime, endTime }] }`
(`date`: `"YYYY-MM-DD"`, times: `"HH:mm"`). This is the institute's counsellor-
availability Excel sheet, parsed client-side or by whoever's driving this call — the
API just takes the parsed rows. **One-time only**: `409` if the project already has
slots imported. `400` if any `counsellorId` isn't assigned to the project via
`ProjectCounsellor` yet.
```json
{ "imported": 42 }
```

`GET /slots?projectId=&counsellorId=&status=` — oversight list (`status`: `OPEN` |
`BOOKED`).

### 10.2 Session 1 booking options (blind — or counsellor-locked when rescheduling)

`GET /students/{studentId}/booking-options?sessionNumber=SESSION_1` — deduped list of
open `{ slotDate, startTime, endTime }` combos across the student's project. **No
counsellor is shown or returned** — that's the point of blind booking.
```json
[{ "slotDate": "20 Aug 2026", "startTime": "16:00", "endTime": "16:45" }]
```

Add `rescheduleSessionId={sessionId}` when this preview is driving a **reschedule** of an
existing Session 1 (not a fresh booking) — the response locks to that session's
already-assigned counsellor's other open slots (same filtering as §10.3, plus the
≥2-day gap against Session 2 if it's already booked), so nothing shown in the picker can
409 on `POST /sessions/{id}/reschedule`. `404` if the session doesn't belong to this
student or isn't a `SESSION_1`. Omit the param for a fresh Session 1 booking — that stays
blind.

### 10.3 Session 2 preview (locked to Session 1's counsellor)

Same endpoint, `sessionNumber=SESSION_2`, plus `session1Date` and `session1StartTime` —
the Session 1 slot the student is currently previewing. The backend resolves which
counsellor *would* be assigned (first-available, upload order) and returns only that
counsellor's other open slots, at least 2 calendar days after `session1Date`. This is a
stateless preview — nothing is booked or held. `409` if that Session 1 date/time isn't
open anymore (someone else took it).

### 10.4 Book both sessions

`POST /students/{studentId}/book` — body:
```json
{
  "session1": { "date": "2026-08-20", "startTime": "16:00" },
  "session2": { "date": "2026-08-23", "startTime": "10:00" }
}
```
Books Session 1 & 2 **atomically, in one call** — matches the "student picks S1, then
S2, then confirms" UI flow, but only one network call happens at the final confirm
step; §10.2/§10.3 are what drive the picker UI in between. `201` with
`{ session1, session2, counsellor }` (each session includes nested `student` and
`counsellor`). **400** if the student hasn't reached `ASSESSMENT_COMPLETED` yet — show
the "booking unlocks after your assessment is completed" message from
`error.message` directly, don't build your own copy for this case. **409** if the
student already has sessions booked, or if either slot got claimed by someone else
between the preview and this call (rare, but handle it — just re-fetch booking options
and let them pick again).

Fires `SESSION_SCHEDULED_CONFIRMATION_STUDENT`/`_PARENT`/`_COUNSELLOR` emails
automatically (the counsellor variant isn't from the source WhatsApp/PDF copy — added
so the assigned counsellor gets notified too); no frontend action needed for that part.

The admin's manual `POST /sessions` (the Project Sessions page "assign student to a
slot" action, body `{ studentId, counsellorId, sessionNumber, date, startTime, endTime }`)
fires the **same three** `SESSION_SCHEDULED_CONFIRMATION_*` emails once the session is
saved — student, parent (only if the student has a `parentEmail`) and the assigned
counsellor. It applies to Session 2 as well as Session 1 (the email names the session
number), and to re-booking over a `CANCELLED` row. Emails are best-effort: a mail failure
never turns the `201` into an error, and a rejected request (`400`/`409`) sends nothing.
Again, no frontend action is needed — don't show a "send confirmation" toggle.

### 10.5 Dashboard listings

`GET /students/{studentId}` — the student's session cards (both sessions, whatever
their status). `GET /counsellors/{counsellorId}?status=` — same, for a counsellor's
dashboard.

**"My Students"**: `GET /counsellors/{counsellorId}/my-students` — the counsellor's full student roster,
across every project they're assigned to (`ProjectCounsellor`) — **not** filtered down
to only students they already have a session with. This is the "who's approaching
booking-readiness" view, so it deliberately includes students who haven't booked yet.
Query: `projectId?` (scope to one project — `400` if the counsellor isn't assigned to
it), `workflowStatus?`.
```json
[
  {
    "id": "cm...",
    "studentCode": "CB1",
    "firstName": "Aditi",
    "lastName": "Rao",
    "email": "aditi.rao@example.com",
    "mobile": "+919876500001",
    "class": "Grade 9",
    "division": "A",
    "fatherName": "Ramesh Rao",
    "motherName": "Sunita Rao",
    "parentMobile": "+919876500003",
    "parentEmail": "parent-aditi@example.com",
    "workflowStatus": "ASSESSMENT_COMPLETED",
    "formsSubmitted": 3,
    "totalForms": 4,
    "assessmentSubmitted": true,
    "sessions": []
  }
]
```
`formsSubmitted`/`totalForms` count the 4 form types that go through the generic form
engine (`PRE_COUNSELLING_STUDENT`, `PRE_COUNSELLING_PARENT`, `FEEDBACK_STUDENT`,
`FEEDBACK_PARENT`) — `STUDENT_PROFILE` isn't one of them (it's Student columns,
tracked via `workflowStatus` reaching `PROFILE_COMPLETED` instead, §6.1). `sessions` is
scoped to *this* counsellor specifically — it'll be `[]` for a student who hasn't been
blind-assigned to them yet, even if that student has sessions with a different
counsellor.

### 10.6 Meeting link

`PATCH /sessions/{id}/meeting-link` — body `{ "meetingLink": "https://..." }`. Manual
paste (Admin/Counsellor) — there's no Calendly/Google Meet integration, so nothing
generates this automatically. Until it's set, `meetingLink` is `null` and `POST
/{id}/join` will report it as such.

### 10.7 Join Now

`POST /sessions/{id}/join` — body `{ "role": "STUDENT" }` or `{ "role": "COUNSELLOR" }`.
Only call this from an actual "Join Now" button click — it's the event that gets
recorded (`studentJoinedAt`/`counsellorJoinedAt`), not just a link fetch. Window: from
10 minutes before `startTime` through `endTime` — **400 outside that window**, so gate
the button client-side using the session's own `scheduledDate`/`startTime`/`endTime`
rather than relying on the error alone.

**The second join completes the session.** As soon as both `studentJoinedAt` and
`counsellorJoinedAt` are set (i.e. whichever side joins second), this call also sets
`status: "COMPLETED"` and advances `workflowStatus` (`SESSION_1_COMPLETED` /
`SESSION_2_COMPLETED` — see §6.1) inline, in the same request — there's no longer a
separate "mark complete" step to trigger it. Check `session.status` in the response to
tell which join this was: `"SCHEDULED"` means only one side has joined so far,
`"COMPLETED"` means this join was the second and the session (and workflow stage) is
now done. Completing **Session 2** this way also best-effort emails `parentEmail`
(`FEEDBACK_REQUEST_PARENT`) — see §10.9.
```json
{ "session": { "...": "..." }, "meetingLink": "https://meet.example.com/abc" }
```

### 10.8 Session notes

`PATCH /sessions/{id}/notes` — body `{ "notes": "..." }`. Counsellor-only in intent
(not enforced yet); independent of booking/join — can be called before, during, or
after the session.

### 10.9 Complete a session

The frontend doesn't need to call this — see §10.7: `POST /sessions/{id}/join`
auto-completes a session as soon as both parties have joined, which is what actually
happens for a real session. `POST /sessions/{id}/complete` (staff/admin-only, no body)
still exists as a manual correction tool for staff tooling, and is safe to call at any
time: it's a no-op (200, returns the session unchanged) if the session is already
`COMPLETED`, and otherwise sets `status: COMPLETED` and advances the student's
`workflowStatus` (`SESSION_1_COMPLETED` / `SESSION_2_COMPLETED` — see §6.1) exactly like
the auto-complete path does. Completing **Session 2** either way also best-effort emails
`parentEmail` (`FEEDBACK_REQUEST_PARENT`) with a link straight into their
`FEEDBACK_PARENT` form (§7's `buildFormLink` pattern) — parents have no login, so this
is their only route in. There's no equivalent auto-email to the student; they see the
pending feedback form once logged in.

### 10.10 Reschedule / cancel

`POST /sessions/{id}/reschedule` — body `{ "date", "startTime", "initiatedBy" }`
(`initiatedBy`: `STUDENT` | `COUNSELLOR` | `ADMIN`). Same counsellor stays locked;
**400** if `initiatedBy: "STUDENT"` and it's within 24 hours of the current
`startTime` — surface that as "reschedule requests need 24 hours' notice", don't let
the student attempt it past that point client-side either (skipped when the session
being rescheduled is already `CANCELLED`, since there's no upcoming session to
protect). Re-validates the 2-day gap against the student's other session.

`POST /sessions/{id}/cancel` — body `{ "reason", "notes"?, "initiatedBy" }` (`reason`:
`STUDENT_UNAVAILABLE` | `COUNSELLOR_UNAVAILABLE` | `INSTITUTION_REQUEST` | `OTHER`).
Releases the slot back to `OPEN`.

**Re-booking after a cancellation — don't route this back through §10.4's book
endpoint, it will 409.** `@@unique([studentId, sessionNumber])` means the cancelled
`Session` row is still occupying that slot, so a fresh `POST
/students/{studentId}/book` (or a plain `POST /sessions`) rejects with 409 for as long
as that row exists. There are two real paths back in, and they're not the same
endpoint you'd use for the original booking:
- **Same counsellor still fine, just need a new time** — call `POST
  /sessions/{id}/reschedule` on the *cancelled* session's id. It reactivates that row
  (`status` back to `SCHEDULED`, `cancellationReason`/`cancellationNotes` cleared),
  still locked to the same counsellor.
- **Counsellor itself is the problem** (e.g. `reason: COUNSELLOR_UNAVAILABLE`) — an
  admin calls `POST /sessions` (the manual-creation endpoint — see `docs/api-list.md`,
  not covered elsewhere in this guide) with a *different* `counsellorId` for that same
  `studentId` + `sessionNumber`. It detects the existing
  `CANCELLED` row and reactivates it in place with the new counsellor/date/time,
  rather than trying (and failing) to insert a second row.

Both reschedule and cancel send the matching
`SESSION_RESCHEDULED_*`/`SESSION_CANCELLED_*` emails automatically.

### 10.11 Day-of reminder (manual trigger)

`POST /sessions/{id}/send-day-reminder` — body `{ "portalLink"? }`. Sends to student,
parent, **and the assigned counsellor**. There's no scheduler/cron built yet (same gap
as the rest of the Email module, §12), so nothing fires this on the morning of the
session automatically — something (an admin action, a manual ops script) has to call
it.

### 10.12 Counsellor workload per project (Deployment & Workload Breakdown)

`GET /counsellors`, `GET /counsellors/{id}` and `GET /counsellors/me` return three
counts on every `projects[]` entry:

```json
"projects": [
  {
    "projectId": "…",
    "project": { "id": "…", "name": "Chanakya University" },
    "totalAllotted": 40,
    "session1Balance": 12,
    "session2Balance": 25
  }
]
```

- `totalAllotted` — `CounsellorSlot` rows this counsellor has in this project, any status
  (open or booked).
- `session1Balance` / `session2Balance` — `SESSION_1` / `SESSION_2` sessions assigned to
  this counsellor, for students in this project, that are still booked and not done
  (`status` `SCHEDULED`/`RESCHEDULED`; `COMPLETED` and `CANCELLED` are excluded). A
  past-dated session that nobody marked complete (e.g. a no-show awaiting rebooking)
  still counts.

Totals across projects are a client-side sum. Counts only appear for projects the
counsellor is currently assigned to.

---

## 11. Feedback (Counsellor Satisfaction Score)

Base path: `/api/v1/feedback`. Read-only scoring derived from the two post-counselling
feedback forms (which are submitted through the Forms API, §7, as `FEEDBACK_STUDENT` /
`FEEDBACK_PARENT`). Student feedback counts 80%, parent 20%.

### 11.1 One student's score

```
GET /feedback/students/{studentId}/score
```
Needs **both** feedback forms *submitted*. If a form is missing, you get
`{ complete: false, missingForms: [...] }` (still 200 — not an error). Otherwise:

```json
{
  "studentId": "cm...",
  "complete": true,
  "score": {
    "student": { "sections": [{ "code": "S-SE", "label": "Session Experience", "average": 4.0, "percent": 80, "questionCount": 4 }], "scorePercent": 80 },
    "parent":  { "sections": ["..."], "scorePercent": 80 },
    "finalPercent": 80,
    "band": "Strong Performer",
    "incentive": 750,
    "interpretation": "Strong, reliable performance"
  }
}
```

### 11.2 A counsellor's overall score

```
GET /feedback/counsellors/{counsellorId}/score
```
Averages the Final Score % of the counsellor's students who have **both** forms
complete (students are linked via their sessions). Incomplete pairs are counted in
`excludedStudents` and left out of the average.

```json
{
  "counsellorId": "cm...",
  "totalStudents": 12, "includedStudents": 10, "excludedStudents": 2,
  "sessions": [{ "studentId": "cm...", "finalPercent": 82.4, "band": "Strong Performer" }],
  "overall": { "overallPercent": 84.1, "band": "Strong Performer", "incentive": 750, "interpretation": "Strong, reliable performance" }
}
```
`overall` is `null` if no student has a complete pair yet.

**Performance bands** (applied to Final/Overall %): 90–100 Top Performer (₹1,000) ·
80–89 Strong Performer (₹750) · 70–79 Needs Improvement (₹500) · <70 Critical (₹0).

## 12. Email

Base path: `/api/v1/email`. Sends transactional email through a configurable
provider — set via the `EMAIL_PROVIDER` env var (`console` in local dev, which just
logs the email instead of sending; `mailgun` to send for real through Mailgun's API).
This is a backend-triggered service, not something the frontend calls directly in
normal flows — but it's useful for admin tooling or manual trigger UIs, and the shape
below is what such a UI would call.

### 12.1 List available templates

`GET /templates` — returns all 40 `templateKey` values (9 lifecycle templates + 31
reminder/session-status templates). Full list with required `data` fields per key:
[`src/modules/email/README.md`](../src/modules/email/README.md).
```json
{ "templateKeys": ["WELCOME_STUDENT", "WELCOME_PARENT", "..."] }
```

### 12.2 Send a template email

`POST /send`
```json
{
  "to": "student@example.com",
  "templateKey": "LOGIN_CREDENTIALS_STUDENT",
  "data": {
    "studentName": "Aarav",
    "loginId": "aarav.k",
    "defaultPassword": "Xk9#mPq2",
    "loginLink": "https://www.designdestiny.org/kREATE"
  }
}
```
`data` fields are template-specific — a 400 with `error.details.fieldErrors` lists
what's missing or wrong if it doesn't match. On success, `202` with
`{ providerMessageId, subject, provider }`.

9 templates correspond 1:1 to the kREATE lifecycle communications (welcome, login
credentials, pre-counselling nudge, session details, feedback request, final report)
— see `docs/11.Class 910_Communication EMail Templates.pdf` for the original copy each
implements. The other 31 are reminder/session-status templates (activation reminder,
form-pending nudges, assessment reminder, session scheduling/day-of/reschedule/
cancel/no-show, feedback reminders) — the email equivalents of the WhatsApp copy in
`docs/Class 910_Workflow Prompts for Watsapp.xlsx`, plus 3 counsellor variants (session
scheduling confirmation, Session 1/2 day reminder) added for the Sessions module that
aren't from that sheet. WhatsApp sending itself isn't implemented, only the email
versions.

---

## 12A. Career news, Ask Us & Career Portfolio

Replace the mock stores (`careerNews.store`, `careerPortfolio.store`) and the fake "send" in
`AskUs` with these. Full route list in `docs/api-list.md`.

### News — `/api/v1/career-news`
```json
// GET → newest first (sort client-side if you like; search stays client-side)
[{ "id": "cm...", "heading": "…", "description": "…", "link": "https://… or \"\" when none", "imageUrl": "https://…", "postedAt": "2026-11-24T00:00:00.000Z" }]
// POST (Super Admin only) — same fields minus id/postedAt; `link` is optional (omit/null/"" → stored null);
// 400 if a given link isn't http(s)
{ "heading": "…", "description": "…", "link": "https://…", "imageUrl": "https://…" }
```
`imageUrl` can be a URL **or** the data URL your upload already produces (PNG/JPEG/WebP/GIF,
~2MB max, no SVG). There's no file storage yet, so keep resizing images client-side before
upload. `DELETE /career-news/{id}` → `204`. Only show Add/Delete for `super_admin`; the API
enforces it anyway (403).

### Ask Us — `POST /api/v1/ask-us`
```json
{ "question": "What does a data scientist do?" }      // 1–500 chars
// 201 → { "id": "cm...", "submittedAt": "…", "replyTo": "student@school.example" }
```
Show the success state from `replyTo` (the asker's login email — the "we'll reply to …"
line). Handle `429` (too many questions this hour) and `502` (couldn't send — **don't**
show the success screen). Students and counsellors only.

### Career Portfolio — `/api/v1/students/me/portfolio` (student only)
```json
// GET →
{ "items": [{ "id": "cm...", "category": "projects", "title": "School Website (Prototype)",
              "description": "…", "tags": ["Web", "HTML"], "date": "2026-08" }],
  "wishList": ["aviation|commercial pilot…", ""] }
// POST /items   { "category": "skills", "title": "Public Speaking", "date": "2026-07" }   → 201 item
// PATCH /items/{id}   any of title / description / tags / date  (category can't change)
// DELETE /items/{id}  → 204
// PUT /wish-list      { "wishList": ["<cardKey>", ""] }
```
Same shapes and limits as the mock store (title 80, description 240, 6 tags, `YYYY-MM`).
**Wish list ids are `cardKey`s**: the report's career cards (`careerCompass.top6Domains[]`,
and `topCareers[]` on `GET /reports/students/:id/summary`) each carry a `cardKey` string —
store/compare that instead of the mock `cc-3` ids. A saved key whose card no longer exists
(the counsellor edited the Career Compass) simply doesn't match any card; show that slot as
empty.

## 13. Not built yet — don't integrate against these

Do **not** start frontend work assuming these exist. Ask the backend team for status
before building UI that depends on any of them:

- **Assessment scoring — complete.** Submitting an attempt computes the full
  `AssessmentResult` — trait scores/grades, DCS, DPS, Stream Fit, Graduation Pathways,
  Career Fit (top-6 domains + representative careers), and RVS/ACI/ORI/DC reliability
  (see §8.4). Time-Consistency + composite ARI are computed too, but only for attempts
  whose aptitude answers carry `timeTakenMs` (§8.3) — until you send timing, that one
  tile stays `null` and is listed in `report.meta.pending`.
- **Reports** — the **student assessment report is built**: `GET
  /api/v1/reports/students/{id}/assessment` returns the whole report as structured JSON
  (student, championProfile, traitMap, careerCompass, streamFit, graduationPathways,
  reliability, counsellorNarrative, feedback, `accepted`/`acceptedAt`, meta) for the
  frontend to render/print. `POST /api/v1/reports/students/{id}/accept` — student-or-staff,
  ownership-guarded — lets the student/parent accept the finalized report; returns
  `{ acceptedAt }`, 404 if there's no computed result yet, 400 if the chart isn't finalized,
  idempotent otherwise. It stamps the same `CounsellorChart.acceptedAt` field as `POST
  /api/v1/counsellor-chart/students/{id}/accept` below — accepting the report and accepting
  the chart are the same student action from two entry points, so `accepted`/`acceptedAt` on
  this GET and `counsellor.acceptedAt` on the chart GET always agree.
  **PDF rendering is client-side by decision** — the backend will not add a render
  endpoint, so own the print/PDF view on your side. The **parent / institution summary**
  variants aren't built (student report only). Counsellor Chart is built too — `PUT
  /api/v1/counsellor-chart/students/{id}` saves notes/SCRI/ratings (plus the roadmap grid,
  career DNA narrative, and why-this-stream text — free-text pass-throughs, see
  `docs/api-list.md`); `GET` assembles the same chart and is now **student-or-staff,
  ownership-guarded** rather than staff-only, so a student's own Ikigai/report page can
  call it directly (e.g. for `counsellor.notes`) instead of getting a silent 403.
  The 6 Career Direction step (Step 3 / Section C) tables — `entranceExamsTable`,
  `collegesTable`, `streamFitTable`, `graduationTable`, `careerCompassClusterTable`,
  `careerCompassTable` — now support counsellor add/delete: PUT the **entire resulting
  array** for a table (system rows that survived a delete + any added rows, "last full
  array wins", no per-row diffing; send `[]` for "all rows deleted", not omission) and it
  becomes the permanent value from then on. `null`/absent means no counsellor edits
  yet — `streamFitTable`/`graduationTable`/`careerCompassClusterTable`/`careerCompassTable`
  (returned under `counsellor.*`) are recomputed by the frontend from the assessment
  report in that case, same as before this existed. `entranceExamsTable`/`collegesTable`
  (top-level on the GET response, not under `counsellor`) are the two exceptions the
  backend itself computes live — like `graduationPathways` — from
  `assessment.careerFit.top3Industries` until the counsellor's first edit, at which point
  the saved array wins; the response never sends `null` for these two, only a computed or
  saved array. Each is capped to its top 6 (ranked by the source industry's fit-order, then
  alphabetically) — same top-N treatment as `careerFit.top6Domains` — so expect at most 6
  rows in the computed state; a counsellor's saved edit isn't capped. A row on any of the 6 may carry `isManualEntry: true` for a free-text row
  (not picked from the Career Library) — the backend stamps that row's `addedAt` with the
  server time on the save where it's first added, and preserves it on every later save, so
  it's a real per-row "when was this added" timestamp rather than the chart's last-save
  time. `GET /api/v1/counsellor-chart/manual-entries`
  (Super Admin only) lists every such row across all students for review: `{ id,
  studentId, studentName, tableLabel, fields, addedBy, addedAt }`. See `docs/api-list.md`
  for the 6 tables' item shapes and table titles.
  `POST`/`DELETE …/mirror-pair-amendments` let the counsellor amend a flagged answer,
  which re-runs the full scoring engine, plus `POST …/finalize` to close the chart. There's
  now also `POST /api/v1/counsellor-chart/students/{id}/accept` — **student-or-staff**,
  ownership-guarded, stamps `acceptedAt` on the chart (returned as `counsellor.acceptedAt`
  alongside `counsellor.finalizedAt`). It's separate from `finalizedAt` (the counsellor's
  own "I'm done" stamp) — `accept` is the student's acknowledgement. 400 if the chart hasn't
  been finalized yet; idempotent otherwise. It does **not** move `workflowStatus` — that's
  driven only by the triggers below, and it no longer gates anything on the career-library
  side (that gate moved to Session 2 completion — see `session2Completed` / the gating note
  on `GET /career-library/proposals` above).
  **All 12 `workflowStatus` stages now advance on their own** — see the trigger table in
  `docs/api-list.md`. The tail: a chart save with real content →
  `COUNSELLOR_FEEDBACK_REPORT`, chart finalize → `COUNSELLOR_FEEDBACK`, both feedback
  forms submitted → `STUDENT_PARENT_FEEDBACK`, and the **student's own** fetch of
  `GET /reports/students/{id}/assessment` → `CLOSED`. The `PATCH
  /students/{id}/workflow-status` admin override (§6.1) is now a correction tool rather
  than the normal path.
- **Real meeting-link generation** — Sessions' `meetingLink` (§10.6) is a manually
  pasted plain string; no Calendly/Google Meet integration.
- **Automatic email/reminder triggers — built, but off by default.** The Email module
  (§12) can send any template, a few Sessions actions (§10.4, §10.10) trigger one
  automatically, and an in-process daily job (`src/scheduler/`) sends same-day session
  reminders (§10.11) and idle follow-up nudges. It runs only when `SCHEDULER_ENABLED=true`
  (default `false`, and it must stay off on a serverless/multi-instance deploy, where an
  external cron should drive the batch instead), so don't assume reminders are firing in
  a given environment without checking. There is no manual trigger endpoint yet.

If you need to demo or test flows that depend on these, ask the backend team what's
next in the build queue rather than guessing at a shape.

---

## Questions / mismatches

If anything in this doc doesn't match what you're actually seeing from the API,
**trust the API and Swagger (`/docs`) over this doc** — flag the mismatch to the
backend team so this gets corrected. This file is maintained alongside the code but
can lag by a commit or two.


## Stream & sub-stream (Class 11/12)

`PATCH /students/me` (profile form, `DRAFT` only) takes `stream` + `subStream` for Class 11/12 students — send both, or neither. It also accepts an optional free-text `firstLanguage` (e.g. `"English"`), which pre-fills the First Language row in the pre-counselling form via the template's `prefill`. The API stores and returns **codes** (`"stream": "SCIENCE", "subStream": "PCM"`); the display labels are also accepted on input, so the current label-sending form keeps working, but switch to codes when convenient. `GET /students/me` adds `streamLabel`/`subStreamLabel` for display.

```json
PATCH /api/v1/students/me
{ "stream": "COMMERCE", "subStream": "COMMERCE_WITH_MATHS" }   // 400 if the pair doesn't match, or the student is Class 9/10
```

- Existing Class 11/12 students have `stream: null` until they fill the form — prompt them. `confirm-profile` returns 400 until both are set; the assessment (`GET /assessment/questions`, `POST /assessment/attempts`) returns **409 "Profile stream not set"**.
- **"Others" sub-stream**: send the student's typed text as `subStream` (e.g. `{ "stream": "SCIENCE", "subStream": "PCM + Biotechnology" }`). Anything not in the listed codes/labels is stored trimmed and returned unchanged in both `subStream` and `subStreamLabel`; empty/whitespace → 400, >100 chars → 400. To re-select "Others" on reload, compare **`subStreamLabel`** (not `subStream`, which is a code like `"PCM"` for listed values) against the known label list — no match means custom, prefill the text box with it. The student gets their stream's assessment bank.
- Full code/label table: `docs/api-list.md` → "Stream & sub-stream".
