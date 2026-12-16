// Textes des notifications de fin de paiement (choisis par Samuel le 2026-12-13,
// spec 2026-12-12 §7.5 ; N2/N3 resserrés le 2026-12-15 pour tenir en 1 SMS). Fonctions PURES : aucune dépendance Nest, testables seules.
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
    .replace(/[\u0300-\u036f]/g, '') // diacritiques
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
      return `Vybe : paiement ${event} non abouti. Reessaie depuis Mes billets. Si tu as ete debite, contacte-nous: ${v.contactUrl}`;
    case 'EXPIRED':
      return `Vybe : paiement ${event} non confirme a temps. Si tu l'as valide, ton billet arrivera. Sinon reessaie: ${v.ticketsUrl}`;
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
        subject: `Paiement reçu pour ${event} : vérification en cours`,
        heading: 'Vérification en cours',
        body: `Paiement reçu pour ${event}, vérification en cours. Ton argent n'est pas perdu.`,
        buttonLabel: "Contacter l'équipe",
        buttonUrl: v.contactUrl,
      };
  }
}
