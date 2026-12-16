import { MyCheckoutsService } from './MyCheckouts.service';
import { PrismaService } from 'src/prisma/prisma.service';

describe('MyCheckoutsService', () => {
  let service: MyCheckoutsService;
  let prisma: { order: { findMany: jest.Mock } };
  const HOUR = 3_600_000;

  interface RowOver {
    paymentRef?: string;
    paymentStatus?: string;
    createdAt?: Date;
    chargedAmount?: number;
    quantity?: number;
    ticketCategoryId?: string;
    categoryName?: string;
  }

  const row = (over: RowOver = {}) => ({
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
        id: 'ev-1',
        reference: 'VYBE-AAA',
        title: 'Soirée',
        startDate: new Date(Date.now() + 48 * HOUR),
        purchaseDeadline: new Date(Date.now() + 24 * HOUR),
        mediaFiles: [{ url: 'poster' }],
      },
    },
  });

  // Premier argument du dernier appel à order.findMany (typé pour ESLint).
  const firstQuery = () =>
    (prisma.order.findMany.mock.calls as any[][])[0][0] as {
      where: {
        userId: string;
        paymentRef: unknown;
        OR: { createdAt: { gte: Date } }[];
      };
      orderBy: unknown;
    };

  beforeEach(() => {
    prisma = { order: { findMany: jest.fn().mockResolvedValue([]) } };
    service = new MyCheckoutsService(prisma as unknown as PrismaService);
  });

  it('filtre SQL : utilisateur courant, paymentRef non nul, statuts non payés, FAILED/EXPIRED < 24 h', async () => {
    await service.getMyCheckouts('user-1');
    const where = firstQuery().where;
    expect(where.userId).toBe('user-1');
    expect(where.paymentRef).toEqual({ not: null });
    expect(where.OR).toEqual([
      { paymentStatus: { in: ['PENDING', 'REVIEW'] } },
      {
        paymentStatus: { in: ['FAILED', 'EXPIRED'] },
        createdAt: { gte: expect.any(Date) as Date },
      },
    ]);
    const cutoff = where.OR[1].createdAt.gte.getTime();
    expect(Date.now() - cutoff).toBeGreaterThanOrEqual(24 * HOUR - 1_000);
  });

  it('regroupe les commandes par paymentRef (une carte par checkout) et agrège statut + montant', async () => {
    prisma.order.findMany.mockResolvedValue([
      row({
        paymentRef: 'r1',
        categoryName: 'VIP',
        quantity: 2,
        chargedAmount: 100,
      }),
      row({
        paymentRef: 'r1',
        categoryName: 'Standard',
        ticketCategoryId: 'cat-2',
        quantity: 1,
        chargedAmount: 20,
      }),
      row({ paymentRef: 'r2', paymentStatus: 'EXPIRED' }),
    ]);
    const { checkouts } = await service.getMyCheckouts('user-1');
    expect(checkouts).toHaveLength(2);
    expect(checkouts[0]).toEqual(
      expect.objectContaining({
        paymentRef: 'r1',
        status: 'PENDING',
        chargedAmount: 120,
        lines: [
          { ticketCategoryId: 'cat-1', categoryName: 'VIP', quantity: 2 },
          { ticketCategoryId: 'cat-2', categoryName: 'Standard', quantity: 1 },
        ],
      }),
    );
    expect(checkouts[0].event).toEqual(
      expect.objectContaining({ id: 'ev-1', posterUrl: 'poster' }),
    );
    expect(checkouts[1].status).toBe('EXPIRED');
  });

  it('un checkout REVIEW reste visible (pas de limite de 24 h)', async () => {
    prisma.order.findMany.mockResolvedValue([
      row({ paymentRef: 'r1', paymentStatus: 'REVIEW' }),
    ]);
    const { checkouts } = await service.getMyCheckouts('user-1');
    expect(checkouts[0].status).toBe('REVIEW');
  });

  it('plafonne au nombre MY_CHECKOUTS_MAX de checkouts, triés du plus récent au plus ancien', async () => {
    await service.getMyCheckouts('user-1');
    expect(firstQuery().orderBy).toEqual({
      createdAt: 'desc',
    });
    const many = Array.from({ length: 25 }, (_, i) =>
      row({ paymentRef: `r${i}` }),
    );
    prisma.order.findMany.mockResolvedValue(many);
    const { checkouts } = await service.getMyCheckouts('user-1');
    expect(checkouts).toHaveLength(20);
    expect(checkouts[0].paymentRef).toBe('r0');
  });
});
