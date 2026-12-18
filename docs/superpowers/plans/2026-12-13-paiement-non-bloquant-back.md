# Paiement non bloquant : plan backend

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** rendre le paiement Mobile Money non bloquant côté serveur, avec :
- anti-double-paiement rétabli ;
- libération des places en 10 à 15 min ;
- statut `EXPIRED` exposé ;
- liste des checkouts non payés ;
- notification SMS/e-mail unique par issue de paiement.

**Architecture :**
- Aucune nouvelle source de vérité : `PaymentsService.resolvePayment` reste le cœur. Il notifie en fin de résolution via un nouveau `PaymentNotifier` (module `payments`). Ce service ne lève jamais d'exception et garantit l'envoi unique grâce à la contrainte `@@unique([paymentRef, kind])` de la nouvelle table `PaymentNotification`.
- Les textes sont des fonctions pures dans `payment-notification-text.ts`.
- L'agrégation des statuts d'un checkout est factorisée dans `src/orders/checkout-status.ts`. Elle sert à `GET /order/:ref/status` et au nouveau `GET /me/checkouts`.

**Tech Stack :** NestJS 11, Prisma 5.22 (Postgres Neon), Jest, `@nestjs/schedule`, Twilio (`SmsService`), SendGrid (`MailService`).

**Spec :** `docs/superpowers/specs/2026-12-12-paiement-non-bloquant-notifications-design.md`

## Global Constraints

**Git**
- Branche dédiée `feat/paiement-non-bloquant`, créée depuis `main` à jour. Ne jamais travailler sur `main`.
- **Pas de commit sans accord explicite de Samuel.** Les étapes « Commit » ne s'exécutent que s'il l'a demandé pour cette exécution. Jamais de `Co-Authored-By`. Samuel pousse lui-même.

**Actions base de données et production : jamais exécutées par Claude ni par un sous-agent**
- Interdit à l'exécutant : `prisma migrate deploy/dev/reset/resolve`, `prisma db push/execute`, tout SQL en écriture, seed, lancer le back (`npm run start:dev`) avec un vrai `DATABASE_URL` (le `.env` local pointe sur la prod Neon : les crons reaper et purge y écriraient), variables d'env Render, déploiement Render ou Vercel, push ou merge vers `main`.
- Permis : générer des fichiers (code, migration via `prisma migrate diff`), `npx prisma generate`, tests unitaires (Prisma mocké), `tsc`, ESLint, build.
- Si une étape demande une action interdite : ne pas la faire, l'ajouter à la liste « À faire par Samuel » rendue en fin de tâche (commande exacte, ordre, pourquoi).

**Base de données (Neon partagée)**
- **Ne jamais lancer `prisma migrate dev` ni `migrate reset`.** La migration est générée hors base avec `prisma migrate diff`, puis appliquée plus tard en `migrate deploy` **par Samuel** (section « À faire par Samuel »).

**Vérifications**
- Lint : `npx eslint <fichiers>` **sans** `--fix`. Ne pas utiliser `npm run lint`, qui reformate tout.

**Code**
- Commentaires et messages d'erreur en français, dans le style des fichiers voisins.
- Imports absolus `src/...`.
- Valeurs de prod (`PAYMENT_PENDING_TTL_MINUTES=10`, `APP_PUBLIC_URL`) saisies **dans Render uniquement**. Le code ne contient que des défauts.

**Textes SMS** (définitifs, choisis par Samuel, à reproduire au caractère près ; `{event}` coupé à 30 caractères et rendu sans accents) :
- N1 `Vybe : paiement confirme ! Tes {n} billet(s) pour {event} sont dans Mes billets : {lien}`
- N2 `Vybe : ton paiement pour {event} n'a pas abouti. Reessaie depuis Mes billets. Si tu as ete debite, contacte-nous : {contact}`
- N3 `Vybe : paiement pour {event} non confirme a temps. Si tu l'as valide, ton billet arrivera dans Mes billets. Sinon, reessaie : {lien}`
- N4 `Vybe : paiement recu pour {event}, verification en cours. Ton argent n'est pas perdu.`

**Variables des textes**
- `{lien}` = `${APP_PUBLIC_URL}/tickets`
- `{contact}` = `${APP_PUBLIC_URL}/contact`
- défaut d'`APP_PUBLIC_URL` : `https://vybeplatform.app`

**Canal**
- Le compte a un téléphone → SMS. Sinon, il a un e-mail → e-mail. Sinon → rien.
- Compte `isValid=false` → rien.

**Objets d'e-mail** (provisoires, encore à confirmer par Samuel) :
- N1 « Tes billets pour {event} sont prêts »
- N2 « Ton paiement pour {event} n'a pas abouti »
- N3 « Paiement non confirmé pour {event} »
- N4 « Paiement reçu : vérification en cours »
- équipe « [Vybe] Paiement à vérifier : {paymentRef} »

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/orders/Order.service.ts` (modif) | I1 idempotence + statut `EXPIRED` via `aggregateCheckoutStatus` |
| `src/orders/CreateOrder.controller.ts` (modif) | lit l'en-tête `Idempotency-Key` |
| `src/orders/checkout-status.ts` (nouveau) | agrégation pure des statuts d'un checkout |
| `src/orders/MyCheckouts.service.ts` (nouveau) | `GET /me/checkouts` |
| `src/orders/dto/MyCheckouts.dto.ts` (nouveau) | DTO de réponse |
| `src/orders/MyTickets.controller.ts` (modif) | route `GET /me/checkouts` |
| `src/orders/Order.module.ts` (modif) | provider `MyCheckoutsService` |
| `src/common/constants.ts` (modif) | TTL par défaut 10, rétention `CheckoutRequest`, plafond checkouts |
| `src/payments/payments.cleanup.ts` (modif) | cron 5 min + purge `CheckoutRequest` |
| `prisma/schema.prisma` + `prisma/migrations/20261213120000_payment_notification/migration.sql` | table `PaymentNotification` |
| `src/payments/payment-notification-text.ts` (nouveau) | textes SMS/e-mail (pur) |
| `src/sms/sms.service.ts` (modif) | `sendText` |
| `src/mail/mail.service.ts` (modif) | `sendPaymentNotification`, `sendPaymentReviewAlert` |
| `src/payments/payment-notifier.service.ts` (nouveau) | choix du canal, envoi unique, alerte équipe |
| `src/payments/payments.service.ts` (modif) | appelle le notifier en fin de `resolvePayment` |
| `src/payments/payments.module.ts` (modif) | `SmsModule` + `PaymentNotifier` |
| `CLAUDE.md` (modif) | défaut TTL 10, `APP_PUBLIC_URL` |

---

### Task 0 : Branche

- [ ] **Step 1 : se placer sur la branche**

```bash
cd /Users/user/vybe
git switch feat/paiement-non-bloquant   # déjà créée le 2026-12-14 depuis origin/main (effa613)
```

Si la branche n'existe pas : `git fetch origin && git switch --no-track -c feat/paiement-non-bloquant origin/main`. Les fichiers non suivis (`docs/superpowers/...`) restent en place.

- [ ] **Step 2 : vérifier que la suite actuelle est verte**

Run : `npx jest 2>&1 | tail -5`
Attendu : `Tests: ... passed`. Si des tests échouent déjà, s'arrêter et le signaler.

---

### Task 1 : Rétablir l'idempotence de `POST /order` (I1)

Le code vient du commit `637d864` (branche `feat/araka-provider`), qui n'a jamais été fusionné. La table `CheckoutRequest` et sa migration sont **déjà dans `main`**. Seul le code manque.

**Files :**
- Modify : `src/common/constants.ts` (après `PAYMENT_PENDING_TTL_MINUTES`)
- Modify : `src/orders/CreateOrder.controller.ts`
- Modify : `src/orders/Order.service.ts`
- Modify : `src/payments/payments.cleanup.ts`
- Test : `src/orders/Order.service.spec.ts`, `src/payments/payments.cleanup.spec.ts`

**Interfaces :**
- Produit : `OrderService.createOrder(userId: string, dto: CreateOrderDto, idempotencyKey?: string)`, et la constante `CHECKOUT_REQUEST_RETENTION_HOURS = 24`.

- [ ] **Step 1 : écrire les tests en échec (`Order.service.spec.ts`)**

Dans le `beforeEach`, ajouter `checkoutRequest` aux mocks. Dans la déclaration de type de `tx`, ajouter `checkoutRequest: { create: jest.Mock };`. Dans celle de `prisma`, ajouter `checkoutRequest: { findUnique: jest.Mock };`. Puis, dans `beforeEach` :

```ts
    tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      order: {
        create: jest.fn().mockResolvedValue({ id: 'order-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      ticket: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      checkoutRequest: { create: jest.fn().mockResolvedValue({}) },
    };
```

et dans l'objet `prisma` :

```ts
      checkoutRequest: { findUnique: jest.fn().mockResolvedValue(null) },
```

Ajouter à la fin du `describe('OrderService', ...)`, avant le `describe('getPaymentStatus'...)` :

```ts
  describe('idempotence (I1, en-tête Idempotency-Key)', () => {
    const KEY = '4f1c6a8e-2b7d-4c3a-9e5f-1a2b3c4d5e6f';

    it('clé non UUID v4 → 400, rien de créé', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      await expect(service.createOrder('user-1', dto(), 'pas-un-uuid')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('nouvelle clé → enregistrée DANS la transaction du checkout', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      await service.createOrder('user-1', dto(), KEY);
      expect(tx.checkoutRequest.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'user-1', key: KEY, fingerprint: expect.any(String), paymentRef: expect.any(String) }),
      });
      expect(provider.initPayment).toHaveBeenCalledTimes(1);
    });

    it('clé déjà vue, même panier → renvoie le checkout existant, sans stock ni nouveau push', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      // Premier appel : on capture l'empreinte enregistrée.
      await service.createOrder('user-1', dto(), KEY);
      const saved = tx.checkoutRequest.create.mock.calls[0][0].data;
      provider.initPayment.mockClear();
      prisma.$transaction.mockClear();
      prisma.checkoutRequest.findUnique.mockResolvedValue({ ...saved });
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 200 },
      ]);

      const res = await service.createOrder('user-1', dto(), KEY);

      expect(res).toEqual(expect.objectContaining({ paymentRef: saved.paymentRef, status: 'PENDING' }));
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('clé déjà vue pour un AUTRE panier → 422', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      prisma.checkoutRequest.findUnique.mockResolvedValue({ fingerprint: 'autre', paymentRef: 'ref-x' });
      await expect(service.createOrder('user-1', dto(), KEY)).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('course sur la même clé (P2002 dans la transaction) → renvoie le checkout du gagnant', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      tx.checkoutRequest.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '5.22.0' }),
      );
      // 1er findUnique (avant transaction) : clé inconnue ; 2e (après P2002) : le gagnant.
      prisma.checkoutRequest.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ fingerprint: checkoutFingerprint(dto()), paymentRef: 'ref-gagnant' });
      prisma.order.findMany.mockResolvedValue([
        { id: 'o9', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 200 },
      ]);

      const res = await service.createOrder('user-1', dto(), KEY);

      expect(res).toEqual(expect.objectContaining({ paymentRef: 'ref-gagnant' }));
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('sans en-tête → comportement inchangé (aucune écriture CheckoutRequest)', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      await service.createOrder('user-1', dto());
      expect(tx.checkoutRequest.create).not.toHaveBeenCalled();
      expect(prisma.checkoutRequest.findUnique).not.toHaveBeenCalled();
    });
  });
