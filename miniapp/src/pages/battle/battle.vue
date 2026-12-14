<template>
  <!--
    对局页（横屏）· 仙侠风 · 棋盘中心 + 底部常驻布局
    ┌──────────────────────────────────────────────────┐
    │ 顶栏：回合 · 血量 · 金币 · 等级 · 经验             │
    ├──────┬────────────────────────────┬──────┤
    │ 羁绊 │ 棋盘 4×6（上2敌 / 下2我）    │ 8人榜│
    │ 窄栏 │ 备战席                      │ 窄栏 │
    ├──────┴────────────────────────────┴──────┤
    │ 底部常驻：商店5卡 · 刷新 · 升级 · 发起战斗        │
    └──────────────────────────────────────────────────┘
    所有数值均来自 store（后端权威），页面不做任何战斗/经济计算。
    棋盘背景图用 <image> 铺底（小程序 WXSS 的 background-image 不支持本地路径）。
  -->
  <view class="battle-page">
    <navigator
      class="back-btn"
      open-type="navigateBack"
      delta="1"
      hover-class="none"
    >
      <text class="back-arrow">←</text>
    </navigator>

    <!-- ============ 无对局兜底 ============ -->
    <view v-if="!store.hasMatch" class="empty-state">
      <text class="empty-text">当前没有进行中的对局，请返回首页点击「开始对局」</text>
    </view>

    <template v-else>
      <!-- ============ 顶栏：聚合状态 ============ -->
      <view class="top-bar">
        <view class="top-seal">
          <text class="top-seal-text">弈</text>
        </view>
        <view class="top-round">
          <text class="top-round-label">回合</text>
          <text class="top-round-value">{{ store.round }}</text>
        </view>
        <view class="top-divider" />
        <view class="top-stat">
          <text class="top-stat-label">气血</text>
          <text class="top-stat-value hp">{{ store.me.hp }}</text>
        </view>
        <view class="top-stat">
          <text class="top-stat-label">铜钱</text>
          <text class="top-stat-value gold">{{ store.me.gold }}</text>
        </view>
        <view class="top-stat">
          <text class="top-stat-label">境界</text>
          <text class="top-stat-value">{{ store.me.level }}</text>
        </view>
        <view class="top-exp">
          <view class="top-exp-head">
            <text class="top-exp-label">修为</text>
            <text class="top-exp-value">{{ expText }}</text>
          </view>
          <view class="top-exp-track">
            <view class="top-exp-fill" :style="{ width: store.me.expPercent + '%' }" />
          </view>
        </view>
        <text
          v-if="!store.me.canBuyExp && store.me.buyExpBlockedMessage"
          class="top-tip"
        >{{ store.me.buyExpBlockedMessage }}</text>
      </view>

      <!-- ============ 主体：左羁绊 / 中棋盘 / 右榜单 ============ -->
      <view class="main-area">
        <!-- 左窄栏：羁绊 -->
        <view class="rail rail-left">
          <view class="panel panel-synergy">
            <view class="panel-head">
              <text class="panel-title">羁绊</text>
            </view>
            <view class="panel-body">
              <synergy-panel :traits="store.traits" @select="handleTraitSelect" />
            </view>
          </view>
        </view>

        <!-- 中央：棋盘 + 备战席 -->
        <view class="center">
          <view class="board-stage">
            <view class="board-frame">
              <!-- 棋盘背景图铺底：纯装饰，<image> 支持本地静态资源 -->
              <image
                class="board-bg"
                src="/static/board/board-bg.webp"
                mode="aspectFill"
              />
              <view class="board-grid">
                <view
                  v-for="row in UI_ROWS"
                  :key="'row-' + row"
                  class="board-row"
                  :class="row <= MINE_ROW_OFFSET ? 'row-enemy' : 'row-mine'"
                >
                  <view
                    v-for="col in UI_COLS"
                    :key="'cell-' + row + '-' + col"
                    class="cell"
                    :class="{
                      'cell-enemy': row <= MINE_ROW_OFFSET,
                      'cell-placeable': row > MINE_ROW_OFFSET,
                      'cell-selected': selectedUnit && row > MINE_ROW_OFFSET && !cellUnit(row - 1, col - 1),
                    }"
                    @click="handleCellClick(row - 1, col - 1)"
                  >
                    <view
                      v-if="cellUnit(row - 1, col - 1)"
                      class="unit"
                      :class="{
                        'unit-enemy': cellUnit(row - 1, col - 1).side === 'enemy',
                        'unit-acting': isActing(cellUnit(row - 1, col - 1)),
                        'unit-hit': isHit(cellUnit(row - 1, col - 1)),
                        'unit-syn-1': unitSynRank(cellUnit(row - 1, col - 1)) === 1,
                        'unit-syn-2': unitSynRank(cellUnit(row - 1, col - 1)) === 2,
                        'unit-syn-3': unitSynRank(cellUnit(row - 1, col - 1)) === 3,
                      }"
                      @click.stop="handleUnitClick(cellUnit(row - 1, col - 1))"
                    >
                      <view
                        v-if="unitSynRank(cellUnit(row - 1, col - 1)) > 0"
                        class="unit-syn"
                        :class="'syn-r' + unitSynRank(cellUnit(row - 1, col - 1))"
                      >
                        <text class="unit-syn-num">{{ unitSynCount(cellUnit(row - 1, col - 1)) }}</text>
                      </view>
                      <text class="unit-name">{{ cellUnit(row - 1, col - 1).name }}</text>
                      <text class="unit-star">★{{ cellUnit(row - 1, col - 1).star }}</text>
                      <view v-if="hasHp(cellUnit(row - 1, col - 1))" class="hp-track">
                        <view
                          class="hp-fill"
                          :style="{ width: hpPercent(cellUnit(row - 1, col - 1)) }"
                        />
                      </view>
                      <button
                        v-if="cellUnit(row - 1, col - 1).side === 'mine'"
                        class="unit-sell"
                        size="mini"
                        @click.stop="handleSellHero(cellUnit(row - 1, col - 1))"
                      >
                        出售
                      </button>
                    </view>
                  </view>
                </view>
              </view>

              <!-- 战斗帧浮字：位置跟随受击格中心（百分比，随棋盘缩放） -->
              <view v-if="fxFrame" class="fx-float" :class="'fx-' + fxFrame.type" :style="fxStyle">
                {{ fxText }}
              </view>
            </view>
          </view>

          <!-- 备战席：棋盘下方一行 -->
          <view class="bench-bar">
            <view class="bench-list">
              <view
                v-for="unit in store.bench"
                :key="unit.uid"
                class="bench-chip"
                :class="{ selected: selectedUnit && selectedUnit.uid === unit.uid }"
                @click="handleSelectUnit(unit)"
              >
                <text class="bench-name">{{ unit.name }}</text>
                <text class="bench-star">★{{ unit.star }}</text>
                <text class="bench-sell" @click.stop="handleSellHero(unit)">出售</text>
              </view>
              <view v-if="store.bench.length === 0" class="bench-chip bench-ghost">
                <text class="bench-name">空</text>
                <text class="bench-star">★1</text>
                <text class="bench-sell">出售</text>
              </view>
            </view>
          </view>
        </view>

        <!-- 右窄栏：8 人榜 + 战报切换 -->
        <view class="rail rail-right">
          <view class="rank-head">
            <text class="rank-title">群雄</text>
          </view>
          <view
            v-for="row in playerRows"
            :key="row.playerIndex"
            class="player-row"
            :class="{ 'player-row-self': row.isSelf, 'player-row-out': row.out }"
          >
            <text class="player-rank">{{ row.rank }}</text>
            <text class="player-label">{{ row.label }}</text>
            <text class="player-hp">{{ row.hpText }}</text>
          </view>
          <view class="report-toggle" @click="handleToggleReport">
            <text class="report-toggle-text">{{ reportOpen ? '收起战报' : '本回合战报' }}</text>
          </view>
        </view>
      </view>

      <!-- ============ 底部常驻 dock：商店 + 操作 ============ -->
      <view class="bottom-dock">
        <view class="dock-shop">
          <view
            v-for="(hero, index) in store.shop"
            :key="index"
            class="shop-slot"
            :class="['tier-' + slotTier(hero), { 'shop-slot-empty': !hero || !hero.heroId }]"
          >
            <shop-card
              class="shop-card-host"
              :hero="hero"
              :locked="hero.locked"
              @select="handleShopSelect"
            />
            <text v-if="hero && hero.traitsText" class="shop-trait">{{ hero.traitsText }}</text>
          </view>
          <view v-if="store.shop.length === 0" class="shop-empty">
            <text class="shop-empty-text">商店准备中</text>
          </view>
        </view>
        <view class="dock-actions">
          <button
            class="dock-btn refresh-btn"
            size="mini"
            :loading="store.loading"
            @click="handleRefreshShop"
          >刷新</button>
          <button
            class="dock-btn levelup-btn"
            size="mini"
            :loading="store.loading"
            :disabled="!store.me.canBuyExp"
            @click="handleBuyExp"
          >升级</button>
          <button
            class="dock-btn battle-btn"
            size="mini"
            :loading="store.loading || animating"
            @click="handleBattle"
          >{{ animating ? '鏖战中…' : '开战' }}</button>
        </view>
      </view>

      <!-- ============ 战报结算层：战斗后弹出，纯展示 timeline 聚合 ============ -->
      <view v-if="reportOpen" class="report-layer" @click="handleToggleReport">
        <view class="report-card" @click.stop>
          <view class="report-head">
            <text class="report-title">战报 · 本回合输出</text>
            <text class="report-close" @click="handleToggleReport">收起</text>
          </view>
          <view class="report-body">
            <view v-if="damageRanking.length > 0" class="dmg-list">
              <view v-for="row in damageRanking" :key="row.uid" class="dmg-row">
                <text class="dmg-rank" :class="{ 'dmg-rank-top': row.rank === 1 }">{{ row.rank }}</text>
                <view class="dmg-main">
                  <view class="dmg-line">
                    <text class="dmg-name">{{ row.name }}</text>
                    <text class="dmg-value">{{ row.damage }}</text>
                  </view>
                  <view class="dmg-track">
                    <view class="dmg-fill" :style="{ width: row.barWidth }" />
                  </view>
                </view>
              </view>
              <view class="dmg-foot">
                <text class="dmg-foot-label">我方总输出</text>
                <text class="dmg-foot-value">{{ myTotalDamage }}</text>
              </view>
            </view>
            <view v-else class="report-placeholder">
              <text class="report-placeholder-text">{{ reportEmptyText }}</text>
            </view>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup>
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { useMatchStore } from '../../store/match.js';
import { traitRank } from '../../utils/trait.js';
import {
  UI_ROWS,
  UI_COLS,
  MINE_ROW_OFFSET,
  LOGICAL_ROWS_NOW,
  LOGICAL_COLS_NOW,
  mapBoardToUi,
  uiCellToLogical,
} from '../../utils/boardLayout.js';

