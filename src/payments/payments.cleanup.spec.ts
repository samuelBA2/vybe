import { CronExpression } from '@nestjs/schedule';
import { PaymentsCleanupService } from './payments.cleanup';
import { PrismaService } from 'src/prisma/prisma.service';
import { PaymentsService } from './payments.service';

describe('PaymentsCleanupService', () => {
  let service: PaymentsCleanupService;
  let prisma: { order: { findMany: jest.Mock }; checkoutRequest: { deleteMany: jest.Mock } };
  let payments: { resolvePayment: jest.Mock };

  beforeEach(() => {
    prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      checkoutRequest: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    payments = {
      resolvePayment: jest
        .fn()
        .mockResolvedValue({ paymentRef: 'r', status: 'EXPIRED' }),
    };
    service = new PaymentsCleanupService(
      prisma as unknown as PrismaService,
      payments as unknown as PaymentsService,
    );
  });

  it('sélectionne les paymentRef PENDING au-delà du TTL (distinct) et appelle resolvePayment(expireStale)', async () => {
    prisma.order.findMany.mockResolvedValue([
      { paymentRef: 'r1' },
      { paymentRef: 'r2' },
    ]);

    await service.reapExpiredPayments();

    expect(prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ paymentStatus: 'PENDING' }),
      distinct: ['paymentRef'],
    }));
    // cutoff = maintenant - TTL : la borne haute createdAt doit être dans le passé.
    const where = prisma.order.findMany.mock.calls[0][0].where;
    expect(where.createdAt.lt).toBeInstanceOf(Date);
    expect(where.createdAt.lt.getTime()).toBeLessThan(Date.now());

    expect(payments.resolvePayment).toHaveBeenCalledTimes(2);
    expect(payments.resolvePayment).toHaveBeenCalledWith('r1', { expireStale: true });
    expect(payments.resolvePayment).toHaveBeenCalledWith('r2', { expireStale: true });
  });

  it("une erreur sur un paymentRef n'interrompt pas les autres", async () => {
    prisma.order.findMany.mockResolvedValue([
      { paymentRef: 'r1' },
      { paymentRef: 'r2' },
    ]);
    payments.resolvePayment.mockRejectedValueOnce(new Error('boom'));

    await expect(service.reapExpiredPayments()).resolves.not.toThrow();
    expect(payments.resolvePayment).toHaveBeenCalledTimes(2);
  });

  it('aucune commande expirée → resolvePayment jamais appelé', async () => {
    prisma.order.findMany.mockResolvedValue([]);
    await service.reapExpiredPayments();
    expect(payments.resolvePayment).not.toHaveBeenCalled();
  });

  it('purge les clés d’idempotence de plus de 24 h', async () => {
    await service.reapExpiredPayments();
    const where = prisma.checkoutRequest.deleteMany.mock.calls[0][0].where;
    const ageMs = Date.now() - where.createdAt.lt.getTime();
    expect(ageMs).toBeGreaterThanOrEqual(24 * 3_600_000 - 1_000);
    expect(ageMs).toBeLessThanOrEqual(24 * 3_600_000 + 1_000);
  });

  it('un échec de la purge n’empêche pas le balayage des paiements', async () => {
    prisma.checkoutRequest.deleteMany.mockRejectedValue(new Error('db'));
    prisma.order.findMany.mockResolvedValue([{ paymentRef: 'r1' }]);
    await service.reapExpiredPayments();
    expect(payments.resolvePayment).toHaveBeenCalledWith('r1', { expireStale: true });
  });

  it('le reaper est planifié toutes les 5 minutes', () => {
    // @Cron pose des métadonnées sur la méthode ; on les relit sans démarrer le scheduler.
    const meta = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      PaymentsCleanupService.prototype.reapExpiredPayments,
    );
    expect(meta.cronTime).toBe(CronExpression.EVERY_5_MINUTES);
  });

  it('cutoff = maintenant − 10 min par défaut (PAYMENT_PENDING_TTL_MINUTES non défini)', async () => {
    await service.reapExpiredPayments();
    const where = prisma.order.findMany.mock.calls[0][0].where;
    const ageMs = Date.now() - where.createdAt.lt.getTime();
    expect(ageMs).toBeGreaterThanOrEqual(10 * 60_000 - 1_000);
    expect(ageMs).toBeLessThanOrEqual(10 * 60_000 + 1_000);
  });
});
