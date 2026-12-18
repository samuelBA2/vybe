import { $Enums } from '@prisma/client';

// Statut agrégé d'un checkout (les N commandes d'un même paymentRef), vu par
// l'acheteur. EXPIRED (≠ FAILED) : jamais refusé, juste pas confirmé à temps —
// le front l'affiche différemment et un paiement tardif peut encore le re-honorer.
export type CheckoutStatus =
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'EXPIRED'
  | 'REVIEW';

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