/**
 * 对局主页面（横屏 · 仙侠风）。
 * 只做 UI 组装、Store 状态绑定与事件转发；
 * 棋盘坐标映射在 utils/boardLayout.js 完成，本页不计算任何战斗 / 经济数值。
 * 战报面板只对后端返回的 timeline 做按英雄输出聚合，不重放、不推算。
 */
const store = useMatchStore();
const selectedUnit = ref(null);
const reportOpen = ref(false);

/** 本轮战斗的对手棋子（来自 battle.opponentBoard；镜像场为空数组） */
const opponentBoard = ref([]);
/** 战斗动画状态 */
const animating = ref(false);
const fxFrame = ref(null);
/** uid → 当前血量（只用于画血条，不参与任何战斗数值） */
const animHp = reactive({});
let animTimers = [];

/**
 * 双方棋子合并到 4×6 视觉坐标系。
 * 逻辑 4×7 → 视觉 4×6 的映射交给纯函数，页面只消费结果；
 * 下一轮后端改 2×6 后，传入对应逻辑尺寸即自动退化为恒等映射。
 */
const mergedUnits = computed(() => mapBoardToUi({
  mine: store.board,
  enemy: opponentBoard.value,
  logicalRows: LOGICAL_ROWS_NOW,
  logicalCols: LOGICAL_COLS_NOW,
}));

/** 经验文案：满级由 nextExp 为 null 判定，不做阈值比较 */
const expText = computed(() => {
  const next = store.me.nextExp;
  if (next === null || next === undefined) return '圆满';
  return `${store.me.exp} / ${next}`;
});

/* ---------------- 羁绊视觉反馈：棋盘棋子标识 ---------------- */
/**
 * heroId → { rank, count, names }，只统计已激活的羁绊。
 * 后端 traits[].heroIds 给出该羁绊已上场的英雄 id 集合，按 id 匹配即可。
 */
