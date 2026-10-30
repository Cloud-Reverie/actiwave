/** 集成测试只能创建本次运行的随机库;绝不接受业务库作为清库目标。 */
export function testAdminUrl(raw: string | undefined): URL {
  if (!raw) throw new Error('缺少 TEST_DATABASE_ADMIN_URL(仅接受本机 /postgres 管理库)');
  const url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/postgres' || url.search || !url.username) {
    throw new Error('测试数据库配置不安全:只允许本机 /postgres 管理库,禁止 URL 参数');
  }
  return url;
}

export function assertTestDatabase(raw: string | undefined): string {
  if (!raw || !/^actiwave_test_[a-f0-9]{32}$/.test(new URL(raw).pathname.slice(1))) {
    throw new Error('拒绝操作非本次集成测试数据库');
  }
  const url = new URL(raw);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  testAdminUrl(admin.toString());
  return url.pathname.slice(1);
}
