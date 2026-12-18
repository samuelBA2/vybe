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

export type ReviewReason =
  | 'AMOUNT_MISMATCH'
  | 'STOCK_TAKEN'
  | 'UNEXPECTED_STATUS';

const REVIEW_REASON_LABEL: Record<ReviewReason, string> = {
  AMOUNT_MISMATCH: 'Montant confirmé différent du montant attendu',
  STOCK_TAKEN: 'Places reprises entre-temps (paiement arrivé après expiration)',
  UNEXPECTED_STATUS:
    'Paiement confirmé sur une commande dans un statut inattendu',
};

const DEFAULT_APP_PUBLIC_URL = 'https://vybeplatform.app';

type NotificationKind = BuyerNotificationKind | 'REVIEW_TEAM';

type OrderRow = {
  quantity: number;
  chargedAmount: number;
  currency: string;
  providerTxnId: string | null;
  user: {
    id: string;
    email: string | null;
    phone: string | null;
    isValid: boolean;
  };
  ticketCategory: { name: string; event: { title: string } };
};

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
      const orders: OrderRow[] = await this.prisma.order.findMany({
        where: { paymentRef },
        select: {
          quantity: true,
          chargedAmount: true,
          currency: true,
          providerTxnId: true,
          user: {
            select: { id: true, email: true, phone: true, isValid: true },
          },
          ticketCategory: {
            select: { name: true, event: { select: { title: true } } },
          },
        },
      });
      if (orders.length === 0) return;

      // REVIEW : alerte équipe D'ABORD et isolée. Une erreur côté acheteur ne doit
      // jamais faire sauter l'alerte (paiement encaissé à résoudre à la main), et
      // une erreur côté équipe ne doit pas priver l'acheteur de son message.
      if (kind === 'REVIEW') {
        try {
          await this.alertTeam(
            paymentRef,
            reviewReason ?? 'UNEXPECTED_STATUS',
            orders,
          );
        } catch (err) {
          this.logger.warn(
            `Alerte équipe REVIEW (${paymentRef}) impossible : ${String(err)}`,
          );
        }
      }
      await this.notifyBuyer(paymentRef, kind, orders);
    } catch (err) {
      this.logger.warn(
        `Notification ${kind} (${paymentRef}) impossible : ${String(err)}`,
      );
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
          this.logger.warn(
            `SMS ${kind} (${paymentRef}) > 1 segment GSM-7 (${text.length} car.) : facturé plusieurs SMS.`,
          );
        }
        await this.sms.sendText(user.phone!, text);
      } else {
        await this.mail.sendPaymentNotification(
          user.email!,
          renderPaymentEmail(kind, vars),
        );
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
      await this.markFailed(
        paymentRef,
        'REVIEW_TEAM',
        new Error('VYBE_TEAM_EMAIL et SENDGRID_FROM_EMAIL absents'),
      );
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
        categories: orders
          .map((o) => `${o.ticketCategory.name} x${o.quantity}`)
          .join(', '),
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
      await this.prisma.paymentNotification.create({
        data: { paymentRef, kind, channel },
      });
      return true;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return false;
      }
      throw err;
    }
  }

  private async markFailed(
    paymentRef: string,
    kind: NotificationKind,
    err: unknown,
  ): Promise<void> {
    this.logger.warn(`Envoi ${kind} (${paymentRef}) échoué : ${String(err)}`);
    try {
      await this.prisma.paymentNotification.update({
        where: { paymentRef_kind: { paymentRef, kind } },
        data: { status: 'FAILED', error: String(err).slice(0, 500) },
      });
    } catch (e) {
      this.logger.warn(
        `Trace d'échec ${kind} (${paymentRef}) non écrite : ${String(e)}`,
      );
    }
  }

  private vars(orders: OrderRow[]): PaymentNotificationVars {
    const base = (
      this.config.get<string>('APP_PUBLIC_URL') ?? DEFAULT_APP_PUBLIC_URL
    ).replace(/\/+$/, '');
    return {
      eventTitle: orders[0].ticketCategory.event.title,
      ticketCount: orders.reduce((s, o) => s + o.quantity, 0),
      ticketsUrl: `${base}/tickets`,
      contactUrl: `${base}/contact`,
    };
  }
}
