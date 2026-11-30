'use strict';

/**
 * services/admin.service.js —— 后台数值配置（H 组第一批）
 *
 * 只处理 game_config 里的标量参数（int / decimal）：
 *   - JSON 列（连胜规则、积分表等）结构复杂，单独一批接口再做，避免误改；
 *   - 所有可修改的键必须先在 balance.loader 的 GAME_CONFIG_SPEC 里登记，
 *     杜绝后台往数据库里塞未知参数。
 *
 * 写入顺序：事务内更新 + 写 admin_log → 提交 → 强制刷新配置快照。
 * 若刷新阶段校验失败，用事务把旧值写回并留一条 rollback 日志，避免「库里改了但服务不认」。
 */

const { GAME_CONFIG_SPEC, refreshBalance, getBalanceLoader } = require('../config/balance.loader');
const { fail } = require('../utils/errors');

/** 允许后台修改的标量参数白名单（键 → 规格） */
const SCALAR_SPEC = Object.fromEntries(
  Object.entries(GAME_CONFIG_SPEC).filter(([, spec]) => spec.type === 'int' || spec.type === 'decimal'),
);

/**
 * 把新快照原地合并进旧对象。
 *
 * services 里的 economyService / battleService 等在构造时就捕获了
 * `balance.engine.economyConfig` 这类子对象引用，直接把 `ctx.balance` 换成新对象
 * 不会让它们看到新值；这里保持引用不变、只替换内容，改完数值无需重启服务。
 *
 * @param {Object} target 旧快照（services 持有）
 * @param {Object} source 新快照
 */
function mergeInPlace(target, source) {
  if (!target || typeof target !== 'object' || !source || typeof source !== 'object') return;
  if (Array.isArray(source)) {
    if (Array.isArray(target)) {
      target.length = 0;
      source.forEach((item) => target.push(item));
    }
    return;
  }
  if (source instanceof Map) {
    if (target instanceof Map) {
      target.clear();
      source.forEach((value, key) => target.set(key, value));
    }
    return;
  }
  for (const [key, value] of Object.entries(source)) {
    const old = target[key];
    if (old && typeof old === 'object' && value && typeof value === 'object') {
      mergeInPlace(old, value);
    } else {
      target[key] = value;
    }
  }
}

/**
 * @param {{dao:Object, balance:Object}} ctx 依赖
 * @returns {Object} service
 */
