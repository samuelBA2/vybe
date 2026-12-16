import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrderService, checkoutFingerprint } from './Order.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { PLATFORM_FEE_RATE } from 'src/common/constants';
import { PaymentProvider } from 'src/payments/payment-provider.interface';
import { PaymentsService } from 'src/payments/payments.service';

describe('OrderService', () => {
  let service: OrderService;
  let payments: { resolvePayment: jest.Mock };
  // Le client de transaction (tx) passé au callback de $transaction.
  let tx: {
    $executeRaw: jest.Mock;
    order: { create: jest.Mock; updateMany: jest.Mock };
    ticket: { createMany: jest.Mock };
    checkoutRequest: { create: jest.Mock; deleteMany: jest.Mock };
  };
  let prisma: {
    ticketCategory: { findMany: jest.Mock };
    ticket: { findMany: jest.Mock };
    user: { findUnique: jest.Mock };
    order: { updateMany: jest.Mock; findMany: jest.Mock };
    checkoutRequest: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let provider: {
    initPayment: jest.Mock;
    checkStatus: jest.Mock;
    verifyWebhookSignature: jest.Mock;
    getOperators: jest.Mock;
  };

  beforeEach(() => {
    tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      order: {
        create: jest.fn().mockResolvedValue({ id: 'order-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      ticket: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      checkoutRequest: {
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    prisma = {
      ticketCategory: { findMany: jest.fn() },
      ticket: { findMany: jest.fn().mockResolvedValue([]) },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstname: 'Ada',
          lastname: 'Lovelace',
          email: 'ada@vybe.test',
          phone: '243810000000',
        }),
      },
      order: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn(),
      },
      checkoutRequest: { findUnique: jest.fn().mockResolvedValue(null) },
      // $transaction exécute le callback en lui injectant notre faux tx.
      // Un throw du callback se propage (en vrai, Prisma annulerait la transaction).
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb(tx)),
    };
    provider = {
      initPayment: jest.fn().mockResolvedValue({ paymentRef: 'provider-ref' }),
      checkStatus: jest.fn(),
      verifyWebhookSignature: jest.fn(),
      // Opérateur disponible dans les deux devises par défaut (les tests d'invalidité
      // de devise/opérateur surchargent ce mock).
      getOperators: jest.fn().mockResolvedValue([
        { code: 'VODACOM_MPESA_COD', name: 'Vodacom M-Pesa', available: true, currencies: ['USD', 'CDF'] },
      ]),
    };
    payments = { resolvePayment: jest.fn().mockResolvedValue(undefined) };
    service = new OrderService(
      prisma as unknown as PrismaService,
      provider as unknown as PaymentProvider,
      payments as unknown as PaymentsService,
    );
  });

  // Catégorie valide par défaut : PUBLISHED, deadline future, stock large,
  // événement facturé en USD (surcharger event.priceCurrency pour un cas CDF).
  const category = (over: Partial<any> = {}) => ({
    id: 'cat-1',
    name: 'Standard',
    price: 100,
    maxPerOrder: 10,
    totalStock: 50,
    soldCount: 0,
    event: {
      status: 'PUBLISHED',
      purchaseDeadline: new Date(Date.now() + 3_600_000), // +1h
      endDate: new Date(Date.now() + 7_200_000), // +2h
      priceCurrency: 'USD',
    },
    ...over,
  });

  // Panier à une seule ligne par défaut (champs push PawaPay). La devise n'est
  // plus fournie par le client : elle vient de l'événement (category.event.priceCurrency).
  const dto = (
    items: any[] = [{ ticketCategoryId: 'cat-1', quantity: 2 }],
    over: Partial<any> = {},
  ) => ({
    items,
    operator: 'VODACOM_MPESA_COD',
    phoneNumber: '243810000000',
    ...over,
  });

  it('catégorie introuvable → 404, pas de transaction', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([]); // aucune catégorie ne matche
    await expect(service.createOrder('user-1', dto())).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(provider.initPayment).not.toHaveBeenCalled();
  });

  it('événement non PUBLISHED → 403, pas de transaction', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([
      category({ event: { status: 'PENDING_REVIEW', purchaseDeadline: new Date(Date.now() + 3_600_000), endDate: new Date() } }),
    ]);
    await expect(service.createOrder('user-1', dto())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('ventes clôturées (purchaseDeadline dépassée) → 403', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([
      category({ event: { status: 'PUBLISHED', purchaseDeadline: new Date(Date.now() - 1000), endDate: new Date() } }),
    ]);
    await expect(service.createOrder('user-1', dto())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('quantité > maxPerOrder → 403', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([category({ maxPerOrder: 5 })]);
    await expect(
      service.createOrder('user-1', dto([{ ticketCategoryId: 'cat-1', quantity: 6 }])),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('catégorie en double dans le panier → 400, pas de transaction', async () => {
    await expect(
      service.createOrder('user-1', dto([
        { ticketCategoryId: 'cat-1', quantity: 1 },
        { ticketCategoryId: 'cat-1', quantity: 2 },
      ])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.ticketCategory.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stock insuffisant (réservation = 0 ligne) → 409, aucune commande créée', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([category()]);
    tx.$executeRaw.mockResolvedValue(0); // la garde SQL n'a touché aucune ligne
    await expect(service.createOrder('user-1', dto())).rejects.toBeInstanceOf(ConflictException);
    expect(tx.order.create).not.toHaveBeenCalled();
    expect(provider.initPayment).not.toHaveBeenCalled();
  });

  it("ATOMICITÉ : 2ᵉ catégorie épuisée → 409 nommant la catégorie, tout est annulé", async () => {
    const catA = category({ id: 'cat-1', name: 'Standard' });
    const catB = category({ id: 'cat-2', name: 'VIP' });
    prisma.ticketCategory.findMany.mockResolvedValue([catA, catB]);
    // 1ʳᵉ réservation OK, 2ᵉ épuisée.
    tx.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(
      service.createOrder('user-1', dto([
        { ticketCategoryId: 'cat-1', quantity: 1 },
        { ticketCategoryId: 'cat-2', quantity: 1 },
      ])),
    ).rejects.toThrow('Stock insuffisant : VIP');

    // La 1ʳᵉ commande a bien été tentée dans la transaction ; le throw sur la 2ᵉ
    // provoque (en réel) le rollback de TOUT le panier — aucune 2ᵉ commande créée.
    expect(tx.order.create).toHaveBeenCalledTimes(1);
    // Jamais de billet à ce stade (paiement pas encore confirmé).
    expect(tx.ticket.createMany).not.toHaveBeenCalled();
    // Le paiement n'est initié qu'après une réservation complète réussie.
    expect(provider.initPayment).not.toHaveBeenCalled();
  });

  it('succès (USD) : commandes PENDING + paymentRef partagé, stock réservé, init appelée, AUCUN billet', async () => {
    const catA = category({ id: 'cat-1', name: 'Standard', price: 100 });
    const catB = category({ id: 'cat-2', name: 'VIP', price: 50 });
    prisma.ticketCategory.findMany.mockResolvedValue([catA, catB]);
    tx.order.create
      .mockResolvedValueOnce({ id: 'order-1' })
      .mockResolvedValueOnce({ id: 'order-2' });

    const res = await service.createOrder('user-1', dto([
      { ticketCategoryId: 'cat-1', quantity: 2 },
      { ticketCategoryId: 'cat-2', quantity: 1 },
    ]));

    expect(PLATFORM_FEE_RATE).toBe(0.2);
    // cat-1 : 2×100 = 200 (fee 40, org 160), PENDING, chargedAmount USD = 200.
    expect(tx.order.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      data: expect.objectContaining({
        userId: 'user-1', ticketCategoryId: 'cat-1', quantity: 2,
        totalAmount: 200, platformFee: 40, organizerAmount: 160,
        currency: 'USD', chargedAmount: 200, paymentStatus: 'PENDING',
      }),
    }));
    // cat-2 : 1×50 = 50 (fee 10, org 40), chargedAmount USD = 50.
    expect(tx.order.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({
        ticketCategoryId: 'cat-2', quantity: 1,
        totalAmount: 50, platformFee: 10, organizerAmount: 40,
        currency: 'USD', chargedAmount: 50, paymentStatus: 'PENDING',
      }),
    }));

    // Même paymentRef partagé par les deux commandes.
    const ref1 = tx.order.create.mock.calls[0][0].data.paymentRef;
    const ref2 = tx.order.create.mock.calls[1][0].data.paymentRef;
    expect(ref1).toBeTruthy();
    expect(ref2).toBe(ref1);
    expect(ref1).toMatch(/^[0-9a-f]{20}$/); // contrainte Araka : transactionReference String(20)

    // AUCUN billet généré tant que le paiement n'est pas confirmé.
    expect(tx.ticket.createMany).not.toHaveBeenCalled();

    // Paiement initié UNE fois, montant total = Σ chargedAmount (250 USD), push renseigné.
    expect(provider.initPayment).toHaveBeenCalledTimes(1);
    expect(provider.initPayment).toHaveBeenCalledWith(expect.objectContaining({
      paymentRef: ref1,
      amount: 250,
      currency: 'USD',
      operator: 'VODACOM_MPESA_COD',
      phoneNumber: '243810000000',
    }));

    // providerTxnId persisté sur toutes les commandes du checkout.
    expect(prisma.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { paymentRef: ref1 },
      data: expect.objectContaining({ providerTxnId: 'provider-ref' }),
    }));

    // Retour push : pas de paymentUrl.
    expect(res).toEqual({
      paymentRef: ref1,
      currency: 'USD',
      chargedAmount: 250,
      status: 'PENDING',
    });
  });

  it("succès (CDF) : devise vient de l'event, chargedAmount = totalAmount SANS conversion, split entier", async () => {
    const catA = category({ id: 'cat-1', name: 'Standard', price: 100, event: { ...category().event, priceCurrency: 'CDF' } });
    const catB = category({ id: 'cat-2', name: 'VIP', price: 50, event: { ...category().event, priceCurrency: 'CDF' } });
    prisma.ticketCategory.findMany.mockResolvedValue([catA, catB]);
    tx.order.create
      .mockResolvedValueOnce({ id: 'order-1' })
      .mockResolvedValueOnce({ id: 'order-2' });

    const res = await service.createOrder('user-1', dto([
      { ticketCategoryId: 'cat-1', quantity: 2 },
      { ticketCategoryId: 'cat-2', quantity: 1 },
    ]));

    // Plus de conversion : chargedAmount == totalAmount, dans la devise event.
    // cat-1 : 2×100 = 200 (fee 20% entier = 40, organizer = 160).
    expect(tx.order.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      data: expect.objectContaining({ totalAmount: 200, currency: 'CDF', platformFee: 40, organizerAmount: 160, chargedAmount: 200 }),
    }));
    // cat-2 : 1×50 = 50 (fee 10, organizer 40).
    expect(tx.order.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({ totalAmount: 50, currency: 'CDF', platformFee: 10, organizerAmount: 40, chargedAmount: 50 }),
    }));

    expect(provider.initPayment).toHaveBeenCalledWith(expect.objectContaining({
      amount: 250,
      currency: 'CDF',
    }));
    expect(Number.isInteger((provider.initPayment.mock.calls[0][0] as any).amount)).toBe(true);
    expect(res.chargedAmount).toBe(250);
    expect(res.currency).toBe('CDF');
  });

  it('persiste le systemReference du fournisseur dans providerTxnId (réconciliation portail)', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([category()]);
    provider.initPayment.mockResolvedValue({
      paymentRef: 'our-ref',
      providerTxnId: 'TXN-sys-123',
    });

    await service.createOrder('user-1', dto([{ ticketCategoryId: 'cat-1', quantity: 1 }]));

    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ providerTxnId: 'TXN-sys-123' }),
      }),
    );
  });

  it('repli : sans providerTxnId du fournisseur, on stocke notre référence', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([category()]);
    provider.initPayment.mockResolvedValue({ paymentRef: 'provider-ref' });

    await service.createOrder('user-1', dto([{ ticketCategoryId: 'cat-1', quantity: 1 }]));

    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ providerTxnId: 'provider-ref' }),
      }),
    );
  });

  it('event CDF, prix 5000 qty 1 → charged 5000, fee 1000, organizer 4000 (taux 20%)', async () => {
    const cat = category({ id: 'cat-1', name: 'Standard', price: 5000, event: { ...category().event, priceCurrency: 'CDF' } });
    prisma.ticketCategory.findMany.mockResolvedValue([cat]);

    await service.createOrder('user-1', dto([{ ticketCategoryId: 'cat-1', quantity: 1 }]));

    const orderData = tx.order.create.mock.calls[0][0].data;
    expect(orderData.currency).toBe('CDF');
    expect(orderData.chargedAmount).toBe(5000);
    expect(orderData.platformFee).toBe(1000);
    expect(orderData.organizerAmount).toBe(4000);
    expect(provider.initPayment).toHaveBeenCalledWith(
      expect.objectContaining({ currency: 'CDF' }),
    );
  });

  it('panier multi-events de devises différentes → 400, pas de transaction ni initPayment', async () => {
    const catUsd = category({ id: 'cat-1', name: 'Standard', event: { ...category().event, priceCurrency: 'USD' } });
    const catCdf = category({ id: 'cat-2', name: 'VIP', event: { ...category().event, priceCurrency: 'CDF' } });
    prisma.ticketCategory.findMany.mockResolvedValue([catUsd, catCdf]);

    await expect(
      service.createOrder('user-1', dto([
        { ticketCategoryId: 'cat-1', quantity: 1 },
        { ticketCategoryId: 'cat-2', quantity: 1 },
      ])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(provider.initPayment).not.toHaveBeenCalled();
  });

  it('opérateur inconnu → 400, pas de réservation de stock ni initPayment', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([category()]);

    await expect(
      service.createOrder('user-1', dto(undefined, { operator: 'INCONNU' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(provider.initPayment).not.toHaveBeenCalled();
  });

  it("opérateur ne supportant pas la devise de l'event → 400, pas de réservation ni initPayment", async () => {
    provider.getOperators.mockResolvedValue([
      { code: 'VODACOM_MPESA_COD', name: 'Vodacom M-Pesa', available: true, currencies: ['USD'] },
    ]);
    prisma.ticketCategory.findMany.mockResolvedValue([
      category({ event: { ...category().event, priceCurrency: 'CDF' } }),
    ]);

    await expect(service.createOrder('user-1', dto())).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(provider.initPayment).not.toHaveBeenCalled();
  });

  it('opérateur non disponible (available:false) → 400', async () => {
    provider.getOperators.mockResolvedValue([
      { code: 'VODACOM_MPESA_COD', name: 'Vodacom M-Pesa', available: false, currencies: ['USD', 'CDF'] },
    ]);
    prisma.ticketCategory.findMany.mockResolvedValue([category()]);

    await expect(service.createOrder('user-1', dto())).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('échec init paiement → commandes FAILED + stock relâché + BadGatewayException', async () => {
    prisma.ticketCategory.findMany.mockResolvedValue([category({ id: 'cat-1', name: 'Standard', price: 100 })]);
    provider.initPayment.mockRejectedValue(new Error('provider down'));

    await expect(
      service.createOrder('user-1', dto([{ ticketCategoryId: 'cat-1', quantity: 2 }])),
    ).rejects.toBeInstanceOf(BadGatewayException);

    // Les commandes du checkout passent FAILED (rattrapées par paymentRef).
    const ref = tx.order.create.mock.calls[0][0].data.paymentRef;
    expect(tx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { paymentRef: ref },
      data: expect.objectContaining({ paymentStatus: 'FAILED' }),
    }));
    // Stock relâché : au moins un UPDATE de décrément a été émis dans la transaction de compensation.
    // (2 réservations attendues : 1 init + 1 release ⇒ $executeRaw appelé plus d'une fois.)
    expect(tx.$executeRaw.mock.calls.length).toBeGreaterThan(1);
    // Toujours aucun billet.
    expect(tx.ticket.createMany).not.toHaveBeenCalled();
  });

  describe('idempotence (I1, en-tête Idempotency-Key)', () => {
    const KEY = '4f1c6a8e-2b7d-4c3a-9e5f-1a2b3c4d5e6f';

    it('clé non UUID v4 → 400, rien de créé', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      await expect(service.createOrder('user-1', dto(), 'pas-un-uuid')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('nouvelle clé → enregistrée DANS la transaction du checkout', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      await service.createOrder('user-1', dto(), KEY);
      expect(tx.checkoutRequest.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: 'user-1', key: KEY, fingerprint: expect.any(String), paymentRef: expect.any(String) }),
      });
      expect(provider.initPayment).toHaveBeenCalledTimes(1);
    });

    it('clé déjà vue, même panier → renvoie le checkout existant, sans stock ni nouveau push', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      // Premier appel : on capture l'empreinte enregistrée.
      await service.createOrder('user-1', dto(), KEY);
      const saved = tx.checkoutRequest.create.mock.calls[0][0].data;
      provider.initPayment.mockClear();
      prisma.$transaction.mockClear();
      prisma.checkoutRequest.findUnique.mockResolvedValue({ ...saved });
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 200 },
      ]);

      const res = await service.createOrder('user-1', dto(), KEY);

      expect(res).toEqual(expect.objectContaining({ paymentRef: saved.paymentRef, status: 'PENDING' }));
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('clé déjà vue pour un AUTRE panier → 422', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      prisma.checkoutRequest.findUnique.mockResolvedValue({ fingerprint: 'autre', paymentRef: 'ref-x' });
      await expect(service.createOrder('user-1', dto(), KEY)).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('course sur la même clé (P2002 dans la transaction) → renvoie le checkout du gagnant', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      tx.checkoutRequest.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: '5.22.0' }),
      );
      // 1er findUnique (avant transaction) : clé inconnue ; 2e (après P2002) : le gagnant.
      prisma.checkoutRequest.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ fingerprint: checkoutFingerprint(dto()), paymentRef: 'ref-gagnant' });
      prisma.order.findMany.mockResolvedValue([
        { id: 'o9', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 200 },
      ]);

      const res = await service.createOrder('user-1', dto(), KEY);

      expect(res).toEqual(expect.objectContaining({ paymentRef: 'ref-gagnant' }));
      expect(provider.initPayment).not.toHaveBeenCalled();
    });

    it('I-1 : initiation en échec (502) → clé libérée DANS la compensation ; même clé → NOUVEAU checkout', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      // Mini-stockage CheckoutRequest : create/deleteMany (tx) et findUnique (prisma)
      // partagent la même « table », pour observer l'effet réel sur le rejeu.
      type Row = { userId: string; key: string; paymentRef: string };
      const rows: Row[] = [];
      const createdRefs: string[] = [];
      tx.checkoutRequest.create.mockImplementation(
        ({ data }: { data: Row }) => {
          rows.push(data);
          createdRefs.push(data.paymentRef);
          return Promise.resolve(data);
        },
      );
      tx.checkoutRequest.deleteMany.mockImplementation(
        ({ where }: { where: { paymentRef: string } }) => {
          const before = rows.length;
          for (let i = rows.length - 1; i >= 0; i--) {
            if (rows[i].paymentRef === where.paymentRef) rows.splice(i, 1);
          }
          return Promise.resolve({ count: before - rows.length });
        },
      );
      prisma.checkoutRequest.findUnique.mockImplementation(
        ({
          where,
        }: {
          where: { userId_key: { userId: string; key: string } };
        }) =>
          Promise.resolve(
            rows.find(
              (r) =>
                r.userId === where.userId_key.userId &&
                r.key === where.userId_key.key,
            ) ?? null,
          ),
      );
      provider.initPayment.mockRejectedValueOnce(new Error('INIT 400'));

      await expect(
        service.createOrder('user-1', dto(), KEY),
      ).rejects.toBeInstanceOf(BadGatewayException);
      const failedRef = createdRefs[0];
      // Compensation : clé supprimée pour CE paymentRef, dans la même transaction
      // que le passage FAILED.
      expect(tx.checkoutRequest.deleteMany).toHaveBeenCalledWith({
        where: { paymentRef: failedRef },
      });
      expect(rows).toHaveLength(0);

      // Relance avec la même clé : nouveau checkout (nouvelle réservation, nouveau push).
      const res = await service.createOrder('user-1', dto(), KEY);
      expect(provider.initPayment).toHaveBeenCalledTimes(2);
      expect(createdRefs).toHaveLength(2);
      expect(res).toEqual(
        expect.objectContaining({
          paymentRef: createdRefs[1],
          status: 'PENDING',
        }),
      );
      expect(res.paymentRef).not.toBe(failedRef);
    });

    it("rejeu d'un checkout non-PENDING (FAILED après refus) → renvoyé tel quel, sans nouveau push (m3)", async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      prisma.checkoutRequest.findUnique.mockResolvedValue({
        fingerprint: checkoutFingerprint(dto()),
        paymentRef: 'ref-refuse',
      });
      prisma.order.findMany.mockResolvedValue([
        {
          id: 'o1',
          paymentStatus: 'FAILED',
          currency: 'USD',
          chargedAmount: 200,
        },
      ]);

      const res = await service.createOrder('user-1', dto(), KEY);

      expect(res).toEqual(
        expect.objectContaining({ paymentRef: 'ref-refuse', status: 'FAILED' }),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(provider.initPayment).not.toHaveBeenCalled();
      expect(payments.resolvePayment).not.toHaveBeenCalled();
    });

    it('sans en-tête → comportement inchangé (aucune écriture CheckoutRequest)', async () => {
      prisma.ticketCategory.findMany.mockResolvedValue([category()]);
      await service.createOrder('user-1', dto());
      expect(tx.checkoutRequest.create).not.toHaveBeenCalled();
      expect(prisma.checkoutRequest.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('getPaymentStatus', () => {
    it('aucune commande pour cet utilisateur/référence → 404 (neutre)', async () => {
      prisma.order.findMany.mockResolvedValue([]);
      await expect(
        service.getPaymentStatus('user-1', 'ref-x'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('scope strict : findMany filtre par userId ET paymentRef', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 100 },
      ]);
      await service.getPaymentStatus('user-9', 'ref-9');
      expect(prisma.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { userId: 'user-9', paymentRef: 'ref-9' },
      }));
    });

    it('toutes PENDING → status PENDING, pas de ticketIds', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 100 },
      ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res).toEqual(expect.objectContaining({
        paymentRef: 'ref-1', status: 'PENDING', currency: 'USD', chargedAmount: 100,
      }));
      expect((res as any).ticketIds).toBeUndefined();
      expect(prisma.ticket.findMany).not.toHaveBeenCalled();
    });

    it('toutes PAID → status PAID + ticketIds (ids seulement, jamais le qrToken)', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PAID', currency: 'USD', chargedAmount: 100 },
        { id: 'o2', paymentStatus: 'PAID', currency: 'USD', chargedAmount: 50 },
      ]);
      prisma.ticket.findMany.mockResolvedValue([{ id: 't1' }, { id: 't2' }, { id: 't3' }]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('PAID');
      expect(res.chargedAmount).toBe(150);
      expect((res as any).ticketIds).toEqual(['t1', 't2', 't3']);
      expect(prisma.ticket.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { orderId: { in: ['o1', 'o2'] } },
        select: { id: true },
      }));
    });

    it('toutes FAILED → status FAILED', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'FAILED', currency: 'USD', chargedAmount: 100 },
      ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('FAILED');
    });

    it('toutes EXPIRED → status EXPIRED (jamais présenté comme un refus)', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'EXPIRED', currency: 'USD', chargedAmount: 100 },
      ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('EXPIRED');
    });

    it('mélange PAID + non payé → REVIEW (anomalie signalée)', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PAID', currency: 'USD', chargedAmount: 100 },
        { id: 'o2', paymentStatus: 'EXPIRED', currency: 'USD', chargedAmount: 50 },
      ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('REVIEW');
    });

    it('PENDING → re-vérifie via resolvePayment (source de vérité) puis reflète le nouveau statut', async () => {
      // 1re lecture : PENDING → déclenche resolvePayment ; 2e lecture : FAILED
      // (le fournisseur a confirmé le refus, résolu en base par resolvePayment).
      prisma.order.findMany
        .mockResolvedValueOnce([
          { id: 'o1', paymentStatus: 'PENDING', currency: 'CDF', chargedAmount: 2500 },
        ])
        .mockResolvedValueOnce([
          { id: 'o1', paymentStatus: 'FAILED', currency: 'CDF', chargedAmount: 2500 },
        ]);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(payments.resolvePayment).toHaveBeenCalledWith('ref-1');
      expect(res.status).toBe('FAILED');
    });

    it('statut déjà terminal → ne re-vérifie pas le fournisseur', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PAID', currency: 'USD', chargedAmount: 100 },
      ]);
      prisma.ticket.findMany.mockResolvedValue([]);
      await service.getPaymentStatus('user-1', 'ref-1');
      expect(payments.resolvePayment).not.toHaveBeenCalled();
    });

    it('throttle : deux polls rapprochés sur la même réf → resolvePayment appelé une seule fois', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 100 },
      ]);
      await service.getPaymentStatus('user-1', 'ref-1');
      await service.getPaymentStatus('user-1', 'ref-1');
      expect(payments.resolvePayment).toHaveBeenCalledTimes(1);
    });

    it('resolvePayment échoue (fournisseur injoignable) → renvoie l’état courant sans throw', async () => {
      prisma.order.findMany.mockResolvedValue([
        { id: 'o1', paymentStatus: 'PENDING', currency: 'USD', chargedAmount: 100 },
      ]);
      payments.resolvePayment.mockRejectedValueOnce(new Error('PawaPay injoignable'));
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const res = await service.getPaymentStatus('user-1', 'ref-1');
      expect(res.status).toBe('PENDING');
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});
