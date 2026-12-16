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
