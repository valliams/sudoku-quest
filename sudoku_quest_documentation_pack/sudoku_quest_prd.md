# Sudoku Quest — Product Requirements Document
**Version 2.0 | Android + iOS | Offline-first, server-connected | Free core game with rewarded hints**

## 1. Product overview
Sudoku Quest is a minimal, premium-feeling Sudoku game for Android and iOS. Core play is local and remains usable without an account or internet connection. Players may begin as guests and optionally sign in with Google or Apple to back up and synchronize their supported player data across devices.

The game has five difficulty levels (Easy, Medium, Hard, Expert, Master), a strict three-life mistake system, hints, notes, undo/redo, timer, pause/resume, statistics, achievements, XP/levels, streaks, daily challenges, themes, and accessibility settings. The app uses a personal backend for account linking, cloud backup/sync, player records, and hint/ad reward bookkeeping. It does not make the backend necessary for starting or completing an ordinary puzzle.

## 2. Confirmed product decisions
| Area | Decision |
|---|---|
| Name | Sudoku Quest |
| Platforms | Android and iOS |
| UX | Minimal, premium, calm |
| Gameplay | Offline-first; core game runs on-device |
| Identity | Guest by default; optional Google/Apple sign-in |
| Server | Sync and cloud backup for player data, game history, statistics, achievements, and hint/ad reward records |
| Monetization | Core game free; one free hint per day; further hints require a successfully completed and server-verified rewarded ad |
| Ads | Rewarded video only at the hint gate; no banner/interstitial ads in the agreed model |
| Lives | Three lives per game; third incorrect committed value ends the run |
| Difficulty | Easy, Medium, Hard, Expert, Master; unlocked at player levels 1, 3, 5, 9, 15 (daily challenges exempt) |
| Local persistence | SQLite |
| Server database | PostgreSQL |
| Backend | Node.js + Express + TypeScript |
| Ad provider | Google AdMob rewarded ads with server-side verification (SSV) |

## 3. Goals and success criteria
- Deliver accurate, responsive 9×9 Sudoku gameplay.
- Generate valid puzzles with exactly one solution.
- Keep starting, playing, pausing, resuming, and completing puzzles available offline.
- Let a player use one free hint per server-defined day.
- Grant additional hints only after a valid rewarded-ad SSV callback is verified by the backend.
- Support guest play without forced registration; make account linking optional and clear.
- Synchronize supported player data safely without duplicate events or overwriting newer data.
- Publish a reliable app on Google Play and Apple App Store with accurate privacy and advertising disclosures.

## 4. Non-goals
- Paid rides, subscriptions, paid hints, or in-app purchases in this release.
- Banner or interstitial advertising.
- Multiplayer, social feeds, chat, or user-generated puzzles. (Leaderboards are in scope: see 6.8.)
- Server-side gameplay or a requirement to contact the server for every move.
- Centralized puzzle generation as a backend dependency.
- Storing or transmitting every keystroke or full solution when not required for sync or validation.

## 5. User journeys
### 5.1 Guest journey
1. Install and open app.
2. Start immediately as a guest; no sign-up wall.
3. Play offline with local SQLite saves.
4. Use the daily free hint entitlement when available.
5. When online, optionally link Google or Apple to enable cloud backup and cross-device sync.
6. If the player declines sign-in, local gameplay continues; cloud sync is unavailable.

### 5.2 Signed-in journey
1. Continue as guest or sign in with Google/Apple.
2. Backend creates/links a player identity and issues app session tokens.
3. Local data is uploaded and merged according to documented conflict rules.
4. Changes sync in the background when connectivity is available.
5. On a new device, sign in and restore the account's synchronized data.

### 5.3 Hint journey
1. App checks locally cached entitlement and, when online, refreshes hint status from backend.
2. If the daily free hint is unused, player can use it without an ad.
3. After the free hint is used, app offers a rewarded ad.
4. App requests/loads a rewarded ad and passes a server-issued opaque reward nonce/custom data where supported.
5. Client completion callback is only a UX signal. It does not itself grant the hint.
6. AdMob sends an SSV callback to the backend. Backend validates signature and expected app/ad-unit/user/nonce/reward fields, applies idempotency, and records a reward.
7. App polls or refreshes reward status; only a server-confirmed reward unlocks one hint.
8. If the ad fails to load, is skipped, or no valid SSV arrives, no extra hint is granted and no entitlement is consumed.