```

Ajouter en tête de fichier :

```ts
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrderService, checkoutFingerprint } from './Order.service';
```

(fusionner `UnprocessableEntityException` dans l'import `@nestjs/common` existant, et remplacer l'import existant d'`OrderService`).

- [ ] **Step 2 : lancer les tests, vérifier qu'ils échouent**

Run : `npx jest src/orders/Order.service.spec.ts -t "idempotence"`
Attendu : FAIL. La clé est ignorée, donc pas de 400, `checkoutRequest.create` n'est jamais appelé, et un nouveau push part.

- [ ] **Step 3 : ajouter la constante (`src/common/constants.ts`)**

Juste après le bloc `PAYMENT_PENDING_TTL_MINUTES` :

```ts
// I1 : durée de conservation des clés d'idempotence de POST /order.
export const CHECKOUT_REQUEST_RETENTION_HOURS = 24;
```

- [ ] **Step 4 : lire l'en-tête (`src/orders/CreateOrder.controller.ts`)**

Remplacer l'import et la méthode `create` :

```ts
import { Controller, Post, Get, Body, Param, Req, UseGuards, Headers } from "@nestjs/common";
```

```ts
    @Post()
    async create(
        @Req() req,
        @Body() dto: CreateOrderDto,
        // I1 : optionnelle (compatibilité avec un front plus ancien).
        @Headers('idempotency-key') idempotencyKey?: string,
    ) {
        return this.ordersService.createOrder(req.user.sub, dto, idempotencyKey)
    }
