import { describe, expect, it } from 'vitest';
import { assertTestDatabase, testAdminUrl } from './database-safety';

describe('integration database guard', () => {
  it.each([undefined, 'postgres://x:y@localhost/actiwave', 'postgres://x:y@production/postgres',
    'postgres://x:y@localhost/postgres?options=-csearch_path=public'])('连接前拒绝危险配置 %s', raw => {
    expect(() => testAdminUrl(raw)).toThrow();
  });
  it('拒绝固定测试库和业务库,只接受随机测试库', () => {
    expect(() => assertTestDatabase('postgres://x:y@localhost/actiwave_test')).toThrow();
    expect(() => assertTestDatabase('postgres://x:y@localhost/actiwave')).toThrow();
    expect(assertTestDatabase(`postgres://x:y@localhost/actiwave_test_${'a'.repeat(32)}`)).toContain('actiwave_test_');
  });
});
