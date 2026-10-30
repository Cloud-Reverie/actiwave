import { describe, expect, it, vi } from 'vitest';
vi.mock('../../infra/db/client', () => ({ db: {} }));
import { QuotaService, type BudgetRow } from './quota.service';

function quota(rows: BudgetRow[], spent = 150) {
  const q = new QuotaService();
  const internals = q as unknown as {
    enabledBudgets(): Promise<BudgetRow[]>;
    tierKeyOf(id: string): Promise<string>;
    spentMilli(row: BudgetRow): Promise<number>;
  };
  vi.spyOn(internals, 'enabledBudgets').mockResolvedValue(rows);
  vi.spyOn(internals, 'tierKeyOf').mockResolvedValue('free');
  vi.spyOn(internals, 'spentMilli').mockResolvedValue(spent);
  return q;
}
const tier: BudgetRow = { scope: 'tier', scopeKey: 'free', period: 'daily', limitMilli: 100 };
const user: BudgetRow = { scope: 'user', scopeKey: 'u', period: 'daily', limitMilli: 1000 };
describe('QuotaService overrides', () => {
  it('个人日特批覆盖档位日限额', async () => {
    await expect(quota([tier, user]).assertAllowed('u')).resolves.toBeUndefined();
  });
  it('个人特批仍受平台总额约束', async () => {
    await expect(quota([tier, user, { ...tier, scope: 'platform', scopeKey: '*' }]).assertAllowed('u'))
      .rejects.toMatchObject({ status: 503 });
  });
  it('按周期覆盖,不会绕过档位月限额', async () => {
    await expect(quota([user, { ...tier, period: 'monthly' }]).assertAllowed('u'))
      .rejects.toMatchObject({ status: 403 });
  });
});