```

- [ ] **Step 5 : implémenter dans `src/orders/Order.service.ts`**

1. Imports. Remplacer la 1ʳᵉ ligne et ajouter :

```ts
import { Injectable, Inject, Logger, NotFoundException, ForbiddenException, BadRequestException, ConflictException, BadGatewayException, UnprocessableEntityException } from "@nestjs/common";
import { randomUUID, createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { isUUID } from "class-validator";
```

(supprimer l'ancien `import { randomUUID } from "crypto";`).

2. Après `const STATUS_RESOLVE_THROTTLE_MS = 2_500;` :

```ts
// I1 : empreinte d'un panier. Une clé d'idempotence ne sert qu'à CE panier
// (mêmes lignes, même opérateur, même numéro), indépendamment de l'ordre des lignes.
export function checkoutFingerprint(dto: CreateOrderDto): string {
    const items = [...dto.items]
        .sort((a, b) => a.ticketCategoryId.localeCompare(b.ticketCategoryId))
        .map((i) => [i.ticketCategoryId, i.quantity]);
    return createHash('sha256')
        .update(JSON.stringify({ items, operator: dto.operator, phoneNumber: dto.phoneNumber }))
        .digest('hex');
}
```

3. Signature et début de `createOrder` :

```ts
    async createOrder(userId: string, dto: CreateOrderDto, idempotencyKey?: string){
        // I1 : idempotence (double clic / renvoi réseau). Même clé + même panier =
        // même checkout, renvoyé tel quel (ni stock, ni nouveau push).
        let fingerprint: string | undefined;
        if (idempotencyKey !== undefined) {
            if (!isUUID(idempotencyKey, 4)) {
                throw new BadRequestException('En-tête Idempotency-Key invalide (UUID attendu).');
            }
            fingerprint = checkoutFingerprint(dto);
            const replay = await this.replayCheckout(userId, idempotencyKey, fingerprint);
            if (replay) return replay;
        }

        const buyer = await this.prisma.user.findUnique({
```

(le reste du début de la méthode est inchangé).

4. Remplacer le bloc `await this.prisma.$transaction(async (tx) => { for (const line of lines) { ... } });` (réservation + création des commandes) par :

```ts
        try {
            await this.prisma.$transaction(async (tx) => {
                // I1 : la clé est réclamée DANS la transaction du checkout. Une requête
                // concurrente avec la même clé échoue ici (P2002) après notre commit.
                if (idempotencyKey !== undefined) {
                    await tx.checkoutRequest.create({
                        data: { userId, key: idempotencyKey, fingerprint: fingerprint!, paymentRef },
                    });
                }

                for (const line of lines) {
                    const { item, category } = line;

                    // Réservation atomique anti-survente.
                    const affected = await tx.$executeRaw`
                    UPDATE "TicketCategory"
                    SET "soldCount" = "soldCount" + ${item.quantity}
                    WHERE "id" = ${item.ticketCategoryId}
                    AND ("totalStock" IS NULL OR "soldCount" + ${item.quantity} <= "totalStock")`;
                    if (affected === 0) throw new ConflictException(`Stock insuffisant : ${category.name}`);

                    await tx.order.create({
                        data: {
                            userId,
                            ticketCategoryId: item.ticketCategoryId,
                            quantity: item.quantity,
                            unitPrice: line.unitPrice,
                            totalAmount: line.totalAmount,
                            platformFee: line.platformFee,
                            organizerAmount: line.organizerAmount,
                            currency,
                            chargedAmount: line.chargedAmount,
                            paymentRef,
                            paymentStatus: 'PENDING',
                        },
                    });
                }
            });
        } catch (err) {
            if (
                idempotencyKey !== undefined &&
                err instanceof Prisma.PrismaClientKnownRequestError &&
                err.code === 'P2002'
            ) {
                // Course sur la même clé : l'autre requête a gagné ; notre transaction
                // est annulée (stock rendu). On renvoie SON checkout.
                const replay = await this.replayCheckout(userId, idempotencyKey, fingerprint!);
                if (replay) return replay;
            }
            throw err;
        }
```

5. Ajouter la méthode privée, juste avant `shouldResolve` :

```ts
    // I1 : état du checkout déjà créé avec cette clé ; null si la clé est inconnue.
    // Clé connue mais panier différent → 422 (jamais deux paniers sous une clé).
    private async replayCheckout(userId: string, key: string, fingerprint: string) {
        const existing = await this.prisma.checkoutRequest.findUnique({
            where: { userId_key: { userId, key } },
        });
        if (!existing) return null;
        if (existing.fingerprint !== fingerprint) {
            throw new UnprocessableEntityException("Clé d'idempotence déjà utilisée pour une autre commande.");
        }
        return this.getPaymentStatus(userId, existing.paymentRef);
    }
```

- [ ] **Step 6 : lancer les tests de commande**

Run : `npx jest src/orders/Order.service.spec.ts`
Attendu : PASS (anciens et nouveaux tests).

- [ ] **Step 7 : écrire le test en échec de la purge (`payments.cleanup.spec.ts`)**

Remplacer le type et l'initialisation de `prisma` :

```ts
  let prisma: { order: { findMany: jest.Mock }; checkoutRequest: { deleteMany: jest.Mock } };
```

```ts
    prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      checkoutRequest: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
```

Ajouter :

```ts
  it('purge les clés d’idempotence de plus de 24 h', async () => {
    await service.reapExpiredPayments();
    const where = prisma.checkoutRequest.deleteMany.mock.calls[0][0].where;
    const ageMs = Date.now() - where.createdAt.lt.getTime();
    expect(ageMs).toBeGreaterThanOrEqual(24 * 3_600_000 - 1_000);
    expect(ageMs).toBeLessThanOrEqual(24 * 3_600_000 + 1_000);
  });

  it('un échec de la purge n’empêche pas le balayage des paiements', async () => {
    prisma.checkoutRequest.deleteMany.mockRejectedValue(new Error('db'));
    prisma.order.findMany.mockResolvedValue([{ paymentRef: 'r1' }]);
    await service.reapExpiredPayments();
    expect(payments.resolvePayment).toHaveBeenCalledWith('r1', { expireStale: true });
  });
```

Run : `npx jest src/payments/payments.cleanup.spec.ts`
Attendu : FAIL (`deleteMany` jamais appelé).

- [ ] **Step 8 : implémenter la purge (`src/payments/payments.cleanup.ts`)**

```ts
import {
  CHECKOUT_REQUEST_RETENTION_HOURS,
  PAYMENT_PENDING_TTL_MINUTES,
} from 'src/common/constants';
```

Au début de `reapExpiredPayments()` :

```ts
    // I1 : purge des clés d'idempotence périmées (un rejeu au-delà n'a plus de sens).
    try {
      await this.prisma.checkoutRequest.deleteMany({
        where: {
          createdAt: {
            lt: new Date(Date.now() - CHECKOUT_REQUEST_RETENTION_HOURS * 3_600_000),
          },
        },
      });
    } catch (err) {
      this.logger.warn(`Purge CheckoutRequest impossible : ${String(err)}`);
    }
```

- [ ] **Step 9 : lancer les tests**

Run : `npx jest src/payments/payments.cleanup.spec.ts src/orders/Order.service.spec.ts`
Attendu : PASS.

- [ ] **Step 10 : lint et commit (commit seulement si autorisé)**

```bash
npx eslint src/orders/Order.service.ts src/orders/CreateOrder.controller.ts src/payments/payments.cleanup.ts src/common/constants.ts
git add src/orders/Order.service.ts src/orders/Order.service.spec.ts src/orders/CreateOrder.controller.ts src/payments/payments.cleanup.ts src/payments/payments.cleanup.spec.ts src/common/constants.ts
git commit -m "fix(paiement): rétablir l'idempotence de POST /order (I1, perdue au merge)"
```

---

### Task 2 : Reaper toutes les 5 min, délai de 10 min par défaut

**Files :**
- Modify : `src/payments/payments.cleanup.ts`
- Modify : `src/common/constants.ts:84-89`
- Modify : `src/orders/Order.service.ts` (commentaire de `getPaymentStatus`)
- Modify : `CLAUDE.md` (section Config)
- Test : `src/payments/payments.cleanup.spec.ts`

- [ ] **Step 1 : écrire les tests en échec**

Dans `payments.cleanup.spec.ts`, ajouter en tête :

```ts
import { CronExpression } from '@nestjs/schedule';
```

puis les deux tests :

```ts
  it('le reaper est planifié toutes les 5 minutes', () => {
    // @Cron pose des métadonnées sur la méthode ; on les relit sans démarrer le scheduler.
    const meta = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      PaymentsCleanupService.prototype.reapExpiredPayments,
    );
    expect(meta.cronTime).toBe(CronExpression.EVERY_5_MINUTES);
  });

  it('cutoff = maintenant − 10 min par défaut (PAYMENT_PENDING_TTL_MINUTES non défini)', async () => {
    await service.reapExpiredPayments();
    const where = prisma.order.findMany.mock.calls[0][0].where;
    const ageMs = Date.now() - where.createdAt.lt.getTime();
    expect(ageMs).toBeGreaterThanOrEqual(10 * 60_000 - 1_000);
    expect(ageMs).toBeLessThanOrEqual(10 * 60_000 + 1_000);
  });
```

Run : `npx jest src/payments/payments.cleanup.spec.ts`
Attendu : FAIL (`EVERY_10_MINUTES` et 25 min).

Si `PAYMENT_PENDING_TTL_MINUTES` est défini dans le `.env` local, le 2ᵉ test échouera aussi après correction. Lancer alors `PAYMENT_PENDING_TTL_MINUTES= npx jest ...`, ou vérifier avec `grep PAYMENT_PENDING_TTL_MINUTES .env` (sans afficher d'autres variables). Jest ne charge pas `.env` par défaut, donc normalement ça ne pose pas de problème.

- [ ] **Step 2 : implémenter**

`src/payments/payments.cleanup.ts` : `@Cron(CronExpression.EVERY_10_MINUTES)` → `@Cron(CronExpression.EVERY_5_MINUTES)`.

`src/common/constants.ts` :

```ts
// Délai (minutes) au-delà duquel une commande PENDING non payée est expirée par
// le reaper (qui tourne toutes les 5 min → libération effective entre TTL et
// TTL + 5 min). Calé sur l'analyse des paiements Araka v1 (réponse finale ≤ 3,6 min
// observée) ; le reaper re-vérifie checkStatus avant d'expirer. Prod : env Render.
export const PAYMENT_PENDING_TTL_MINUTES = Number(
  process.env.PAYMENT_PENDING_TTL_MINUTES ?? 10,
);
```

`src/orders/Order.service.ts`, dans le commentaire de `getPaymentStatus` : remplacer `ou le reaper (jusqu'à\n        // 25 min)` par `ou le reaper (10 à 15 min)`.

`CLAUDE.md`, section Config : remplacer `` `PAYMENT_PENDING_TTL_MINUTES` (délai reaper d'expiration des commandes `PENDING`, défaut `25`) `` par `` `PAYMENT_PENDING_TTL_MINUTES` (délai reaper d'expiration des commandes `PENDING`, défaut `10` ; reaper toutes les 5 min → places libérées entre 10 et 15 min) ``.

- [ ] **Step 3 : lancer les tests**

Run : `npx jest src/payments/payments.cleanup.spec.ts`
Attendu : PASS.

- [ ] **Step 4 : commit (si autorisé)**

```bash
npx eslint src/payments/payments.cleanup.ts src/common/constants.ts
git add src/payments/payments.cleanup.ts src/payments/payments.cleanup.spec.ts src/common/constants.ts src/orders/Order.service.ts CLAUDE.md
git commit -m "feat(paiement): reaper toutes les 5 min, délai d'expiration 10 min par défaut"
```

---

### Task 3 : Statut `EXPIRED` exposé (agrégation factorisée)

**Files :**
- Create : `src/orders/checkout-status.ts`
- Create : `src/orders/checkout-status.spec.ts`
- Modify : `src/orders/Order.service.ts` (`getPaymentStatus`)
- Test : `src/orders/Order.service.spec.ts`

**Interfaces :**
- Produit :
  - `type CheckoutStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REVIEW'`
  - `aggregateCheckoutStatus(statuses: $Enums.PaymentStatus[]): CheckoutStatus`

- [ ] **Step 1 : écrire le test en échec (`src/orders/checkout-status.spec.ts`)**

```ts
import { aggregateCheckoutStatus } from './checkout-status';

describe('aggregateCheckoutStatus', () => {
  it.each([
    [['PENDING', 'PAID'], 'PENDING'],
    [['REVIEW', 'PAID'], 'REVIEW'],
    [['PAID', 'PAID'], 'PAID'],
    [['PAID', 'FAILED'], 'REVIEW'], // terminal mixte = anomalie
    [['EXPIRED', 'EXPIRED'], 'EXPIRED'],
    [['FAILED', 'EXPIRED'], 'FAILED'],
    [['FAILED'], 'FAILED'],
  ] as const)('%j → %s', (statuses, expected) => {
    expect(aggregateCheckoutStatus([...statuses])).toBe(expected);
  });
});
```

Run : `npx jest src/orders/checkout-status.spec.ts`
Attendu : FAIL (module introuvable).

- [ ] **Step 2 : implémenter (`src/orders/checkout-status.ts`)**

```ts
import { $Enums } from '@prisma/client';

// Statut agrégé d'un checkout (les N commandes d'un même paymentRef), vu par
// l'acheteur. EXPIRED (≠ FAILED) : jamais refusé, juste pas confirmé à temps —
// le front l'affiche différemment et un paiement tardif peut encore le re-honorer.
export type CheckoutStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REVIEW';

export function aggregateCheckoutStatus(
  statuses: $Enums.PaymentStatus[],
): CheckoutStatus {
  if (statuses.some((s) => s === 'PENDING')) return 'PENDING';
  if (statuses.some((s) => s === 'REVIEW')) return 'REVIEW';
  if (statuses.every((s) => s === 'PAID')) return 'PAID';
  // Terminal mixte (une partie PAID, une partie FAILED/EXPIRED) = anomalie
  // (un checkout est payé d'un bloc) → résolution manuelle.
  if (statuses.some((s) => s === 'PAID')) return 'REVIEW';
  if (statuses.every((s) => s === 'EXPIRED')) return 'EXPIRED';
  return 'FAILED';
}
```

Run : `npx jest src/orders/checkout-status.spec.ts`
Attendu : PASS.

- [ ] **Step 3 : écrire le test en échec dans `Order.service.spec.ts`**

Dans `describe('getPaymentStatus')`, remplacer le test `'refusé/expiré → status FAILED'` par :

```ts
    it('toutes FAILED → status FAILED', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'FAILED', currency: 'USD', chargedAmount: 100 },
      ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('FAILED');
    });

    it('toutes EXPIRED → status EXPIRED (jamais présenté comme un refus)', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'EXPIRED', currency: 'USD', chargedAmount: 100 },
      ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('EXPIRED');
    });
```

(Relire d'abord le corps de l'ancien test : s'il vérifie autre chose que `status`, conserver ces assertions dans le nouveau test FAILED.)

Run : `npx jest src/orders/Order.service.spec.ts -t "getPaymentStatus"`
Attendu : FAIL sur EXPIRED (renvoie FAILED).

- [ ] **Step 4 : brancher l'agrégation dans `getPaymentStatus`**

Ajouter l'import `import { aggregateCheckoutStatus } from "./checkout-status";` et remplacer le bloc :

```ts
        const statuses = orders.map((o) => o.paymentStatus);
        let status: 'PENDING' | 'PAID' | 'FAILED' | 'REVIEW';
        if (statuses.some((s) => s === 'PENDING')) status = 'PENDING';
        ...
        else status = 'FAILED'; // toutes FAILED/EXPIRED
```

par :

```ts
        const status = aggregateCheckoutStatus(orders.map((o) => o.paymentStatus));
```

- [ ] **Step 5 : lancer les tests**

Run : `npx jest src/orders`
Attendu : PASS.

- [ ] **Step 6 : commit (si autorisé)**

```bash
npx eslint src/orders/checkout-status.ts src/orders/Order.service.ts
git add src/orders/checkout-status.ts src/orders/checkout-status.spec.ts src/orders/Order.service.ts src/orders/Order.service.spec.ts
git commit -m "feat(paiement): statut EXPIRED distinct de FAILED dans GET /order/:ref/status"
```

---

### Task 4 : `GET /me/checkouts` (cartes « en cours », « échoué », « expiré », « vérification »)

**Files :**
- Create : `src/orders/dto/MyCheckouts.dto.ts`
- Create : `src/orders/MyCheckouts.service.ts`
- Create : `src/orders/MyCheckouts.service.spec.ts`
- Modify : `src/orders/MyTickets.controller.ts`
- Modify : `src/orders/MyTickets.controller.spec.ts` (fournir le nouveau service)
- Modify : `src/orders/Order.module.ts`
- Modify : `src/common/constants.ts`

**Interfaces :**
- Consomme : `aggregateCheckoutStatus` et `CheckoutStatus` (Task 3).
- Produit : `GET /me/checkouts` → `MyCheckoutsResponseDto`, défini ainsi :

```ts
interface MyCheckoutDto {
  paymentRef: string;
  status: 'PENDING' | 'FAILED' | 'EXPIRED' | 'REVIEW';
  createdAt: Date;
  currency: 'USD' | 'CDF';
  chargedAmount: number;
  event: { id: string; reference: string; title: string; startDate: Date; purchaseDeadline: Date; posterUrl: string | null };
  lines: { ticketCategoryId: string; categoryName: string; quantity: number }[];
}
interface MyCheckoutsResponseDto { checkouts: MyCheckoutDto[] }
```

- [ ] **Step 1 : constante**

Dans `src/common/constants.ts`, après `CHECKOUT_REQUEST_RETENTION_HOURS` :

```ts
// GET /me/checkouts : nombre max de checkouts non payés renvoyés (les plus récents).
export const MY_CHECKOUTS_MAX = 20;
// Durée de visibilité d'une carte FAILED / EXPIRED dans « Mes billets ».
export const CHECKOUT_FAILED_VISIBLE_HOURS = 24;
```

- [ ] **Step 2 : DTO (`src/orders/dto/MyCheckouts.dto.ts`)**

```ts
import { $Enums } from '@prisma/client';

// Une tentative d'achat non payée (un checkout = un paymentRef), pour la carte
// « Mes billets ». Jamais de QR : les billets n'existent qu'après PAID.
export interface MyCheckoutDto {
  paymentRef: string;
  status: 'PENDING' | 'FAILED' | 'EXPIRED' | 'REVIEW';
  createdAt: Date;
  currency: $Enums.Currency;
  chargedAmount: number;
  event: {
    id: string;
    reference: string;
    title: string;
    startDate: Date;
    purchaseDeadline: Date; // le front masque « Réessayer » si dépassée
    posterUrl: string | null;
  };
  // ticketCategoryId sert à pré-remplir le panier du bouton « Réessayer ».
  lines: { ticketCategoryId: string; categoryName: string; quantity: number }[];
}

export interface MyCheckoutsResponseDto {
  checkouts: MyCheckoutDto[];
}
```

- [ ] **Step 3 : écrire les tests en échec (`src/orders/MyCheckouts.service.spec.ts`)**

```ts
import { MyCheckoutsService } from './MyCheckouts.service';
import { PrismaService } from 'src/prisma/prisma.service';

describe('MyCheckoutsService', () => {
  let service: MyCheckoutsService;
  let prisma: { order: { findMany: jest.Mock } };
  const HOUR = 3_600_000;

  const row = (over: any = {}) => ({
    paymentRef: over.paymentRef ?? 'ref-1',
    paymentStatus: over.paymentStatus ?? 'PENDING',
    createdAt: over.createdAt ?? new Date(),
    currency: 'USD',
    chargedAmount: over.chargedAmount ?? 100,
    quantity: over.quantity ?? 2,
    ticketCategoryId: over.ticketCategoryId ?? 'cat-1',
    ticketCategory: {
      name: over.categoryName ?? 'VIP',
      event: {
        id: 'ev-1', reference: 'VYBE-AAA', title: 'Soirée',
        startDate: new Date(Date.now() + 48 * HOUR),
        purchaseDeadline: new Date(Date.now() + 24 * HOUR),
        mediaFiles: [{ url: 'poster' }],
      },
    },
  });

  beforeEach(() => {
    prisma = { order: { findMany: jest.fn().mockResolvedValue([]) } };
    service = new MyCheckoutsService(prisma as unknown as PrismaService);
  });

  it('filtre SQL : utilisateur courant, paymentRef non nul, statuts non payés, FAILED/EXPIRED < 24 h', async () => {
    await service.getMyCheckouts('user-1');
    const where = prisma.order.findMany.mock.calls[0][0].where;
    expect(where.userId).toBe('user-1');
    expect(where.paymentRef).toEqual({ not: null });
    expect(where.OR).toEqual([
      { paymentStatus: { in: ['PENDING', 'REVIEW'] } },
      { paymentStatus: { in: ['FAILED', 'EXPIRED'] }, createdAt: { gte: expect.any(Date) } },
    ]);
    const cutoff = where.OR[1].createdAt.gte.getTime();
    expect(Date.now() - cutoff).toBeGreaterThanOrEqual(24 * HOUR - 1_000);
  });

  it('regroupe les commandes par paymentRef (une carte par checkout) et agrège statut + montant', async () => {
    prisma.order.findMany.mockResolvedValue([
      row({ paymentRef: 'r1', categoryName: 'VIP', quantity: 2, chargedAmount: 100 }),
      row({ paymentRef: 'r1', categoryName: 'Standard', ticketCategoryId: 'cat-2', quantity: 1, chargedAmount: 20 }),
      row({ paymentRef: 'r2', paymentStatus: 'EXPIRED' }),
    ]);
    const { checkouts } = await service.getMyCheckouts('user-1');
    expect(checkouts).toHaveLength(2);
    expect(checkouts[0]).toEqual(expect.objectContaining({
      paymentRef: 'r1', status: 'PENDING', chargedAmount: 120,
      lines: [
        { ticketCategoryId: 'cat-1', categoryName: 'VIP', quantity: 2 },
        { ticketCategoryId: 'cat-2', categoryName: 'Standard', quantity: 1 },
      ],
    }));
    expect(checkouts[0].event).toEqual(expect.objectContaining({ id: 'ev-1', posterUrl: 'poster' }));
    expect(checkouts[1].status).toBe('EXPIRED');
  });

  it('un checkout REVIEW reste visible (pas de limite de 24 h)', async () => {
    prisma.order.findMany.mockResolvedValue([row({ paymentRef: 'r1', paymentStatus: 'REVIEW' })]);
    const { checkouts } = await service.getMyCheckouts('user-1');
    expect(checkouts[0].status).toBe('REVIEW');
  });

  it('plafonne au nombre MY_CHECKOUTS_MAX de checkouts, triés du plus récent au plus ancien', async () => {
    await service.getMyCheckouts('user-1');
    expect(prisma.order.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'desc' });
    const many = Array.from({ length: 25 }, (_, i) => row({ paymentRef: `r${i}` }));
    prisma.order.findMany.mockResolvedValue(many);
    const { checkouts } = await service.getMyCheckouts('user-1');
    expect(checkouts).toHaveLength(20);
    expect(checkouts[0].paymentRef).toBe('r0');
  });
});
```

Run : `npx jest src/orders/MyCheckouts.service.spec.ts`
Attendu : FAIL (module introuvable).

- [ ] **Step 4 : implémenter (`src/orders/MyCheckouts.service.ts`)**

```ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  CHECKOUT_FAILED_VISIBLE_HOURS,
  MY_CHECKOUTS_MAX,
} from 'src/common/constants';
import { aggregateCheckoutStatus } from './checkout-status';
import { MyCheckoutDto, MyCheckoutsResponseDto } from './dto/MyCheckouts.dto';

// Tentatives d'achat non payées de l'utilisateur (carte « Mes billets ») :
// PENDING / REVIEW tant qu'elles durent, FAILED / EXPIRED pendant 24 h.
// Un checkout = un paymentRef (les N commandes d'un même panier).
@Injectable()
export class MyCheckoutsService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyCheckouts(userId: string): Promise<MyCheckoutsResponseDto> {
    const cutoff = new Date(Date.now() - CHECKOUT_FAILED_VISIBLE_HOURS * 3_600_000);
    const rows = await this.prisma.order.findMany({
      where: {
        userId,
        paymentRef: { not: null },
        OR: [
          { paymentStatus: { in: ['PENDING', 'REVIEW'] } },
          { paymentStatus: { in: ['FAILED', 'EXPIRED'] }, createdAt: { gte: cutoff } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      // Un panier compte au plus 4 lignes (catégories d'un événement) : borne large.
      take: MY_CHECKOUTS_MAX * 4,
      select: {
        paymentRef: true,
        paymentStatus: true,
        createdAt: true,
        currency: true,
        chargedAmount: true,
        quantity: true,
        ticketCategoryId: true,
        ticketCategory: {
          select: {
            name: true,
            event: {
              select: {
                id: true, reference: true, title: true, startDate: true, purchaseDeadline: true,
                mediaFiles: { where: { isPoster: true }, take: 1, select: { url: true } },
              },
            },
          },
        },
      },
    });

    // Regroupement par paymentRef en conservant l'ordre (plus récent d'abord).
    const byRef = new Map<string, { dto: MyCheckoutDto; statuses: (typeof rows)[number]['paymentStatus'][] }>();
    for (const r of rows) {
      const ref = r.paymentRef!;
      let entry = byRef.get(ref);
      if (!entry) {
        if (byRef.size >= MY_CHECKOUTS_MAX) continue;
        const ev = r.ticketCategory.event;
        entry = {
          statuses: [],
          dto: {
            paymentRef: ref,
            status: 'PENDING',
            createdAt: r.createdAt,
            currency: r.currency,
            chargedAmount: 0,
            event: {
              id: ev.id, reference: ev.reference, title: ev.title,
              startDate: ev.startDate, purchaseDeadline: ev.purchaseDeadline,
              posterUrl: ev.mediaFiles[0]?.url ?? null,
            },
            lines: [],
          },
        };
        byRef.set(ref, entry);
      }
      entry.statuses.push(r.paymentStatus);
      entry.dto.chargedAmount += r.chargedAmount;
      entry.dto.lines.push({
        ticketCategoryId: r.ticketCategoryId,
        categoryName: r.ticketCategory.name,
        quantity: r.quantity,
      });
    }

    const checkouts: MyCheckoutDto[] = [];
    for (const { dto, statuses } of byRef.values()) {
      const status = aggregateCheckoutStatus(statuses);
      // PAID ne peut pas sortir du filtre SQL ; garde défensive.
      if (status === 'PAID') continue;
      checkouts.push({ ...dto, status });
    }
    return { checkouts };
  }
}
```

- [ ] **Step 5 : lancer les tests**

Run : `npx jest src/orders/MyCheckouts.service.spec.ts`
Attendu : PASS.

- [ ] **Step 6 : route + module**

`src/orders/MyTickets.controller.ts` :
- importer `import { MyCheckoutsService } from './MyCheckouts.service';` ;
- ajouter `private readonly myCheckouts: MyCheckoutsService,` au constructeur ;
- ajouter la route **avant** `@Get('tickets/:id/qr-token')` :

```ts
  // GET /me/checkouts — tentatives d'achat non payées (carte « en cours », échec,
  // expiration, vérification). Scope strict à l'utilisateur courant.
  @Get('checkouts')
  async myCheckouts(@Req() req) {
    return this.myCheckouts.getMyCheckouts(req.user.sub);
  }
```

`src/orders/Order.module.ts` : ajouter `MyCheckoutsService` à l'import et à `providers`.

`src/orders/MyTickets.controller.spec.ts` : là où le module de test fournit `MyTicketsService`, ajouter `{ provide: MyCheckoutsService, useValue: { getMyCheckouts: jest.fn() } }` (et l'import).

- [ ] **Step 7 : lancer les tests du module**

Run : `npx jest src/orders`
Attendu : PASS.

- [ ] **Step 8 : commit (si autorisé)**

```bash
npx eslint src/orders/MyCheckouts.service.ts src/orders/dto/MyCheckouts.dto.ts src/orders/MyTickets.controller.ts src/orders/Order.module.ts src/common/constants.ts
git add src/orders/MyCheckouts.service.ts src/orders/MyCheckouts.service.spec.ts src/orders/dto/MyCheckouts.dto.ts src/orders/MyTickets.controller.ts src/orders/MyTickets.controller.spec.ts src/orders/Order.module.ts src/common/constants.ts
git commit -m "feat(paiement): GET /me/checkouts — tentatives d'achat non payées"
```

---

### Task 5 : Table `PaymentNotification` (schéma + migration générée hors base)

**Files :**
- Modify : `prisma/schema.prisma`
- Create : `prisma/migrations/20261213120000_payment_notification/migration.sql`

**Interfaces :**
- Produit : le modèle Prisma `paymentNotification`, avec la clé composite `paymentRef_kind`, et les enums `PaymentNotificationKind` (`PAID | FAILED | EXPIRED | REVIEW | REVIEW_TEAM`), `NotificationChannel` (`SMS | EMAIL`) et `NotificationDelivery` (`SENT | FAILED`).

- [ ] **Step 1 : schéma**

Ajouter dans `prisma/schema.prisma`, après le modèle `PaymentProviderLog` :

```prisma
// Notification de fin de paiement envoyée à l'acheteur (SMS ou e-mail) ou alerte
// équipe. @@unique([paymentRef, kind]) = garantie d'envoi UNIQUE : le webhook, le
// suivi du front et le reaper peuvent résoudre le même paiement en parallèle ; seul
// celui qui insère la ligne envoie. On insère AVANT l'envoi (status SENT), puis on
// passe à FAILED si Twilio/SendGrid échoue (pas de renvoi automatique en V1).
model PaymentNotification {
  id         String                  @id @default(uuid())
  paymentRef String
  kind       PaymentNotificationKind
  channel    NotificationChannel
  status     NotificationDelivery    @default(SENT)
  error      String?
  createdAt  DateTime                @default(now())

  @@unique([paymentRef, kind])
}

enum PaymentNotificationKind {
  PAID
  FAILED
  EXPIRED
  REVIEW
  REVIEW_TEAM
}

enum NotificationChannel {
  SMS
  EMAIL
}

enum NotificationDelivery {
  SENT
  FAILED
}
```

- [ ] **Step 2 : générer le SQL SANS toucher la base**

```bash
cd /Users/user/vybe
git show origin/main:prisma/schema.prisma > /private/tmp/claude-501/-Users-user-vybe/0eafd225-5a88-410f-8e54-9a5ba37e8c72/scratchpad/schema.before.prisma
mkdir -p prisma/migrations/20261213120000_payment_notification
npx prisma migrate diff \
  --from-schema-datamodel /private/tmp/claude-501/-Users-user-vybe/0eafd225-5a88-410f-8e54-9a5ba37e8c72/scratchpad/schema.before.prisma \
  --to-schema-datamodel prisma/schema.prisma \
  --script > prisma/migrations/20261213120000_payment_notification/migration.sql
cat prisma/migrations/20261213120000_payment_notification/migration.sql
```

Attendu : uniquement 3 `CREATE TYPE`, 1 `CREATE TABLE "PaymentNotification"` et 1 `CREATE UNIQUE INDEX "PaymentNotification_paymentRef_kind_key"`. **Si le SQL contient autre chose (`DROP`, `ALTER` sur d'autres tables), s'arrêter :** le schéma de départ ne correspond pas, et il faut le signaler à Samuel.

- [ ] **Step 3 : régénérer le client**

Run : `npx prisma generate`
Attendu : `Generated Prisma Client`. Ne **pas** appliquer la migration (pas de `migrate dev`, ni de `migrate deploy` sur la base partagée).

- [ ] **Step 4 : vérifier que tout compile**

Run : `npx tsc --noEmit -p tsconfig.json`
Attendu : aucune erreur.

- [ ] **Step 5 : commit (si autorisé)**

```bash
git add prisma/schema.prisma prisma/migrations/20261213120000_payment_notification/migration.sql
git commit -m "feat(paiement): table PaymentNotification (envoi unique des notifications)"
```

---

### Task 6 : Textes des notifications (fonctions pures)

**Files :**
- Create : `src/payments/payment-notification-text.ts`
- Create : `src/payments/payment-notification-text.spec.ts`

**Interfaces :**
- Produit :

```ts
type BuyerNotificationKind = 'PAID' | 'FAILED' | 'EXPIRED' | 'REVIEW';
interface PaymentNotificationVars { eventTitle: string; ticketCount: number; ticketsUrl: string; contactUrl: string }
interface PaymentEmail { subject: string; heading: string; body: string; buttonLabel: string; buttonUrl: string }
smsEventTitle(title: string): string
renderPaymentSms(kind: BuyerNotificationKind, v: PaymentNotificationVars): string
renderPaymentEmail(kind: BuyerNotificationKind, v: PaymentNotificationVars): PaymentEmail
isSingleGsmSms(text: string): boolean
```

- [ ] **Step 1 : écrire les tests en échec**

```ts
import {
  isSingleGsmSms,
  renderPaymentEmail,
  renderPaymentSms,
  smsEventTitle,
} from './payment-notification-text';

const vars = {
  eventTitle: 'Fête à Kin',
  ticketCount: 2,
  ticketsUrl: 'https://vybeplatform.app/tickets',
  contactUrl: 'https://vybeplatform.app/contact',
};

describe('payment-notification-text', () => {
  describe('smsEventTitle', () => {
    it('retire les accents et les caractères typographiques', () => {
      expect(smsEventTitle('Fête à Kin – l’été « chaud »…')).toBe('Fete a Kin - l\'ete "chaud"...');
    });
    it('coupe à 30 caractères avec "..."', () => {
      const t = smsEventTitle('Festival international de la musique congolaise');
      expect(t).toHaveLength(30);
      expect(t.endsWith('...')).toBe(true);
    });
    it('laisse intact un titre court', () => {
      expect(smsEventTitle('Concert')).toBe('Concert');
    });
  });

  describe('renderPaymentSms — textes choisis par Samuel, au caractère près', () => {
    it('N1 PAID', () => {
      expect(renderPaymentSms('PAID', vars)).toBe(
        'Vybe : paiement confirme ! Tes 2 billet(s) pour Fete a Kin sont dans Mes billets : https://vybeplatform.app/tickets',
      );
    });
    it('N2 FAILED', () => {
      expect(renderPaymentSms('FAILED', vars)).toBe(
        "Vybe : ton paiement pour Fete a Kin n'a pas abouti. Reessaie depuis Mes billets. Si tu as ete debite, contacte-nous : https://vybeplatform.app/contact",
      );
    });
    it('N3 EXPIRED', () => {
      expect(renderPaymentSms('EXPIRED', vars)).toBe(
        "Vybe : paiement pour Fete a Kin non confirme a temps. Si tu l'as valide, ton billet arrivera dans Mes billets. Sinon, reessaie : https://vybeplatform.app/tickets",
      );
    });
    it('N4 REVIEW (sans référence ni promesse de recontact)', () => {
      expect(renderPaymentSms('REVIEW', vars)).toBe(
        "Vybe : paiement recu pour Fete a Kin, verification en cours. Ton argent n'est pas perdu.",
      );
    });
    it('tous les SMS sont en GSM-7 (pas d’Unicode)', () => {
      for (const k of ['PAID', 'FAILED', 'EXPIRED', 'REVIEW'] as const) {
        expect(/^[\x20-\x7E]*$/.test(renderPaymentSms(k, { ...vars, eventTitle: 'Été à Kinshasa — édition spéciale' }))).toBe(true);
      }
    });
  });

  describe('isSingleGsmSms', () => {
    it('vrai pour ≤ 160 caractères GSM-7', () => {
      expect(isSingleGsmSms('a'.repeat(160))).toBe(true);
    });
    it('faux au-delà de 160 caractères', () => {
      expect(isSingleGsmSms('a'.repeat(161))).toBe(false);
    });
    it('faux si un caractère hors GSM-7 (ê) est présent', () => {
      expect(isSingleGsmSms('fête')).toBe(false);
    });
  });

  describe('renderPaymentEmail', () => {
    it('N1 : accents rétablis, titre complet, bouton vers Mes billets', () => {
      const m = renderPaymentEmail('PAID', vars);
      expect(m.subject).toBe('Tes billets pour Fête à Kin sont prêts');
      expect(m.body).toBe('Paiement confirmé ! Tes 2 billet(s) pour Fête à Kin sont dans Mes billets.');
      expect(m.buttonLabel).toBe('Voir mes billets');
      expect(m.buttonUrl).toBe(vars.ticketsUrl);
    });
    it('N2 : bouton Contacter l’équipe', () => {
      const m = renderPaymentEmail('FAILED', vars);
      expect(m.subject).toBe("Ton paiement pour Fête à Kin n'a pas abouti");
      expect(m.body).toBe("Ton paiement pour Fête à Kin n'a pas abouti. Réessaie depuis Mes billets. Si tu as été débité, contacte-nous.");
      expect(m.buttonUrl).toBe(vars.contactUrl);
    });
    it('N3', () => {
      const m = renderPaymentEmail('EXPIRED', vars);
      expect(m.subject).toBe('Paiement non confirmé pour Fête à Kin');
      expect(m.body).toBe("Paiement pour Fête à Kin non confirmé à temps. Si tu l'as validé, ton billet arrivera dans Mes billets. Sinon, réessaie.");
      expect(m.buttonUrl).toBe(vars.ticketsUrl);
    });
    it('N4', () => {
      const m = renderPaymentEmail('REVIEW', vars);
      expect(m.subject).toBe('Paiement reçu : vérification en cours');
      expect(m.body).toBe("Paiement reçu pour Fête à Kin, vérification en cours. Ton argent n'est pas perdu.");
      expect(m.buttonUrl).toBe(vars.contactUrl);
    });
  });
});
```

Run : `npx jest src/payments/payment-notification-text.spec.ts`
Attendu : FAIL (module introuvable).

- [ ] **Step 2 : implémenter (`src/payments/payment-notification-text.ts`)**

```ts
// Textes des notifications de fin de paiement (choisis par Samuel le 2026-12-13,
// spec 2026-12-12 §7.5). Fonctions PURES : aucune dépendance Nest, testables seules.
// SMS : volontairement SANS accents pour rester en GSM-7 (un caractère Unicode
// réduit un SMS à 70 caractères et en multiplie le coût). E-mails : mêmes phrases,
// accents rétablis, titre d'événement complet.

export type BuyerNotificationKind = 'PAID' | 'FAILED' | 'EXPIRED' | 'REVIEW';

export interface PaymentNotificationVars {
  eventTitle: string;
  ticketCount: number;
  ticketsUrl: string; // `${APP_PUBLIC_URL}/tickets`
  contactUrl: string; // `${APP_PUBLIC_URL}/contact`
}

export interface PaymentEmail {
  subject: string;
  heading: string;
  body: string;
  buttonLabel: string;
  buttonUrl: string;
}

const SMS_EVENT_MAX = 30;

// Translittération en ASCII imprimable (sous-ensemble sûr de GSM-7).
function toAsciiSafe(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // diacritiques
    .replace(/[’‘`]/g, "'")
    .replace(/«\s*/g, '"') // guillemets français, espaces insécables comprises
    .replace(/\s*»/g, '"')
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[–—]/g, '-')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .replace(/[^\x20-\x7E]/g, '') // tout le reste (emoji…) est retiré
    .replace(/\s+/g, ' ')
    .trim();
}

// Titre d'événement pour SMS : sans accents, ≤ 30 caractères (« ... » si coupé).
export function smsEventTitle(title: string): string {
  const safe = toAsciiSafe(title);
  if (safe.length <= SMS_EVENT_MAX) return safe;
  return safe.slice(0, SMS_EVENT_MAX - 3).trimEnd() + '...';
}

export function renderPaymentSms(
  kind: BuyerNotificationKind,
  v: PaymentNotificationVars,
): string {
  const event = smsEventTitle(v.eventTitle);
  switch (kind) {
    case 'PAID':
      return `Vybe : paiement confirme ! Tes ${v.ticketCount} billet(s) pour ${event} sont dans Mes billets : ${v.ticketsUrl}`;
    case 'FAILED':
      return `Vybe : ton paiement pour ${event} n'a pas abouti. Reessaie depuis Mes billets. Si tu as ete debite, contacte-nous : ${v.contactUrl}`;
    case 'EXPIRED':
      return `Vybe : paiement pour ${event} non confirme a temps. Si tu l'as valide, ton billet arrivera dans Mes billets. Sinon, reessaie : ${v.ticketsUrl}`;
    case 'REVIEW':
      return `Vybe : paiement recu pour ${event}, verification en cours. Ton argent n'est pas perdu.`;
  }
}

// Alphabet GSM 03.38 de base (hors table d'extension).
const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';

// Vrai si le texte tient dans UN SMS GSM-7 (≤ 160 caractères de l'alphabet de base).
export function isSingleGsmSms(text: string): boolean {
  if (text.length > 160) return false;
  for (const ch of text) if (!GSM7_BASIC.includes(ch)) return false;
  return true;
}

export function renderPaymentEmail(
  kind: BuyerNotificationKind,
  v: PaymentNotificationVars,
): PaymentEmail {
  const event = v.eventTitle;
  switch (kind) {
    case 'PAID':
      return {
        subject: `Tes billets pour ${event} sont prêts`,
        heading: 'Paiement confirmé',
        body: `Paiement confirmé ! Tes ${v.ticketCount} billet(s) pour ${event} sont dans Mes billets.`,
        buttonLabel: 'Voir mes billets',
        buttonUrl: v.ticketsUrl,
      };
    case 'FAILED':
      return {
        subject: `Ton paiement pour ${event} n'a pas abouti`,
        heading: 'Paiement non abouti',
        body: `Ton paiement pour ${event} n'a pas abouti. Réessaie depuis Mes billets. Si tu as été débité, contacte-nous.`,
        buttonLabel: "Contacter l'équipe",
        buttonUrl: v.contactUrl,
      };
    case 'EXPIRED':
      return {
        subject: `Paiement non confirmé pour ${event}`,
        heading: 'Paiement non confirmé',
        body: `Paiement pour ${event} non confirmé à temps. Si tu l'as validé, ton billet arrivera dans Mes billets. Sinon, réessaie.`,
        buttonLabel: 'Voir mes billets',
        buttonUrl: v.ticketsUrl,
      };
    case 'REVIEW':
      return {
        subject: 'Paiement reçu : vérification en cours',
        heading: 'Vérification en cours',
        body: `Paiement reçu pour ${event}, vérification en cours. Ton argent n'est pas perdu.`,
        buttonLabel: "Contacter l'équipe",
        buttonUrl: v.contactUrl,
      };
  }
}
```

- [ ] **Step 3 : lancer les tests**

Run : `npx jest src/payments/payment-notification-text.spec.ts`
Attendu : PASS.

- [ ] **Step 4 : commit (si autorisé)**

```bash
npx eslint src/payments/payment-notification-text.ts
git add src/payments/payment-notification-text.ts src/payments/payment-notification-text.spec.ts
git commit -m "feat(paiement): textes SMS/e-mail des notifications de fin de paiement"
```

---

### Task 7 : Envoi SMS et e-mail (`SmsService.sendText`, `MailService.sendPaymentNotification`, `MailService.sendPaymentReviewAlert`)

**Files :**
- Modify : `src/sms/sms.service.ts`
- Modify : `src/mail/mail.service.ts`
- Test : `src/sms/sms.service.spec.ts`, `src/mail/mail.service.spec.ts`

**Interfaces :**
- Consomme : `PaymentEmail` (Task 6).
- Produit :
  - `SmsService.sendText(to: string, text: string): Promise<void>`
  - `MailService.sendPaymentNotification(to: string, email: PaymentEmail): Promise<void>`
  - `MailService.sendPaymentReviewAlert(to: string, a: PaymentReviewAlert): Promise<void>`, avec

```ts
interface PaymentReviewAlert {
  paymentRef: string; providerTxnId: string | null; amount: number; currency: string;
  buyerId: string; buyerIdentifier: string; eventTitle: string; categories: string; reason: string;
}
```

Les trois méthodes **lèvent** une erreur en cas d'échec. C'est le notifier qui l'attrape.

- [ ] **Step 1 : écrire les tests en échec**

`src/sms/sms.service.spec.ts`. Lire le fichier : le mock de Twilio existe déjà (le constructeur exige un SID préfixé `AC`). Ajouter :

```ts
  it('sendText envoie le texte tel quel au numéro donné', async () => {
    const create = jest.fn().mockResolvedValue({ sid: 'SM1' });
    (service as any).client = { messages: { create } };
    await service.sendText('+243810000000', 'Vybe : test');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ to: '+243810000000', body: 'Vybe : test' }));
  });
