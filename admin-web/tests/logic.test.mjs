import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calcOddsSums,
  diffValues,
  isOddsMatrixValid,
  normalizeError,
  toMatrix,
  toUnits,
  withRequestId,
} from '../src/logic.js';

/** 生成一份合法 9×5 矩阵：每级 cost1 = 1，其余 = 0 */
function validRows() {
  const rows = [];
  for (let level = 1; level <= 9; level += 1) {
    for (let cost = 1; cost <= 5; cost += 1) {
      rows.push({ level, cost, probability: cost === 1 ? '1.0000' : '0.0000' });
    }
  }
  return rows;
}

test('toUnits：按万分之一整数解析，拒绝非法格式', () => {
  assert.equal(toUnits('0.2500'), 2500);
  assert.equal(toUnits(0.25), 2500);
  assert.equal(toUnits('1'), 10000);
  assert.equal(toUnits('1.0001'), 10001);
  assert.equal(toUnits(''), null);
  assert.equal(toUnits('0.12345'), null);
  assert.equal(toUnits('-0.1'), null);
  assert.equal(toUnits('abc'), null);
});

test('toMatrix / calcOddsSums：按等级汇总整数单位', () => {
  const rows = [
    { level: 1, cost: 1, probability: '0.3000' },
    { level: 1, cost: 2, probability: '0.7000' },
    { level: 2, cost: 1, probability: '1.0000' },
  ];
  assert.equal(toMatrix(rows)[1][2], '0.7000');
  assert.deepEqual(calcOddsSums(rows), { 1: 10000, 2: 10000 });
});

test('isOddsMatrixValid：完整且每级合计 1.0000 才通过', () => {
  assert.equal(isOddsMatrixValid(validRows()), true);

  const badSum = validRows();
  badSum[0].probability = '0.9999';
  assert.equal(isOddsMatrixValid(badSum), false);

  const missing = validRows().slice(0, -1);
  assert.equal(isOddsMatrixValid(missing), false);

  const duplicated = validRows();
  duplicated[1] = { ...duplicated[0] };
  assert.equal(isOddsMatrixValid(duplicated), false);

  const badDecimal = validRows();
  badDecimal[0].probability = '0.00001';
  assert.equal(isOddsMatrixValid(badDecimal), false);
});

test('diffValues：只提交改动过的可编辑标量', () => {
  const rows = [
    { config_key: 'base_income', config_value: '5' },
    { config_key: 'streak_bonus_rules', config_value: '[]' },
    { config_key: 'max_round', config_value: '30' },
  ];
  const spec = { base_income: { type: 'int' }, max_round: { type: 'int' } };
  const draft = {
    base_income: ' 6 ',
    streak_bonus_rules: '[1,2]', // 只读，必须忽略
    max_round: '30',             // 未改动，必须忽略
  };
  assert.deepEqual(diffValues(rows, draft, spec), { base_income: '6' });
});

test('withRequestId：写请求补幂等 ID，且不覆盖已有值', () => {
  assert.deepEqual(withRequestId({ values: {} }, 'abc'), { values: {}, clientRequestId: 'abc' });
  assert.deepEqual(
    withRequestId({ clientRequestId: 'mine' }, 'abc'),
    { clientRequestId: 'mine' },
  );
});

test('normalizeError：把业务码放进提示', () => {
  assert.equal(normalizeError({ code: 4001, message: '概率合计错误' }, 400), '[4001] 概率合计错误');
  assert.equal(normalizeError({}, 500), '[500] 请求失败（HTTP 500）');
  assert.equal(normalizeError({ code: 0, message: 'ok' }, 200), 'ok');
});