## 6. Functional requirements
### 6.1 Onboarding, home, and identity
- Explain Sudoku rules, notes, hints, and strict three-life rule.
- Home: New Game, Continue, Daily Challenge, Statistics, Achievements, Settings.
- Guest mode is the default and must not require account creation.
- Offer optional Google and Apple sign-in; account linking must preserve guest progress.
- Provide sign-out and account deletion flows. Explain that local guest data and cloud account data have different retention effects.
- Do not request identity-provider scopes beyond basic identity needed for authentication.

### 6.2 Game setup and gameplay
- Support Easy, Medium, Hard, Expert, Master.
- Generate and validate puzzle before session creation.
- 9×9 board with visually distinct 3×3 regions.
- Support cell selection, digit entry, notes, erase, undo, redo, hints, pause/resume, timer, and conflict highlighting.
- Given clues are immutable. Notes and erasing do not consume lives.
- Auto-save meaningful state changes locally; restore board, notes, timer, mistakes, lives, and action history after restart.
- Gameplay remains fully usable if backend is unavailable.

### 6.3 Strict three-life rule
- Each committed incorrect digit against the local puzzle solution increments mistakes and decrements lives.
- Third mistake immediately ends the run as Failed.
- Selecting cells, entering notes, erasing, or navigating does not count as a mistake.
- Mistakes/lost lives are irreversible within a run, including when undoing other moves.
- Persist terminal result locally before presenting rewards.

### 6.4 Puzzle engine
- Pure TypeScript engine, independent of React Native, storage, and network.
- Generate complete valid grid, remove clues, and verify exactly one solution.
- Solver counts solutions up to two.
- Difficulty uses solving techniques or a documented score, not clue count alone.
- Use bounded retries and deterministic seeds for daily puzzles.
- Store seed, generator version, puzzle ID, difficulty, and puzzle data locally.
- Backend does not need to generate puzzles or validate every move.

### 6.5 Hints and rewarded advertising
- One free hint per player per server-defined calendar day.
- For a guest, use a persistent local anonymous player/device identity and locally cached day entitlement; do not require network for the free hint.
- Online signed-in accounts use backend-authoritative entitlement status. The backend must enforce one free hint per account per day.
- Additional hints require a rewarded ad and a valid SSV verification event.
- The client-side ad-earned callback must never directly grant a hint.
- Each verified ad reward grants exactly one hint credit; duplicate callbacks must not create duplicate credits.
- A hint is consumed only when a hint is actually applied to the current game.
- If no ad is available, ad loading fails, the player exits early, or SSV verification fails/times out, do not grant a hint and do not consume the free daily entitlement.
- Show clear states: free hint available, ad required, ad loading, reward pending verification, hint available, and ad unavailable.
- Apply a hint deterministically and record hint usage locally; sync usage event later.
- Avoid placing any ad in the middle of a move or over the board without player action.

### 6.6 Daily challenges and progression
- Track XP, levels, achievements, streaks, cosmetics, and daily challenge completion.
- Daily challenge puzzle is deterministic from date + generator version + seed policy.
- Use an explicit timezone policy. Backend returns the canonical `entitlementDate` and `nextResetAt`; app displays the player's selected/local timezone clearly if the product later supports timezone selection.
- A challenge result/reward must be idempotent and cannot be duplicated by replay.
- Local progression is immediately reflected; sync reconciles records with stable event IDs.

### 6.7 Statistics and settings
- Track started, completed, failed, abandoned games, win rate, time, mistakes, hints, and difficulty breakdown.
- Support system/light/dark theme, sound/haptics, highlighting, accessibility, and confirmed data reset.
- Optional reminders only after opt-in.
- Clearly distinguish local-only guest statistics from cloud-backed signed-in statistics where relevant.

### 6.8 Leaderboards and coupons
- Joining is optional, needs an account, and shows only a generated nickname and trophies to others.
- Trophies are calculated by the server from synced wins: Easy 10, Medium 20, Hard 35, Expert 55, Master 80; +5 flawless, +5 no hints, +10 daily challenge. A puzzle counts once; wins under 30 seconds or dated in the future earn nothing.
- Weekly leaderboard: groups of up to 100, reshuffled randomly every Monday 00:00 UTC. Newcomers join a random group with space.
- Monthly leaderboard: per district (India at launch), only for players who choose to share their location. The app sends the position rounded to about 1 km; the server stores only the district and deletes it when sharing stops. One district per month.
- Winners (top 3 with at least one trophy) are fixed 6 hours after the period ends, so late offline results count. On equal trophies, whoever reached them first is ahead.
- Weekly winners get a normal coupon, monthly winners a premium coupon. While the stock lasts, and if at least 10 players on the board have trophies, a coupon is worth a gift voucher; otherwise it is worth extra hints (3, 2, 1 or 10, 6, 3).
- Vouchers go to the winners with the most trophies first, never at random. An operator approves each one before the code is shown.