```

(`service` est le nom de la variable dans le spec existant. L'adapter si besoin.)

`src/mail/mail.service.spec.ts`, dans le `describe` existant :

```ts
  it('sendPaymentNotification : objet, texte, bouton, titre échappé', async () => {
    await service.sendPaymentNotification('a@b.c', {
      subject: 'Tes billets pour <Soirée> sont prêts',
      heading: 'Paiement confirmé',
      body: 'Paiement confirmé ! Tes 2 billet(s) pour <Soirée> sont dans Mes billets.',
      buttonLabel: 'Voir mes billets',
      buttonUrl: 'https://vybeplatform.app/tickets',
    });
    const msg = send.mock.calls[0][0];
    expect(msg.to).toBe('a@b.c');
    expect(msg.subject).toBe('Tes billets pour <Soirée> sont prêts');
    expect(msg.text).toContain('https://vybeplatform.app/tickets');
    expect(msg.html).toContain('&lt;Soirée&gt;');
    expect(msg.html).not.toContain('<Soirée>');
    expect(msg.html).toContain('href="https://vybeplatform.app/tickets"');
  });

  it('sendPaymentReviewAlert : objet avec la référence et toutes les infos de rapprochement', async () => {
    await service.sendPaymentReviewAlert('team@vybe.app', {
      paymentRef: 'abc123', providerTxnId: 'SYS-9', amount: 20, currency: 'USD',
      buyerId: 'u1', buyerIdentifier: '+243810000000', eventTitle: 'Soirée',
      categories: 'VIP x2', reason: 'Stock repris entre-temps',
    });
    const msg = send.mock.calls[0][0];
    expect(msg.subject).toBe('[Vybe] Paiement à vérifier : abc123');
    for (const s of ['abc123', 'SYS-9', '20', 'USD', 'u1', '+243810000000', 'Soirée', 'VIP x2', 'Stock repris entre-temps']) {
      expect(msg.text).toContain(s);
    }
  });

  it('sendPaymentNotification : une erreur SendGrid est propagée', async () => {
    send.mockRejectedValueOnce(new Error('sendgrid down'));
    await expect(service.sendPaymentNotification('a@b.c', {
      subject: 's', heading: 'h', body: 'b', buttonLabel: 'l', buttonUrl: 'https://x',
    })).rejects.toThrow();
  });
