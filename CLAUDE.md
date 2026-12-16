# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Vybe is a NestJS backend (TypeScript) for an event-ticketing platform: user auth (email/phone OTP), profile management, events (creation + moderation), ticketing/orders, and security agents who scan QR tickets. Code comments and error messages are written in French.

## Commands

```bash
npm run start:dev       # run with watch mode
npm run build           # nest build
npm run lint            # eslint --fix on src/apps/libs/test
npm run format          # prettier --write on src/test

npm run test            # unit tests (jest, rootDir: src, matches *.spec.ts)
npm run test:watch
npm run test:cov
npm run test:e2e        # e2e tests, uses test/jest-e2e.json

# run a single test file
npx jest src/auth/auth.service.spec.ts
# run a single test by name
npx jest src/auth/auth.service.spec.ts -t "test name"
```

### Prisma

```bash
npx prisma migrate dev --name <name>   # create/apply a migration
npx prisma generate                     # regenerate the Prisma client
```

The Prisma client is generated to `node_modules/@prisma/client` — datasource is Postgres via `DATABASE_URL`. Enums are imported via `import { $Enums } from '@prisma/client'`.

## Architecture

### Module layout
Standard NestJS feature modules under `src/`: `auth`, `users`, `otp`, `sms`, `mail`, `prisma`, `events`. Each follows the Nest CLI generator shape (module/controller/service/dto/entities), though some generated files (`create-*.dto.ts`, `update-auth.dto.ts`, etc.) have been removed where the corresponding CRUD endpoints aren't used — don't recreate them.

- `PrismaModule` / `PrismaService` — global-ish Prisma client wrapper (connects/disconnects on module lifecycle). Injected wherever DB access is needed.
- `OtpModule` (`src/otp`) — central OTP generation/verification logic, used by both `auth` and `users`. Depends on `SmsModule` and `MailModule` for delivery.
- `SmsModule`/`SmsService` — Twilio wrapper for sending SMS OTPs (`TWILIO_*` env vars).
- `MailModule`/`MailService` — SendGrid wrapper for sending email OTPs (`SENDGRID_*` env vars). Also handles event moderation/decision emails (`sendEventModerationEmail`, `sendEventDecisionEmail`).
- `AuthModule` — registration/login flows, JWT issuance, `JwtStrategy` (passport-jwt) and `JwtAuthGuard`. Exports `JwtModule` and `JwtAuthGuard` for reuse by other modules.
- `UsersModule` — authenticated profile operations (update profile, change password, change email/phone).
- `EventsModule` (`src/events`) — event creation with moderation workflow. Two services: `EventsService` (validation + transactional creation) and `EventModerationService` (magic-link tokens + approve/reject). See "Event creation and moderation flow" below.

### Auth/registration flow (multi-step, token-chained)
Registration is OTP-first and uses short-lived JWTs as state carriers between steps (no server-side session):

1. `POST /auth/email/send` or `/auth/phone/send` — `OtpService` generates+persists a 6-digit OTP (`OtpVerification` table) and sends it via `MailService`/`SmsService`. Returns a 15-min `tempToken` (JWT) with `purpose: 'verify'` and a `jti`, carrying the email/phone.
2. `POST /auth/email/verify` or `/auth/phone/verify` — verifies the OTP against the `OtpVerification` record (max attempts, expiry, marks `used`), then issues a new 15-min `tempToken` with `purpose: 'complete-profile'`, `verified: true`.
3. `POST /auth/complete-profile` — verifies that token, checks the `jti` hasn't been consumed before (`UsedToken` table prevents replay), creates the `User` + records the `jti` in a single `$transaction`, returns the real session JWT (`signToken`, 1h expiry, `{ sub, role }`).

Login (`/auth/login/email`, `/auth/login/phone`) compares bcrypt hashes against a constant-time dummy hash to avoid timing/user-enumeration leaks when the account doesn't exist.

`OtpService.sendEmailOtp`/`sendPhoneOtp` deliberately send a generic "someone tried to register with your identifier" message (without revealing account existence) when the identifier is already registered, instead of issuing a real OTP.

