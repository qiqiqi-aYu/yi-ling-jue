'use strict';

/**
 * admin-web/src/logic.js —— 后台页面的纯逻辑（不依赖 Vue / DOM / fetch）
 *
 * 之所以单独抽出来：概率合计、差量提交、错误识别都是可以直接断言的业务规则，
 * 放在 App.vue 里就只能靠浏览器手点。这里保持纯函数，用 Node 原生 test 覆盖。
 */

/**
 * 把概率字符串转成「万分之一」整数单位，避免浮点误差。
 * @param {string|number} raw 概率值，如 '0.2500'
 * @returns {number|null} 整数单位（2500）；格式非法返回 null
 */
export function toUnits(raw) {
  const matched = /^(\d+)(?:\.(\d{1,4}))?$/.exec(String(raw ?? '').trim());
  if (!matched) return null;
  return Number(matched[1]) * 10000 + Number((matched[2] || '').padEnd(4, '0'));
}

/**
 * 把 45 格列表转成 matrix[level][cost] = probability。
 * @param {Array<{level:number,cost:number,probability:string|number}>} rows 概率行
 * @returns {Object} 矩阵
 */
export function toMatrix(rows) {
  const matrix = {};
  for (const row of rows || []) {
    if (!matrix[row.level]) matrix[row.level] = {};
    matrix[row.level][row.cost] = row.probability;
  }
  return matrix;
}

/**
 * 计算每级合计（万分之一整数单位）。
 * @param {Array<{level:number,cost:number,probability:string|number}>} rows 概率行
 * @returns {Object} level → units（非法格按 0 计，由 isOddsMatrixValid 拦截）
 */
export function calcOddsSums(rows) {
  const sums = {};
  for (const row of rows || []) {
    const units = toUnits(row.probability);
    sums[row.level] = (sums[row.level] || 0) + (units === null ? 0 : units);
  }
  return sums;
}

/**
 * 校验完整 9×5 概率矩阵：45 格、无重复、每级合计严格 10000。
 * @param {Array<{level:number,cost:number,probability:string|number}>} rows 概率行
 * @param {number} [levels] 等级数，默认 9
 * @param {number} [costs] 费用档数，默认 5
 * @returns {boolean} 是否可提交
 */
export function isOddsMatrixValid(rows, levels = 9, costs = 5) {
  if (!Array.isArray(rows) || rows.length !== levels * costs) return false;
  const seen = new Set();
  for (const row of rows) {
    const level = Number(row.level);
    const cost = Number(row.cost);
    if (!Number.isInteger(level) || level < 1 || level > levels) return false;
    if (!Number.isInteger(cost) || cost < 1 || cost > costs) return false;
    const key = `${level}-${cost}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (toUnits(row.probability) === null) return false;
  }
  const sums = calcOddsSums(rows);
  for (let level = 1; level <= levels; level += 1) {
    if (sums[level] !== 10000) return false;
  }
  return true;
}

/**
 * 只挑出真正改动的、且在白名单里的标量参数。
 * @param {Array<{config_key:string,config_value:string}>} rows 后端返回的配置行
 * @param {Object} draft 页面草稿
 * @param {Object} spec 可编辑字段白名单
 * @returns {Object} 形如 { base_income: '6' }
 */
export function diffValues(rows, draft, spec) {
  const values = {};
  for (const row of rows || []) {
    if (!spec || !spec[row.config_key]) continue; // JSON 配置只读
    const before = String(row.config_value);
    const after = String(draft[row.config_key] ?? '').trim();
    if (after !== before) values[row.config_key] = after;
  }
  return values;
}

/**
 * 给写请求补幂等 ID；调用方已提供时不覆盖。
 * @param {Object} body 请求体
 * @param {string} requestId 自动生成的 ID
 * @returns {Object} 新对象
 */
export function withRequestId(body, requestId) {
  const payload = { ...(body || {}) };
  if (!payload.clientRequestId) payload.clientRequestId = requestId;
  return payload;
}

/**
 * 把后端失败响应转成可展示的提示。
 * @param {Object} json 响应体
 * @param {number} status HTTP 状态码
 * @returns {string} 中文提示
 */
export function normalizeError(json, status) {
  const code = json && json.code !== undefined ? json.code : status;
  const message = (json && json.message) || `请求失败（HTTP ${status || 'network'}）`;
  return code !== undefined && code !== 0 ? `[${code}] ${message}` : message;
}