```

Run : `npx jest src/sms src/mail`
Attendu : FAIL (méthodes absentes).

- [ ] **Step 2 : implémenter `SmsService.sendText`**

```ts
  // Texte libre (notifications de paiement). Même client/expéditeur que les OTP.
  async sendText(to: string, text: string): Promise<void> {
    await this.client.messages.create({
      body: text,
      from: this.config.get<string>('TWILIO_PHONE_NUMBER'),
      to,
    });
  }
```

- [ ] **Step 3 : implémenter les deux méthodes de `MailService`**

En haut du fichier, après les imports :

```ts
import type { PaymentEmail } from 'src/payments/payment-notification-text';

export interface PaymentReviewAlert {
  paymentRef: string;
  providerTxnId: string | null;
  amount: number;
  currency: string;
  buyerId: string;
  buyerIdentifier: string;
  eventTitle: string;
  categories: string;
  reason: string;
}

// Échappement HTML (titres d'événements saisis par les organisateurs).
const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
```

À la fin de la classe :

```ts
  // Notification de fin de paiement à l'acheteur (comptes sans téléphone). Même
  // gabarit que les autres mails Vybe. Lève en cas d'échec : l'appelant
  // (PaymentNotifier) journalise sans jamais casser le paiement.
  async sendPaymentNotification(to: string, email: PaymentEmail): Promise<void> {
    const msg = {
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: email.subject,
      text: `${email.body}\n\n${email.buttonLabel} : ${email.buttonUrl}`,
      html: `
<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0d0d0d;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:40px 0;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:16px;overflow:hidden;">
        <tr><td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:32px;">
          <h1 style="color:#fff;margin:0;font-size:22px;">${escapeHtml(email.heading)}</h1>
        </td></tr>
        <tr><td style="padding:32px 40px;">
          <p style="color:#ccc;font-size:15px;line-height:1.7;">${escapeHtml(email.body)}</p>
          <p style="text-align:center;margin:28px 0 0;">
            <a href="${escapeHtml(email.buttonUrl)}" style="display:inline-block;background:linear-gradient(135deg,#7B2FF7,#F107A3);color:#fff;text-decoration:none;font-weight:600;padding:12px 28px;border-radius:12px;">${escapeHtml(email.buttonLabel)}</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    };
    await sgMail.send(msg);
    this.logger.log(`Mail de paiement « ${email.heading} » envoyé à ${to}`);
  }

  // Alerte équipe : paiement accepté mais non honoré automatiquement (REVIEW).
  // Texte brut factuel : sert au rapprochement sur le portail Araka.
  async sendPaymentReviewAlert(to: string, a: PaymentReviewAlert): Promise<void> {
    const lines = [
      `Paiement à vérifier (REVIEW) — remboursement ou attribution manuelle.`,
      ``,
      `Référence Vybe (paymentRef) : ${a.paymentRef}`,
      `Référence Araka (providerTxnId) : ${a.providerTxnId ?? '—'}`,
      `Montant : ${a.amount} ${a.currency}`,
      `Acheteur : ${a.buyerId} (${a.buyerIdentifier})`,
      `Événement : ${a.eventTitle}`,
      `Catégories : ${a.categories}`,
      `Raison : ${a.reason}`,
    ];
    const text = lines.join('\n');
    await sgMail.send({
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: `[Vybe] Paiement à vérifier : ${a.paymentRef}`,
      text,
      html: `<pre style="font-family:monospace;font-size:14px;">${escapeHtml(text)}</pre>`,
    });
    this.logger.warn(`Alerte REVIEW envoyée pour ${a.paymentRef}`);
  }
```

Si ESLint signale un conflit entre ce `escapeHtml` de module et les `const escapeHtml` locaux déjà présents dans `sendContactMessage` / `sendPayoutClaimEmail` (variable masquée, `no-shadow`), renommer celui du module en `escapeHtmlText`, sans toucher aux méthodes existantes.

- [ ] **Step 4 : lancer les tests**

Run : `npx jest src/sms src/mail`
Attendu : PASS.

- [ ] **Step 5 : commit (si autorisé)**

```bash
npx eslint src/sms/sms.service.ts src/mail/mail.service.ts
git add src/sms/sms.service.ts src/sms/sms.service.spec.ts src/mail/mail.service.ts src/mail/mail.service.spec.ts
git commit -m "feat(notif): envoi SMS texte libre + mails de fin de paiement et alerte REVIEW"
```

---

### Task 8 : `PaymentNotifier` (canal, envoi unique, alerte équipe)

**Files :**
- Create : `src/payments/payment-notifier.service.ts`
- Create : `src/payments/payment-notifier.service.spec.ts`

**Interfaces :**
- Consomme :
  - `renderPaymentSms`, `renderPaymentEmail`, `isSingleGsmSms` (Task 6) ;
  - `SmsService.sendText`, `MailService.sendPaymentNotification`, `MailService.sendPaymentReviewAlert` (Task 7) ;
  - `prisma.paymentNotification` (Task 5).
- Produit :
  - `type ReviewReason = 'AMOUNT_MISMATCH' | 'STOCK_TAKEN' | 'UNEXPECTED_STATUS'`
  - `PaymentNotifier.notify(paymentRef: string, kind: 'PAID' | 'FAILED' | 'EXPIRED' | 'REVIEW', reviewReason?: ReviewReason): Promise<void>`. Cette méthode **ne rejette jamais**.

- [ ] **Step 1 : écrire les tests en échec**

```ts
import { Prisma } from '@prisma/client';
import { PaymentNotifier } from './payment-notifier.service';

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '5.22.0' });

describe('PaymentNotifier', () => {
  let prisma: any;
  let sms: { sendText: jest.Mock };
  let mail: { sendPaymentNotification: jest.Mock; sendPaymentReviewAlert: jest.Mock };
  let config: { get: jest.Mock };
  let notifier: PaymentNotifier;

  const order = (over: any = {}) => ({
    quantity: over.quantity ?? 2,
    chargedAmount: over.chargedAmount ?? 20,
    currency: 'USD',
    providerTxnId: 'SYS-9',
    user: {
      id: 'u1',
      email: 'email' in over ? over.email : 'a@b.c',
      phone: 'phone' in over ? over.phone : '+243810000000',
      isValid: over.isValid ?? true,
    },
    ticketCategory: { name: over.categoryName ?? 'VIP', event: { title: 'Fête à Kin' } },
  });

  beforeEach(() => {
    prisma = {
      order: { findMany: jest.fn().mockResolvedValue([order()]) },
      paymentNotification: {
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    sms = { sendText: jest.fn().mockResolvedValue(undefined) };
    mail = {
      sendPaymentNotification: jest.fn().mockResolvedValue(undefined),
      sendPaymentReviewAlert: jest.fn().mockResolvedValue(undefined),
    };
    config = {
      get: jest.fn((k: string) => ({ APP_PUBLIC_URL: 'https://vybeplatform.app', VYBE_TEAM_EMAIL: 'team@vybe.app' } as any)[k]),
    };
    notifier = new PaymentNotifier(prisma, sms as any, mail as any, config as any);
  });

  it('PAID, compte avec téléphone (et e-mail) → un SMS N1, ligne PaymentNotification réservée avant envoi', async () => {
    await notifier.notify('ref-1', 'PAID');
    expect(prisma.paymentNotification.create).toHaveBeenCalledWith({
      data: { paymentRef: 'ref-1', kind: 'PAID', channel: 'SMS' },
    });
    expect(sms.sendText).toHaveBeenCalledWith(
      '+243810000000',
      'Vybe : paiement confirme ! Tes 2 billet(s) pour Fete a Kin sont dans Mes billets : https://vybeplatform.app/tickets',
    );
    expect(mail.sendPaymentNotification).not.toHaveBeenCalled();
  });

  it('nombre de billets = somme des lignes du checkout', async () => {
    prisma.order.findMany.mockResolvedValue([order({ quantity: 2 }), order({ quantity: 3, categoryName: 'Standard' })]);
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText.mock.calls[0][1]).toContain('Tes 5 billet(s)');
  });

  it('compte sans téléphone → e-mail', async () => {
    prisma.order.findMany.mockResolvedValue([order({ phone: null })]);
    await notifier.notify('ref-1', 'PAID');
    expect(mail.sendPaymentNotification).toHaveBeenCalledWith('a@b.c', expect.objectContaining({ subject: 'Tes billets pour Fête à Kin sont prêts' }));
    expect(prisma.paymentNotification.create).toHaveBeenCalledWith({ data: { paymentRef: 'ref-1', kind: 'PAID', channel: 'EMAIL' } });
  });

  it('compte sans téléphone ni e-mail → rien', async () => {
    prisma.order.findMany.mockResolvedValue([order({ phone: null, email: null })]);
    await notifier.notify('ref-1', 'PAID');
    expect(prisma.paymentNotification.create).not.toHaveBeenCalled();
    expect(sms.sendText).not.toHaveBeenCalled();
  });

  it('compte supprimé (isValid=false) → rien', async () => {
    prisma.order.findMany.mockResolvedValue([order({ isValid: false })]);
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText).not.toHaveBeenCalled();
  });

  it('déjà notifié (P2002 : résolution concurrente) → pas de second envoi', async () => {
    prisma.paymentNotification.create.mockRejectedValue(p2002());
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText).not.toHaveBeenCalled();
  });

  it('FAILED après un EXPIRED déjà notifié → pas de N2', async () => {
    prisma.paymentNotification.findUnique.mockResolvedValue({ id: 'n1' });
    await notifier.notify('ref-1', 'FAILED');
    expect(prisma.paymentNotification.findUnique).toHaveBeenCalledWith({
      where: { paymentRef_kind: { paymentRef: 'ref-1', kind: 'EXPIRED' } },
    });
    expect(sms.sendText).not.toHaveBeenCalled();
  });

  it('PAID tardif après EXPIRED → N1 envoyé quand même', async () => {
    prisma.paymentNotification.findUnique.mockResolvedValue({ id: 'n1' }); // N3 déjà parti
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText).toHaveBeenCalledTimes(1);
  });

  it('échec Twilio → ligne passée en FAILED, notify ne rejette pas', async () => {
    sms.sendText.mockRejectedValue(new Error('twilio down'));
    await expect(notifier.notify('ref-1', 'EXPIRED')).resolves.toBeUndefined();
    expect(prisma.paymentNotification.update).toHaveBeenCalledWith({
      where: { paymentRef_kind: { paymentRef: 'ref-1', kind: 'EXPIRED' } },
      data: { status: 'FAILED', error: expect.stringContaining('twilio down') },
    });
  });

  it('erreur base (findMany) → notify ne rejette pas', async () => {
    prisma.order.findMany.mockRejectedValue(new Error('db'));
    await expect(notifier.notify('ref-1', 'PAID')).resolves.toBeUndefined();
  });

  it('REVIEW → N4 à l’acheteur ET alerte équipe (VYBE_TEAM_EMAIL), une seule fois', async () => {
    await notifier.notify('ref-1', 'REVIEW', 'STOCK_TAKEN');
    expect(sms.sendText.mock.calls[0][1]).toBe("Vybe : paiement recu pour Fete a Kin, verification en cours. Ton argent n'est pas perdu.");
    expect(prisma.paymentNotification.create).toHaveBeenCalledWith({ data: { paymentRef: 'ref-1', kind: 'REVIEW_TEAM', channel: 'EMAIL' } });
    expect(mail.sendPaymentReviewAlert).toHaveBeenCalledWith('team@vybe.app', expect.objectContaining({
      paymentRef: 'ref-1', providerTxnId: 'SYS-9', amount: 20, currency: 'USD',
      buyerId: 'u1', buyerIdentifier: '+243810000000', eventTitle: 'Fête à Kin',
      categories: 'VIP x2', reason: 'Places reprises entre-temps (paiement arrivé après expiration)',
    }));
  });

  it('REVIEW sans VYBE_TEAM_EMAIL → repli sur SENDGRID_FROM_EMAIL', async () => {
    config.get.mockImplementation((k: string) => ({ APP_PUBLIC_URL: 'https://vybeplatform.app', SENDGRID_FROM_EMAIL: 'noreply@vybe.app' } as any)[k]);
    await notifier.notify('ref-1', 'REVIEW', 'AMOUNT_MISMATCH');
    expect(mail.sendPaymentReviewAlert).toHaveBeenCalledWith('noreply@vybe.app', expect.objectContaining({ reason: 'Montant confirmé différent du montant attendu' }));
  });

  it('APP_PUBLIC_URL absent → défaut https://vybeplatform.app', async () => {
    config.get.mockReturnValue(undefined);
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText.mock.calls[0][1]).toContain('https://vybeplatform.app/tickets');
  });
});
```

Run : `npx jest src/payments/payment-notifier.service.spec.ts`
Attendu : FAIL (module introuvable).

- [ ] **Step 2 : implémenter (`src/payments/payment-notifier.service.ts`)**

```ts
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { SmsService } from 'src/sms/sms.service';
import { MailService } from 'src/mail/mail.service';
import {
  BuyerNotificationKind,
  isSingleGsmSms,
  PaymentNotificationVars,
  renderPaymentEmail,
  renderPaymentSms,
} from './payment-notification-text';

export type ReviewReason = 'AMOUNT_MISMATCH' | 'STOCK_TAKEN' | 'UNEXPECTED_STATUS';

const REVIEW_REASON_LABEL: Record<ReviewReason, string> = {
  AMOUNT_MISMATCH: 'Montant confirmé différent du montant attendu',
  STOCK_TAKEN: 'Places reprises entre-temps (paiement arrivé après expiration)',
  UNEXPECTED_STATUS: 'Paiement confirmé sur une commande dans un statut inattendu',
};

const DEFAULT_APP_PUBLIC_URL = 'https://vybeplatform.app';

// Notifie l'issue d'un paiement (spec 2026-12-12 §7). Appelé par
// PaymentsService.resolvePayment APRÈS les transitions en base. Ne rejette JAMAIS :
// une panne Twilio/SendGrid ne doit pas casser un paiement ni l'émission des billets.
// Envoi UNIQUE garanti par @@unique([paymentRef, kind]) : on réserve la ligne
// avant d'envoyer ; un appelant concurrent tombe sur P2002 et n'envoie rien.
@Injectable()
export class PaymentNotifier {
  private readonly logger = new Logger(PaymentNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  async notify(
    paymentRef: string,
    kind: BuyerNotificationKind,
    reviewReason?: ReviewReason,
  ): Promise<void> {
    try {
      const orders = await this.prisma.order.findMany({
        where: { paymentRef },
        select: {
          quantity: true,
          chargedAmount: true,
          currency: true,
          providerTxnId: true,
          user: { select: { id: true, email: true, phone: true, isValid: true } },
          ticketCategory: { select: { name: true, event: { select: { title: true } } } },
        },
      });
      if (orders.length === 0) return;

      await this.notifyBuyer(paymentRef, kind, orders);
      if (kind === 'REVIEW') {
        await this.alertTeam(paymentRef, reviewReason ?? 'UNEXPECTED_STATUS', orders);
      }
    } catch (err) {
      this.logger.warn(`Notification ${kind} (${paymentRef}) impossible : ${String(err)}`);
    }
  }

  private async notifyBuyer(
    paymentRef: string,
    kind: BuyerNotificationKind,
    orders: OrderRow[],
  ): Promise<void> {
    const user = orders[0].user;
    if (!user.isValid) return;

    // N2 après N3 : l'acheteur a déjà été prévenu que le paiement n'a pas été
    // confirmé à temps ; un refus tardif ne change rien pour lui.
    if (kind === 'FAILED') {
      const expiredSent = await this.prisma.paymentNotification.findUnique({
        where: { paymentRef_kind: { paymentRef, kind: 'EXPIRED' } },
      });
      if (expiredSent) return;
    }

    // Décision D1 : SMS dès que le compte a un téléphone, sinon e-mail.
    const channel = user.phone ? 'SMS' : user.email ? 'EMAIL' : null;
    if (!channel) return;
    if (!(await this.claim(paymentRef, kind, channel))) return;

    const vars = this.vars(orders);
    try {
      if (channel === 'SMS') {
        const text = renderPaymentSms(kind, vars);
        if (!isSingleGsmSms(text)) {
          this.logger.warn(`SMS ${kind} (${paymentRef}) > 1 segment GSM-7 (${text.length} car.) : facturé plusieurs SMS.`);
        }
        await this.sms.sendText(user.phone!, text);
      } else {
        await this.mail.sendPaymentNotification(user.email!, renderPaymentEmail(kind, vars));
      }
    } catch (err) {
      await this.markFailed(paymentRef, kind, err);
    }
  }

  private async alertTeam(
    paymentRef: string,
    reason: ReviewReason,
    orders: OrderRow[],
  ): Promise<void> {
    if (!(await this.claim(paymentRef, 'REVIEW_TEAM', 'EMAIL'))) return;
    const to =
      this.config.get<string>('VYBE_TEAM_EMAIL') ??
      this.config.get<string>('SENDGRID_FROM_EMAIL');
    if (!to) {
      await this.markFailed(paymentRef, 'REVIEW_TEAM', new Error('VYBE_TEAM_EMAIL et SENDGRID_FROM_EMAIL absents'));
      return;
    }
    const user = orders[0].user;
    try {
      await this.mail.sendPaymentReviewAlert(to, {
        paymentRef,
        providerTxnId: orders[0].providerTxnId,
        amount: orders.reduce((s, o) => s + o.chargedAmount, 0),
        currency: orders[0].currency,
        buyerId: user.id,
        buyerIdentifier: user.phone ?? user.email ?? '—',
        eventTitle: orders[0].ticketCategory.event.title,
        categories: orders.map((o) => `${o.ticketCategory.name} x${o.quantity}`).join(', '),
        reason: REVIEW_REASON_LABEL[reason],
      });
    } catch (err) {
      await this.markFailed(paymentRef, 'REVIEW_TEAM', err);
    }
  }

  // Réserve l'envoi ; false si un autre appelant l'a déjà fait (P2002).
  private async claim(
    paymentRef: string,
    kind: NotificationKind,
    channel: 'SMS' | 'EMAIL',
  ): Promise<boolean> {
    try {
      await this.prisma.paymentNotification.create({ data: { paymentRef, kind, channel } });
      return true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false;
      throw err;
    }
  }

  private async markFailed(paymentRef: string, kind: NotificationKind, err: unknown): Promise<void> {
    this.logger.warn(`Envoi ${kind} (${paymentRef}) échoué : ${String(err)}`);
    try {
      await this.prisma.paymentNotification.update({
        where: { paymentRef_kind: { paymentRef, kind } },
        data: { status: 'FAILED', error: String(err).slice(0, 500) },
      });
    } catch (e) {
      this.logger.warn(`Trace d'échec ${kind} (${paymentRef}) non écrite : ${String(e)}`);
    }
  }

  private vars(orders: OrderRow[]): PaymentNotificationVars {
    const base = (this.config.get<string>('APP_PUBLIC_URL') ?? DEFAULT_APP_PUBLIC_URL).replace(/\/+$/, '');
    return {
      eventTitle: orders[0].ticketCategory.event.title,
      ticketCount: orders.reduce((s, o) => s + o.quantity, 0),
      ticketsUrl: `${base}/tickets`,
      contactUrl: `${base}/contact`,
    };
  }
}