### Connexion Google (flux front→jeton / back→vérif)
`POST /auth/google` (public, throttle 10/min) : le front obtient un **ID token Google** côté client et l'envoie dans `{ idToken }`. `GoogleAuthService` (`src/auth/google-auth.service.ts`, wrapper de `google-auth-library` comme `SmsService`/`MailService` wrappent Twilio/SendGrid) vérifie signature/audience/expiration (`audience = GOOGLE_CLIENT_ID`) et normalise le payload en `GoogleProfile` (`googleId`, `email`, `emailVerified`, `firstName?`, `lastName?`, `picture?`) ; toute erreur → 401 générique « Connexion Google invalide. ». `AuthService.googleLogin` orchestre la logique métier : (a) email Google **non vérifié** → rejet ; (b) compte déjà lié par `User.googleId` → connexion ; (c) sinon rapprochement par **email** (remplit seulement les champs profil vides, jamais d'écrasement) + écriture du `googleId` ; (d) sinon création d'un compte `USER` **sans mot de passe** (`hashedPassword` null). Les comptes soft-deletés (`isValid=false`) sont rejetés (401 générique « Identifiants invalides »), comme au login classique. Le contrôleur renvoie `{ accessToken }` et pose le refresh dans le cookie httpOnly `vybe_refresh`, exactement comme `/auth/login`. Les tests unitaires **mockent** `GoogleAuthService`/le SDK et passent sans `GOOGLE_CLIENT_ID`.

### Authenticated routes and authorization
`JwtAuthGuard` (in `src/auth/guards/`) manually verifies the bearer token via `JwtService` and attaches `{ sub, role }` to `request.user` — apply with `@UseGuards(JwtAuthGuard)`. `UsersController`'s `me`/`me/password`/`me/identifier` routes use `req.user.id` or `req.user.sub`.

`RolesGuard` (`src/auth/guards/roles.guard.ts`) + `@Roles(...)` decorator (`src/auth/decorators/roles.decorator.ts`) — checks `request.user.role` against required roles. The `Role` enum has two values: `USER` (tout inscrit : crée événements/agents, achète/offre des billets) and `AGENT` (agent de sécurité : scan des QR uniquement). Registration creates users with role `USER`; agent tokens carry role `AGENT`. Used e.g. on `POST /events` (`@Roles('USER')`) and `POST /agents/scan` (`@Roles('AGENT')`). Apply with `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles(...)`.

### Profile update limits
`UsersService.update` enforces a max of 2 profile edits per calendar month, tracked via `profileUpdateCount`/`profileUpdateMonth`/`profileUpdateYear` on `User`. Usernames are checked against a reserved-word list loaded from `src/text/banned_usernames.txt` (path differs between dev `src/...` and prod `dist/...`, copied as an asset per `nest-cli.json`).

### Identifier change flow
`requestIdentifierChange` issues a 10-min JWT temp token encoding `{ sub: userId, newIdentifier, type: 'identifier-change' }` and sends an OTP to the new identifier; `verifyIdentifierChange` (header `x-temp-token`) validates the token + OTP, then updates `email` or `phone` on the user.

### Account deletion flow (soft delete, OTP-confirmed)
Two authenticated steps (`JwtAuthGuard`), modeled on the identifier-change flow:
1. `DELETE /users/me` — `requestAccountDeletion` sends an account-deletion OTP to the user's own identifier (email if set, else phone) via `OtpService.sendAccountDeletion{Email,Phone}Otp` (real OTP with the same block/cooldown protections as login), and returns a 10-min JWT temp token `{ sub: userId, type: 'account-deletion' }`.
2. `POST /users/me/delete/verify` (header `x-temp-token` + `{ otp }`) — `verifyAccountDeletion` validates the token (type + `sub` match), verifies the OTP, then **soft-deletes**: sets `User.isValid = false` and `User.deletionRequestedAt = now`. No hard delete — the row is retained for a 2-week grace period for recovery.

