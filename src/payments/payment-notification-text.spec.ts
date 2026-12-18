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
      expect(smsEventTitle('Fête à Kin – l’été « chaud »…')).toBe(
        'Fete a Kin - l\'ete "chaud"...',
      );
    });
    it('coupe à 30 caractères avec "..."', () => {
      const t = smsEventTitle(
        'Festival international de la musique congolaise',
      );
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
        'Vybe : paiement Fete a Kin non abouti. Reessaie depuis Mes billets. Si tu as ete debite, contacte-nous: https://vybeplatform.app/contact',
      );
    });
    it('N3 EXPIRED', () => {
      expect(renderPaymentSms('EXPIRED', vars)).toBe(
        "Vybe : paiement Fete a Kin non confirme a temps. Si tu l'as valide, ton billet arrivera. Sinon reessaie: https://vybeplatform.app/tickets",
      );
    });
    it('N4 REVIEW (sans référence ni promesse de recontact)', () => {
      expect(renderPaymentSms('REVIEW', vars)).toBe(
        "Vybe : paiement recu pour Fete a Kin, verification en cours. Ton argent n'est pas perdu.",
      );
    });
    it('chaque SMS tient en 1 segment même avec un titre de 30 caractères (pire cas)', () => {
      const worst = { ...vars, ticketCount: 10, eventTitle: 'X'.repeat(60) };
      for (const k of ['PAID', 'FAILED', 'EXPIRED', 'REVIEW'] as const) {
        const text = renderPaymentSms(k, worst);
        expect({ k, len: text.length, single: isSingleGsmSms(text) }).toEqual({
          k,
          len: text.length,
          single: true,
        });
      }
    });
    it('tous les SMS sont en GSM-7 (pas d’Unicode)', () => {
      for (const k of ['PAID', 'FAILED', 'EXPIRED', 'REVIEW'] as const) {
        expect(
          /^[\x20-\x7E]*$/.test(
            renderPaymentSms(k, {
              ...vars,
              eventTitle: 'Été à Kinshasa — édition spéciale',
            }),
          ),
        ).toBe(true);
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
      expect(m.body).toBe(
        'Paiement confirmé ! Tes 2 billet(s) pour Fête à Kin sont dans Mes billets.',
      );
      expect(m.buttonLabel).toBe('Voir mes billets');
      expect(m.buttonUrl).toBe(vars.ticketsUrl);
    });
    it('N2 : bouton Contacter l’équipe', () => {
      const m = renderPaymentEmail('FAILED', vars);
      expect(m.subject).toBe("Ton paiement pour Fête à Kin n'a pas abouti");
      expect(m.body).toBe(
        "Ton paiement pour Fête à Kin n'a pas abouti. Réessaie depuis Mes billets. Si tu as été débité, contacte-nous.",
      );
      expect(m.buttonUrl).toBe(vars.contactUrl);
    });
    it('N3', () => {
      const m = renderPaymentEmail('EXPIRED', vars);
      expect(m.subject).toBe('Paiement non confirmé pour Fête à Kin');
      expect(m.body).toBe(
        "Paiement pour Fête à Kin non confirmé à temps. Si tu l'as validé, ton billet arrivera dans Mes billets. Sinon, réessaie.",
      );
      expect(m.buttonUrl).toBe(vars.ticketsUrl);
    });
    it('N4', () => {
      const m = renderPaymentEmail('REVIEW', vars);
      expect(m.subject).toBe(
        'Paiement reçu pour Fête à Kin : vérification en cours',
      );
      expect(m.body).toBe(
        "Paiement reçu pour Fête à Kin, vérification en cours. Ton argent n'est pas perdu.",
      );
      expect(m.buttonUrl).toBe(vars.contactUrl);
    });
  });
});
