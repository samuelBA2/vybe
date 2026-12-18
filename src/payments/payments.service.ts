import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma, $Enums } from '@prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { PAYMENT_PROVIDER } from './payment-provider.interface';
import { PaymentNotifier, ReviewReason } from './payment-notifier.service';
import type {
  PaymentProvider,
  WebhookRequestContext,
} from './payment-provider.interface';

// Tolérance de comparaison des montants (USD à 2 décimales ; CDF entier). Au-delà,
// on considère qu'il y a divergence entre le montant confirmé et Σ chargedAmount.
const AMOUNT_EPSILON = 0.01; // USD 1 centime = CDF 22,50 (≈ 23 CDF)

// Résumé agrégé renvoyé au fournisseur (ACK 200) après traitement du callback,
// ou au reaper. EXPIRED : PENDING abandonné/timeout expiré par le reaper.
type WebhookOutcome = 'PAID' | 'FAILED' | 'REVIEW' | 'PENDING' | 'EXPIRED';

// Forme (partielle) d'une commande chargée avec sa catégorie + événement.
type OrderWithEvent = {
  id: string;
  ticketCategoryId: string;
  quantity: number;
  chargedAmount: number;
  organizerAmount: number;
  platformFee: number;
  currency: $Enums.Currency;
  paymentStatus: $Enums.PaymentStatus;
  ticketCategory: { event: { id: string; endDate: Date; createdById: string } };
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payment: PaymentProvider,
    private readonly notifier: PaymentNotifier,
  ) {}

  // Traite un callback fournisseur. On ne se fie JAMAIS au seul callback :
  // signature d'abord (fail-closed 401), puis re-vérification serveur via
  // checkStatus (= source de vérité), puis transition atomique + idempotente.
  async handleWebhook(
    rawBody: string,
    headers: Record<string, string>,
    context?: WebhookRequestContext,
  ): Promise<{ paymentRef: string; status: WebhookOutcome }> {
    // 1) Authenticité du callback. `context` (méthode/chemin/authority) permet de
    // vérifier une signature qui couvre des composants dérivés (prod PawaPay).
    // On NE rejette PLUS un callback dont la signature n'est pas vérifiable : la
    // confirmation réelle passe TOUJOURS par checkStatus (appel authentifié au
    // fournisseur = source de vérité, cf. resolvePayment), donc un faux callback ne
    // peut jamais valider un paiement que le fournisseur n'a pas confirmé. Une
    // signature invalide ne fait que déléguer la confirmation à checkStatus au lieu
    // de perdre le callback (le fournisseur ne le rejoue pas) ; on la trace.
    const signatureOk = this.payment.verifyWebhookSignature(
      rawBody,
      headers,
      context,
    );

    // 2) Extraire NOTRE référence. PawaPay envoie `depositId` ; l'ancienne API
    // Araka `originatingTransactionId` ; l'API Araka v1 enveloppe le callback
    // et renvoie notre référence dans `data.externalReference`.
    let parsed: {
      depositId?: string;
      originatingTransactionId?: string;
      data?: { externalReference?: string };
    };
    try {
      parsed = JSON.parse(rawBody) as typeof parsed;
    } catch {
      throw new BadRequestException('Corps de webhook illisible.');
    }
    const paymentRef =
      parsed.depositId ||
      parsed.originatingTransactionId ||
      parsed.data?.externalReference;
    if (!paymentRef) {
      throw new BadRequestException(
        'Référence de paiement absente du webhook.',
      );
    }

    if (!signatureOk) {
      this.logger.warn(
        `Webhook à signature non vérifiée (ref ${paymentRef}) : confirmation déléguée à checkStatus (source de vérité). Un faux callback ne peut pas valider un paiement.`,
      );
    }

    // Trace d'audit (ne doit jamais casser le traitement).
    await this.log(paymentRef, rawBody);

    // Cœur de résolution (partagé avec le reaper). Sur non-paiement, le webhook
    // ne tranche pas (attend le prochain callback) → pas d'expiration ici.
    return this.resolvePayment(paymentRef);
  }

  // Re-vérifie côté serveur (source de vérité) et fait converger les commandes d'un
  // checkout. Utilisé par le webhook ET le reaper. `expireStale` (reaper) : sur
  // non-paiement, expire les commandes PENDING (EXPIRED + stock relâché) au lieu de
  // les laisser en attente. Un paiement confirmé est toujours honoré (re-honore même
  // une commande déjà EXPIRED si le stock est encore là).
  async resolvePayment(
    paymentRef: string,
    opts?: { expireStale?: boolean },
  ): Promise<{ paymentRef: string; status: WebhookOutcome }> {
    // Re-vérification serveur = source de vérité (jamais le seul callback).
    const check = await this.payment.checkStatus(paymentRef);

    // Charger toutes les commandes du checkout (catégorie + événement).
    const orders = (await this.prisma.order.findMany({
      where: { paymentRef },
      include: { ticketCategory: { include: { event: true } } },
    })) as unknown as OrderWithEvent[];
    if (orders.length === 0) {
      throw new NotFoundException(
        'Aucune commande pour cette référence de paiement.',
      );
    }

    // Refusé : commandes PENDING → FAILED + stock relâché. On ne notifie que si
    // NOUS avons fait la transition (sinon un appelant concurrent a déjà tranché,
    // ex. PAID : jamais de N2 après N1).
    if (check.status === 'DECLINED') {
      const changed = await this.fail(orders);
      if (changed > 0) this.notifyOutcome(paymentRef, 'FAILED');
      return { paymentRef, status: 'FAILED' };
    }

    // Ni approuvé ni refusé (PROCESSING/NOT_FOUND).
    if (check.status !== 'APPROVED' && check.status !== 'ACCEPTED') {
      if (opts?.expireStale) {
        // Reaper : le paiement traîne au-delà du TTL sans être confirmé → on libère
        // le stock. EXPIRED (≠ FAILED) : un paiement tardif pourra re-honorer.
        // Notification seulement si la transition a eu lieu : si le webhook/poll a
        // payé pendant notre checkStatus, count = 0 → pas de N3 après N1.
        const changed = await this.expire(orders);
        if (changed > 0) this.notifyOutcome(paymentRef, 'EXPIRED');
        return { paymentRef, status: 'EXPIRED' };
      }
      return { paymentRef, status: 'PENDING' };
    }

    // Approuvé : contrôle anti-divergence si le fournisseur expose le montant.
    const expectedCharged = orders.reduce((s, o) => s + o.chargedAmount, 0);
    if (
      check.amount !== undefined &&
      Math.abs(check.amount - expectedCharged) > AMOUNT_EPSILON
    ) {
      // Paiement accepté mais montant incohérent : résolution manuelle (jamais de
      // billet/ledger sur un montant douteux). Un paiement accepté ne reste jamais
      // sans résolution → REVIEW.
      const { count } = await this.prisma.order.updateMany({
        where: { paymentRef, paymentStatus: { in: ['PENDING', 'EXPIRED'] } },
        data: { paymentStatus: 'REVIEW' },
      });
      this.logger.warn(
        `Divergence de montant (paymentRef=${paymentRef}) : confirmé=${check.amount} attendu=${expectedCharged} → REVIEW.`,
      );
      // Déjà passé en REVIEW par un appelant concurrent → il a déjà notifié.
      if (count > 0) {
        this.notifyOutcome(paymentRef, 'REVIEW', 'AMOUNT_MISMATCH');
      }
      return { paymentRef, status: 'REVIEW' };
    }

    // Paiement confirmé conforme : générer billets + ledger, passer PAID.
    const { outcome, reviewReason } = await this.fulfill(orders);
    this.notifyOutcome(paymentRef, outcome, reviewReason);
    return { paymentRef, status: outcome };
  }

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
      .catch((err) =>
        this.logger.warn(
          `Notification ${outcome} (${paymentRef}) : ${String(err)}`,
        ),
      );
  }

  // Transition PAID atomique de toutes les commandes du checkout. Idempotent :
  // les commandes déjà PAID sont ignorées. Une commande EXPIRED (stock relâché par
  // le reaper) est re-honorée si le stock est de nouveau disponible, sinon REVIEW.
  //
  // Idempotent sous concurrence (callback + poll auto-vérifiant + reaper peuvent
  // résoudre le MÊME paymentRef en parallèle) : la transition vers PAID est un
  // `updateMany` CONDITIONNEL sur le statut attendu. Le verrou de ligne Postgres
  // sérialise les appelants ; seul celui dont `count === 1` a effectué la transition
  // émet billets + ledger (via `settle`). Sans cette garde, deux résolutions
  // concurrentes créeraient des billets EN DOUBLE et créditeraient le ledger DEUX FOIS.
  private async fulfill(
    orders: OrderWithEvent[],
  ): Promise<{ outcome: WebhookOutcome; reviewReason?: ReviewReason }> {
    let outcome: WebhookOutcome = 'PAID';
    let reviewReason: ReviewReason | undefined;
    await this.prisma.$transaction(async (tx) => {
      for (const order of orders) {
        if (order.paymentStatus === 'PAID') continue; // déjà honorée (idempotence)

        if (order.paymentStatus === 'EXPIRED') {
          // Claim atomique EXPIRED→PAID : un seul appelant concurrent gagne.
          const { count } = await tx.order.updateMany({
            where: { id: order.id, paymentStatus: 'EXPIRED' },
            data: { paymentStatus: 'PAID' },
          });
          if (count === 0) continue; // déjà honorée/traitée par un autre appelant
          // On a claimé : re-réserver le stock relâché par le reaper.
          const affected = await tx.$executeRaw`
          UPDATE "TicketCategory"
          SET "soldCount" = "soldCount" + ${order.quantity}
          WHERE "id" = ${order.ticketCategoryId}
          AND ("totalStock" IS NULL OR "soldCount" + ${order.quantity} <= "totalStock")`;
          if (affected === 0) {
            // Stock repris entre-temps : paiement accepté non honorable → REVIEW
            // (on annule notre claim PAID posé juste au-dessus).
            await tx.order.updateMany({
              where: { id: order.id, paymentStatus: 'PAID' },
              data: { paymentStatus: 'REVIEW' },
            });
            outcome = 'REVIEW';
            reviewReason = 'STOCK_TAKEN';
            continue;
          }
        } else if (order.paymentStatus === 'PENDING') {
          // Claim atomique PENDING→PAID : un seul appelant concurrent gagne.
          const { count } = await tx.order.updateMany({
            where: { id: order.id, paymentStatus: 'PENDING' },
            data: { paymentStatus: 'PAID' },
          });
          if (count === 0) continue; // déjà honorée en concurrence → pas de double émission
        } else {
          // Statut inattendu (FAILED/REVIEW…) pour un paiement confirmé : à résoudre.
          await tx.order.updateMany({
            where: { id: order.id, paymentStatus: order.paymentStatus },
            data: { paymentStatus: 'REVIEW' },
          });
          outcome = 'REVIEW';
          reviewReason ??= 'UNEXPECTED_STATUS';
          continue;
        }

        // Claim gagné (statut déjà passé à PAID) → émettre billets + ledger
        // EXACTEMENT une fois.
        await this.settle(tx, order);
      }
    });
    return { outcome, reviewReason };
  }

  // Émet billets + 2 écritures ledger pour UNE commande dont la transition vers
  // PAID vient d'être remportée par l'appelant (le claim conditionnel de `fulfill`).
  // Ne touche PLUS au statut : c'est le claim qui l'a passé à PAID (garde d'unicité).
  private async settle(
    tx: Prisma.TransactionClient,
    order: OrderWithEvent,
  ): Promise<void> {
    const event = order.ticketCategory.event;

    const tickets = Array.from({ length: order.quantity }, () => ({
      orderId: order.id,
      ticketCategoryId: order.ticketCategoryId,
      qrToken: randomUUID(),
      expiresAt: event.endDate,
    }));
    await tx.ticket.createMany({ data: tickets });

    // Ledger (écrit dans la devise de la commande). Option A : la ligne PLATFORM
    // porte le userId de l'organisateur (account=PLATFORM la distingue ; le revenu
    // plateforme = SUM(account=PLATFORM), le solde organisateur = SUM(account=ORGANIZER)).
    await tx.ledgerEntry.createMany({
      data: [
        {
          account: 'ORGANIZER',
          userId: event.createdById,
          type: 'SALE_ORGANIZER',
          amount: order.organizerAmount,
          currency: order.currency,
          orderId: order.id,
          eventId: event.id,
        },
        {
          account: 'PLATFORM',
          userId: event.createdById,
          type: 'SALE_PLATFORM',
          amount: order.platformFee,
          currency: order.currency,
          orderId: order.id,
          eventId: event.id,
        },
      ],
    });
  }

  // Paiement refusé : commandes PENDING → FAILED + stock relâché. Les commandes
  // EXPIRED ont déjà relâché leur stock (reaper) : simple passage FAILED.
  //
  // Idempotent sous concurrence (callback + poll auto-vérifiant + reaper peuvent
  // résoudre le MÊME paymentRef en parallèle) : la transition d'état est faite par
  // un `updateMany` CONDITIONNEL (`paymentStatus: 'PENDING'`). Le verrou de ligne
  // Postgres sérialise les appelants ; seul celui dont `count === 1` a réellement
  // effectué la transition relâche le stock → jamais de double décrément. On ne se
  // fie donc PAS au statut du snapshot `order` (potentiellement périmé).
  // Renvoie le nombre de commandes réellement passées à FAILED (0 = rien à notifier).
  private async fail(orders: OrderWithEvent[]): Promise<number> {
    let changed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const order of orders) {
        const { count } = await tx.order.updateMany({
          where: { id: order.id, paymentStatus: 'PENDING' },
          data: { paymentStatus: 'FAILED' },
        });
        if (count === 1) {
          // Nous seuls avons fait passer cette commande de PENDING à FAILED :
          // relâchement du stock réservé, exactement une fois.
          await tx.$executeRaw`
          UPDATE "TicketCategory"
          SET "soldCount" = "soldCount" - ${order.quantity}
          WHERE "id" = ${order.ticketCategoryId}`;
          changed += count;
          continue;
        }
        // Sinon : une commande EXPIRED (stock déjà relâché par le reaper) passe
        // FAILED sans re-relâcher. Les autres statuts (PAID/REVIEW/déjà FAILED)
        // ne matchent aucun WHERE → laissés intacts.
        const expired = await tx.order.updateMany({
          where: { id: order.id, paymentStatus: 'EXPIRED' },
          data: { paymentStatus: 'FAILED' },
        });
        changed += expired.count;
      }
    });
    return changed;
  }

  // Reaper : commandes PENDING abandonnées → EXPIRED + stock relâché. Idempotent
  // (même raisonnement que `fail`) : seul l'appelant dont l'`updateMany`
  // PENDING→EXPIRED a `count === 1` relâche le stock. Les commandes déjà EXPIRED
  // (stock déjà relâché) ou terminales ne matchent pas → ignorées.
  // Renvoie le nombre de commandes réellement passées à EXPIRED (0 = rien à notifier).
  private async expire(orders: OrderWithEvent[]): Promise<number> {
    let changed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const order of orders) {
        const { count } = await tx.order.updateMany({
          where: { id: order.id, paymentStatus: 'PENDING' },
          data: { paymentStatus: 'EXPIRED' },
        });
        if (count === 1) {
          await tx.$executeRaw`
          UPDATE "TicketCategory"
          SET "soldCount" = "soldCount" - ${order.quantity}
          WHERE "id" = ${order.ticketCategoryId}`;
          changed += count;
        }
      }
    });
    return changed;
  }

  private async log(paymentRef: string, rawBody: string): Promise<void> {
    try {
      await this.prisma.paymentProviderLog.create({
        data: {
          paymentRef,
          direction: 'WEBHOOK',
          requestBody: JSON.parse(rawBody) as object,
          status: 'RECEIVED',
        },
      });
    } catch (err) {
      this.logger.warn(
        `PaymentProviderLog (WEBHOOK) non écrit: ${String(err)}`,
      );
    }
  }
}