Soft-deleted accounts (`isValid = false`) are rejected at login (`loginEmail`/`loginPhone` and the OTP-verify steps in `auth.service`). The OTP message (email HTML reuses `MailService`'s design via `sendAccountDeletionOtp`; SMS reuses the same text) warns the user the account stays stored for two weeks. Automatic purge after 14 days and a recovery endpoint are not yet implemented.

### Event creation and moderation flow
Full event creation in a single `POST /events` (authenticated, `USER` only). The request includes event data + media (with exactly one poster `isPoster: true`) + 1–4 ticket categories (named freely, unlimited stock, each with a design URL). The client uploads files elsewhere and provides URLs — no upload pipeline in the backend.

**Workflow:**
1. `POST /events` — `EventsService.createEvent` validates business rules (dates in future, end > start, purchaseDeadline ≤ start, termsAccepted = true, exactly 1 poster, 1–4 ticket categories), creates `Event` (status `PENDING_REVIEW`) + `EventMedia[]` + `TicketCategory[]` in a single Prisma `create` with nested writes, then sends a moderation email to `VYBE_TEAM_EMAIL` with all event details, poster image, ticket categories, and magic links (Approve/Reject).
2. `GET /events/moderate?token=&decision=` (public) — returns an HTML confirmation page with a button that POSTs (prevents accidental validation by email client link prefetching).
3. `POST /events/moderate` (public, body `{ token, decision }`) — `EventModerationService.moderate` verifies the JWT token (`type: 'event-moderation'`, 7-day expiry), checks anti-replay via `UsedToken.jti`, validates the event is still `PENDING_REVIEW`, then in a `$transaction`: updates status to `PUBLISHED` or `REJECTED` + creates `UsedToken`. Notifies the creator by email if they have one.
4. `GET /events/:id` (public) — returns the full event with media, ticket categories, and creator info.

### Config
`ConfigModule` is global. Key env vars: `DATABASE_URL`, `JWT_SECRET`, `TWILIO_ACCOUNT_SID`/`TWILIO_AUTH_TOKEN`/`TWILIO_PHONE_NUMBER`, `SENDGRID_API_KEY`/`SENDGRID_FROM_EMAIL`/`SENDGRID_FROM_NAME`, `PORT`, `VYBE_TEAM_EMAIL` (moderation email recipient, fallback `SENDGRID_FROM_EMAIL`), `API_BASE_URL` (base URL for magic links + payment webhook/return, e.g. `http://localhost:3000`), `GOOGLE_CLIENT_ID` (OAuth 2.0 Web Client ID servant d'`audience` pour vérifier les ID tokens Google sur `POST /auth/google` ; sans lui le service journalise un warning et toute connexion Google échoue — les tests ne l'exigent pas, ils mockent le SDK).

Paiement (module `payments`, indépendant du fournisseur — voir `src/common/constants.ts`) : `USD_TO_CDF_RATE` (taux USD→CDF figé V1, défaut `2250`), `PAYMENT_PENDING_TTL_MINUTES` (délai reaper d'expiration des commandes `PENDING`, défaut `10` ; reaper toutes les 5 min → places libérées entre 10 et 15 min), `APP_PUBLIC_URL` (URL publique du front, ex. `https://vybeplatform.app`, défaut identique ; sert aux liens `/tickets` et `/contact` des SMS/e-mails de fin de paiement envoyés par `PaymentNotifier` — SMS si le compte a un téléphone, sinon e-mail ; envoi unique via la table `PaymentNotification` ; alerte `VYBE_TEAM_EMAIL` sur REVIEW). Le fournisseur concret est choisi par `PAYMENT_PROVIDER` (`araka` par défaut, `araka-v1`, ou `pawapay`). Araka ancienne API (sandbox/staging, `ArakaProvider`) : `ARAKA_BASE_URL`, `ARAKA_EMAIL`, `ARAKA_PASSWORD`, `ARAKA_PAYMENT_PAGE_ID`, callback `API_BASE_URL/payments/webhook`. **Araka API marchande v1 (PRODUCTION, `ArakaV1Provider`, `PAYMENT_PROVIDER=araka-v1`)** : `ARAKA_BASE_URL` (`https://api.arakapay.com`), `ARAKA_PUBLIC_KEY` + `ARAKA_SECRET_KEY` (paire de clés du portail marchand → `POST /v1/auth/token`), `ARAKA_WEBHOOK_SECRET` (secret de signature du webhook, **obligatoire** : sans lui Araka n'envoie aucun callback et le backend les rejette tous — fail-closed). Le callback (= `redirectUrl`) est `API_BASE_URL/payments/webhook`, **https obligatoire**, et son hôte doit figurer dans « Callback domains » du portail. Signature `X-API-Signature` = base64(HMAC-SHA256(secret, corps brut)), horodatage ≤ 5 min, nonce anti-rejeu. L'opérateur est déduit par Araka du préfixe du numéro ; le backend refuse un numéro qui ne correspond pas à l'opérateur choisi. L'acheteur valide toujours l'achat sur son téléphone (PIN Mobile Money) ; la confirmation serveur reste `checkStatus` (`GET /v1/reporting/getstatusbyexternalreference`). Les valeurs de prod se saisissent uniquement dans Render, jamais dans le code. PawaPay : `PAWAPAY_API_TOKEN`, `PAWAPAY_BASE_URL`, `PAWAPAY_PUBLIC_KEY`.

## Testing notes
Jest config in `package.json` includes `moduleNameMapper: { "^src/(.*)$": "<rootDir>/$1" }` to resolve the codebase's `src/...` absolute imports. The full suite is green (45 suites / 436 tests). The previously-broken auto-generated `should be defined` smoke specs (`auth.controller.spec`, `users.controller.spec`, `users.service.spec`, `sms.service.spec`, `mail.controller.spec`) have been fixed by supplying the injected dependencies: controller specs mock their service (`{ provide: Service, useValue: {} }`), and `UsersController` neutralizes `JwtAuthGuard` via `.overrideGuard(...)`; service specs instantiate the real service with mocked deps — note `SmsService`'s `ConfigService.get` mock must return an `AC`-prefixed value because its constructor runs `new Twilio(...)`.

## Linting notes
`@typescript-eslint/no-explicit-any` is off, `no-floating-promises` and `no-unsafe-argument` are warnings (not errors) per `eslint.config.mjs`.

## TODO avant mise en production

- **Scan antivirus des PDF uploadés** — `POST /uploads` (`UploadsService`) accepte `application/pdf` (`ALLOWED_MIME` dans `src/common/constants.ts`) mais NE scanne PAS encore les PDF infectés/piégés. À implémenter avant la prod. Options évaluées : ClamAV/`clamscan` (vrai AV, nécessite un démon `clamd` — pas fourni par Render/Neon par défaut) ; scan heuristique sans infra (détecter `/JavaScript`, `/JS`, `/Launch`, `/OpenAction`, `/EmbeddedFile` dans le buffer) ; API externe (VirusTotal, expose le fichier à un tiers). Décision reportée. **Rappeler ce point à l'utilisateur au moment de préparer la prod.**

- **Secret partagé du webhook Araka** — en l'absence de `ARAKA_WEBHOOK_SECRET`, le backend accepte les callbacks Araka SANS vérifier de signature (`ArakaProvider.verifyWebhookSignature` → warning au démarrage/réception). Ce n'est pas bloquant (la confirmation réelle passe par `checkStatus`, source de vérité — un faux callback ne peut pas valider un paiement), mais avant la prod : demander au support Araka si les callbacks peuvent renvoyer un secret dans le header `x-araka-secret` (ou `x-webhook-secret`). **Si oui** → définir `ARAKA_WEBHOOK_SECRET` (env Render + config Araka, mêmes valeurs) pour activer la vérification. **Si non** → NE PAS définir la variable (sinon tous les callbacks réels seraient rejetés) ; documenter que la confirmation repose sur `checkStatus`. **Rappeler ce point à l'utilisateur au moment de préparer la prod.**

- **Affichage du code agent (chiffré) — feature committée, migration NON appliquée** — la liste des agents (`GET /events/:reference/agents`) renvoie désormais le code d'inscription `AG-XXXXXXXX` en clair (déchiffré côté serveur, réservé au créateur) pour que l'organisateur puisse le redonner à un agent qui l'a perdu. Le code est stocké chiffré AES-256-GCM dans `Agent.codeEnc` (en plus du `hashCode` SHA-256 qui reste la source du login) via `src/common/agent-code-cipher.ts`. Branches : back `feat/agent-code-visible` (`0f2cd3a`), front `feat/retrait-manuel-claim` (`902d140`). **Points prod :** (1) **Appliquer la migration `20261019163914_agent_code_enc`** (`npx prisma migrate deploy`) sur la base cible — elle a été commitée mais volontairement PAS appliquée (piège base Neon partagée). (2) **Clé de chiffrement = `AGENT_CODE_SECRET ?? JWT_SECRET`** : aucune variable d'env nouvelle obligatoire, MAIS si `JWT_SECRET` est rotaté, tous les codes stockés deviennent illisibles (decrypt → null) → recréer les agents ; définir `AGENT_CODE_SECRET` dédié (env Render) pour découpler. (3) **Agents existants = `code: null`** (pas de backfill, le clair n'existe plus) ; seuls les nouveaux agents sont récupérables. (4) **Déployer front + back ensemble** (le front attend le champ `code`). (5) Recul de sécurité assumé : credential désormais stocké/récupérable (portée limitée : scan d'un seul événement, token auto-expirant). **Rappeler ce point à l'utilisateur au moment de préparer la prod.**

## Instructions

- Ne pas ajouter "Co-Authored-By" dans les messages de commit git.
- Toutes les analyses juridiques doivent couvrir les **deux** marchés visés par Vybe, en indiquant lequel s'applique selon le public de l'événement / de l'acheteur :
  - **RDC** (public congolais) : droit commercial OHADA, droit de la consommation congolais, Code du numérique (loi n°23/010 du 13 mars 2023 — commerce électronique, protection des données, cybersécurité), fiscalité RDC (TVA 16 %, RCCM / Id. Nat. / NIF).
  - **France / Union européenne** (public FR-UE) : droit commercial français (Code de commerce), droit de la consommation (ventes de produits en ligne), RGPD, et règlements européens récents (AI Act, DSA).