import { Injectable } from '@nestjs/common';
import { $Enums } from '@prisma/client';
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
    const cutoff = new Date(
      Date.now() - CHECKOUT_FAILED_VISIBLE_HOURS * 3_600_000,
    );
    const rows = await this.prisma.order.findMany({
      where: {
        userId,
        paymentRef: { not: null },
        OR: [
          { paymentStatus: { in: ['PENDING', 'REVIEW'] } },
          {
            paymentStatus: { in: ['FAILED', 'EXPIRED'] },
            createdAt: { gte: cutoff },
          },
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
                id: true,
                reference: true,
                title: true,
                startDate: true,
                purchaseDeadline: true,
                mediaFiles: {
                  where: { isPoster: true },
                  take: 1,
                  select: { url: true },
                },
              },
            },
          },
        },
      },
    });

    // Regroupement par paymentRef en conservant l'ordre (plus récent d'abord).
    const byRef = new Map<
      string,
      { dto: MyCheckoutDto; statuses: $Enums.PaymentStatus[] }
    >();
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
              id: ev.id,
              reference: ev.reference,
              title: ev.title,
              startDate: ev.startDate,
              purchaseDeadline: ev.purchaseDeadline,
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