const synergyByHero = computed(() => {
  const map = {};
  for (const trait of store.traits || []) {
    if (!trait || Number(trait.activeLevel) <= 0) continue;
    const rank = traitRank(trait);
    const heroIds = Array.isArray(trait.heroIds) ? trait.heroIds : [];
    for (const heroId of heroIds) {
      const key = String(heroId);
      const item = map[key] || { rank: 0, count: 0, names: [] };
      item.rank = Math.max(item.rank, rank);
      item.count += 1;
      item.names.push(trait.name);
      map[key] = item;
    }
  }
  return map;
});

/** 取某枚棋子吃到的羁绊信息；敌方棋子不参与（羁绊是玩家自己的阵容） */
function unitSynergy(unit) {
  if (!unit || unit.side !== 'mine') return null;
  if (unit.heroId === undefined || unit.heroId === null) return null;
  return synergyByHero.value[String(unit.heroId)] || null;
}

function unitSynRank(unit) {
  const item = unitSynergy(unit);
  return item ? item.rank : 0;
}

function unitSynCount(unit) {
  const item = unitSynergy(unit);
  return item ? item.count : 0;
}

/** 战斗结果里带的双方开场血量（uid → maxHp），只用于血条刻度 */
const maxHpByUid = computed(() => {
  const report = store.battleReport || {};
  const map = new Map();
  [...(report.myBoard || []), ...(report.opponentBoard || [])].forEach((unit) => {
    if (unit && unit.uid && unit.maxHp) map.set(String(unit.uid), Number(unit.maxHp));
  });
  return map;
});

function cellUnit(row, col) {
  return mergedUnits.value.find((unit) => unit.row === Number(row) && unit.col === Number(col)) || null;
}

function maxHpOf(unit) {
  if (!unit) return 0;
  if (unit.maxHp) return Number(unit.maxHp);
  return maxHpByUid.value.get(String(unit.uid)) || 0;
}

function hasHp(unit) {
  return maxHpOf(unit) > 0;
}

function hpPercent(unit) {
  const max = maxHpOf(unit);
  if (max <= 0) return '100%';
  const current = animHp[unit.uid];
  if (current === undefined) return '100%';
  return `${Math.max(0, Math.min(100, (Number(current) / max) * 100))}%`;
}

function isActing(unit) {
  return Boolean(fxFrame.value && fxFrame.value.actor === unit.uid);
}

function isHit(unit) {
  return Boolean(fxFrame.value && fxFrame.value.target === unit.uid
    && ['attack', 'crit', 'skill'].includes(fxFrame.value.type));
}

const fxText = computed(() => {
  const frame = fxFrame.value;
  if (!frame) return '';
  if (frame.type === 'dodge') return '闪避';
  if (frame.type === 'kill') return '击杀';
  if (frame.type === 'heal') return `+${Math.round(Number(frame.value) || 0)}`;
  if (frame.type === 'revive') return '复生';
  return `-${Math.round(Number(frame.value) || 0)}`;
});

/** 浮字定位到受击格中心（百分比，随棋盘缩放） */
const fxStyle = computed(() => {
  const frame = fxFrame.value;
  if (!frame) return {};
  const target = mergedUnits.value.find((unit) => unit.uid === frame.target);
  if (!target) return { display: 'none' };
  return {
    left: `${((target.col + 0.5) / UI_COLS) * 100}%`,
    top: `${((target.row + 0.5) / UI_ROWS) * 100}%`,
  };
});

function clearAnimTimers() {
  animTimers.forEach((timer) => clearTimeout(timer));
  animTimers = [];
}

/**
 * 按 timeline 简单回放：不重算伤害，只按后端给的帧时间显示受击格、浮字和血条。
 * 总时长压缩到 2.5s ~ 6s，帧间隔按比例缩放。
 */
function playTimeline(frames) {
  clearAnimTimers();
  fxFrame.value = null;
  Object.keys(animHp).forEach((key) => delete animHp[key]);
  const list = Array.isArray(frames) ? frames : [];
  if (list.length === 0) return;

  const lastT = Number(list[list.length - 1].t) || 0;
  const targetMs = Math.min(6000, Math.max(2500, lastT * 800));
  const scale = lastT > 0 ? targetMs / (lastT * 1000) : 1;
  animating.value = true;

  let prevT = 0;
  list.forEach((frame) => {
    const gap = Math.max(0, (Number(frame.t) - prevT) * scale * 1000);
    prevT = Number(frame.t) || prevT;
    animTimers.push(setTimeout(() => {
      fxFrame.value = { ...frame };
      if (frame.targetHp !== undefined) animHp[frame.target] = Number(frame.targetHp);
    }, 250 + gap));
  });

  const total = 250 + lastT * scale * 1000 + 450;
  animTimers.push(setTimeout(() => {
    fxFrame.value = null;
    animating.value = false;
  }, total));
}

watch(() => store.matchId, () => {
  opponentBoard.value = [];
  clearAnimTimers();
  fxFrame.value = null;
  animating.value = false;
  reportOpen.value = false;
  Object.keys(animHp).forEach((key) => delete animHp[key]);
});

onUnmounted(() => {
  clearAnimTimers();
});

/** 战报里「造成伤害」的帧类型：attack / crit / skill（dodge/revive/heal 的 value 非伤害） */
const DAMAGE_FRAME_TYPES = ['attack', 'crit', 'skill'];

/**
 * 本回合「我方英雄输出排行」：只对后端 timeline 按 actor 累加，
 * 不重放战斗、不推算未发生的伤害、不改接口。
 */
const damageRanking = computed(() => {
  const frames = Array.isArray(store.timeline) ? store.timeline : [];
  if (frames.length === 0) return [];

  const unitByUid = new Map();
  [...(store.board || []), ...(store.bench || [])].forEach((unit) => {
    if (unit && unit.uid) unitByUid.set(String(unit.uid), unit);
  });

  const acc = new Map();
  frames.forEach((frame) => {
    if (!frame || !DAMAGE_FRAME_TYPES.includes(frame.type)) return;
    const unit = unitByUid.get(String(frame.actor || ''));
    if (!unit) return;
    const damage = Number(frame.value) || 0;
    if (damage <= 0) return;
    const key = unit.heroId === undefined || unit.heroId === null
      ? String(unit.uid)
      : `hero-${unit.heroId}`;
    const prev = acc.get(key) || { key, name: unit.name || '未知棋子', damage: 0 };
    prev.damage += damage;
    acc.set(key, prev);
  });

  const rows = [...acc.values()].sort((a, b) => b.damage - a.damage);
  const top = rows.length > 0 ? rows[0].damage : 0;
  return rows.map((row, index) => {
    const damage = Math.round(row.damage);
    return {
      uid: row.key,
      name: row.name,
      damage,
      rank: index + 1,
      barWidth: top > 0 ? `${Math.round((row.damage / top) * 100)}%` : '0%',
    };
  });
});