type NotificationKind = BuyerNotificationKind | 'REVIEW_TEAM';

type OrderRow = {
  quantity: number;
  chargedAmount: number;
  currency: string;
  providerTxnId: string | null;
  user: { id: string; email: string | null; phone: string | null; isValid: boolean };
  ticketCategory: { name: string; event: { title: string } };
};
```

- [ ] **Step 3 : lancer les tests**

Run : `npx jest src/payments/payment-notifier.service.spec.ts`
Attendu : PASS.

- [ ] **Step 4 : commit (si autorisé)**

```bash
npx eslint src/payments/payment-notifier.service.ts
git add src/payments/payment-notifier.service.ts src/payments/payment-notifier.service.spec.ts
git commit -m "feat(notif): PaymentNotifier — canal, envoi unique, alerte équipe REVIEW"
```

---

### Task 9 : Brancher le notifier dans `resolvePayment`

**Files :**
- Modify : `src/payments/payments.service.ts`
- Modify : `src/payments/payments.module.ts`
- Test : `src/payments/payments.service.spec.ts`

**Interfaces :**
- Consomme : `PaymentNotifier.notify` et `ReviewReason` (Task 8).
- Change : `fulfill()` renvoie `{ outcome, reviewReason? }` au lieu de `WebhookOutcome`. Signature publique de `resolvePayment` inchangée.

- [ ] **Step 1 : écrire les tests en échec (`payments.service.spec.ts`)**

Dans le `beforeEach`, déclarer `let notifier: { notify: jest.Mock };`, puis :

```ts
    notifier = { notify: jest.fn().mockResolvedValue(undefined) };
    service = new PaymentsService(prisma as unknown as PrismaService, provider, notifier as any);
