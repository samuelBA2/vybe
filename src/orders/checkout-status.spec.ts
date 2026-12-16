import { aggregateCheckoutStatus } from './checkout-status';

describe('aggregateCheckoutStatus', () => {
  it.each([
    [['PENDING', 'PAID'], 'PENDING'],
    [['REVIEW', 'PAID'], 'REVIEW'],
    [['PAID', 'PAID'], 'PAID'],
    [['PAID', 'FAILED'], 'REVIEW'], // terminal mixte = anomalie
    [['EXPIRED', 'EXPIRED'], 'EXPIRED'],
    [['FAILED', 'EXPIRED'], 'FAILED'],
    [['FAILED'], 'FAILED'],
  ] as const)('%j → %s', (statuses, expected) => {
    expect(aggregateCheckoutStatus([...statuses])).toBe(expected);
  });
});
