'use strict';

/**
 * 羁绊激活的展示层分级。
 *
 * 后端只返回 activeLevel（已达成档位的英雄数门槛）和 maxLevel（最高档门槛），
 * 不返回「当前是第几档」。已知档位门槛是连续整数（2/3/4，两档羁绊是 2/3），
 * 因此用「当前是第几档 / 一共几档」衡量强度，只影响配色与光效，不参与任何数值计算：
 *
 *   (activeLevel - 1) / (maxLevel - 1) >= 1     → 3 满档（金）
 *   (activeLevel - 1) / (maxLevel - 1) >= 0.5   → 2 中档（紫）
 *   已激活但更低                               → 1 首档（蓝）
 *   未激活                                     → 0 无效果
 *
 * 于是三档羁绊 2/3/4 得到 蓝→紫→金，两档羁绊 2/3 得到 紫→金，
 * 与「档位越高特效越华丽」的直觉保持一致。
 */

/**
 * @param {Object} trait 后端 traits 列表中的一项
 * @returns {number} 0~3
 */
export function traitRank(trait) {
  const active = Number(trait && trait.activeLevel) || 0;
  if (active <= 0) return 0;
  const max = Number(trait && trait.maxLevel) || 0;
  if (max <= 0) return 1;
  const total = max - 1;                       // 最小档门槛固定为 2，档数 = maxLevel - 1
  if (total <= 1) return 3;                    // 只有一档时直接按满档处理
  const ratio = (active - 1) / total;
  if (ratio >= 0.99) return 3;
  if (ratio >= 0.5) return 2;
  return 1;
}

/**
 * 是否已激活（有生效档位）。
 * @param {Object} trait
 * @returns {boolean}
 */
export function isTraitActive(trait) {
  return Number(trait && trait.activeLevel) > 0;
}

/**
 * 筛出已激活的羁绊。
 * @param {Array<Object>} list
 * @returns {Array<Object>}
 */
export function activeTraitsOf(list) {
  return (Array.isArray(list) ? list : []).filter(isTraitActive);
}