## 7. Offline and synchronization behaviour
- SQLite is the immediate source of truth for active gameplay and local UI.
- Network calls must never block ordinary gameplay.
- Use a durable outbox of immutable sync events with globally unique event IDs, player ID, event type, schema version, client timestamp, and payload.
- Retry with exponential backoff and jitter; process events idempotently on server.
- Server stores canonical account-linked records and returns acknowledgements/cursors.
- Use server versions/updated timestamps and entity-specific merge rules; never use last-write-wins blindly for counters, rewards, or completed-game records.
- Active game state is device-local in v1 unless explicitly designed for cross-device active-session resume. Sync completed game summaries and supported profile/progression data.
- On guest-to-account linking, merge guest history/progression with the account without duplicating event IDs or overwriting more advanced records. Define a merge preview/confirmation if conflicting profiles exist.
- If the server is unavailable, queue sync and continue locally.
- Daily free hint: cache a signed/validated entitlement snapshot and canonical entitlement date. Offline use is allowed only if the cached snapshot says the current entitlement date is valid and unused. After reconnect, submit usage; backend resolves races and enforces the account/day limit. For unregistered guests, offline anti-abuse is best-effort and tied to local anonymous identity; reinstall/device reset may reset guest state. Do not promise strong cross-device protection for unsigned guests.
- Extra ad-funded hints require connectivity because SSV confirmation is server-side.

## 8. Architecture and technology
### Mobile
- React Native + Expo + TypeScript + Expo Router.
- SQLite for durable local data and sync outbox.
- Zustand for transient UI state.
- Pure TypeScript Sudoku engine.
- Reanimated for restrained motion; Expo Haptics for optional feedback.
- Google/Apple authentication through supported native/browser flows.
- AdMob rewarded ads; use server-side verification (SSV).
- EAS Build for store builds.

### Backend
- Node.js + Express + TypeScript modular monolith.
- PostgreSQL as canonical cloud database.
- Redis optional later for rate limits, short-lived nonce state, and queues; not required for initial launch.
- Docker + Nginx/reverse proxy; TLS required.
- Modules: auth, players, sync, games/history, statistics, achievements/progression, hints, ad verification, daily challenge metadata, privacy/account deletion.
- Server time is authoritative for daily entitlement boundaries.

## 9. Data and privacy
- Collect only data required for account, sync, gameplay records, security, and reward verification.
- Keep guest gameplay local; use a random anonymous installation/player identifier, not hardware fingerprinting.
- Store identity-provider subject IDs, not provider passwords.
- Protect tokens and secrets using platform secure storage and server secret management.
- Use HTTPS, short-lived access tokens, refresh-token rotation/revocation, rate limiting, and audit logs for security-sensitive actions.
- Validate AdMob SSV cryptographically according to current Google documentation. Do not trust a client-provided “earned” flag.
- Publish a privacy policy and complete Google Play Data safety / Apple privacy disclosures based on actual SDKs and data flows.
- Provide account deletion and explain deletion of cloud data vs local guest data.
- Define retention periods for game history, sync events, security logs, and ad reward records.

## 10. Quality and release acceptance
- Every generated puzzle is valid and has exactly one solution.
- Core gameplay works in airplane mode.
- Active game restores exactly after process termination.
- Three-life rule is enforced and cannot be bypassed by undo/restart.
- One free hint/day is enforced online by backend for signed-in users.
- Offline free hint works only from a valid cached entitlement snapshot.
- No extra hint is granted without valid SSV verification.
- Duplicate SSV callbacks and repeated API requests never duplicate reward credits.
- Ad no-fill/failure never consumes a hint.
- Sync retries do not duplicate game results, XP, achievements, or hint usage.
- Guest-to-account linking preserves progress.
- Tests cover generator, solver, strict lives, local persistence, hint state machine, SSV verification, idempotency, sync retries, conflict handling, account linking, and migrations.
- Android and iOS physical-device smoke tests pass.
- Store privacy/ads disclosures match production implementation.

## 11. Open implementation decisions
- Exact XP amounts and level curve.
- Whether a hint fills a cell or reveals one logical next step (recommended: explain one next step).
- Exact streak qualification rule.
- Default automatic note-cleaning behaviour.
- Whether the daily entitlement date follows UTC or a backend-managed player timezone. Choose and document one before production; do not derive it solely from an untrusted client clock.
- Guest identity recovery and guest-data merge UX.
- AdMob app IDs, ad-unit IDs, SSV key configuration, and production/test environment separation.
