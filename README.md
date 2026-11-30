# Seam AI Backend

REST + realtime API for **Seam AI**, a stand-up assistant that turns meeting recordings into tracked work. Scrum Masters upload a recording, an AI engine transcribes it and extracts action items, developers approve or decline their tasks, and approved tasks sync to Jira. GitHub activity is tracked to surface blocked pull requests.

Built with [NestJS](https://nestjs.com) 11, [Prisma](https://www.prisma.io) on PostgreSQL, BullMQ/Redis, and Socket.IO, in an [Nx](https://nx.dev) workspace.

## Contents

- [How it works](#how-it-works)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [API overview](#api-overview)
- [Testing](#testing)
- [Deployment](#deployment)
- [Module docs](#module-docs)

## How it works

```
 Dashboard / VS Code / Chrome extension
                 │  REST + Socket.IO (httpOnly cookie auth)
                 ▼
          ┌─────────────┐   upload audio    ┌────────────┐
          │  Seam API   │ ────────────────► │ Cloudinary │
          │  (NestJS)   │                   └────────────┘
          │             │   process-audio   ┌─────────────┐
          │             │ ────────────────► │ ai-engine-2 │
          │             │ ◄──────────────── │             │
          └──────┬──────┘  POST /internal/  └─────────────┘
                 │         meetings/:id/result
     ┌───────────┼─────────────┬──────────────┐
     ▼           ▼             ▼              ▼
 PostgreSQL    Redis      Jira / GitHub    SMTP mail
 (Prisma)   (BullMQ jobs)  (OAuth + APIs)
```

**Core flow**

1. A project owner uploads meeting audio (`POST /projects/:projectId/meetings`). It is stored in Cloudinary and sent to **ai-engine-2**.
2. The engine replies `202` right away, processes in the background, then calls back `POST /internal/meetings/:id/result`, authenticated with the shared `WORKER_SECRET`.
3. The API saves the transcript and extracted tasks, and notifies assignees (or the owner and Scrum Masters when a task has no assignee).
4. Developers approve or decline. Approved tasks are created in (or transitioned on) Jira.
5. A scheduled GitHub sync detects blockers such as stale PRs, missing reviewers and long-running drafts, and notifies the project owner.

**Task lifecycle** (enforced by `TaskStateMachine`):

```
EXTRACTED → SENT_TO_DEVELOPER → APPROVED → SYNCED
                  │  ▲
                  │  └── back to EXTRACTED (unassign)
                  └────── REJECTED
```

## Repository layout

```
api/                 NestJS application
  src/
    auth/            register, login, refresh, email verification, password reset, Google OAuth
    user/            profile, avatar, voice, ownership transfer, invitations
    project/         projects, members, invitations, dashboards, blockers
    meeting/         audio upload, AI dispatch, result callback
    tasks/           task CRUD, assignment, approval, Jira sync
    notification/    in-app + email notifications
    activity-log/    audit trail
    developer-activity/  GitHub/Jira activity feed and charts
    integrations/    github/ and jira/ (OAuth, sync, webhooks)
    infrastracture/  cloudinary, mail, queue (BullMQ), realtime (Socket.IO), scheduling
    prisma/          schema.prisma, migrations, Prisma repositories
    common/          errors, filters, config, decorators, utilities
  docs/              extra integration docs
api-e2e/             end-to-end tests
packages/            shared workspace libraries
```

Services depend on repository **interfaces** (injected via tokens), with Prisma implementations in `api/src/prisma/repositories/` and next to each module. This keeps business logic unit-testable without a database.

## Getting started

### Prerequisites

- Node.js 20+
- PostgreSQL 16 (the version used in `docker-compose.yml`)
- Redis (optional locally, see `DISABLE_QUEUES`)
- A running [ai-engine-2](../ai-engine-2) if you want meeting processing

### Install and run

```sh
npm ci                      # also runs `prisma generate` via postinstall
cp .env.render.example api/.env   # then fill in values (see Configuration)
cd api && npx prisma migrate deploy && cd ..
npm run serve:api           # nx serve api → http://localhost:3000
```

Open the interactive API docs at **http://localhost:3000/api-docs** and the health check at `/health`.

For a minimal local setup without Redis, set `DISABLE_QUEUES=true`. Background jobs (Jira sync retries, scheduled GitHub sync) run inline or are skipped, and meeting processing is unaffected because it uses HTTP callbacks rather than queues.

## Configuration

Configuration is read from environment variables. [`.env.render.example`](.env.render.example) lists every variable with deployment notes. **Never commit real secrets**; `.env` files are git-ignored.

| Group | Variables |
| --- | --- |
| Server | `NODE_ENV`, `PORT`, `APP_NAME`, `APP_URL`, `API_URL`, `FRONTEND_URL` |
| CORS / cookies | `CORS_ORIGINS` (comma-separated), `AUTH_COOKIE_CROSS_SITE` (set `true` when API and dashboard are on different hosts; requires HTTPS) |
| Database | `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_SSL_CA_PATH` |
| Auth | `JWT_SECRET`, `JWT_ACCESS_TOKEN_EXPIRES_IN` (default `15m`), `JWT_REFRESH_TOKEN_EXPIRES_IN` (default `7d`), `BCRYPT_SALT_ROUNDS` (default `10`), `TOKEN_ENCRYPTION_SECRET` (encrypts stored OAuth tokens) |
| Queues | `DISABLE_QUEUES`, `REDIS_HOST`, `REDIS_PORT` |
| AI engine | `AI_ENGINE_BASE_URL` (required for uploads), `WORKER_SECRET` (must match the engine), `AI_ENGINE_REQUEST_TIMEOUT_MS` |
| Cloudinary | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` |
| Mail | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (without SMTP, emails are logged and the app still runs) |
| Google OAuth | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_OAUTH_SUCCESS_REDIRECT_URL`, `GOOGLE_OAUTH_ERROR_REDIRECT_URL` |
| GitHub | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URI`, `GITHUB_OAUTH_SUCCESS_REDIRECT_URL` |
| Jira | `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET`, `JIRA_REDIRECT_URI`, `JIRA_OAUTH_SUCCESS_REDIRECT_URL` |

Authentication uses **httpOnly cookies** (`accessToken`, `refreshToken`). Clients must send requests with credentials.

## Scripts

Run tasks through Nx where possible.

| Command | Description |
| --- | --- |
| `npm run serve:api` | Start the API in dev mode (`nx serve api`) |
| `npm run build:api` | Production build into `api/dist` |
| `npm run start:api` | Run the built API (`node api/dist/main.js`) |
| `npm run db:migrate:deploy` | Apply pending Prisma migrations |
| `npx nx test @org/api` | Run unit tests |
| `npx nx lint @org/api` | Lint |
| `npx prisma studio --schema api/src/prisma/schema.prisma` | Browse the database |

## API overview

Full, interactive documentation lives at `/api-docs` (Swagger). Main route groups:

| Prefix | Purpose |
| --- | --- |
| `/auth` | Register, login, refresh, logout, email verification, password reset/change, Google OAuth |
| `/users` | Current user, avatar, voice, developers list, invitations, leave project, transfer ownership |
| `/projects` | Projects, members, invitations, dashboards, blockers, config |
| `/projects/:projectId/meetings` | Upload, list, view and delete meetings |
| `/tasks` | Create, list, assign, approve/decline, Jira sync, transitions, import |
| `/notifications` | List, unread count, mark read, delete |
| `/activity-log`, `/developer-activity` | Audit trail, GitHub/Jira activity feed and charts |
| `/integrations/github`, `/integrations/jira` | OAuth connect, link projects, sync, webhooks, transitions |
| `/internal/*` | Service-to-service endpoints (AI engine callbacks, blockers, members) guarded by `WORKER_SECRET` |
| `/health` | Liveness check |

Realtime events (Socket.IO) include `notification.created` and `notification.unreadCount`, delivered to per-user rooms.

## Testing

Unit tests use Jest with SWC and run without a database. Prisma is mocked via a shared helper in `api/src/prisma/testing/mock-prisma.ts`.

```sh
npx nx test @org/api                       # all unit tests
npx nx test @org/api --testPathPattern=auth   # a subset
```

Covered so far: Prisma repositories, auth, notification, meeting, activity-log, developer-activity and blocker-detection services, plus shared utilities and the global exception filter. End-to-end tests live in `api-e2e/`.

## Deployment

Recommended commands (Render or DigitalOcean App Platform):

```sh
Build:   npm ci && npm run build:api
Migrate: npm run db:migrate:deploy     # once per deploy
Start:   npm run start:api
```

Run migrations as a pre-deploy job rather than in the build command when deploys can overlap. If Prisma reports a `P1002` advisory-lock timeout, a previous migration run is still holding the lock; see the notes at the top of [`.env.render.example`](.env.render.example).

For PostgreSQL providers that require a CA certificate, the build copies `api/src/certs/ca.pem` to `api/dist/certs/` and the pool config applies it when `DATABASE_SSL` is enabled.

## Module docs

- [Meeting module](api/src/meeting/README.md): AI dispatch and callback contract
- [Task module](api/src/tasks/README.md): lifecycle, Jira proposals and endpoints
- [Notification module](api/src/notification/README.md): email setup
- [Chrome extension integration](api/docs/CHROME_EXTENSION_INTEGRATION.md)
