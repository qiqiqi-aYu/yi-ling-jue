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
  /*
   * 立绘是 400×500 竖版，商店卡片在横屏底部 dock 里是「宽扁」形状，且卡片宽度
   * 会随格子数/布局变宽（5 卡均分，单卡宽高比可达 2:1 以上）。
   * 若用 cover，竖版图会按宽度横向铺满，只能显示更窄的一条竖带，头像露不全。
   * 正解是「按容器高度缩放」：background-size: auto 130% 让图以高度为基准、宽度
   * 按原始 4:5 比例自适应并适当放大，头像完整显示、画面饱满，左右留深色卡底。
   * 顶部对齐（center top）保证头部不被下方裁掉（个别立绘发饰/冠顶会轻微贴顶，
   * 属可接受的装饰裁切，脸/眼均完整）。
   * UniApp 的 image mode=aspectFill 在 H5 端用内联 background-size:cover +
   * background-position:center center 作画，故两个属性都要 !important 覆盖内联。
   * 小程序端 image 由原生渲染、不吃这套 background 样式，无负面影响。
   */
  background-size: auto 130% !important;
  background-position: center top !important;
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

.locked {
  display: block;
  margin-top: 10rpx;
  font-size: 20rpx;
  color: #2f6fed;
}
</style>
