'use strict';

/**
 * 棋盘展示坐标映射（纯展示层，不参与任何数值结算）。
 *
 * 背景：后端当前把每个玩家的半场存成 4 行 × 7 列（game_config.board_rows=4 / board_cols=7），
 * 而本轮对局页要把棋盘改成「全场 4×6」：上半场 2 行是敌方、下半场 2 行是我方。
 * 于是逻辑坐标空间（4×7）比视觉空间（每方 2×6）大，直接渲染会丢棋子：
 *   - 敌方来自 AI，按 4×7 落子，row 可能是 2/3、col 可能是 6；
 *   - 我方人口上限 9，正常只占 row 0/1，但历史存档仍可能有 row 2/3 的旧坐标。
 *
 * 本模块把「后端逻辑坐标」映射到「前端视觉坐标」，只影响棋子画在哪、落点换算回哪个逻辑格，
 * 战斗结算完全由后端 timeline 驱动，这里的重排不改变任何数值，也不回写 Store / 接口。
 *
 * 关键设计：映射函数带 logicalRows / logicalCols 参数，视觉的尺寸固定为
 * UI_ROWS=4、UI_COLS=6。等下一轮把后端改成 2×6 后，调用方传入 logicalRows=2、
 * logicalCols=6，本模块自动退化为「原坐标 + 我方行偏移」的等价恒等映射，无需再改页面。
 */

/** 视觉棋盘：全场 4 行 6 列，上半场（0/1）敌方、下半场（2/3）我方 */
export const UI_ROWS = 4;
export const UI_COLS = 6;
/** 我方半场起始行（UI 坐标系）：row 2、3 属于我方 */
export const MINE_ROW_OFFSET = 2;
/** 每方视觉格数：2 行 × 6 列 = 12，人口上限 9 一定放得下 */
export const SIDE_CAPACITY = (UI_ROWS / 2) * UI_COLS;

/** 后端当前逻辑半场尺寸（过渡期）；下一轮改 2×6 后由调用方覆盖 */
export const LOGICAL_ROWS_NOW = 4;
export const LOGICAL_COLS_NOW = 7;

/**
 * 是否为一个合法的逻辑坐标。
 * @param {*} row
 * @param {*} col
 * @param {number} logicalRows
 * @param {number} logicalCols
 * @returns {boolean}
 */
function isLogicalCell(row, col, logicalRows, logicalCols) {
  return Number.isInteger(row) && Number.isInteger(col)
    && row >= 0 && row < logicalRows && col >= 0 && col < logicalCols;
}

/**
 * 把某一方的棋子映射到该方半场的视觉格。
 *
 * 规则（1:1 优先，越界才收敛）——这一步是「向前兼容」的关键：
 *   1. 逻辑坐标在本方半场容量内（row < 2 且 col < 6）的，原样平移 row + rowOffset，
 *      视觉位置与后端逻辑坐标一一对应；
 *   2. 只有超出容量的棋子（过渡期 4×7 才会出现，如 col=6、row=2/3）才按 row-major
 *      顺序找该方半场里的空位安置；找不到空位（超过 12 个）就丢弃。
 *
 * 为什么不用「全体按 row-major 紧凑排列」：那样连 (0,3) 都会被挤到 (0,0)，
 * 等下一轮后端改成 2×6 后映射仍不恒等。现在这套在 logicalCols=6 时，
 * 所有棋子都走分支 1，退化为纯粹的「row + 行偏移」恒等映射，页面无需再改。
 *
 * @param {Array<Object>} units 该方棋子数组，每项含 row/col（逻辑坐标）
 * @param {number} rowOffset 该方半场在 UI 中的起始行（敌方 0，我方 2）
 * @param {number} logicalRows 后端逻辑半场行数
 * @param {number} logicalCols 后端逻辑半场列数
 * @returns {Array<Object>} 带 side 与映射后 row/col 的新对象数组
 */