/** 排行里所有英雄的伤害合计（先取整再相加，避免浮点误差） */
const myTotalDamage = computed(() =>
  damageRanking.value.reduce((sum, row) => sum + row.damage, 0));

/** 空态文案：有战报但没输出 vs 还没打过 */
const reportEmptyText = computed(() =>
  (Array.isArray(store.timeline) && store.timeline.length > 0)
    ? '本回合我方没有造成伤害'
    : '发起战斗后显示本回合输出');

/**
 * 右侧 8 人榜：名次 + 标识 + 血量。
 * 数据来自 store.players，名次按血量实时折算（展示用，不回写）。
 */
const playerRows = computed(() => {
  const players = Array.isArray(store.players) ? store.players : [];
  if (players.length === 0) {
    return Array.from({ length: 8 }, (_, index) => ({
      playerIndex: index,
      isSelf: index === 0,
      label: index === 0 ? '我' : `AI ${index}`,
      rank: index + 1,
      hpText: '--',
      out: false,
    }));
  }
  const rows = players
    .map((player) => {
      const playerIndex = Number(player.playerIndex) || 0;
      return {
        playerIndex,
        isSelf: playerIndex === 0,
        isAi: Boolean(player.isAi),
        hp: Number(player.hp) || 0,
        out: Boolean(player.eliminated) || Number(player.hp) <= 0,
      };
    })
    .sort((a, b) => {
      if (b.hp !== a.hp) return b.hp - a.hp;
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      return a.playerIndex - b.playerIndex;
    });
  let rank = 0;
  let prevHp = null;
  return rows.map((row, index) => {
    if (prevHp === null || row.hp !== prevHp) {
      rank = index + 1;
      prevHp = row.hp;
    }
    return {
      ...row,
      rank,
      label: row.isSelf ? '我' : (row.isAi ? `AI ${row.playerIndex}` : `玩家 ${row.playerIndex}`),
      hpText: String(row.hp),
    };
  });
});

/** 费用档位（1~5）仅用于卡片配色；空位或非法费用返回 0 */
function slotTier(hero) {
  const cost = Number(hero && hero.cost);
  if (!Number.isInteger(cost) || cost < 1) return 0;
  return Math.min(cost, 5);
}

/** 购买棋子：slotNo 直接取后端返回的商店格编号 */
async function handleShopSelect(hero) {
  if (!hero || hero.slotNo === undefined) return;
  try {
    await store.buyHero(hero.slotNo);
    console.log('[battle] hero bought:', hero.slotNo);
  } catch (err) {
    console.log('[battle] buy failed:', store.error);
  }
}

function handleTraitSelect(trait) {
  console.log('[battle] trait select:', trait);
}

/** 刷新商店：只调 Store 动作，成功后由 Store 重拉权威状态 */
async function handleRefreshShop() {
  try {
    await store.refreshShop();
    console.log('[battle] shop refreshed');
  } catch (err) {
    console.log('[battle] refresh failed:', store.error);
  }
}

/** 购买经验：金币与经验增减完全由后端计算；禁用态只读 canBuyExp */
async function handleBuyExp() {
  try {
    await store.buyExp();
    console.log('[battle] exp bought');
  } catch (err) {
    console.log('[battle] buy exp failed:', store.error);
  }
}

/** 备战胜出选中只作为 UI 状态 */
function handleSelectUnit(unit) {
  selectedUnit.value = unit;
  console.log('[battle] unit selected:', unit && unit.uid);
}

async function handlePlaceHero(payload) {
  if (!payload || !payload.unit) return;
  try {
    await store.placeHero(payload.unit, payload.target);
    selectedUnit.value = null;
    console.log('[battle] hero placed:', payload.unit.uid);
  } catch (err) {
    console.log('[battle] place failed:', store.error);
  }
}

/**
 * 点击空格：只有我方半场（UI row >= 2）可放置。
 * 落点经 boardLayout 换算回后端逻辑坐标，不再在页面写 row-4 之类的魔法数字。
 */
function handleCellClick(uiRow, uiCol) {
  const target = uiCellToLogical(uiRow, uiCol);
  if (!target) return;                     // 敌方半场或越界：不可放置
  if (cellUnit(uiRow, uiCol)) return;      // 有棋子的格交给 handleUnitClick
  if (!selectedUnit.value) return;
  handlePlaceHero({
    unit: selectedUnit.value,
    target: { location: 1, ...target },
  });
}

/** 点击棋子：我方棋子点一下撤下；对手棋子只读 */
function handleUnitClick(unit) {
  if (!unit || unit.side === 'enemy') return;
  handleRemoveHero(unit);
}

/** 撤下：location=2 由后端决定备战席落位 */
async function handleRemoveHero(unit) {
  try {
    await store.placeHero(unit, { location: 2 });
    console.log('[battle] hero removed:', unit.uid);
  } catch (err) {
    console.log('[battle] remove failed:', store.error);
  }
}

async function handleSellHero(unit) {
  try {
    await store.sellHero(unit.uid);
    if (selectedUnit.value && String(selectedUnit.value.uid) === String(unit.uid)) {
      selectedUnit.value = null;
    }
    console.log('[battle] hero sold:', unit.uid);
  } catch (err) {
    console.log('[battle] sell failed:', store.error);
  }
}

/** 发起战斗：只触发 Store 动作，战报由后端 timeline 提供 */
async function handleBattle() {
  if (animating.value) return;
  try {
    await store.fightRound(store.round);
    const report = store.battleReport || {};
    opponentBoard.value = Array.isArray(report.opponentBoard) ? report.opponentBoard : [];
    playTimeline(report.timeline || store.timeline);
    console.log('[battle] round fought:', store.round);
  } catch (err) {
    console.log('[battle] fight failed:', store.error);
  }
}

/** 仅控制战报层展开/收起，不参与战斗计算 */
function handleToggleReport() {
  reportOpen.value = !reportOpen.value;
}
</script>

<style lang="scss" scoped>
/* ============================================================
 * 仙侠墨金主题 · 纯样式层
 * 约束：不改 Store / API；数值全来自后端；子组件源码零改动，靠 :deep 换肤。
 * 字体：标题用楷体衬线，缺失时回退 serif；正文无衬线。
 * ============================================================ */
