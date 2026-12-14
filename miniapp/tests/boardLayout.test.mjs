import test from 'node:test';
import assert from 'node:assert/strict';

import {
  UI_ROWS,
  UI_COLS,
  MINE_ROW_OFFSET,
  SIDE_CAPACITY,
  mapBoardToUi,
  uiCellToLogical,
  isMineCell,
} from '../src/utils/boardLayout.js';

const unit = (uid, row, col) => ({ uid, row, col, name: uid, star: 1 });

test('视觉尺寸固定为 4×6，每方容量 12，足以容纳人口上限 9', () => {
  assert.equal(UI_ROWS, 4);
  assert.equal(UI_COLS, 6);
  assert.equal(MINE_ROW_OFFSET, 2);
  assert.equal(SIDE_CAPACITY, 12);
  assert.ok(SIDE_CAPACITY >= 9);
});

test('我方逻辑坐标 (row,col) 映射到下半场 row+2，且保序', () => {
  const result = mapBoardToUi({
    mine: [unit('a', 0, 0), unit('b', 0, 1), unit('c', 1, 3)],
  });
  assert.equal(result.length, 3);
  assert.deepEqual(result.map((u) => [u.uid, u.row, u.col, u.side]), [
    ['a', 2, 0, 'mine'],
    ['b', 2, 1, 'mine'],
    ['c', 3, 3, 'mine'],
  ]);
});

test('敌方按 row-major 紧凑排到上半场，row=3/col=6 的越界棋子也收敛进 2×6', () => {
  const result = mapBoardToUi({
    enemy: [unit('e1', 0, 6), unit('e2', 3, 0), unit('e3', 2, 4)],
  });
  assert.equal(result.length, 3);
  assert.deepEqual(result.map((u) => [u.uid, u.row, u.col]), [
    ['e1', 0, 0],
    ['e3', 0, 1],
    ['e2', 0, 2],
  ]);
  assert.ok(result.every((u) => u.side === 'enemy' && u.row < MINE_ROW_OFFSET));
});

test('敌我都超出视觉容量时，各方只取前 12 个，互不挤占', () => {
  const mine = Array.from({ length: 15 }, (_, i) => unit(`m${i}`, Math.floor(i / 7), i % 7));
  const enemy = Array.from({ length: 15 }, (_, i) => unit(`e${i}`, Math.floor(i / 7), i % 7));
  const result = mapBoardToUi({ mine, enemy });
  assert.equal(result.filter((u) => u.side === 'mine').length, SIDE_CAPACITY);
  assert.equal(result.filter((u) => u.side === 'enemy').length, SIDE_CAPACITY);
  assert.ok(result.every((u) => u.row >= 0 && u.row < UI_ROWS && u.col >= 0 && u.col < UI_COLS));
});

test('非法逻辑坐标被丢弃，不产生幽灵棋子', () => {
  const result = mapBoardToUi({
    mine: [unit('ok', 0, 0), unit('bad1', -1, 0), unit('bad2', 9, 3), unit('bad3', 1, 99)],
    enemy: [],
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].uid, 'ok');
});

test('下一轮后端改 2×6 后自动退化为恒等映射（仅我方加行偏移）', () => {
  const result = mapBoardToUi({
    mine: [unit('m', 1, 5)],
    enemy: [unit('e', 0, 3), unit('e2', 1, 0)],
    logicalRows: 2,
    logicalCols: 6,
  });
  assert.deepEqual(result.map((u) => [u.uid, u.row, u.col, u.side]), [
    ['e', 0, 3, 'enemy'],
    ['e2', 1, 0, 'enemy'],
    ['m', 3, 5, 'mine'],
  ]);
});

test('uiCellToLogical 只接受我方可放置格，并换算回 row-2', () => {
  assert.deepEqual(uiCellToLogical(2, 0), { row: 0, col: 0 });
  assert.deepEqual(uiCellToLogical(3, 5), { row: 1, col: 5 });
  assert.equal(uiCellToLogical(0, 0), null);        // 敌方半场
  assert.equal(uiCellToLogical(1, 3), null);
  assert.equal(uiCellToLogical(4, 0), null);        // 越界行
  assert.equal(uiCellToLogical(2, 6), null);        // 越界列
  assert.equal(uiCellToLogical('x', 1), null);
});

test('isMineCell 与落点换算保持一致', () => {
  assert.equal(isMineCell(2), true);
  assert.equal(isMineCell(3), true);
  assert.equal(isMineCell(1), false);
  assert.equal(isMineCell(4), false);
  for (let row = 0; row < UI_ROWS; row += 1) {
    for (let col = 0; col < UI_COLS; col += 1) {
      assert.equal(isMineCell(row), uiCellToLogical(row, col) !== null);
    }
  }
});

test('空输入返回空数组，不抛错', () => {
  assert.deepEqual(mapBoardToUi({}), []);
  assert.deepEqual(mapBoardToUi({ mine: null, enemy: undefined }), []);
});
