'use strict';

/**
 * dao/admin.dao.js —— 管理后台 SQL（admin_user / admin_log）
 */

/**
 * @param {{query:Function, getPool:Function}} db 数据库连接封装
 * @returns {Object} DAO
 */
function createAdminDao(db) {
  /** 在某个连接上执行查询；没有连接时走连接池（与 match.dao 保持一致） */
  const run = async (sql, params, conn) => {
    if (conn) {
      const [rows] = await conn.query(sql, params);
      return rows;
    }
    return db.query(sql, params);
  };

  return {
    getByUsername(username) {
      return db.query('SELECT * FROM admin_user WHERE username = ? LIMIT 1', [username]).then((rows) => rows[0] || null);
    },

    getById(id) {
      return db.query('SELECT * FROM admin_user WHERE id = ? LIMIT 1', [id]).then((rows) => rows[0] || null);
    },

    async insertLog(adminId, action, target, detail, conn) {
      await run(
        'INSERT INTO admin_log (admin_id, action, target, detail) VALUES (?, ?, ?, ?)',
        [adminId, action, target || null, detail ? JSON.stringify(detail) : null],
        conn,
      );
    },

    listLogs(page, pageSize) {
      return db.query(
        'SELECT id, admin_id, action, target, detail, create_time FROM admin_log ORDER BY id DESC LIMIT ? OFFSET ?',
        [pageSize, (page - 1) * pageSize],
      );
    },

    /* ---------------- game_config ---------------- */

    /** 读全部配置行（后台展示真实落库值，而不是内存快照） */
    listConfig(conn) {
      return run(
        'SELECT config_key, config_value, group_name, remark FROM game_config ORDER BY group_name, config_key',
        [],
        conn,
      );
    },

    /** 读指定键的旧值，用于变更日志和回滚 */
    getConfigByKeys(keys, conn) {
      if (!Array.isArray(keys) || keys.length === 0) return Promise.resolve([]);
      const marks = keys.map(() => '?').join(',');
      return run(
        `SELECT config_key, config_value FROM game_config WHERE config_key IN (${marks})`,
        keys,
        conn,
      );
    },

    /** 更新单个标量参数；键由 service 白名单校验后才传进来 */
    updateConfigValue(key, value, conn) {
      return run('UPDATE game_config SET config_value = ? WHERE config_key = ?', [String(value), key], conn);
    },

    /** 读 9×5 出卡概率（落库值，不是内存快照） */
    listOdds(conn) {
      return run(
        'SELECT level, cost, probability FROM shop_odds_config ORDER BY level, cost',
        [],
        conn,
      );
    },

    /** 更新一格概率；等级与费用由 service 校验过 */
    updateOddsValue(level, cost, probability, conn) {
      return run(
        'UPDATE shop_odds_config SET probability = ? WHERE level = ? AND cost = ?',
        [String(probability), level, cost],
        conn,
      );
    },
  };
}

module.exports = { createAdminDao };