$ink-0: #0a0f18;
$ink-1: #101826;
$ink-2: #16202f;
$gold: #c9a227;
$gold-light: #e8c86a;
$gold-dim: rgba(201, 162, 39, 0.30);
$jade: #4fd1c5;
$crimson: #b8392f;
$text-main: #f0e6d2;
$text-sub: #a89f91;
$serif: "STKaiti", "KaiTi", "楷体", serif;

$notch: 6vw;            // 横屏摄像头黑块避让
$top-h: 8vh;            // 顶栏高度
$dock-h: 20vh;          // 底部 dock 高度
$gap: 1vh;

.battle-page {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  box-sizing: border-box;
  padding-left: env(safe-area-inset-left);
  padding-right: env(safe-area-inset-right);
  padding-top: env(safe-area-inset-top);
  background: $ink-0;
}

/* ---------------- 左上角返回 ---------------- */
.back-btn {
  position: absolute;
  top: calc(env(safe-area-inset-top) + 0.8vh);
  /* 比 $notch 更靠左一点：返回按钮贴近屏幕左缘 */
  left: calc(env(safe-area-inset-left) + 1.5vw);
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 4vh;
  height: 4vh;
  border-radius: 50%;
  box-sizing: border-box;
  background: rgba(10, 15, 24, 0.72);
  border: 1px solid $gold-dim;
}
.back-arrow {
  font-size: 18px;
  line-height: 1;
  color: $gold-light;
  font-weight: 600;
}

/* ---------------- 顶栏 ---------------- */
.top-bar {
  flex: 0 0 $top-h;
  display: flex;
  flex-direction: row;
  align-items: center;
  height: $top-h;
  padding: 0 1.5vw 0 calc(#{$notch} + 1vw);
  box-sizing: border-box;
  border-bottom: 1px solid $gold-dim;
  background: linear-gradient(180deg, $ink-2, $ink-1);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);
}
.top-seal {
  flex: 0 0 auto;
  width: 4.6vh;
  height: 4.6vh;
  margin-right: 1.5vw;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid $gold;
  border-radius: 6px;
  background: linear-gradient(180deg, #7a1f1a, #4a0f0c);
  box-shadow: 0 0 10px rgba(180, 60, 40, 0.35);
}
.top-seal-text {
  font-family: $serif;
  font-size: 22px;
  line-height: 1;
  color: $gold-light;
}
.top-round {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  margin-right: 1.5vw;
}
.top-round-label {
  font-size: 10px;
  color: $text-sub;
}
.top-round-value {
  font-family: $serif;
  font-size: 20px;
  line-height: 1.1;
  color: $gold-light;
}
.top-divider {
  width: 1px;
  height: 4vh;
  margin-right: 1.5vw;
  background: $gold-dim;
}
.top-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 5vw;
  margin-right: 1.2vw;
}
.top-stat-label {
  font-size: 10px;
  color: $text-sub;
}
.top-stat-value {
  font-size: 17px;
  font-weight: 600;
  line-height: 1.2;
  color: $text-main;
}
.top-stat-value.hp { color: #ff7a7a; }
.top-stat-value.gold { color: $gold-light; }
.top-exp {
  flex: 1 1 auto;
  max-width: 18vw;
  min-width: 8vw;
  margin-left: auto;
}
.top-exp-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 3px;
}
.top-exp-label { font-size: 10px; color: $text-sub; }
.top-exp-value { font-size: 10px; color: $text-main; }
.top-exp-track {
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.10);
  overflow: hidden;
}
.top-exp-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #b8862f, $gold-light);
  transition: width 0.2s ease;
}
.top-tip {
  margin-left: 1vw;
  font-size: 10px;
  color: #ffd9a0;
}

/* ---------------- 主体三栏 ---------------- */
.main-area {
  flex: 1 1 auto;
  display: flex;
  flex-direction: row;
  min-height: 0;
  /* 左栏保留、左侧不留白：左内边距仅保留摄像头避让 */
  padding: $gap 0 0 $notch;
  box-sizing: border-box;
}
.rail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.rail-left {
  flex: 0 0 17vw;
  width: 17vw;
  padding: 0 0.5vw;
  box-sizing: border-box;
}
.rail-right {
  flex: 0 0 13vw;
  width: 13vw;
  padding: 0 calc(0.5vw + env(safe-area-inset-right)) 0 0.5vw;
  box-sizing: border-box;
}

/* ---------------- 面板通用 ---------------- */
.panel {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  padding: 0.8vh 0.5vw;
  box-sizing: border-box;
  border: 1px solid $gold-dim;
  border-radius: 8px;
  background: rgba(16, 24, 38, 0.72);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
}
.panel-head {
  flex-shrink: 0;
  margin-bottom: 0.5vh;
  padding-bottom: 0.4vh;
  border-bottom: 1px solid rgba(201, 162, 39, 0.18);
}
.panel-title {
  padding-left: 6px;
  font-family: $serif;
  font-size: 14px;
  line-height: 1.1;
  color: $gold-light;
  letter-spacing: 1px;
  border-left: 2px solid $gold;
}
.panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* ---------------- 中央棋盘 + 备战席 ---------------- */
.center {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 0 0.6vw;
  box-sizing: border-box;
}
.board-stage {
  display: flex;
  flex: 1 1 auto;
  align-items: stretch;
  justify-content: center;
  min-height: 0;
  width: 100%;
}
.board-frame {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
  max-width: 96%;
  padding: 1.2vh 0.8vw;
  box-sizing: border-box;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid $gold-dim;
  box-shadow: 0 0 18px rgba(0, 0, 0, 0.55), inset 0 0 20px rgba(0, 0, 0, 0.4);
}
/* 背景图铺底：纯装饰，不拦点击 */
.board-bg {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
  pointer-events: none;
}
.board-grid {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}
.board-row {
  display: flex;
  flex-direction: row;
  flex: 1 1 0;
  min-height: 0;
}
.cell {
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  margin: 2px;
  box-sizing: border-box;
  /* 半透明格：让背景图的阵纹透出来，同时保证点击热区清晰 */
  border: 1px solid rgba(201, 162, 39, 0.16);
  border-radius: 5px;
  background: rgba(8, 14, 24, 0.30);
}
/* 敌方半场（上 2 行）：冷赤色温 */
.row-enemy .cell {
  background: rgba(90, 26, 30, 0.22);
  border-color: rgba(184, 57, 47, 0.30);
}
/* 敌我分界：第 2 行下沿描金 */
.board-row:nth-child(2) .cell {
  border-bottom-color: rgba(232, 200, 106, 0.55);
}
/* 可放置格提示 */
.cell-placeable.cell-selected {
  border-color: rgba(79, 209, 197, 0.7);
  box-shadow: inset 0 0 10px rgba(79, 209, 197, 0.35);
}