function createAdminService(ctx) {
  const { dao, balance } = ctx;

  /**
   * 校验批量入参，返回规范化后的变更列表。
   * @param {Object} values 形如 { base_income: 6, star_hp_multiplier: 1.9 }
   * @returns {Array<{key:string, field:string, group:string, type:string, before:null, after:string}>}
   */
  function validateValues(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length === 0) {
      throw fail.param('values 必须是非空对象，形如 { "base_income": 6 }');
    }

    return Object.entries(values).map(([key, raw]) => {
      const spec = SCALAR_SPEC[key];
      if (!spec) {
        throw fail.config(`配置项 ${key} 不存在，或属于 JSON 配置（本批接口只允许修改标量参数）`);
      }

      let value;
      if (spec.type === 'int') {
        if (!/^-?\d+$/.test(String(raw))) throw fail.config(`${key} 必须是整数，收到 ${JSON.stringify(raw)}`);
        value = Number(raw);
        if (!Number.isSafeInteger(value) || value < 0 || value > 1e9) {
          throw fail.config(`${key} 超出允许范围（0 ~ 1000000000）`);
        }
      } else {
        value = Number(raw);
        if (!Number.isFinite(value) || value <= 0 || value > 1000) {
          throw fail.config(`${key} 必须是 0 ~ 1000 之间的正数`);
        }
      }

      return { key, field: spec.field, group: spec.group, type: spec.type, before: null, after: String(value) };
    });
  }

  /**
   * 写入 → 记日志 → 刷缓存的通用流程；刷新失败时回滚旧值并留 rollback 日志。
   * @param {Object} admin JWT 身份
   * @param {{action:string,target:string,detail:Object,write:Function,rollback:Function}} options 事务体
   * @returns {Promise<Object>} 新快照元信息
   */
  async function commitWithRefresh(admin, options) {
    if (!admin || !admin.adminId) throw fail.auth();
    const { action, target, detail, write, rollback } = options;

    await dao.withTransaction(async (conn) => {
      await write(conn);
      await dao.insertLog(admin.adminId, action, target, detail, conn);
    });

    // 强制重载，并把新值原地写回 services 持有的快照，避免重启才生效
    let snapshot;
    try {
      snapshot = await refreshBalance();
      mergeInPlace(balance, snapshot);
    } catch (err) {
      await dao.withTransaction(async (conn) => {
        await rollback(conn);
        await dao.insertLog(
          admin.adminId,
          `${action}.rollback`,
          target,
          { reason: '刷新后配置校验失败，自动回滚', error: err.message },
          conn,
        );
      });
      throw fail.config(`配置校验失败，已回滚：${err.message}`);
    }

    return {
      version: snapshot.version,
      loadedAt: snapshot.loadedAt,
      warnings: snapshot.warnings || [],
      cache: getBalanceLoader().stats(),
    };
  }

  return {
    /** 读落库的全量配置 + 可编辑字段规格 + 缓存状态 */
    async configBalance() {
      const rows = await dao.listConfig();
      const spec = Object.fromEntries(
        Object.entries(SCALAR_SPEC).map(([key, item]) => [
          key,
          { field: item.field, group: item.group, type: item.type },
        ]),
      );
      const groups = [...new Set(rows.map((row) => row.group_name).filter(Boolean))].sort();
      return { rows, groups, spec, cache: getBalanceLoader().stats() };
    },

    /**
     * 批量更新标量配置并刷新缓存。
     * @param {Object} values 键 → 新值
     * @param {Object} admin JWT 身份（含 adminId）
     * @param {string} [reason] 变更原因
     */
    async updateBalance(values, admin, reason) {
      if (!admin || !admin.adminId) throw fail.auth();
      const changes = validateValues(values);
      const oldRows = await dao.getConfigByKeys(changes.map((item) => item.key));
      const oldByKey = new Map(oldRows.map((row) => [row.config_key, row.config_value]));
      if (oldRows.length !== changes.length) {
        const missing = changes.filter((item) => !oldByKey.has(item.key)).map((item) => item.key);
        throw fail.config(`配置表中缺少这些键：${missing.join(', ')}`);
      }
      changes.forEach((item) => { item.before = oldByKey.get(item.key); });

      const meta = await commitWithRefresh(admin, {
        action: 'config.balance.update',
        target: 'game_config',
        detail: {
          changes: changes.map((item) => ({ key: item.key, before: item.before, after: item.after })),
          reason: reason || null,
        },
        write: async (conn) => {
          for (const item of changes) await dao.updateConfigValue(item.key, item.after, conn);
        },
        rollback: async (conn) => {
          for (const item of changes) await dao.updateConfigValue(item.key, item.before, conn);
        },
      });

      return {
        updated: changes.map((item) => ({ key: item.key, before: item.before, after: item.after })),
        ...meta,
      };
    },

    /** 读落库的 9×5 概率矩阵与每级合计 */
    async configOdds() {
      const rows = await dao.listOdds();
      const matrix = {};
      const totals = {};
      for (let level = 1; level <= 9; level += 1) {
        matrix[level] = {};
        totals[level] = 0;
      }
      for (const row of rows) {
        const level = Number(row.level);
        const cost = Number(row.cost);
        if (!matrix[level] || cost < 1 || cost > 5) continue;
        matrix[level][cost] = Number(row.probability);
        totals[level] += Number(row.probability);
      }
      for (const level of Object.keys(totals)) totals[level] = Number(totals[level].toFixed(4));
      return { matrix, totals, rows, levels: [1, 2, 3, 4, 5, 6, 7, 8, 9], costs: [1, 2, 3, 4, 5] };
    },

    /**
     * 整表更新 9×5 概率。必须一次提交完整 45 格，且每级合计严格等于 1.0000。
     * 用「万分之一」整数单位校验，避免浮点误差放过 0.9999 / 1.0001 的脏数据。
     * @param {Array<{level:number,cost:number,probability:string|number}>} rows 完整矩阵
     * @param {Object} admin JWT 身份
     * @param {string} [reason] 变更原因
     */
    async updateOdds(rows, admin, reason) {
      if (!Array.isArray(rows) || rows.length !== 45) {
        throw fail.param('必须一次提交完整的 9×5 概率矩阵（45 格）');
      }

      const oldRows = await dao.listOdds();
      const oldByKey = new Map(oldRows.map((row) => [`${row.level}-${row.cost}`, String(row.probability)]));
      const seen = new Set();
      const sums = {};
      const changes = [];

      for (const item of rows) {
        const level = Number(item.level);
        const cost = Number(item.cost);
        if (!Number.isInteger(level) || level < 1 || level > 9
          || !Number.isInteger(cost) || cost < 1 || cost > 5) {
          throw fail.config('概率格子的 level 必须是 1~9、cost 必须是 1~5');
        }
        const key = `${level}-${cost}`;
        if (seen.has(key)) throw fail.config(`概率矩阵存在重复格子：等级 ${level} / 费用 ${cost}`);
        seen.add(key);

        const raw = String(item.probability === undefined || item.probability === null ? '' : item.probability);
        const matched = /^(\d+)(?:\.(\d{1,4}))?$/.exec(raw);
        if (!matched) {
          throw fail.config(`等级 ${level} / 费用 ${cost} 的概率必须是 0~1 且最多 4 位小数`);
        }
        const units = Number(matched[1]) * 10000 + Number((matched[2] || '').padEnd(4, '0'));
        if (units > 10000) throw fail.config(`等级 ${level} / 费用 ${cost} 的概率不能大于 1`);
        sums[level] = (sums[level] || 0) + units;

        const after = (units / 10000).toFixed(4);
        changes.push({ level, cost, before: oldByKey.get(key) || null, after });
      }

      for (let level = 1; level <= 9; level += 1) {
        if (sums[level] !== 10000) {
          throw fail.config(`等级 ${level} 的概率合计为 ${(sums[level] / 10000).toFixed(4)}，必须等于 1.0000`);
        }
      }

      const meta = await commitWithRefresh(admin, {
        action: 'config.odds.update',
        target: 'shop_odds_config',
        detail: {
          totals: Object.fromEntries(Object.entries(sums).map(([level, units]) => [level, (units / 10000).toFixed(4)])),
          reason: reason || null,
        },
        write: async (conn) => {
          for (const item of changes) {
            await dao.updateOddsValue(item.level, item.cost, item.after, conn);
          }
        },
        rollback: async (conn) => {
          for (const item of changes) {
            if (item.before !== null) await dao.updateOddsValue(item.level, item.cost, item.before, conn);
          }
        },
      });

      return { updatedCells: changes.length, ...meta };
    },

    /** 手动强制刷新配置缓存（后台改库后不重启服务即可生效） */
    async refresh() {
      const snapshot = await refreshBalance();
      mergeInPlace(balance, snapshot);
      return {
        version: snapshot.version,
        loadedAt: snapshot.loadedAt,
        warnings: snapshot.warnings || [],
        cache: getBalanceLoader().stats(),
      };
    },
  };
}

module.exports = { createAdminService, SCALAR_SPEC };