function placeSide(units, rowOffset, logicalRows, logicalCols) {
  const list = Array.isArray(units) ? units : [];
  const halfRows = UI_ROWS / 2;
  const placed = new Map();       // "uiRow,uiCol" → 映射后的棋子
  const overflow = [];            // 无法 1:1 落位的棋子

  list.forEach((unit, index) => {
    const row = Number(unit && unit.row);
    const col = Number(unit && unit.col);
    if (!isLogicalCell(row, col, logicalRows, logicalCols)) return;
    // 1:1 优先：逻辑行落在本方半场内、逻辑列不超过视觉列数
    if (row < halfRows && col < UI_COLS) {
      const uiRow = rowOffset + row;
      const key = `${uiRow},${col}`;
      if (!placed.has(key)) {
        placed.set(key, { ...unit, row: uiRow, col });
        return;
      }
    }
    overflow.push({ unit, row, col, index });
  });

  // 越界或同格冲突的棋子：按后端 row-major 顺序找空位，保证稳定可复现
  overflow.sort((a, b) => (a.row - b.row) || (a.col - b.col) || (a.index - b.index));
  overflow.forEach((entry) => {
    for (let r = 0; r < halfRows; r += 1) {
      for (let c = 0; c < UI_COLS; c += 1) {
        const key = `${rowOffset + r},${c}`;
        if (placed.has(key)) continue;
        placed.set(key, { ...entry.unit, row: rowOffset + r, col: c });
        return;
      }
    }
    // 半场已满（>12 个）则丢弃；人口上限 9，正常对局不会走到这里
  });

  return [...placed.values()];
}

/**
 * 把双方棋子合并成 4×6 视觉棋盘的统一列表。
 *
 * @param {Object} options
 * @param {Array<Object>} options.mine 我方棋子（逻辑坐标，来自 store.board）
 * @param {Array<Object>} options.enemy 敌方棋子（逻辑坐标，来自 battle.opponentBoard）
 * @param {number} [options.logicalRows=4] 后端逻辑半场行数
 * @param {number} [options.logicalCols=7] 后端逻辑半场列数
 * @returns {Array<Object>} 合并后的棋子，均带 side 与视觉 row/col
 */
export function mapBoardToUi(options) {
  const opts = options || {};
  const logicalRows = Number(opts.logicalRows) > 0 ? Number(opts.logicalRows) : LOGICAL_ROWS_NOW;
  const logicalCols = Number(opts.logicalCols) > 0 ? Number(opts.logicalCols) : LOGICAL_COLS_NOW;

  const enemy = placeSide(opts.enemy, 0, logicalRows, logicalCols)
    .map((unit) => ({ ...unit, side: 'enemy' }));
  const mine = placeSide(opts.mine, MINE_ROW_OFFSET, logicalRows, logicalCols)
    .map((unit) => ({ ...unit, side: 'mine' }));

  // 敌方在前、我方在后：cellUnit 用 find 取第一个，敌我分处不同半场，不会冲突
  return [...enemy, ...mine];
}

/**
 * 把 UI 我方格的落点换算回后端逻辑坐标。
 *
 * @param {number} uiRow UI 行（我方为 2、3）
 * @param {number} uiCol UI 列（0~5）
 * @returns {{row:number, col:number}|null} 逻辑坐标；非法落点返回 null
 */
export function uiCellToLogical(uiRow, uiCol) {
  const row = Number(uiRow);
  const col = Number(uiCol);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  if (row < MINE_ROW_OFFSET || row >= UI_ROWS) return null;
  if (col < 0 || col >= UI_COLS) return null;
  return { row: row - MINE_ROW_OFFSET, col };
}

/**
 * 该 UI 格是否属于我方可放置区。
 * @param {number} uiRow
 * @returns {boolean}
 */
export function isMineCell(uiRow) {
  const row = Number(uiRow);
  return Number.isInteger(row) && row >= MINE_ROW_OFFSET && row < UI_ROWS;
}
