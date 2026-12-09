<template>
  <view class="shop-card" :class="{ selected, disabled }" @click="handleSelect">
    <!--
      立绘区：按 heroId 拼静态资源路径（/static/heroes/h01.webp ~ h24.webp）。
      图片是「可选装饰」：空位格或加载失败时不渲染，卡片自动退回纯文字样式，
      不影响购买流程，也不会出现裂图。
    -->
    <view v-if="artSrc && artOk" class="art">
      <image class="art-img" :src="artSrc" mode="aspectFill" @error="handleArtError" />
    </view>

    <view class="top">
      <text class="name">{{ hero.name || '空位' }}</text>
      <text class="cost">费用 {{ hero.cost === undefined ? '-' : hero.cost }}</text>
    </view>

    <view class="body">
      <text class="meta">星级 {{ hero.star === undefined ? '-' : hero.star }}</text>
      <text class="meta">余量 {{ hero.remainingInPool === undefined ? '-' : hero.remainingInPool }}</text>
    </view>

    <text v-if="locked" class="locked">已锁定</text>
  </view>
</template>

<script setup>
/**
 * ShopCard · 纯展示组件。
 * 只渲染后端返回的商店棋子数据；点击只向上 emit，不在组件内购买、扣金或改卡池。
 * 立绘路径由 heroId 推导（h01~h24），不查表、不请求接口。
 */
import { computed, ref, watch } from 'vue';

const props = defineProps({
  hero: {
    type: Object,
    default: () => ({}),
  },
  selected: {
    type: Boolean,
    default: false,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  locked: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(['select']);

/** 图片是否可显示：空位格、无效 heroId 或加载失败都退回纯文字卡片 */
const artOk = ref(true);

const artSrc = computed(() => {
  const heroId = Number(props.hero && props.hero.heroId);
  if (!Number.isInteger(heroId) || heroId <= 0) return '';
  return `/static/heroes/h${String(heroId).padStart(2, '0')}.webp`;
});

// 同一格刷新出新英雄时，重新允许尝试加载
watch(() => props.hero && props.hero.heroId, () => { artOk.value = true; });

function handleArtError() {
  artOk.value = false;
}

function handleSelect() {
  emit('select', props.hero);
}
</script>

<style lang="scss" scoped>
.shop-card {
  min-height: 150rpx;
  padding: 18rpx;
  background: #ffffff;
  border-radius: 16rpx;
  border: 2rpx solid #e5e7eb;
  box-sizing: border-box;
}

.shop-card.selected {
  border-color: #2f6fed;
}

.shop-card.disabled {
  opacity: 0.5;
}

/* 立绘区：占卡片剩余高度，宽度撑满，裁切由图自身 aspectFill 处理 */
.art {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  margin-bottom: 8rpx;
  border-radius: 10rpx;
  overflow: hidden;
  background: rgba(16, 24, 40, 0.9);
}

.art-img {
  display: block;
  width: 100%;
  height: 100%;
}

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.name {
  font-size: 28rpx;
  font-weight: 600;
  color: #1f2329;
}

.cost {
  font-size: 22rpx;
  color: #c58b12;
}

.body {
  display: flex;
  flex-direction: column;
}

.meta {
  font-size: 22rpx;
  color: #8a9099;
  line-height: 1.6;
}

.locked {
  display: block;
  margin-top: 10rpx;
  font-size: 20rpx;
  color: #2f6fed;
}
</style>
