'use strict';

/**
 * tests/integration/pairing.mirror.test.js —— 残局配对回归测试（真实 MySQL）
 *
 * 复现并锁死「存活 3 人时回合卡死」：
 *   旧逻辑把奇数存活者的最后一个判为轮空（bye）——白拿一场胜利、整轮不掉血；
 *   残局只剩 3 人时，轮空者永远死不了，另一个对局又可能反复平局，
 *   于是一直拖到 max_round 才结束，表现为「回合打不完」。
 *
 * 新逻辑：
 *   奇数存活 → 随机抽一人与自己的阵容快照镜像对战（按平局扣一次基础伤害），
 *   剩下的人两两配对；所有人每轮都会掉血，血量单调下降，回合必然推进到结束。
 *   存活 1 人 → 不再配对、不再打，直接结算排名。
 */

const { createServices } = require('../../src/services');

describe('残局配对：奇数存活走镜像，1 人直接结算', () => {
  let services;
  let matchId;
  let soloMatchId;

  beforeAll(async () => {
    services = await createServices();
  });

  afterAll(async () => {
    if (matchId) await services.dao.deleteMatch(matchId);
    if (soloMatchId) await services.dao.deleteMatch(soloMatchId);
    // 释放 mysql2 连接池，避免 Jest 因 TCP 句柄悬挂而不退出
    const { closePool } = require('../../src/config/db');
    await closePool();
  });

  /**
   * 把 8 名参与者改造成指定残局：
   *   存活 = hp > 0 且 eliminated = 0；其余全部标记淘汰。
   * @param {number} id 对局 id
   * @param {Object<number, {hp:number, eliminated:number}>} overrides 按座位号覆盖
   * @returns {Promise<Object[]>} 改造后的 8 名参与者
   */
  async function arrange(id, overrides) {
    const players = await services.dao.getPlayers(id);
    for (const player of players) {
      const seat = player.player_index;
      const override = overrides[seat] || { hp: 0, eliminated: 1 };
      await services.dao.updatePlayer(player.id, {
        hp: override.hp,
        eliminated: override.eliminated,
        eliminated_round: override.eliminated ? 1 : null,
      });
    }
    return services.dao.getPlayers(id);
  }

  test('存活 3 人：1 场镜像 + 1 场对打，已淘汰者不参与配对', async () => {
    const created = await services.matchService.create({});
    matchId = created.matchId;

    // 座位 0/1/2 存活；座位 3 血量还有 50 但 eliminated=1（脏数据模拟），必须被排除
    const players = await arrange(matchId, {
      0: { hp: 30, eliminated: 0 },
      1: { hp: 26, eliminated: 0 },
      2: { hp: 22, eliminated: 0 },
      3: { hp: 50, eliminated: 1 },
    });
    const aliveSeats = players
      .filter((player) => !Number(player.eliminated) && Number(player.hp) > 0)
      .map((player) => player.player_index);
    expect(aliveSeats).toEqual([0, 1, 2]);

    const res = await services.battleService.battle(matchId, 1);
    expect(res.matchOver).toBe(false);
    expect(res.nextRound).toBe(2);

    const round = await services.battleService.getRound(matchId, 1);
    const pairs = round.battleLog.pairs;
    // 3 人 → 1 场镜像 + 1 场正常对局
    expect(pairs).toHaveLength(2);

    const mirrorPairs = pairs.filter((pair) => pair.mirror === true);
    expect(mirrorPairs).toHaveLength(1);
    expect(mirrorPairs[0].a).toBe(mirrorPairs[0].b);

    // 配对里的座位只能是存活者，已淘汰的座位 3 绝不能出现
    // （镜像场 a/b 是同一座位，去重后再比较）
    const pairedSeats = [...new Set(pairs.flatMap((pair) => [pair.a, pair.b]))].sort((x, y) => x - y);
    expect(pairedSeats).toEqual([0, 1, 2]);
    expect(pairedSeats).not.toContain(3);

    // 每名存活者都不会因为「没人打」而白涨血：血量只降不升
    for (const seat of aliveSeats) {
      const settled = res.playerResults.find((item) => item.playerIndex === seat);
      expect(settled.hpAfter).toBeLessThanOrEqual(settled.hpBefore);
    }
    // 镜像场按平局结算：本人必掉一次基础伤害（旧逻辑里轮空者是 0 伤害 + 白拿胜利）
    const mirrorSeat = mirrorPairs[0].a;
    const mirrorSettled = res.playerResults.find((item) => item.playerIndex === mirrorSeat);
    expect(mirrorSettled.result).toBe('draw');
    expect(mirrorSettled.damageTaken).toBeGreaterThan(0);
    // 镜像场不产生第二份扣血：本人血量 = 扣血前 - 一次伤害
    expect(mirrorSettled.hpAfter).toBe(mirrorSettled.hpBefore - mirrorSettled.damageTaken);
    // 正常对局一方胜一方负、负方掉血（两块阵容至少一方做出伤害）
    const normalPair = pairs.find((pair) => pair.mirror !== true);
    const pairSeats = [normalPair.a, normalPair.b];
    const pairDamage = pairSeats
      .map((seat) => res.playerResults.find((item) => item.playerIndex === seat).damageTaken)
      .reduce((sum, value) => sum + value, 0);
    expect(pairDamage).toBeGreaterThan(0);
  });

  test('连续推进直到分出胜负：不会再出现「轮空者永不掉血」的死循环', async () => {
    // 独立开一局，避免依赖上一个用例的战斗结果（对局种子是随机的）
    const created = await services.matchService.create({});
    const id = created.matchId;
    try {
      await arrange(id, {
        0: { hp: 30, eliminated: 0 },
        1: { hp: 26, eliminated: 0 },
        2: { hp: 22, eliminated: 0 },
      });

      let round = 1;
      let res = await services.battleService.battle(id, round);
      let guard = 0;
      while (!res.matchOver && guard < 20) {
        round = res.nextRound;
        res = await services.battleService.battle(id, round);
        guard += 1;
      }

      // 关键断言：3 人残局必须在有限回合内打完（旧逻辑的轮空者永不掉血会拖到 max_round）
      expect(res.matchOver).toBe(true);
      expect(res.nextRound).toBeNull();
      expect(guard).toBeLessThan(20);
      expect(res.myRank).toBeGreaterThanOrEqual(1);

      const rows = await services.dao.getPlayers(id);
      expect(rows.filter((row) => !Number(row.eliminated)).length).toBe(1);

      const final = await services.battleService.getRound(id, round);
      expect(final.battleLog.pairs.length).toBeLessThanOrEqual(2);
    } finally {
      await services.dao.deleteMatch(id);
    }
  });

  test('存活 1 人：不配对、不再扣血，直接结算排名', async () => {
    const created = await services.matchService.create({});
    soloMatchId = created.matchId;

    // 只留真人（座位 0）活着，其余全部淘汰
    await arrange(soloMatchId, {
      0: { hp: 33, eliminated: 0 },
    });

    const res = await services.battleService.battle(soloMatchId, 1);
    expect(res.matchOver).toBe(true);
    expect(res.nextRound).toBeNull();
    expect(res.myRank).toBe(1);

    const round = await services.battleService.getRound(soloMatchId, 1);
    expect(round.battleLog.pairs).toEqual([]);

    const survivor = res.playerResults.find((item) => item.playerIndex === 0);
    expect(survivor.damageTaken).toBe(0);
    expect(survivor.hpAfter).toBe(33);

    const match = await services.dao.getMatch(soloMatchId);
    expect(match.status).toBe('finished');
  });
});
