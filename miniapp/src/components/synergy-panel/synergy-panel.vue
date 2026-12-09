<template>
  <view class="synergy-panel">
    <view
      v-for="(trait, index) in traits"
      :key="trait.traitId || index"
      class="trait-row"
      :class="[
        'rank-' + rankOf(trait),
        {
          'is-active': rankOf(trait) > 0,
          'is-flash': isFlashing(trait),
        },
      ]"
      @click="handleSelect(trait)"
    >
      <!-- 左侧档位竖条：仅在激活时出现，颜色与光晕随 rank 升级 -->
      <view v-if="rankOf(trait) > 0" class="trait-mark" />

      <view class="trait-main">
        <text class="name">{{ trait.name }}</text>
        <text class="count">英雄 {{ trait.heroCount === undefined ? '-' : trait.heroCount }}</text>
      </view>

      <view class="trait-levels">
        <text class="level">已激活 {{ trait.activeLevel === undefined ? '-' : trait.activeLevel }} 档</text>
        <text class="next">下一档 {{ trait.nextLevel === undefined ? '-' : trait.nextLevel }}</text>
      </view>
    </view>

    <view v-if="traits.length === 0" class="empty">
      <text>暂无羁绊数据</text>
    </view>
  </view>
</template>

<script setup>
/**
 * SynergyPanel · 纯展示组件。
 * 羁绊计数、档位和下一档需求均来自后端；组件不统计、不排序、不推算。
 *
 * 视觉反馈（本轮新增）：
 * - 已激活的条目加 `is-active` + `rank-1/2/3`，由宿主页决定具体配色；
 * - 档位提升（activeLevel 变大）时加 `is-flash` 做一次性强闪，1.6s 后自动摘除；
 * - rank 由 utils/trait.js 的 traitRank 计算，与棋盘棋子标识共用同一套分级。
 */
import { onUnmounted, ref, watch } from 'vue';
import { traitRank } from '../../utils/trait.js';

const props = defineProps({
  traits: {
    type: Array,
    default: () => [],
  },
});

const emit = defineEmits(['select']);

function rankOf(trait) {
  return traitRank(trait);
}

function handleSelect(trait) {
  emit('select', trait);
}

/* ---------------- 激活瞬间的强闪 ---------------- */
const flashIds = ref([]);
/** 上一轮各羁绊的 activeLevel，用于判断「这一轮是否升档」 */
let prevLevels = {};
let flashTimer = null;

function isFlashing(trait) {
  if (!trait) return false;
  return flashIds.value.indexOf(trait.traitId) !== -1;
}

/**
 * 只在「activeLevel 变大」时闪，卖出棋子导致档位下降不会闪。
 * 首次拿到数据时所有已激活羁绊都算新激活，作为「当前生效」的一次性提示。
 */
watch(
  () => props.traits,
  (list) => {
    const nextLevels = {};
    const newly = [];
    for (const trait of list || []) {
      if (!trait) continue;
      const id = trait.traitId;
      const level = Number(trait.activeLevel) || 0;
      nextLevels[id] = level;
      if (level > (prevLevels[id] || 0)) newly.push(id);
    }
    prevLevels = nextLevels;

    if (newly.length === 0) return;
    flashIds.value = newly;
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashIds.value = [];
      flashTimer = null;
    }, 1600);
  },
);

onUnmounted(() => {
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = null;
});
</script>

<style lang="scss" scoped>
.synergy-panel {
  background: #ffffff;
  border-radius: 16rpx;
  border: 1rpx solid #e5e7eb;
  overflow: hidden;
}

.trait-row {
  position: relative;
  padding: 20rpx 24rpx 20rpx 32rpx;
  border-bottom: 1rpx solid #f0f1f3;
}

.trait-mark {
  position: absolute;
  left: 0;
  top: 12rpx;
  bottom: 12rpx;
  width: 6rpx;
  border-radius: 0 6rpx 6rpx 0;
}

.trait-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10rpx;
}

.name {
  font-size: 28rpx;
  font-weight: 600;
  color: #1f2329;
}

.count {
  font-size: 22rpx;
  color: #2f6fed;
}

.trait-levels {
  display: flex;
  flex-direction: row;
  gap: 20rpx;
}

.level,
.next {
  font-size: 22rpx;
  color: #8a9099;
}

.empty {
  padding: 40rpx 24rpx;
  text-align: center;
  font-size: 24rpx;
  color: #8a9099;
}

/* ---------------- 已激活：档位配色（浅色主题默认值） ---------------- */
/* 宿主页（对局页）会用 :deep 覆盖成深色专用配色，这里只保证组件单独使用时也成立 */

.trait-row.is-active .name {
  font-weight: 700;
}

.is-active.rank-1 .trait-mark {
  background: linear-gradient(180deg, #7fb6ff, #3a7bd5);
}

.is-active.rank-2 .trait-mark {
  background: linear-gradient(180deg, #c79bff, #7b46d5);
}

.is-active.rank-3 .trait-mark {
  background: linear-gradient(180deg, #ffe08a, #d99a1f);
}

.is-active.rank-1 .name { color: #1a4f9e; }
.is-active.rank-2 .name { color: #5a2c9e; }
.is-active.rank-3 .name { color: #8a5c00; }

/* ---------------- 激活瞬间：一次性强闪 ---------------- */
@keyframes trait-flash {
  0% {
    filter: brightness(1.85);
  }
  60% {
    filter: brightness(1.15);
  }
  100% {
    filter: brightness(1);
  }
}

.trait-row.is-flash {
  animation: trait-flash 0.55s ease-out 2;
}
</style>
