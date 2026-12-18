import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';
import sgMail from '@sendgrid/mail';

jest.mock('@sendgrid/mail', () => ({
  __esModule: true,
  default: {
    setApiKey: jest.fn(),
    send: jest.fn().mockResolvedValue(undefined),
  },
}));

describe('MailService — événements', () => {
  let service: MailService;
  const send = (sgMail as any).send as jest.Mock;

  beforeEach(() => {
    send.mockClear();
    // Config factice : lit les variables d'environnement (comportement identique au run réel).
    const config = {
      get: (key: string) => process.env[key],
    } as unknown as ConfigService;
    service = new MailService(config);
  });

  it('sendEventModerationEmail envoie un mail contenant le titre, l’affiche et les liens', async () => {
    await service.sendEventModerationEmail({
      to: 'team@vybe.app',
      title: 'Soirée Test',
      description: 'desc',
      startDate: new Date('2030-01-01T20:00:00Z'),
      endDate: new Date('2030-01-01T23:00:00Z'),
      location: 'Kinshasa',
      gpsLat: null,
      gpsLng: null,
      category: 'CONCERT',
      dressCode: null,
      purchaseDeadline: new Date('2030-01-01T18:00:00Z'),
      creatorLabel: 'user-123',
      posterUrl: 'https://cdn/affiche.png',
      totalCapacity: 50000,
      ticketCategories: [
        {
          name: 'VIP',
          price: 100,
          ticketDesignUrl: 'https://cdn/vip.png',
          totalStock: 500,
        },
      ],
      approveUrl: 'https://api/events/moderate?token=t&decision=approve',
      rejectUrl: 'https://api/events/moderate?token=t&decision=reject',
    });

    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0];
    expect(msg.to).toBe('team@vybe.app');
    expect(msg.html).toContain('Soirée Test');
    expect(msg.html).toContain('https://cdn/affiche.png');
    expect(msg.html).toContain('decision=approve');
    expect(msg.html).toContain('decision=reject');
    expect(msg.html).toContain('VIP');
    expect(msg.html).toContain('50000');
    expect(msg.html).toContain('500');
  });

  it('sendEventDecisionEmail (validé) mentionne la validation', async () => {
    await service.sendEventDecisionEmail('u@x.com', 'Soirée Test', true);
    const msg = send.mock.calls[0][0];
    expect(msg.to).toBe('u@x.com');
    expect(msg.html).toContain('Soirée Test');
    expect(msg.subject.toLowerCase()).toContain('validé');
  });

  it('sendEventDecisionEmail (refusé) mentionne le refus', async () => {
    await service.sendEventDecisionEmail('u@x.com', 'Soirée Test', false);
    const msg = send.mock.calls[0][0];
    expect(msg.subject.toLowerCase()).toContain('refus');
  });

  it('sendPayoutClaimEmail rend les boutons Confirmer et Rejeter', async () => {
    await service.sendPayoutClaimEmail({
      user: {
        id: 'u1',
        firstname: 'A',
        lastname: 'B',
        email: 'a@b.co',
        phone: null,
      },
      currency: 'USD',
      amount: 42,
      mmoNumber: '243810000000',
      confirmUrl: 'https://api.test/payouts/decision?token=TK&decision=confirm',
      rejectUrl: 'https://api.test/payouts/decision?token=TK&decision=reject',
    });
    expect(send).toHaveBeenCalledTimes(1);
    const msg = send.mock.calls[0][0];
    expect(msg.html).toContain('decision=confirm');
    expect(msg.html).toContain('decision=reject');
    expect(msg.text).toContain('decision=reject');
  });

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
      paymentRef: 'abc123',
      providerTxnId: 'SYS-9',
      amount: 20,
      currency: 'USD',
      buyerId: 'u1',
      buyerIdentifier: '+243810000000',
      eventTitle: 'Soirée',
      categories: 'VIP x2',
      reason: 'Stock repris entre-temps',
    });
    const msg = send.mock.calls[0][0];
    expect(msg.subject).toBe('[Vybe] Paiement à vérifier : abc123');
    for (const s of [
      'abc123',
      'SYS-9',
      '20',
      'USD',
      'u1',
      '+243810000000',
      'Soirée',
      'VIP x2',
      'Stock repris entre-temps',
    ]) {
      expect(msg.text).toContain(s);
    }
  });

  it('sendPaymentNotification : une erreur SendGrid est propagée', async () => {
    send.mockRejectedValueOnce(new Error('sendgrid down'));
    await expect(
      service.sendPaymentNotification('a@b.c', {
        subject: 's',
        heading: 'h',
        body: 'b',
        buttonLabel: 'l',
        buttonUrl: 'https://x',
      }),
    ).rejects.toThrow();
  });
});
