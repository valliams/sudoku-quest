# Sudoku Quest

Offline-first, minimal Android, iOS & web Sudoku game with optional Google/Apple sign-in, a personal Node.js + Express + PostgreSQL sync backend, daily free hints, and AdMob rewarded-ad hints verified via server-side verification (SSV).

## Architecture Overview

- **`mobile/`** — React Native + Expo + TypeScript + Expo Router, SQLite (`expo-sqlite`), Zustand, pure TypeScript Sudoku engine (`src/domain/sudoku/`).
- **`backend/`** — Node.js + Express + TypeScript modular monolith, PostgreSQL migrations, Zod validation, Pino structured logging with redaction, JWT access + rotating refresh sessions, Google/Apple JWKS token verification, idempotent event sync, UTC daily free hint entitlement, and cryptographic AdMob SSV verification.
- **`infra/`** — Nginx TLS reverse proxy config and `docker-compose.yml` for single-VPS deployment.
- **`sudoku_quest_documentation_pack/`** — Product requirements, architecture, schema, API spec, and implementation guide (v2.0).

## Confirmed Decisions

- **Guest by default** — No sign-up wall; local random UUID persisted in SQLite. Optional Google/Apple sign-in links guest progress with proof-of-possession.
- **Offline-first gameplay** — Active games, moves, notes, undo/redo, strict 3-life rule, and completed history live in SQLite. Zero backend dependency for normal play.
- **Daily free hint policy** — Canonical `UTC` calendar day (`entitlementDate: YYYY-MM-DD`, `nextResetAt: next UTC midnight`). Signed-in users use backend-authoritative entitlement with bounded-validity local cache (`4h` default). Guests use a best-effort local ledger (documented limitation across reinstalls/devices).
- **Rewarded ad hints** — Only AdMob rewarded video at the hint gate (no banners/interstitials, no paid hints/IAP). Client SDK earned callback is **UX-only**; credits are granted exclusively after cryptographic SSV verification.
- **Hint behavior** — Explains one logical next step (Naked Single, Hidden Single, Naked Pair, Pointing Pair/Triple, or Solution Cell fallback) and places its digit. The explanation (which contains the answer) is shown once the hint is applied. Board and hint usage are saved in one transaction, so a hint is only consumed when actually applied.
- **Strict three lives** — 3 incorrect committed digits end the run as `failed`. Undo never restores lost lives or reverses mistakes.
- **Game slots** — One regular game and one daily challenge can be in progress at once. Starting a new game in a slot records the replaced one as `abandoned` if it was played. A solved daily cannot be replayed for more XP; a failed one can be retried.
- **Auto note-cleaning** — Enabled by default (toggleable in Settings).
- **XP & streak rules** — Easy 50 / Medium 100 / Hard 175 / Expert 275 / Master 400 base XP, plus bonuses for flawless/hint-free runs and daily challenges. Streak increments with at least one completed puzzle per UTC day.

## Running the app

Needs **Node 22.13 or newer**. The game itself is offline-first and does not need the backend.

```bash
npm run setup          # install backend and mobile dependencies
```

### Game

| Target | Command | Also needs |
| --- | --- | --- |
| Web (dev) | `npm run web` | A current browser |
| Web (static build) | `npm run build:web`, then host `mobile/dist` | HTTPS, and unknown paths served as `index.html` |
| Android | `npm run android` | Android SDK, JDK 17, and a device or emulator |
| iOS | `npm run ios` | macOS, Xcode, CocoaPods |

In browsers, progress lives in that browser's private storage, which requires `localhost` or HTTPS.

### Backend

With Docker Compose 2.24 or newer. No configuration is needed, and the schema is created automatically:

```bash
npm run docker:dev     # API on http://localhost:3000, PostgreSQL on localhost:5432
```

Without Docker, start a PostgreSQL 16 matching `DATABASE_URL` in `.env.example`, then:

```bash
cp .env.example backend/.env
npm run migrate
npm run dev:backend
```

Variables starting with `EXPO_PUBLIC_` belong in `mobile/.env`, not `backend/.env`.

### Production

1. Copy `.env.example` to `backend/.env` and set `JWT_ACCESS_SECRET` (`openssl rand -hex 32`). The API refuses to start with a placeholder.
2. Set `POSTGRES_PASSWORD` in a `.env` file next to `docker-compose.yml`, before the first start.
3. Set `server_name` in `infra/nginx.conf`, and put `fullchain.pem` and `privkey.pem` in `infra/certs/`.
4. Run `docker compose up -d --build`. Migrations run before the API starts.

### Checks

```bash
npm run typecheck
npm test
# Also run the backend tests against a migrated, disposable PostgreSQL database:
TEST_DATABASE_URL=postgresql://... npm run test:backend
```

## Mobile release status

The mobile app (Expo SDK 58) ships as a **guest-only, fully offline** game. These features exist on the backend and in the service layer but have no mobile integration yet, so the app does not offer them:

- **Google/Apple sign-in and cloud sync** — needs OAuth client IDs, a native sign-in flow, and `EXPO_PUBLIC_API_BASE_URL`. Without that variable, store builds make no network requests.
- **Rewarded-ad hints** — needs an AdMob SDK adapter implementing `RewardedAdAdapter` with `isAvailable = true`.

`mobile/android` and `mobile/ios` are generated. After changing the Expo SDK or `app.json`, run `npx expo prebuild --clean` in `mobile/`.

## Security & Production Checklist

1. Follow [Production](#production) and replace all placeholder secrets.
2. Never use production AdMob ad unit IDs in development or staging.
3. Configure Google/Apple OAuth client IDs and bundle IDs in both backend and mobile EAS profiles.
4. Keep PostgreSQL private on the internal Docker network; expose only Nginx over TLS 1.2/1.3.
5. Verify Google Play Data safety and Apple App Privacy disclosures match runtime SDKs and data flows.
