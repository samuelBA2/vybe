/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument */
import { Prisma } from '@prisma/client';
import { PaymentNotifier } from './payment-notifier.service';

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('unique', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });

describe('PaymentNotifier', () => {
  let prisma: any;
  let sms: { sendText: jest.Mock };
  let mail: {
    sendPaymentNotification: jest.Mock;
    sendPaymentReviewAlert: jest.Mock;
  };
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
    ticketCategory: {
      name: over.categoryName ?? 'VIP',
      event: { title: 'Fête à Kin' },
    },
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
      get: jest.fn(
        (k: string) =>
          ({
            APP_PUBLIC_URL: 'https://vybeplatform.app',
            VYBE_TEAM_EMAIL: 'team@vybe.app',
          })[k],
      ),
    };
    notifier = new PaymentNotifier(
      prisma,
      sms as any,
      mail as any,
      config as any,
    );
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
    prisma.order.findMany.mockResolvedValue([
      order({ quantity: 2 }),
      order({ quantity: 3, categoryName: 'Standard' }),
    ]);
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText.mock.calls[0][1]).toContain('Tes 5 billet(s)');
  });

  it('compte sans téléphone → e-mail', async () => {
    prisma.order.findMany.mockResolvedValue([order({ phone: null })]);
    await notifier.notify('ref-1', 'PAID');
    expect(mail.sendPaymentNotification).toHaveBeenCalledWith(
      'a@b.c',
      expect.objectContaining({
        subject: 'Tes billets pour Fête à Kin sont prêts',
      }),
    );
    expect(prisma.paymentNotification.create).toHaveBeenCalledWith({
      data: { paymentRef: 'ref-1', kind: 'PAID', channel: 'EMAIL' },
    });
  });

  it('compte sans téléphone ni e-mail → rien', async () => {
    prisma.order.findMany.mockResolvedValue([
      order({ phone: null, email: null }),
    ]);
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
    expect(sms.sendText.mock.calls[0][1]).toBe(
      "Vybe : paiement recu pour Fete a Kin, verification en cours. Ton argent n'est pas perdu.",
    );
    expect(prisma.paymentNotification.create).toHaveBeenCalledWith({
      data: { paymentRef: 'ref-1', kind: 'REVIEW_TEAM', channel: 'EMAIL' },
    });
    expect(mail.sendPaymentReviewAlert).toHaveBeenCalledWith(
      'team@vybe.app',
      expect.objectContaining({
        paymentRef: 'ref-1',
        providerTxnId: 'SYS-9',
        amount: 20,
        currency: 'USD',
        buyerId: 'u1',
        buyerIdentifier: '+243810000000',
        eventTitle: 'Fête à Kin',
        categories: 'VIP x2',
        reason:
          'Places reprises entre-temps (paiement arrivé après expiration)',
      }),
    );
  });

  it('REVIEW (m14) : alerte équipe envoyée AVANT le message acheteur', async () => {
    await notifier.notify('ref-1', 'REVIEW', 'STOCK_TAKEN');
    expect(mail.sendPaymentReviewAlert).toHaveBeenCalledTimes(1);
    expect(sms.sendText).toHaveBeenCalledTimes(1);
    const [teamAt] = mail.sendPaymentReviewAlert.mock.invocationCallOrder;
    const [buyerAt] = sms.sendText.mock.invocationCallOrder;
    expect(teamAt).toBeLessThan(buyerAt);
  });

  it('REVIEW (m14) : erreur base côté acheteur (hors P2002) → alerte équipe quand même', async () => {
    prisma.paymentNotification.create.mockImplementation(({ data }: any) =>
      data.kind === 'REVIEW'
        ? Promise.reject(new Error('db acheteur'))
        : Promise.resolve({}),
    );
    await expect(
      notifier.notify('ref-1', 'REVIEW', 'AMOUNT_MISMATCH'),
    ).resolves.toBeUndefined();
    expect(mail.sendPaymentReviewAlert).toHaveBeenCalledTimes(1);
    expect(sms.sendText).not.toHaveBeenCalled();
  });

  it('REVIEW (m14) : erreur base côté équipe (hors P2002) → message acheteur quand même', async () => {
    prisma.paymentNotification.create.mockImplementation(({ data }: any) =>
      data.kind === 'REVIEW_TEAM'
        ? Promise.reject(new Error('db équipe'))
        : Promise.resolve({}),
    );
    await expect(
      notifier.notify('ref-1', 'REVIEW', 'AMOUNT_MISMATCH'),
    ).resolves.toBeUndefined();
    expect(mail.sendPaymentReviewAlert).not.toHaveBeenCalled();
    expect(sms.sendText).toHaveBeenCalledTimes(1);
  });

  it('REVIEW sans VYBE_TEAM_EMAIL → repli sur SENDGRID_FROM_EMAIL', async () => {
    config.get.mockImplementation(
      (k: string) =>
        ({
          APP_PUBLIC_URL: 'https://vybeplatform.app',
          SENDGRID_FROM_EMAIL: 'noreply@vybe.app',
        })[k],
    );
    await notifier.notify('ref-1', 'REVIEW', 'AMOUNT_MISMATCH');
    expect(mail.sendPaymentReviewAlert).toHaveBeenCalledWith(
      'noreply@vybe.app',
      expect.objectContaining({
        reason: 'Montant confirmé différent du montant attendu',
      }),
    );
  });

  it('APP_PUBLIC_URL absent → défaut https://vybeplatform.app', async () => {
    config.get.mockReturnValue(undefined);
    await notifier.notify('ref-1', 'PAID');
    expect(sms.sendText.mock.calls[0][1]).toContain(
      'https://vybeplatform.app/tickets',
    );
  });
});
