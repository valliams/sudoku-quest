# Sudoku Quest

Offline-first, minimal Android, iOS & web Sudoku game with optional Google/Apple sign-in, a personal Node.js + Express + PostgreSQL sync backend, daily free hints, and AdMob rewarded-ad hints verified via server-side verification (SSV).

## Architecture Overview

- **`mobile/`** — React Native + Expo + TypeScript + Expo Router, SQLite (`expo-sqlite`), Zustand, pure TypeScript Sudoku engine (`src/domain/sudoku/`).
- **`backend/`** — Node.js + Express + TypeScript modular monolith, PostgreSQL migrations, Zod validation, Pino structured logging with redaction, JWT access + rotating refresh sessions, Google/Apple JWKS token verification, idempotent event sync, UTC daily free hint entitlement, and cryptographic AdMob SSV verification.
- **`infra/`** — Nginx TLS reverse proxy config and `docker-compose.yml` for single-VPS deployment.
- **`sudoku_quest_documentation_pack/`** — Product requirements, architecture, schema, API spec, and implementation guide (v2.0).

## Confirmed Decisions

- **Guest by default** — No sign-up wall; local random UUID persisted in SQLite. Optional Google/Apple sign-in uploads guest progress to the account and restores it on other devices.
- **Offline-first gameplay** — Active games, moves, notes, undo/redo, strict 3-life rule, and completed history live in SQLite. Zero backend dependency for normal play.
- **Daily free hint policy** — Canonical `UTC` calendar day (`entitlementDate: YYYY-MM-DD`, `nextResetAt: next UTC midnight`). Signed-in users use backend-authoritative entitlement with bounded-validity local cache (`4h` default). Guests use a best-effort local ledger (documented limitation across reinstalls/devices).
- **Rewarded ad hints** — Only AdMob rewarded video at the hint gate (no banners/interstitials, no paid hints/IAP). Client SDK earned callback is **UX-only**; credits are granted exclusively after cryptographic SSV verification.
- **Hint behavior** — Explains one logical next step (Naked Single, Hidden Single, Naked Pair, Pointing Pair/Triple, or Solution Cell fallback) and places its digit. The explanation (which contains the answer) is shown once the hint is applied. Board and hint usage are saved in one transaction, so a hint is only consumed when actually applied.
- **Strict three lives** — 3 incorrect committed digits end the run as `failed`. Undo never restores lost lives or reverses mistakes.
- **Game slots** — One regular game and one daily challenge can be in progress at once. Starting a new game in a slot records the replaced one as `abandoned` if it was played. A solved daily cannot be replayed for more XP; a failed one can be retried.
- **Auto note-cleaning** — Enabled by default (toggleable in Settings).
- **XP & streak rules** — Easy 50 / Medium 100 / Hard 175 / Expert 275 / Master 400 base XP, plus bonuses for flawless/hint-free runs and daily challenges. Streak increments with at least one completed puzzle per UTC day.
- **Difficulty unlocks** — Easy is open from the start; Medium unlocks at Level 3, Hard at 5, Expert at 9, Master at 15 (`mobile/src/domain/progression/unlocks.ts`). Levels are derived from game history. The daily challenge is always playable, whatever its difficulty.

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

The app has its own settings: copy `mobile/.env.example` to `mobile/.env`. Development builds use `http://localhost:3000/api/v1` by default; for an Android emulator or device, run `adb reverse tcp:3000 tcp:3000` first.

### Production

1. Copy `.env.example` to `backend/.env` and set `JWT_ACCESS_SECRET` (`openssl rand -hex 32`). The API refuses to start with a placeholder.
2. Set `POSTGRES_PASSWORD` in a `.env` file next to `docker-compose.yml`, before the first start.
3. Set `server_name` in `infra/nginx.conf`, and put `fullchain.pem` and `privkey.pem` in `infra/certs/`.
4. Run `docker compose up -d --build`. Migrations run before the API starts.

### Checks

```bash
npm run typecheck
npm test
# Also run the tests against a migrated, disposable PostgreSQL database:
TEST_DATABASE_URL=postgresql://... npm test
```

## Accounts and sync

Without configuration the app is a guest-only, offline game. To turn on sign-in:

1. **Google** — in Google Cloud Console, create a *Web* OAuth client (add the site's origin, e.g. `http://localhost:8081`), an *Android* client (package `com.sudokuquest.app` plus the SHA-1 of the signing key) and an *iOS* client (bundle `com.sudokuquest.app`). Put the web and iOS IDs in `mobile/.env` **and** in `GOOGLE_CLIENT_IDS` in `backend/.env`.
2. **Apple** (iOS only) — enable "Sign in with Apple" for the app ID and set `EXPO_PUBLIC_APPLE_SIGN_IN=true`. The App Store generally expects it when Google sign-in is offered.
3. Rebuild the native apps (`npx expo prebuild`, then `npm run android` / `npm run ios`). Sign-in does not work in Expo Go.

How it behaves:

- **Signing in** uploads local progress, then downloads the account's games. XP, levels, unlocks and achievements are derived from those games. Unfinished games and settings stay on the device.
- **Signing out** keeps progress on the device. If a *different* account signs in next, games already backed up to the previous one are removed from the device first; guest games played since then go to the new account.
- **Deleting the account** erases the cloud data and keeps local progress. Reset Progress is only offered while signed out, because a linked device would download its games again.
- Native apps keep the session in the Keychain/Keystore; browsers keep it in `localStorage`.

## Leaderboards

Optional, for signed-in players: random weekly groups of 100, and a monthly district leaderboard for players who share their location. The rules are in section 6.8 of the PRD; trophy and prize values are in `backend/src/modules/leaderboard/rules.ts`.

- Run `npm run migrate` when updating an existing database. The API server fixes winners itself, so no cron job is needed.
- Location uses a native module: rebuild the apps after `npx expo prebuild`.
- District data covers India. Add a country with `npm --prefix backend run districts -- <ISO2> <ISO3>`. Credits: Pathways Data Pvt. Ltd. and lgdirectory.gov.in via geoBoundaries (ODbL 1.0), state names from DataMeet India (CC BY 2.5 IN). Show these credits where the app or its website lists its licenses.
- Store listings must declare approximate location and the visible nickname.

### Gift vouchers

Winners get extra hints until you stock vouchers. Codes can come from any platform that sells them in bulk; check that its terms allow giving them away as prizes.

1. Set `VOUCHER_ENCRYPTION_KEY` in `backend/.env` (`openssl rand -hex 32`) and keep a copy.
2. Write a CSV file, best vouchers first. They are handed out in this order. `pin` and `expires_on` may be empty.

   ```
   kind,brand,value,code,pin,expires_on
   normal,Google Play,₹100,XXXX-XXXX,,2027-12-31
   premium,Amazon,₹500,YYYY-YYYY,1234,
   ```

3. Import it, then delete the file: `npm --prefix backend run vouchers -- import /path/to/file.csv`
4. After each week and month, review and release: `vouchers -- pending`, then `approve <id>` or `reject <id>`. `stock` shows what is left.

In production: `docker compose exec -T api node dist/cli/vouchers.js import - < file.csv` (the same for the other commands).

Results come from the player's device and a phone's location can be faked, so look at the wins and solving times in `pending` before approving. Get legal advice on prize contests and tax for the places you operate in, and add the organizer's name and contact to the in-app rules (`RULES` in `mobile/app/(tabs)/leaderboard.tsx`).

Not done yet:

- **Rewarded-ad hints** — need an AdMob SDK adapter implementing `RewardedAdAdapter` with `isAvailable = true`. Until then the app does not offer them.
- **Apple token revocation** — Apple requires revoking its tokens when an account is deleted; the backend does not do this yet.

`mobile/android` and `mobile/ios` are generated. After changing the Expo SDK or `app.json`, run `npx expo prebuild --clean` in `mobile/`.

## Security & Production Checklist

1. Follow [Production](#production) and replace all placeholder secrets.
2. Never use production AdMob ad unit IDs in development or staging.
3. Configure Google/Apple OAuth client IDs and bundle IDs in both backend and mobile EAS profiles.
4. Keep PostgreSQL private on the internal Docker network; expose only Nginx over TLS 1.2/1.3.
5. Verify Google Play Data safety and Apple App Privacy disclosures match runtime SDKs and data flows.
