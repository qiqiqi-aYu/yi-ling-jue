'use strict';

/**
 * tests/integration/admin.config.test.js —— 后台数值配置接口（真实 MySQL）
 *
 * 覆盖：角色守卫、配置读取、标量批量更新、非法参数拦截、缓存刷新、admin_log 落库。
 * 测试会把改过的 game_config 恢复原值，避免污染后续用例。
 */

const request = require('supertest');
const { createApp } = require('../../src/app');
const { createServices } = require('../../src/services');

const rid = (suffix) => `admin-${Date.now()}-${suffix}`;

describe('后台数值配置（H 组第一批）', () => {
  let app;
  let services;
  let adminToken;
  let playerToken;
  let originalBaseIncome;
  let originalOdds;
  let changed = false;
  let oddsChanged = false;

  beforeAll(async () => {
    services = await createServices();
    app = await createApp({ services });

    const admin = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ username: 'admin', password: 'admin123' });
    expect(admin.body.code).toBe(0);
    adminToken = admin.body.data.token;

    const player = await request(app)
      .post('/api/v1/auth/miniapp/login')
      .send({ code: 'admin-config-test' });
    expect(player.body.code).toBe(0);
    playerToken = player.body.data.token;

    const rows = await services.dao.listConfig();
    const row = rows.find((item) => item.config_key === 'base_income');
    originalBaseIncome = row && row.config_value;
    originalOdds = await services.dao.listOdds();
  });

  afterAll(async () => {
    if (changed && originalBaseIncome !== undefined) {
      await services.dao.withTransaction(async (conn) => {
        await services.dao.updateConfigValue('base_income', originalBaseIncome, conn);
      });
      await require('../../src/config/balance.loader').refreshBalance();
    }
    if (oddsChanged && originalOdds) {
      await services.dao.withTransaction(async (conn) => {
        for (const row of originalOdds) {
          await services.dao.updateOddsValue(row.level, row.cost, row.probability, conn);
        }
      });
      await require('../../src/config/balance.loader').refreshBalance();
    }
    const { closePool } = require('../../src/config/db');
    await closePool();
  });

  const adminHeader = () => ({ Authorization: `Bearer ${adminToken}` });
  const playerHeader = () => ({ Authorization: `Bearer ${playerToken}` });

  test('角色守卫：player 访问后台接口被拒绝', async () => {
    const res = await request(app)
      .get('/api/v1/admin/config/balance')
      .set(playerHeader());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(2002);
  });

  test('管理员可读取全量配置、可编辑字段规格与缓存状态', async () => {
    const res = await request(app)
      .get('/api/v1/admin/config/balance')
      .set(adminHeader());
    expect(res.body.code).toBe(0);
    const data = res.body.data;
    expect(Array.isArray(data.rows)).toBe(true);
    expect(data.rows.some((row) => row.config_key === 'base_income')).toBe(true);
    expect(data.spec.base_income).toMatchObject({ type: 'int', group: 'economy' });
    expect(data.spec.streak_bonus_rules).toBeUndefined(); // JSON 配置不在本批白名单
    expect(data.cache).toHaveProperty('loadCount');
  });

  test('非法参数：未知键 / 非整数 / JSON 配置一律拦截', async () => {
    const cases = [
      { values: { not_a_key: 1 } },
      { values: { base_income: 'abc' } },
      { values: { streak_bonus_rules: '[]' } },
      { values: {} },
    ];
    for (const body of cases) {
      const res = await request(app)
        .put('/api/v1/admin/config/balance')
        .set(adminHeader())
        .send({ ...body, clientRequestId: rid('bad') });
      expect([1001, 4001]).toContain(res.body.code);
    }
  });

  test('批量更新标量、写 admin_log、刷新后业务侧立即读到新值', async () => {
    const nextValue = Number(originalBaseIncome) + 1;
    const res = await request(app)
      .put('/api/v1/admin/config/balance')
      .set(adminHeader())
      .send({
        clientRequestId: rid('update'),
        values: { base_income: nextValue },
        reason: 'integration test',
      });
    expect(res.body.code).toBe(0);
    changed = true;
    expect(res.body.data.updated[0]).toMatchObject({ key: 'base_income', after: String(nextValue) });

    const rows = await services.dao.listConfig();
    expect(rows.find((row) => row.config_key === 'base_income').config_value).toBe(String(nextValue));

    // 后台自己的读接口
    const balance = await request(app).get('/api/v1/config/balance').set(playerHeader());
    expect(balance.body.data.baseIncome).toBe(nextValue);

    // 写操作日志
    const logs = await services.dao.listLogs(1, 5);
    expect(logs.some((log) => log.action === 'config.balance.update')).toBe(true);
  });

  test('概率矩阵：读取 9×5 且每级合计 1.0000', async () => {
    const res = await request(app)
      .get('/api/v1/admin/config/shop-odds')
      .set(adminHeader());
    expect(res.body.code).toBe(0);
    const data = res.body.data;
    expect(data.rows).toHaveLength(45);
    expect(data.levels).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const level of data.levels) expect(data.totals[level]).toBeCloseTo(1, 4);
  });

  test('概率矩阵：合计不等于 1 时整批拒绝且库不变', async () => {
    const before = await services.dao.listOdds();
    const rows = before.map((row) => ({ ...row, probability: row.level === 1 ? '0.5000' : row.probability }));
    const res = await request(app)
      .put('/api/v1/admin/config/shop-odds')
      .set(adminHeader())
      .send({ clientRequestId: rid('bad-odds'), rows, reason: 'integration bad' });
    expect(res.body.code).toBe(4001);
    expect(res.body.message).toContain('等级 1');
    const after = await services.dao.listOdds();
    expect(after).toEqual(before);
  });

  test('概率矩阵：合法改动整批落库并立即生效', async () => {
    // 从 cost=1 挪 0.0001 到 cost=2：每级 cost=1 都有余量，合计保持不变
    const rows = (await services.dao.listOdds()).map((row) => ({
      level: row.level,
      cost: row.cost,
      probability: row.cost === 1
        ? (Number(row.probability) - 0.0001).toFixed(4)
        : (Number(row.probability) + (row.cost === 2 ? 0.0001 : 0)).toFixed(4),
    }));
    const res = await request(app)
      .put('/api/v1/admin/config/shop-odds')
      .set(adminHeader())
      .send({ clientRequestId: rid('odds-ok'), rows, reason: 'integration odds' });
    expect(res.body.code).toBe(0);
    oddsChanged = true;
    expect(res.body.data.updatedCells).toBe(45);

    const logs = await services.dao.listLogs(1, 5);
    expect(logs.some((log) => log.action === 'config.odds.update')).toBe(true);

    const publicOdds = await request(app).get('/api/v1/config/shop-odds').set(playerHeader());
    expect(publicOdds.body.data.totals[1]).toBeCloseTo(1, 4);

    const stored = await services.dao.listOdds();
    const cell = stored.find((row) => row.level === 1 && row.cost === 1);
    expect(Number(cell.probability)).toBeLessThan(Number(originalOdds.find((row) => row.level === 1 && row.cost === 1).probability));
  });

  test('手动强制刷新配置缓存', async () => {
    const res = await request(app)
      .post('/api/v1/admin/config/refresh')
      .set(adminHeader())
      .send({ clientRequestId: rid('refresh') });
    expect(res.body.code).toBe(0);
    expect(res.body.data.version).toBeTruthy();
    expect(Array.isArray(res.body.data.warnings)).toBe(true);
  });
});