/* ---------------- 棋子铭牌 ---------------- */
.unit {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 1px 2px;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: 4px;
  border: 1px solid rgba(79, 209, 197, 0.45);
  background: linear-gradient(180deg, rgba(22, 62, 60, 0.94), rgba(12, 36, 36, 0.94));
  transition: box-shadow 0.12s ease, transform 0.12s ease;
}
.unit-enemy {
  border-color: rgba(224, 110, 100, 0.45);
  background: linear-gradient(180deg, rgba(96, 30, 32, 0.94), rgba(56, 16, 18, 0.94));
}
/* 羁绊光晕：蓝 → 紫 → 金（档位越高越亮） */
.unit-syn-1 {
  border-color: rgba(130, 190, 255, 0.85);
  box-shadow: 0 0 0 1px rgba(120, 180, 255, 0.55), 0 0 8px rgba(90, 150, 255, 0.45);
}
.unit-syn-2 {
  border-color: rgba(196, 150, 255, 0.90);
  box-shadow: 0 0 0 1px rgba(180, 130, 255, 0.65), 0 0 11px rgba(160, 90, 255, 0.62);
}
.unit-syn-3 {
  border-color: rgba(255, 218, 140, 0.95);
  box-shadow: 0 0 0 1px rgba(255, 210, 110, 0.75), 0 0 14px rgba(255, 195, 70, 0.75);
  animation: unit-syn-breathe 2.2s ease-in-out infinite;
}
@keyframes unit-syn-breathe {
  0%, 100% { filter: brightness(1); }
  50% { filter: brightness(1.16); }
}
.unit-syn {
  position: absolute;
  top: 1px;
  right: 1px;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  box-sizing: border-box;
}
.unit-syn-num { font-size: 7px; font-weight: 700; line-height: 1; color: #0a0f18; }
.unit-syn.syn-r1 { background: linear-gradient(180deg, #b7d8ff, #5591f2); }
.unit-syn.syn-r2 { background: linear-gradient(180deg, #ddc0ff, #8f52f5); }
.unit-syn.syn-r3 { background: linear-gradient(180deg, #fff0bb, #e6a520); }
.unit-name {
  max-width: 100%;
  font-family: $serif;
  font-size: 11px;
  line-height: 1.1;
  color: $text-main;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.unit-star { font-size: 8px; line-height: 1.1; color: $gold-light; }
.unit-acting { box-shadow: 0 0 0 1px $gold-light, 0 0 10px rgba(232, 200, 106, 0.7); transform: translateY(-1px); }
.unit-hit { box-shadow: 0 0 0 1px #ff7b7b, 0 0 12px rgba(255, 90, 90, 0.85); }
.hp-track {
  width: 88%;
  height: 3px;
  margin-top: 2px;
  border-radius: 2px;
  background: rgba(0, 0, 0, 0.5);
  overflow: hidden;
}
.hp-fill { height: 100%; border-radius: 2px; background: linear-gradient(90deg, #6fe08a, #b8f06a); transition: width 0.18s linear; }
.unit-enemy .hp-fill { background: linear-gradient(90deg, #ff8a8a, #ff5c5c); }
.unit-sell {
  margin-top: 1px;
  padding: 0 4px;
  font-size: 8px;
  line-height: 1.3;
  color: #ffc9c9;
  background: rgba(120, 32, 36, 0.85);
  border: 1px solid rgba(255, 130, 130, 0.42);
  border-radius: 3px;
}
.unit-sell::after { border: none; }

/* ---------------- 战斗浮字 ---------------- */
.fx-float {
  position: absolute;
  z-index: 6;
  transform: translate(-50%, -50%);
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.5;
  color: #ffffff;
  pointer-events: none;
  animation: fx-rise 0.55s ease-out both;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
}
.fx-attack, .fx-crit { background: rgba(200, 50, 50, 0.88); }
.fx-skill { background: rgba(120, 80, 220, 0.9); }
.fx-dodge { background: rgba(80, 110, 150, 0.9); }
.fx-heal, .fx-revive { background: rgba(40, 150, 90, 0.9); }
.fx-kill { background: rgba(160, 30, 30, 0.95); }
@keyframes fx-rise {
  from { opacity: 0; transform: translate(-50%, -30%) scale(0.85); }
  30% { opacity: 1; }
  to { opacity: 0; transform: translate(-50%, -110%) scale(1); }
}

/* ---------------- 备战席 ---------------- */
.bench-bar {
  flex-shrink: 0;
  margin-top: 0.5vh;
  padding-top: 0.4vh;
  border-top: 1px solid $gold-dim;
}
.bench-list {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  flex-wrap: nowrap;
  min-height: 5.6vh;
}
.bench-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 10.8%;
  height: auto;
  min-height: 5.6vh;
  margin-right: 0.2%;
  padding: 2px 2px 3px;
  box-sizing: border-box;
  border: 1px solid rgba(201, 162, 39, 0.24);
  border-radius: 6px;
  background: rgba(16, 24, 38, 0.6);
}
.bench-name { max-width: 100%; font-size: 9px; color: $text-main; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bench-star { font-size: 8px; color: $gold-light; }
.bench-sell {
  margin-top: 2px;
  padding: 0 6px;
  font-size: 9px;
  line-height: 1.4;
  color: #ffc9c9;
  background: rgba(120, 32, 36, 0.85);
  border: 1px solid rgba(255, 130, 130, 0.42);
  border-radius: 3px;
}
.bench-chip.selected {
  border-color: $jade;
  background: rgba(79, 209, 197, 0.18);
  box-shadow: 0 0 8px rgba(79, 209, 197, 0.5);
}
.bench-ghost { visibility: hidden; pointer-events: none; }

/* ---------------- 右栏 8 人榜 ---------------- */
.rank-head {
  flex-shrink: 0;
  padding: 0.4vh 0 0.8vh;
  border-bottom: 1px solid rgba(201, 162, 39, 0.18);
  margin-bottom: 0.6vh;
}
.rank-title {
  font-family: $serif;
  font-size: 14px;
  color: $gold-light;
  letter-spacing: 1px;
}
.player-row {
  display: flex;
  align-items: center;
  flex: 1 1 0;
  min-height: 0;
  margin-bottom: 0.5vh;
  padding: 0 0.3vw;
  box-sizing: border-box;
  border: 1px solid rgba(201, 162, 39, 0.14);
  border-left: 2px solid rgba(201, 162, 39, 0.28);
  border-radius: 5px;
  background: rgba(16, 24, 38, 0.55);
}
.player-row-self {
  border-color: rgba(79, 209, 197, 0.5);
  border-left-width: 3px;
  border-left-color: $jade;
  background: rgba(30, 90, 84, 0.34);
  box-shadow: inset 0 0 12px rgba(79, 209, 197, 0.18);
}
.player-row-out { opacity: 0.42; }
.player-rank { flex: 0 0 12px; font-size: 10px; text-align: center; color: $text-sub; }
.player-label { flex: 1 1 auto; min-width: 0; padding-left: 0.3vw; font-size: 10px; color: #cfc9b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.player-row-self .player-label { font-weight: 600; color: $text-main; }
.player-hp { flex: 0 0 auto; padding-left: 0.2vw; font-size: 11px; font-weight: 600; text-align: right; color: #ff7a7a; }
.report-toggle {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 3.4vh;
  margin-top: 0.5vh;
  background: rgba(201, 162, 39, 0.14);
  border: 1px solid $gold-dim;
  border-radius: 999px;
}
.report-toggle-text { font-size: 11px; color: $gold-light; letter-spacing: 0.3px; }

/* ---------------- 底部常驻 dock ---------------- */
.bottom-dock {
  flex: 0 0 $dock-h;
  display: flex;
  flex-direction: row;
  height: $dock-h;
  padding: 0.8vh 1vw;
  box-sizing: border-box;
  border-top: 1px solid $gold-dim;
  background: linear-gradient(180deg, $ink-2, $ink-0);
  box-shadow: 0 -3px 14px rgba(0, 0, 0, 0.5);
}
.dock-shop {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  flex: 1 1 auto;
  min-width: 0;
}
.shop-slot {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  margin-right: 0.7vw;
}
.shop-card-host {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
}
.shop-trait {
  position: absolute;
  left: 0.2vw;
  right: 0.2vw;
  bottom: 0.3vh;
  font-size: 9px;
  line-height: 1.2;
  text-align: center;
  color: $gold-light;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
.shop-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  border: 1px dashed rgba(201, 162, 39, 0.25);
  border-radius: 8px;
}
.shop-empty-text { font-size: 12px; color: $text-sub; }
.dock-actions {
  flex: 0 0 12vw;
  display: flex;
  flex-direction: column;
  justify-content: stretch;
  margin-left: 1vw;
}
.dock-btn {
  flex: 1;
  width: auto;
  margin: 0 0 0.6vh;
  padding: 0;                    /* 去掉左右 padding，交给 flex 居中，避免偏移 */
  box-sizing: border-box;
  /* button 文字双向居中：flex 布局 + text-align 双保险（小程序/H5 都生效） */
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
  color: $text-main;
  background: rgba(30, 42, 60, 0.9);
  border: 1px solid $gold-dim;
  border-radius: 8px;
}
.dock-btn:last-child { margin-bottom: 0; }
.dock-btn::after { border: none; }
.refresh-btn { color: #bfe0dc; border-color: rgba(79, 209, 197, 0.4); }
.levelup-btn { color: #2a1f0c; background: linear-gradient(180deg, #e2b45c, #b8862f); border-color: rgba(255, 220, 150, 0.55); }
.levelup-btn[disabled] { color: #9aa3b6; background: rgba(66, 72, 88, 0.55); border-color: rgba(255, 255, 255, 0.08); opacity: 0.45; }
.battle-btn {
  color: #fff4f2;
  background: linear-gradient(180deg, #c0392f, #7a1f1a);
  border-color: rgba(255, 150, 140, 0.5);
  box-shadow: 0 0 14px rgba(192, 57, 47, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.2);
}

/* ---------------- 战报结算层 ---------------- */
.report-layer {
  position: absolute;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(4, 8, 14, 0.72);
}
.report-card {
  width: 40vw;
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  padding: 1.6vh 1.2vw;
  box-sizing: border-box;
  border: 1px solid $gold;
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(22, 32, 47, 0.98), rgba(10, 15, 24, 0.98));
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(232, 200, 106, 0.12);
}
.report-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-shrink: 0;
  padding-bottom: 0.8vh;
  border-bottom: 1px solid rgba(201, 162, 39, 0.22);
}
.report-title { font-family: $serif; font-size: 15px; color: $gold-light; letter-spacing: 1px; }
.report-close { font-size: 11px; color: $text-sub; }
.report-body { flex: 1; min-height: 0; overflow-y: auto; padding-top: 0.8vh; }
.report-placeholder { display: flex; align-items: center; justify-content: center; min-height: 10vh; }
.report-placeholder-text { font-size: 12px; color: $text-sub; }
.dmg-list { display: flex; flex-direction: column; }
.dmg-row { display: flex; align-items: center; padding: 0.6vh 0; }
.dmg-row + .dmg-row { border-top: 1px solid rgba(255, 255, 255, 0.06); }
.dmg-rank { flex: 0 0 16px; font-size: 11px; font-weight: 600; text-align: center; color: $text-sub; }
.dmg-rank-top { color: $gold-light; }
.dmg-main { flex: 1; min-width: 0; }
.dmg-line { display: flex; align-items: baseline; justify-content: space-between; }
.dmg-name { flex: 0 1 auto; min-width: 0; font-size: 12px; color: $text-main; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dmg-value { flex: 0 0 auto; margin-left: 6px; font-size: 12px; font-weight: 600; color: $gold-light; }
.dmg-track { height: 3px; margin-top: 3px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); overflow: hidden; }
.dmg-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #b8862f, $gold-light); }
.dmg-foot { display: flex; justify-content: space-between; margin-top: 0.8vh; padding-top: 0.6vh; border-top: 1px solid rgba(201, 162, 39, 0.22); }
.dmg-foot-label { font-size: 11px; color: $text-sub; }
.dmg-foot-value { font-size: 13px; font-weight: 600; color: $gold-light; }

/* ---------------- 空态 ---------------- */
.empty-state { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; }
.empty-text { font-size: 14px; color: $text-sub; }

/* ============================================================
 * 子组件换肤：羁绊面板 / 商店卡片，仅在本页生效
 * ============================================================ */
.panel-synergy :deep(.synergy-panel) { background: transparent; border: none; border-radius: 0; }
.panel-synergy :deep(.trait-row) {
  position: relative;
  padding: 6px 8px 6px 14px;
  border-radius: 5px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  transition: background 0.24s ease;
}
.panel-synergy :deep(.trait-mark) { position: absolute; left: 0; top: 3px; bottom: 3px; width: 3px; border-radius: 0 2px 2px 0; }
.panel-synergy :deep(.trait-row.rank-1) { background: linear-gradient(90deg, rgba(70, 130, 240, 0.16), transparent); }
.panel-synergy :deep(.trait-row.rank-2) { background: linear-gradient(90deg, rgba(150, 90, 255, 0.18), transparent); }
.panel-synergy :deep(.trait-row.rank-3) { background: linear-gradient(90deg, rgba(255, 190, 60, 0.20), transparent); }
.panel-synergy :deep(.trait-row.rank-1 .trait-mark) { background: linear-gradient(180deg, #9ccbff, #3a7bd5); box-shadow: 0 0 6px rgba(90, 150, 255, 0.75); }
.panel-synergy :deep(.trait-row.rank-2 .trait-mark) { background: linear-gradient(180deg, #d3aeff, #7b46d5); box-shadow: 0 0 8px rgba(160, 100, 255, 0.85); animation: trait-mark-pulse 2.6s ease-in-out infinite; }
.panel-synergy :deep(.trait-row.rank-3 .trait-mark) { background: linear-gradient(180deg, #ffe9a8, #d99a1f); box-shadow: 0 0 10px rgba(255, 200, 80, 0.95); animation: trait-mark-pulse 1.9s ease-in-out infinite; }
@keyframes trait-mark-pulse { 0%, 100% { opacity: 0.78; } 50% { opacity: 1; } }
.panel-synergy :deep(.trait-row.rank-1 .name) { color: #d8e8ff; }
.panel-synergy :deep(.trait-row.rank-2 .name) { color: #e8daff; }
.panel-synergy :deep(.trait-row.rank-3 .name) { color: #ffeec2; }
.panel-synergy :deep(.trait-row.rank-1 .count) { color: #8fc0ff; }
.panel-synergy :deep(.trait-row.rank-2 .count) { color: #c5a3ff; }
.panel-synergy :deep(.trait-row.rank-3 .count) { color: #ffd47a; }
@keyframes trait-flash-strong { 0% { filter: brightness(2.1); } 55% { filter: brightness(1.25); } 100% { filter: brightness(1); } }
.panel-synergy :deep(.trait-row.is-flash) { animation: trait-flash-strong 0.55s ease-out 2; }
.panel-synergy :deep(.trait-main) { margin-bottom: 2px; }
.panel-synergy :deep(.trait-levels) { gap: 8px; }
.panel-synergy :deep(.trait-row:last-child) { border-bottom: none; }
.panel-synergy :deep(.name) { font-size: 13px; color: #e8e0cf; }
.panel-synergy :deep(.count) { font-size: 11px; color: $gold-light; }
.panel-synergy :deep(.level),
.panel-synergy :deep(.next),
.panel-synergy :deep(.need) { font-size: 10px; color: $text-sub; }
.panel-synergy :deep(.empty) { padding: 16px 8px; font-size: 11px; color: $text-sub; }

/* 商店卡片：深色卡面 + 费用色阶（白/绿/蓝/紫/金，色相顺序沿用定稿） */
.shop-slot :deep(.shop-card) {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
  padding: 0.5vh 0.35vw 1.6vh;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.10);
  background: rgba(40, 40, 60, 0.75);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), inset 0 -10px 18px rgba(0, 0, 0, 0.35);
}
.shop-slot.tier-1 :deep(.shop-card) { border: 1px solid rgba(196, 206, 222, 0.52); border-top: 2px solid rgba(206, 216, 232, 0.58); background: rgba(40, 42, 58, 0.75); }
.shop-slot.tier-2 :deep(.shop-card) { border: 2px solid rgba(54, 206, 108, 0.78); border-top: 3px solid #3ed46b; background: linear-gradient(180deg, rgba(24, 58, 38, 0.92), rgba(19, 40, 29, 0.92)); box-shadow: 0 0 12px rgba(56, 205, 112, 0.42); }
.shop-slot.tier-3 :deep(.shop-card) { border: 2px solid rgba(58, 138, 255, 0.84); border-top: 3px solid #4a9bff; background: linear-gradient(180deg, rgba(20, 44, 86, 0.94), rgba(14, 30, 60, 0.94)); box-shadow: inset 0 0 14px rgba(60, 130, 255, 0.16), 0 0 16px rgba(50, 135, 255, 0.55); }
.shop-slot.tier-4 :deep(.shop-card) { border: 2px solid rgba(172, 100, 255, 0.88); border-top: 3px solid #c07bff; background: linear-gradient(180deg, rgba(52, 26, 82, 0.94), rgba(36, 18, 58, 0.94)); box-shadow: inset 0 0 18px rgba(160, 90, 255, 0.22), 0 0 20px rgba(152, 72, 255, 0.56); }
.shop-slot.tier-5 :deep(.shop-card) { border: 2px solid rgba(255, 200, 62, 0.95); border-top: 3px solid #ffd24a; background: linear-gradient(180deg, rgba(78, 56, 16, 0.95), rgba(48, 33, 9, 0.95)); animation: tier-gold-breathe 2.2s ease-in-out infinite; }
@keyframes tier-gold-breathe {
  0%, 100% { box-shadow: inset 0 1px 0 rgba(255, 235, 180, 0.18), inset 0 0 20px rgba(255, 200, 80, 0.22), 0 0 22px rgba(255, 190, 55, 0.72); }
  50% { box-shadow: inset 0 1px 0 rgba(255, 240, 200, 0.30), inset 0 0 28px rgba(255, 205, 90, 0.36), 0 0 36px rgba(255, 200, 70, 0.95); }
}
.shop-slot :deep(.shop-card.selected) { border-color: rgba(79, 209, 197, 0.75); box-shadow: 0 0 10px rgba(79, 209, 197, 0.45); }
.shop-slot-empty :deep(.shop-card) { opacity: 0.35; border-style: dashed; border-color: rgba(255, 255, 255, 0.10); background: rgba(28, 28, 44, 0.55); box-shadow: none; }
.shop-slot :deep(.top) { margin-bottom: 3px; }
.shop-slot :deep(.name) { font-size: 11px; font-weight: 600; line-height: 1.2; color: #f2f6ff; white-space: nowrap; }
.shop-slot :deep(.cost) { flex-shrink: 0; font-size: 9px; line-height: 1.2; color: $gold-light; white-space: nowrap; }
.shop-slot :deep(.locked) { margin-top: 2px; font-size: 9px; color: #8fd0ff; }
</style>