```

(remplace l'actuel `service = new PaymentsService(prisma as unknown as PrismaService, provider);`).

Ajouter un `describe` à la fin du `describe` principal :

```ts
  describe('notifications de fin de paiement', () => {
    it('payé → notify(ref, PAID)', async () => {
      mockCheck('COMPLETED', '200');
      await service.resolvePayment(PAYMENT_REF);
      expect(notifier.notify).toHaveBeenCalledWith(PAYMENT_REF, 'PAID', undefined);
    });

    it('refusé → notify(ref, FAILED)', async () => {
      mockCheck('FAILED');
      await service.resolvePayment(PAYMENT_REF);
      expect(notifier.notify).toHaveBeenCalledWith(PAYMENT_REF, 'FAILED', undefined);
    });

    it('expiré par le reaper → notify(ref, EXPIRED)', async () => {
      mockCheck('PROCESSING');
      await service.resolvePayment(PAYMENT_REF, { expireStale: true });
      expect(notifier.notify).toHaveBeenCalledWith(PAYMENT_REF, 'EXPIRED', undefined);
    });

    it('toujours en attente (sans expireStale) → aucune notification', async () => {
      mockCheck('PROCESSING');
      await service.resolvePayment(PAYMENT_REF);
      expect(notifier.notify).not.toHaveBeenCalled();
    });

    it('divergence de montant → notify(ref, REVIEW, AMOUNT_MISMATCH)', async () => {
      mockCheck('COMPLETED', '999');
      await service.resolvePayment(PAYMENT_REF);
      expect(notifier.notify).toHaveBeenCalledWith(PAYMENT_REF, 'REVIEW', 'AMOUNT_MISMATCH');
    });

    it('EXPIRED payé tard mais stock reparti → notify(ref, REVIEW, STOCK_TAKEN)', async () => {
      prisma.order.findMany.mockResolvedValue([order({ paymentStatus: 'EXPIRED' })]);
      mockCheck('COMPLETED', '200');
      tx.$executeRaw.mockResolvedValue(0); // re-réservation impossible
      await service.resolvePayment(PAYMENT_REF);
      expect(notifier.notify).toHaveBeenCalledWith(PAYMENT_REF, 'REVIEW', 'STOCK_TAKEN');
    });

    it('un notifier qui rejette ne casse pas la résolution', async () => {
      notifier.notify.mockRejectedValue(new Error('boom'));
      mockCheck('COMPLETED', '200');
      await expect(service.resolvePayment(PAYMENT_REF)).resolves.toEqual(expect.objectContaining({ status: 'PAID' }));
    });
  });
