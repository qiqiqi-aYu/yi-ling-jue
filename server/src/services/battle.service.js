'use strict';

/**
 * services/battle.service.js —— 回合主链路
 *
 * 一次 POST 完成：AI 决策 → 配对 → 羁绊/属性 → 战斗模拟 → 收入 / 扣血 / 淘汰 →
 * 写战报 → 写存档 → 推进回合。全部写操作在同一个事务里，战斗模拟本身不查库。
 */

const {
  simulateBattle,
} = require('../engine/combat');
const { computeTraits, collectActiveEffects } = require('../engine/synergy');
const {
  resolveTeamStats,
  applyEnemyAura,
  applyEnemySlow,
} = require('../engine/stats');
const { calcRoundIncome, calcGoldAfter } = require('../engine/economy');
const { grantExp } = require('../engine/level');
const {
  calcBattleDamage,
  applyDamage,
  settleEliminations,
  assignRanks,
} = require('../engine/damage');
const { fail } = require('../utils/errors');
const { loadMutable, bumpVersion, streaksOf, nextStreak } = require('./support');
const { instanceId } = require('../utils/id');

/**
 * @param {Object} ctx 依赖
 * @returns {Object} service
 */
function createBattleService(ctx) {
  const { dao, balance, aiService, heroService, traitService, snapshotService, shopService, makeRng } = ctx;
  const economyConfig = balance.engine.economyConfig;
  const damageConfig = balance.engine.damageConfig;
  const statsConfig = balance.engine.statsConfig;
  const levelConfig = balance.engine.levelConfig;
  const maxRound = balance.gameConfig.maxRound || 30;

  /** 由棋子 uid 找到对应的星级，用于扣血权重 */
  const starOf = (units, uid) => {
    const unit = units.find((item) => String(item.uid) === String(uid));
    return unit ? Number(unit.star) || 1 : 1;
  };

  /**
   * 存活判定：以 match_player.eliminated 标记为第一依据（alivePlayers = eliminated=false），
   * 再用 hp > 0 兜底。两条都满足才算活着，避免历史脏数据（hp 已归零但 eliminated 未写回）
   * 被拉进配对，那会让「存活人数」永远降不到 1、回合打不完。
   * @param {Object} player match_player 行
   * @returns {boolean} 是否存活
   */
  const isAlivePlayer = (player) => Boolean(player)
    && !Number(player.eliminated)
    && Number(player.hp) > 0;

  /**
   * 把一方的棋盘实例变成可战斗的最终属性单位。
   * @param {Object[]} unitsIn 棋盘实例（含 row/col）
   * @param {Object} rng 随机流
   * @returns {{units:Object[], activeTraits:Object[], aura:Object, debuff:Object}} 战斗阵容
   */
  function buildTeam(unitsIn) {
    const units = traitService.toUnits(unitsIn);
    const traits = computeTraits(units, balance.engine.traitLevels, balance.engine.traitMeta);
    const effects = collectActiveEffects(traits.list);
    const resolved = resolveTeamStats(units, effects, statsConfig);
    return {
      units: resolved.units,
      activeTraits: traits.list.filter((trait) => trait.activeLevel > 0),
      aura: resolved.aura,
      debuff: resolved.enemyDebuff,
    };
  }

  return {
    /**
     * 执行一回合战斗（P0 主链路）。
     * @param {number} matchId 对局
     * @param {number} roundNo 回合号（必须等于当前回合）
     * @param {number} [expectedVersion] 乐观锁
     * @returns {Promise<Object>} 战报 + 结算
     */
    async battle(matchId, roundNo, expectedVersion) {
      if (!Number.isInteger(Number(roundNo))) throw fail.param('roundNo 必须是整数');
      const no = Number(roundNo);

      return dao.withTransaction(async (conn) => {
        const { match } = await loadMutable(dao, matchId, 0, conn, expectedVersion);
        if (no !== Number(match.round)) throw fail.phase(); // 回合号错位说明重复提交或跳步

        /* ---------- 1. AI 决策（与真人同一套规则） ---------- */
        let players = await dao.getPlayers(matchId, conn);
        const aliveAtStart = players.filter(isAlivePlayer);
        console.log(
          `[battle] match=${matchId} round=${no} 开局存活 ${aliveAtStart.length} 人：`
          + `[${aliveAtStart.map((player) => player.player_index).join(',')}]`,
        );

        const aiActions = {};
        // 只剩 1 人（或 0 人）时对局已经结束，不再让任何人做购买/刷新决策
        const aiCandidates = aliveAtStart.length > 1 ? players : [];
        if (aiCandidates.length === 0) {
          console.log(`[battle] match=${matchId} round=${no} 存活 <=1，跳过 AI 决策与本轮战斗，直接结算排名`);
        }
        for (const player of aiCandidates) {
          if (!player.is_ai || !isAlivePlayer(player)) continue;
          const rng = makeRng(match.seed, `ai-${player.player_index}-${no}`);
          const decision = aiService.decide(
            match,
            player,
            rng,
            () => instanceId(matchId, player.player_index),
          );
          aiActions[player.player_index] = decision.actions;
          // decision.state 用的是运行时字段名，写库时必须映射回 xxx_json 列
          await dao.updatePlayer(
            player.id,
            {
              gold: decision.state.gold,
              level: decision.state.level,
              exp: decision.state.exp,
              win_streak: decision.state.win_streak,
              board_json: decision.state.board,
              bench_json: decision.state.bench,
              pool_json: decision.state.pool,
              shop_json: decision.state.shop,
            },
            conn,
          );
        }
        players = await dao.getPlayers(matchId, conn);

        /*
         * ---------- 2. 配对 ----------
         * 只从未淘汰的玩家里选人：
         *   偶数 → 洗牌后两两随机对战；
         *   奇数 → 随机抽一人与「自己的阵容快照」镜像对战，剩下的人两两配对；
         *   1 人 → 配对为空，本轮不打，直接进入结算（对局结束，分配名次）。
         * 镜像场取代了旧的「奇数人轮空」：轮空者白拿一场胜利、永不掉血，
         * 残局只剩 3 人时会一直拖到 max_round，表现为回合卡死。
         */
        const shuffleRng = makeRng(match.seed, `pairing-${no}`);
        const alive = players.filter(isAlivePlayer);
        const order = shuffleRng.shuffle(alive.slice());
        const pairs = [];

        if (order.length > 1 && order.length % 2 === 1) {
          const mirrorIndex = shuffleRng.nextInt(0, order.length - 1);
          const [mirrorPlayer] = order.splice(mirrorIndex, 1);
          pairs.push({ a: mirrorPlayer, b: mirrorPlayer, mirror: true });
        }
        for (let i = 0; i < order.length; i += 2) {
          if (!order[i] || !order[i + 1]) break; // 防御：奇数残留时不产生半场
          pairs.push({ a: order[i], b: order[i + 1], mirror: false });
        }

        // 调试日志：每轮存活人数 + 本轮配对列表（镜像场记作「座位号(镜像)」）
        const pairText = pairs
          .map((pair) => (pair.mirror
            ? `${pair.a.player_index}(镜像)`
            : `${pair.a.player_index} vs ${pair.b.player_index}`))
          .join(' | ');
        console.log(
          `[battle] match=${matchId} round=${no} 存活 ${alive.length} 人，配对 ${pairs.length} 场：`
          + `${pairText || '无（存活不足 2 人，对局结束）'}`,
        );

        /* ---------- 3. 逐对模拟战斗 ---------- */
        const pairReports = [];
        const resultBySeat = new Map();
        for (const { a, b, mirror } of pairs) {
          // 镜像场：同一个人的阵容快照各 buildTeam 一次，得到两份互相独立的战斗阵容。
          // 两侧 uid 完全相同，而 combat 要求双方 uid 唯一（战报靠它区分施法者），
          // 因此给镜像侧（B）加后缀；只改标识，不动任何属性。
          const teamA = buildTeam(a.board);
          const teamB = mirror ? buildTeam(a.board) : buildTeam(b.board);
          if (mirror) {
            teamB.units = teamB.units.map((unit) => ({ ...unit, uid: `${unit.uid}#m` }));
          }
          // 敌方光环 / 减速互相作用
          const unitsA = applyEnemySlow(applyEnemyAura(teamA.units, teamB.aura), teamB.debuff);
          const unitsB = applyEnemySlow(applyEnemyAura(teamB.units, teamA.aura), teamA.debuff);
          const battleSeed = makeRng(
            match.seed,
            `battle-${no}-${a.player_index}-${mirror ? 'mirror' : b.player_index}`,
          ).seed;
          // 战斗会原地扣减 hp，先记下开场血量，战报给前端画血条用
          const maxHpByUid = new Map(
            [...unitsA, ...unitsB].map((unit) => [String(unit.uid), unit.hp]),
          );
          const fight = simulateBattle({
            teamA: unitsA,
            teamB: unitsB,
            rng: makeRng(battleSeed, 'fight'),
            config: balance.engine.combatConfig,
          });

          if (mirror) {
            /*
             * 镜像场没有「谁赢」的语义，统一按平局结算：
             * 本人扣一次基础伤害（damageToHuman），血量单调下降保证回合能推进到结束；
             * damageToB 只为前端「造成伤害」展示对称，不会再扣第二遍血。
             */
            const dmg = calcBattleDamage(
              { result: 'draw', humanSurvivors: [], opponentSurvivors: [] },
              damageConfig,
            );
            resultBySeat.set(a.player_index, {
              result: 'draw',
              damageToA: dmg.damageToHuman,
              damageToB: dmg.damageToOpponent,
              opponents: [a.player_index],
              mirror: true,
            });
            pairReports.push({
              a: a.player_index,
              b: a.player_index,
              mirror: true,
              result: 'draw',
              seed: battleSeed,
              durationSeconds: fight.durationSeconds,
              survivors: fight.survivors,
              boardA: a.board || [],
              boardB: a.board || [],
              maxHp: Object.fromEntries(maxHpByUid),
              // 镜像侧 uid 去掉 #m 后缀再入战报：两侧本来就是同一批棋子，
              // 前端按 uid 聚合输出时才会把镜像侧的伤害也统计到对应英雄身上
              timeline: fight.timeline.map((frame) => (String(frame.actor || '').endsWith('#m')
                ? { ...frame, actor: String(frame.actor).slice(0, -2) }
                : frame)),
              activeTraitsA: teamA.activeTraits,
              activeTraitsB: teamB.activeTraits,
            });
            continue;
          }

          // combat 用 'lose'，damage 引擎用 'loss'
          const resultForA = fight.result === 'lose' ? 'loss' : fight.result;
          const dmg = calcBattleDamage(
            {
              result: resultForA,
              humanSurvivors: fight.survivorUids.A.map((uid) => ({ star: starOf(teamA.units, uid) })),
              opponentSurvivors: fight.survivorUids.B.map((uid) => ({ star: starOf(teamB.units, uid) })),
            },
            damageConfig,
          );
          resultBySeat.set(a.player_index, {
            result: resultForA,
            damageToA: dmg.damageToHuman,
            damageToB: dmg.damageToOpponent,
            opponents: [b.player_index],
          });
          resultBySeat.set(b.player_index, {
            result: resultForA === 'win' ? 'loss' : resultForA === 'loss' ? 'win' : 'draw',
            damageToA: dmg.damageToOpponent,
            damageToB: dmg.damageToHuman,
            opponents: [a.player_index],
          });
          pairReports.push({
            a: a.player_index,
            b: b.player_index,
            result: fight.result,
            seed: battleSeed,
            durationSeconds: fight.durationSeconds,
            survivors: fight.survivors,
            boardA: a.board || [],
            boardB: b.board || [],
            maxHp: Object.fromEntries(maxHpByUid),
            timeline: fight.timeline,
            activeTraitsA: teamA.activeTraits,
            activeTraitsB: teamB.activeTraits,
          });
        }

        /* ---------- 4. 收入、扣血、淘汰、名次 ---------- */
        const updated = [];
        const settlements = [];
        for (const player of players) {
          const seatResult = resultBySeat.get(player.player_index) || {
            result: 'draw', damageToA: 0, damageToB: 0, opponents: [],
          };
          const streak = nextStreak(player.win_streak, seatResult.result);
          const income = calcRoundIncome(
            { goldBefore: player.gold, ...streaksOf(streak) },
            economyConfig,
          );
          const goldAfter = calcGoldAfter(
            { goldBefore: player.gold, incomeTotal: income.total },
            economyConfig,
          ).goldAfter;
          const hp = applyDamage(player.hp, seatResult.damageToA).hpAfter;

          // 回合结算自动获得经验：仅存活者成长，死于本回合的玩家不再升级。
          // 升级所需经验与人口上限全部由 engine/level.js 按 level_config 计算。
          const levelBefore = Number(player.level);
          const expBefore = Number(player.exp);
          const gainedExp = hp > 0 ? levelConfig.expPerRound : 0;
          const expState = gainedExp > 0
            ? grantExp({ level: levelBefore, exp: expBefore }, gainedExp, levelConfig)
            : { level: levelBefore, exp: expBefore, leveled: 0 };

          const updatedPlayer = {
            ...player,
            hp,
            gold: goldAfter,
            level: expState.level,
            exp: expState.exp,
            win_streak: streak,
          };
          updated.push({
            ...updatedPlayer,
            isAlive: hp > 0,
            seatNo: player.player_index,
            id: player.id,
            eliminatedRound: player.hp > 0 && hp <= 0 ? no : player.eliminated_round || 0,
          });
          settlements.push({
            playerIndex: player.player_index,
            opponentIndex: seatResult.opponents[0] ?? null,
            result: seatResult.result,
            goldBefore: player.gold,
            incomeBase: income.base,
            incomeInterest: income.interest,
            incomeStreak: income.streakBonus,
            incomeTotal: income.total,
            goldAfter,
            damageTaken: seatResult.damageToA,
            damageDealt: seatResult.damageToB,
            hpBefore: player.hp,
            hpAfter: hp,
            streak,
            levelBefore,
            levelAfter: expState.level,
            expBefore,
            expAfter: expState.exp,
            expGained: gainedExp,
            leveled: expState.leveled || 0,
          });
        }

        const elimination = settleEliminations(updated, no);
        const aliveSeats = elimination.players
          .filter((player) => player.isAlive)
          .map((player) => player.player_index);
        const aliveCount = aliveSeats.length;
        const matchOver = aliveCount <= 1 || no >= maxRound;
        console.log(
          `[battle] match=${matchId} round=${no} 结算完成：存活 ${aliveCount} 人 [${aliveSeats.join(',')}]，`
          + `matchOver=${matchOver}`,
        );
        let ranked = null;
        if (matchOver) {
          ranked = assignRanks(elimination.players.map((player) => ({ ...player, hp: player.hp })));
        }
        const rankBySeat = new Map(ranked ? ranked.map((player) => [player.seatNo, player.finalRank]) : []);

        for (const player of elimination.players) {
          const rank = rankBySeat.get(player.player_index) || player.rank || null;
          await dao.updatePlayer(
            player.id,
            {
              hp: player.hp,
              gold: player.gold,
              level: player.level,
              exp: player.exp,
              win_streak: player.win_streak,
              eliminated: player.isAlive ? 0 : 1,
              eliminated_round: player.eliminatedRound || player.eliminated_round || null,
              rank,
            },
            conn,
          );
        }

        const humanSeat = players.find((player) => !player.is_ai);
        // 真人已淘汰或本轮轮空（存活不足 2 人）时不在任何配对里：
        // 此时返回空战报，绝不复用别人的战报，否则会出现「战报里打的是别人的对局」。
        const humanPair = pairReports.find(
          (report) => report.a === humanSeat.player_index || report.b === humanSeat.player_index,
        ) || {};
        const humanPaired = humanPair.a !== undefined;

        // 配对由洗牌产生，真人可能落在 a 侧也可能落在 b 侧。
        // pairReports 里的 result / survivors / activeTraits 都是 a 侧视角，
        // 这里统一折算成玩家视角，避免战报出现「对手是自己」「胜负反转」。
        const isMirror = Boolean(humanPair.mirror);
        const humanIsA = humanPair.a === humanSeat.player_index;
        const opponentSeat = humanIsA ? humanPair.b : humanPair.a;
        // combat 返回 'lose'，对外统一用 'loss'，与 settlement.result 口径一致。
        const normalizeResult = (result) => (result === 'lose' ? 'loss' : (result || 'draw'));
        const flipResult = (result) => {
          if (result === 'win') return 'loss';
          if (result === 'loss' || result === 'lose') return 'win';
          return 'draw';
        };

        // 双方棋盘：只回传站位与展示字段，供前端在统一 8×7 棋盘上渲染与播动画。
        // 镜像场双方是同一套阵容、uid 重复，opponentBoard 留空由前端按「镜像」标记处理。
        const maxHpMap = humanPair.maxHp || {};
        const publicBoard = (board) => (board || []).map((unit) => ({
          uid: unit.uid,
          heroId: unit.heroId,
          name: unit.name,
          star: unit.star,
          cost: unit.cost,
          row: unit.row,
          col: unit.col,
          maxHp: maxHpMap[String(unit.uid)] || null,
        }));
        const myBoard = humanPaired
          ? publicBoard(humanIsA ? humanPair.boardA : humanPair.boardB)
          : [];
        const opponentBoard = (!humanPaired || isMirror)
          ? []
          : publicBoard(humanIsA ? humanPair.boardB : humanPair.boardA);

        const roundResult = {
          roundNo: no,
          battle: {
            mySide: humanIsA ? 'A' : 'B',
            // 镜像场对手就是自己：不返回 playerIndex（否则前端会显示「对手是自己」），
            // 改用 mirror 标记，由前端决定怎么呈现
            opponent: isMirror || opponentSeat === undefined || opponentSeat === null
              ? null
              : { playerIndex: opponentSeat },
            mirror: isMirror,
            result: humanPaired
              ? (humanIsA ? normalizeResult(humanPair.result) : flipResult(humanPair.result))
              : 'draw',
            seed: humanPair.seed || null,
            durationSeconds: humanPair.durationSeconds || 0,
            survivors: humanPair.survivors || { A: 0, B: 0 },
            timeline: humanPair.timeline || [],
            myBoard,
            opponentBoard,
          },
          pairs: pairReports,
          settlement: settlements.find((item) => item.playerIndex === humanSeat.player_index) || settlements[0],
          playerResults: settlements,
          activeTraits: humanPaired
            ? ((humanIsA ? humanPair.activeTraitsA : humanPair.activeTraitsB) || [])
            : [],
          aiActions,
        };

        /*
         * ---------- 4.5 回合结束自动刷新商店（免费） ----------
         * 规则设定：每打完一回合，真人的商店自动重发一次，不扣金币。
         * 复用 shopService.refreshCore 的免费模式，锁定格仍然保留（与手动刷新同一套语义）。
         * 只刷真人：AI 不读商店格（ai.service 直接按概率从卡池抽牌），刷了也不会被使用。
         * 卡池抽空等异常只记日志，不能让商店问题把整回合结算打回滚。
         */
        let shopRefreshed = false;
        if (!matchOver) {
          const humanAfter = await dao.getPlayer(matchId, humanSeat.player_index, conn);
          const humanAlive = humanAfter
            && Number(humanAfter.hp) > 0
            && !Number(humanAfter.eliminated);
          if (humanAlive) {
            try {
              await shopService.refreshCore(match, humanAfter, conn, { free: true });
              shopRefreshed = true;
            } catch (err) {
              console.warn(
                `[battle] match=${matchId} round=${no} 自动刷新商店失败（忽略）：${err.message}`,
              );
            }
          }
        }
        roundResult.shopRefreshed = shopRefreshed;

        await dao.insertRound(matchId, no, roundResult, settlements, conn);

        /* ---------- 5. 写存档 + 推进 ---------- */
        const nextState = {
          match: { ...match, round: matchOver ? no : no + 1, status: matchOver ? 'finished' : 'running' },
          players: elimination.players.map((player) => ({
            ...player,
            rank: rankBySeat.get(player.player_index) || player.rank || null,
          })),
          rng: { seed: match.seed },
        };
        const snapshotId = await snapshotService.save(matchId, no, nextState, conn);
        const version = await bumpVersion(dao, match, conn);
        if (matchOver) {
          await dao.updateMatch(matchId, { status: 'finished' }, conn, Number(match.version) + 1);
        } else {
          await dao.updateMatch(matchId, { round: no + 1 }, conn, Number(match.version) + 1);
        }

        return {
          roundNo: no,
          battle: roundResult.battle,
          settlement: roundResult.settlement,
          playerResults: settlements,
          activeTraits: roundResult.activeTraits,
          shopRefreshed,
          snapshotId,
          nextRound: matchOver ? null : no + 1,
          matchOver,
          myRank: rankBySeat.get(humanSeat.player_index) || null,
          version,
        };
      });
    },

    /** 回合列表 */
    async listRounds(matchId) {
      return dao.listRounds(matchId);
    },

    /** 单回合详情 */
    async getRound(matchId, roundNo) {
      const row = await dao.getRound(matchId, roundNo);
      if (!row) throw fail.unit(`round:${roundNo}`);
      return row;
    },

    /** 战报（含时间轴，前端按 timeline 的 t 播放简版动画） */
    async getBattle(matchId, roundNo) {
      const row = await dao.getRound(matchId, roundNo);
      if (!row) throw fail.unit(`round:${roundNo}`);
      const log = row.battleLog || {};
      return {
        roundNo: row.round_no,
        ...(log.battle || {}),
        pairs: log.pairs || [],
        activeTraits: log.activeTraits || [],
        aiActions: log.aiActions || {},
      };
    },
  };
}

module.exports = { createBattleService };
