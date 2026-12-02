'use strict';

/**
 * tests/integration/bench.ops.test.js —— 备战席操作集成测试（真实 MySQL）
 *
 * 覆盖本轮新增/修复的三条规则：
 *   1. 棋盘棋子撤回备战席时，前端只传 location=2（不带 benchIndex），
 *      必须自动落到空位，不能因为备战席已有棋子而报「下标重复占用」；
 *   2. 备战席棋子可以直接出售（退款 + 归还卡池），不必先上阵；
 *   3. 战斗结束后真人商店自动免费刷新，且不扣金币。
 */

const request = require('supertest');
const { createApp } = require('../../src/app');
const { createServices } = require('../../src/services');

const header = (token) => ({ Authorization: `Bearer ${token}` });
const rid = (suffix) => `bench-${Date.now()}-${suffix}`;

describe('备战席：撤回 / 出售 / 回合自动刷商店', () => {
  let app;
  let services;
  let token;
  let matchId;
  let version;
  let gold;
  const bought = [];

  beforeAll(async () => {
    services = await createServices();
    app = await createApp({ services });

    const login = await request(app)
      .post('/api/v1/auth/miniapp/login')
      .send({ code: 'bench-ops-test' });
    token = login.body.data.token;

    const created = await request(app)
      .post('/api/v1/matches')
      .set(header(token))
      .send({ clientRequestId: rid('create') });
    expect(created.body.code).toBe(0);
    matchId = created.body.data.matchId;
    version = created.body.data.version;
    gold = created.body.data.me.gold;
  });

  afterAll(async () => {
    if (matchId) await services.dao.deleteMatch(matchId);
    const { closePool } = require('../../src/config/db');
    await closePool();
  });

  test('买两个棋子进备战席', async () => {
    for (let slotNo = 1; slotNo <= 5 && bought.length < 2; slotNo += 1) {
      const res = await request(app)
        .post(`/api/v1/matches/${matchId}/shop/buy`)
        .set(header(token))
        .send({ clientRequestId: rid(`buy-${slotNo}`), slotNo, version });
      if (res.body.code !== 0) continue;                     // 金币不足属于合法分支
      version = res.body.data.version;
      gold = res.body.data.goldAfter;
      bought.push(res.body.data.bought);
    }
    expect(bought.length).toBe(2);

    const board = await request(app).get(`/api/v1/matches/${matchId}/board`).set(header(token));
    expect(board.body.data.bench).toHaveLength(2);
    expect(board.body.data.board).toHaveLength(0);
  });

  test('上阵一个棋子，备战席仍有 1 个', async () => {
    const uid = bought[0].uid;
    const res = await request(app)
      .post(`/api/v1/matches/${matchId}/board/deploy`)
      .set(header(token))
      .send({
        clientRequestId: rid('deploy-on'),
        version,
        instanceId: uid,
        location: 1,
        row: 0,
        col: 0,
      });
    expect(res.body.code).toBe(0);
    expect(res.body.data.board).toHaveLength(1);
    expect(res.body.data.bench).toHaveLength(1);
    version = res.body.data.version;
  });

  test('撤回：只传 location=2 也能落到空位（备战席非空）', async () => {
    const uid = bought[0].uid;
    const res = await request(app)
      .post(`/api/v1/matches/${matchId}/board/deploy`)
      .set(header(token))
      .send({
        clientRequestId: rid('deploy-off'),
        version,
        instanceId: uid,
        location: 2,
        // 故意不传 benchIndex：前端「点棋盘棋子撤回」走的就是这条路径
      });
    expect(res.body.code).toBe(0);
    expect(res.body.data.board).toHaveLength(0);
    expect(res.body.data.bench).toHaveLength(2);
    // 撤回不改变金币与卡池，只是位置变化
    expect(res.body.data.bench.map((unit) => unit.uid)).toContain(uid);
    version = res.body.data.version;
  });

  test('出售备战席棋子：退款 + 归还卡池', async () => {
    const board = await request(app).get(`/api/v1/matches/${matchId}/board`).set(header(token));
    const bench = board.body.data.bench;
    expect(bench.length).toBe(2);
    const target = bench[0];

    const before = await request(app).get(`/api/v1/matches/${matchId}/shop`).set(header(token));
    const poolBefore = before.body.data.pool.find((card) => Number(card.heroId) === Number(target.heroId));

    const res = await request(app)
      .post(`/api/v1/matches/${matchId}/heroes/${target.uid}/sell`)
      .set(header(token))
      .send({ clientRequestId: rid('sell-bench'), version });
    expect(res.body.code).toBe(0);
    expect(res.body.data.refund).toBeGreaterThan(0);
    expect(res.body.data.goldAfter).toBe(gold + res.body.data.refund);
    gold = res.body.data.goldAfter;
    version = res.body.data.version;

    const after = await request(app).get(`/api/v1/matches/${matchId}/board`).set(header(token));
    expect(after.body.data.bench).toHaveLength(1);
    expect(after.body.data.board).toHaveLength(0);

    const shopAfter = await request(app).get(`/api/v1/matches/${matchId}/shop`).set(header(token));
    const poolAfter = shopAfter.body.data.pool.find((card) => Number(card.heroId) === Number(target.heroId));
    expect(Number(poolAfter.remaining)).toBe(Number(poolBefore.remaining) + 1);
  });

  test('战斗结束后商店自动刷新且不扣金币', async () => {
    const stateBefore = await request(app).get(`/api/v1/matches/${matchId}`).set(header(token));
    version = stateBefore.body.data.version;
    const shopBefore = stateBefore.body.data.shop;
    const goldBefore = stateBefore.body.data.me.gold;

    const res = await request(app)
      .post(`/api/v1/matches/${matchId}/rounds/1/battle`)
      .set(header(token))
      .send({ clientRequestId: rid('battle'), version });
    expect(res.body.code).toBe(0);
    expect(res.body.data.shopRefreshed).toBe(true);

    // 结算已经加过回合收入，商店刷新不能额外扣钱：金币必须等于结算给出的 goldAfter
    expect(res.body.data.settlement.goldAfter).toBe(goldBefore + res.body.data.settlement.incomeTotal);
    version = res.body.data.version;

    const stateAfter = await request(app).get(`/api/v1/matches/${matchId}`).set(header(token));
    expect(stateAfter.body.data.me.gold).toBe(res.body.data.settlement.goldAfter);
    expect(stateAfter.body.data.shop).toHaveLength(5);
    expect(stateAfter.body.data.shop.every((slot) => slot.heroId)).toBe(true);
    // 商店确实换了内容（换行标签让同一批概率下重复抽到完全相同 5 张的概率极低）
    expect(JSON.stringify(stateAfter.body.data.shop.map((slot) => slot.heroId)))
      .not.toBe(JSON.stringify(shopBefore.map((slot) => slot.heroId)));
  });
});