```

Avant d'écrire ces tests, relire les tests existants `'refusé (DECLINED) …'` et `'EXPIRED et stock reparti → REVIEW …'`. Ils montrent comment le mock PawaPay exprime un refus et un « stock reparti » : réutiliser exactement les mêmes valeurs (`mockCheck('FAILED')` ou autre, et comment `$executeRaw` renvoie 0).

Run : `npx jest src/payments/payments.service.spec.ts -t "notifications"`
Attendu : FAIL (`notify` jamais appelé).

- [ ] **Step 2 : implémenter dans `src/payments/payments.service.ts`**

1. Imports et constructeur :

```ts
import { PaymentNotifier, ReviewReason } from './payment-notifier.service';
```

```ts
  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payment: PaymentProvider,
    private readonly notifier: PaymentNotifier,
  ) {}
```

2. Méthode privée (avant `log`) :

```ts
  // Notification de l'issue (SMS/e-mail), APRÈS commit des transitions. Lancée sans
  // l'attendre : la réponse au webhook / au poll ne doit pas attendre Twilio.
  // PaymentNotifier ne rejette jamais ; le .catch est une ceinture de sécurité.
  private notifyOutcome(
    paymentRef: string,
    outcome: WebhookOutcome,
    reviewReason?: ReviewReason,
  ): void {
    if (outcome === 'PENDING') return;
    void this.notifier
      .notify(paymentRef, outcome, reviewReason)
      .catch((err) => this.logger.warn(`Notification ${outcome} (${paymentRef}) : ${String(err)}`));
  }
```

3. Dans `resolvePayment`, ajouter un appel juste avant chaque `return` terminal :
   - branche DECLINED : `await this.fail(orders); this.notifyOutcome(paymentRef, 'FAILED'); return { paymentRef, status: 'FAILED' };`
   - branche expireStale : `await this.expire(orders); this.notifyOutcome(paymentRef, 'EXPIRED'); return { paymentRef, status: 'EXPIRED' };`
   - branche divergence : après le `logger.warn`, `this.notifyOutcome(paymentRef, 'REVIEW', 'AMOUNT_MISMATCH');`
   - fin de méthode : remplacer `return { paymentRef, status: await this.fulfill(orders) };` par :

```ts
    const { outcome, reviewReason } = await this.fulfill(orders);
    this.notifyOutcome(paymentRef, outcome, reviewReason);
    return { paymentRef, status: outcome };
```

4. Dans `fulfill` :
   - signature : `private async fulfill(orders: OrderWithEvent[]): Promise<{ outcome: WebhookOutcome; reviewReason?: ReviewReason }>` ;
   - déclarer `let reviewReason: ReviewReason | undefined;` à côté de `let outcome` ;
   - dans la branche « stock repris » (`affected === 0`) : `outcome = 'REVIEW'; reviewReason = 'STOCK_TAKEN';` ;
   - dans la branche « statut inattendu » : `outcome = 'REVIEW'; reviewReason ??= 'UNEXPECTED_STATUS';` ;
   - remplacer `return outcome;` par `return { outcome, reviewReason };`.

**Pourquoi c'est sûr en cas d'appels répétés :** `resolvePayment` peut être rappelé sur un paiement déjà terminé, par exemple un 2ᵉ webhook sur une commande `PAID`. Il notifie alors de nouveau la même issue, mais `PaymentNotifier` la bloque grâce à la contrainte d'unicité. On ne cherche donc pas à savoir quel appelant « a gagné » la transition.

5. `src/payments/payments.module.ts` :
   - importer `SmsModule` (`import { SmsModule } from 'src/sms/sms.module';`) et l'ajouter à `imports` (`MailModule` y est déjà) ;
   - importer `PaymentNotifier` et l'ajouter à `providers`.

- [ ] **Step 3 : lancer toute la suite paiement**

Run : `npx jest src/payments src/orders`
Attendu : PASS. Si un autre spec construit `PaymentsService` via `Test.createTestingModule` et échoue faute de `PaymentNotifier`, lui ajouter `{ provide: PaymentNotifier, useValue: { notify: jest.fn() } }`.

- [ ] **Step 4 : commit (si autorisé)**

```bash
npx eslint src/payments/payments.service.ts src/payments/payments.module.ts
git add src/payments/payments.service.ts src/payments/payments.service.spec.ts src/payments/payments.module.ts
git commit -m "feat(notif): notifier l'issue du paiement (PAID/FAILED/EXPIRED/REVIEW) en fin de resolvePayment"
```

---

### Task 10 : Vérification finale et documentation

**Files :**
- Modify : `CLAUDE.md` (section Config : `APP_PUBLIC_URL` ; section Event/paiement : une ligne sur les notifications)

- [ ] **Step 1 : documenter `APP_PUBLIC_URL` dans `CLAUDE.md`**

Dans la phrase « Paiement (module `payments`…) » de la section Config, ajouter après la mention de `PAYMENT_PENDING_TTL_MINUTES` :

```
`APP_PUBLIC_URL` (URL publique du front, ex. `https://vybeplatform.app`, défaut identique ; sert aux liens `/tickets` et `/contact` des SMS/e-mails de fin de paiement envoyés par `PaymentNotifier` — SMS si le compte a un téléphone, sinon e-mail ; envoi unique via la table `PaymentNotification` ; alerte `VYBE_TEAM_EMAIL` sur REVIEW)
```

- [ ] **Step 2 : suite complète, compilation et lint**

```bash
npx jest 2>&1 | tail -6
npx tsc --noEmit -p tsconfig.json
npx eslint src/orders src/payments src/sms src/mail src/common
```

Attendu :
- Jest vert (le nombre de tests a augmenté) ;
- `tsc` sans erreur ;
- ESLint sans **erreur**. Les warnings `no-floating-promises` et `no-unsafe-argument` préexistants sont tolérés.

- [ ] **Step 3 : vérifier qu'aucune migration n'a été appliquée par erreur**

Run : `git status --short prisma/`
Attendu : uniquement `schema.prisma` et le dossier `20261213120000_payment_notification`. Aucun `migrate` n'a été lancé contre Neon.

- [ ] **Step 4 : commit (si autorisé)**

```bash
git add CLAUDE.md
git commit -m "docs: APP_PUBLIC_URL et notifications de fin de paiement"
```

---

## À faire par Samuel (jamais par l'exécutant du plan)

Toutes ces actions touchent une base de données ou la production. L'exécutant du plan (Claude ou un sous-agent) ne les lance **pas** : il s'arrête à des fichiers prêts, testés en local avec Prisma mocké. Ordre à suivre une fois les plans back **et** front terminés.

### 1. Contrôle visuel en local, sur une base de dev à toi

Jamais sur Neon partagée ni sur la prod : le `.env` local pointe sur la prod, et au démarrage du back les crons reaper et purge écrivent dans la base.

1. Dans `/Users/user/vybe`, faire pointer `DATABASE_URL` vers ta base de dev.
2. Appliquer les migrations sur cette base :
   ```bash
   npx prisma migrate deploy
   ```
3. Lancer le back (`npm run start:dev`), puis le front (`npm run dev` dans `/Users/user/vybeFrontend`).
4. Vérifier (détail dans le plan front, Task 5 Step 2) : écran PIN immédiat, carte « Paiement en cours » dans *Mes billets*, « Réessayer » avec le bon panier, pas de compteur, tutoiement, écran « Paiement réussi 🎉 » conservé.

### 2. Git

5. Relire les diffs, commiter si ce n'est pas déjà fait, pousser `feat/paiement-non-bloquant` dans les deux dépôts, ouvrir les deux PR. Ne pas les fusionner avant la fin de l'étape 3.

### 3. Staging (`https://vybe-staging.onrender.com`)

6. Variables d'env Render du service staging : `PAYMENT_PENDING_TTL_MINUTES=10`, `APP_PUBLIC_URL` (URL du front staging), et vérifier que `VYBE_TEAM_EMAIL` est défini.
7. Base de staging : voir d'abord ce qui reste à appliquer (lecture seule), puis appliquer :
   ```bash
   npx prisma migrate status
   npx prisma migrate deploy
   ```
   Cette branche apporte **deux** migrations : `20261213120000_payment_notification` et `20261215090000_order_user_created_index` (index `Order(userId, createdAt)`, ajouté le 2026-12-15).
   ⚠️ `migrate deploy` applique **toutes** les migrations en attente, pas seulement celles de cette branche. Si `migrate status` en liste d'autres (par exemple `20261019163914_agent_code_enc`), décider avant de lancer.
8. Déployer back et front de staging ensemble.
9. Vérifier le tarif Twilio des SMS vers la RDC.
10. Test de bout en bout (spec §11) : un paiement réussi, un refus (PIN faux) et un abandon (expiration au bout de 10 à 15 min). Dans les trois cas, vérifier le SMS ou l'e-mail reçu et la carte dans *Mes billets*.

### 4. Production

11. Variables d'env Render de prod : `PAYMENT_PENDING_TTL_MINUTES=10`, `APP_PUBLIC_URL=https://vybeplatform.app`, et vérifier que `VYBE_TEAM_EMAIL` est défini.
12. Base de prod : même séquence qu'en staging, avec le même avertissement.
    ```bash
    npx prisma migrate status
    npx prisma migrate deploy
    ```
    La migration `20261019163914_agent_code_enc` (code agent visible) n'est toujours pas appliquée en prod d'après `CLAUDE.md` : `migrate deploy` l'appliquera en même temps. Si tu ne veux pas, il faut d'abord régler ce point.
13. Fusionner les deux PR et déployer back **et** front ensemble : le front attend le statut `EXPIRED` et la route `/me/checkouts`.
14. Refaire un achat réel de faible montant et vérifier le SMS reçu.

### Hors code, toujours en suspens

- Confirmer les objets des e-mails (provisoires dans le spec §7.5).
- Page *Confidentialité* : citer Twilio et SendGrid comme sous-traitants (RGPD et Code du numérique RDC, spec §7.6).
- Questions à Araka : durée de validité d'une demande de PIN, existence d'un remboursement par API.
- Rappels prod déjà connus (`CLAUDE.md`) : scan antivirus des PDF, secret du webhook Araka.
