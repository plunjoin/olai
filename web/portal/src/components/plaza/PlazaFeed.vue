<template>
  <div class="plaza-feed">
    <div v-if="loading && !assets.length" class="plaza-masonry plaza-skeletons" aria-busy="true" aria-live="polite">
      <div v-for="index in 16" :key="index" class="plaza-skeleton" :class="`is-${index % 4}`"><span /><i /></div>
    </div>
    <div v-else-if="visible.length" class="plaza-masonry">
      <PlazaCard
        v-for="asset in visible"
        :key="asset.id"
        :asset="asset"
        :favorite="Boolean(asset.favorite)"
        @open="(asset, event) => emit('open', asset, event)"
        @favorite="emit('favorite', $event)"
        @download="emit('download', $event)"
        @share="emit('share', $event)"
        @report="emit('report', $event)"
        @tag="emit('tag', $event)"
      />
    </div>
    <div v-else-if="!detailOpen" class="plaza-empty">
      <template v-if="error && !assets.length">
        <CircleAlert :size="30" />
        <h2>{{ t('作品广场暂时走神了') }}</h2>
        <p>{{ error }}</p>
        <button type="button" class="plaza-empty-action" @click="emit('reload')">{{ t('重新加载') }}</button>
      </template>
      <template v-else-if="filter === 'favorites' && !assets.length">
        <Bookmark :size="30" />
        <h2>{{ t('还没有收藏的作品') }}</h2>
        <p>{{ t('在作品卡片右上角点一下书签，收藏会保存到你的账号。') }}</p>
        <button type="button" class="plaza-empty-action" @click="emit('showAll')">{{ t('查看全部作品') }}</button>
      </template>
      <template v-else-if="assets.length">
        <Search :size="30" />
        <h2>{{ t('还没有匹配的作品') }}</h2>
        <p>{{ t('试试其他关键词，或切换作品类型。') }}</p>
        <button type="button" class="plaza-empty-action" @click="emit('resetFilters')">{{ t('查看全部作品') }}</button>
      </template>
      <template v-else>
        <ImageIcon :size="30" />
        <h2>{{ t('作品广场还没有作品') }}</h2>
        <p>{{ t('完成的图像、视频与音乐会出现在这里。来创作第一件吧。') }}</p>
        <div class="plaza-empty-links">
          <RouterLink to="/image">{{ t('生成图像') }}</RouterLink>
          <RouterLink to="/video">{{ t('生成视频') }}</RouterLink>
          <RouterLink to="/music">{{ t('生成音乐') }}</RouterLink>
        </div>
      </template>
    </div>

    <div :ref="setSentinel" class="plaza-sentinel" aria-live="polite">
      <span v-if="loadingMore"><LoaderCircle :size="15" class="spin" />{{ t('正在加载更多公开作品…') }}</span>
      <button v-else-if="error && assets.length" type="button" class="plaza-sentinel-retry" @click="emit('loadMore')">{{ t('加载失败，点击重试') }}</button>
      <span v-else-if="reachedEnd && assets.length" class="is-end">{{ t('已经看到全部公开作品了。') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Bookmark, CircleAlert, Image as ImageIcon, LoaderCircle, Search } from 'lucide-vue-next';
import PlazaCard from './PlazaCard.vue';
import { t } from '../../lib/i18n';
import type { Asset } from '../../lib/types';

type Filter = 'all' | 'image' | 'video' | 'music' | 'favorites';

const props = defineProps<{
  assets: readonly Asset[];
  visible: readonly Asset[];
  loading: boolean;
  loadingMore: boolean;
  error: string;
  filter: Filter;
  detailOpen: boolean;
  reachedEnd: boolean;
  sentinel: HTMLElement | null;
}>();

const emit = defineEmits<{
  open: [asset: Asset, event: MouseEvent];
  favorite: [asset: Asset];
  download: [asset: Asset];
  share: [asset: Asset];
  report: [asset: Asset];
  tag: [tag: string];
  reload: [];
  showAll: [];
  resetFilters: [];
  loadMore: [];
  'update:sentinel': [element: HTMLElement | null];
}>();

function setSentinel(element: unknown) {
  const node = element instanceof HTMLElement ? element : null;
  if (node !== props.sentinel) emit('update:sentinel', node);
}
</script>
