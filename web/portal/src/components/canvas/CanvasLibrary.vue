<template>
  <dialog ref="dialog" class="canvas-dialog" aria-labelledby="choose-product" @close="emit('close')" @keydown.stop>
    <header><h2 id="choose-product">{{ t('从我的库选择图片') }}</h2><button :aria-label="t('关闭')" @click="dialog?.close()"><X :size="18" /></button></header>
    <div v-if="images.length" class="library-grid">
      <button v-for="{ asset, src } in images" :key="asset.id" @click="emit('pick', asset)">
        <img :src="src" loading="lazy" alt="" /><span>{{ asset.title || asset.prompt || t('商品图') }}</span>
      </button>
    </div>
    <p v-else>{{ t('我的库还没有可用图片，请先上传商品图。') }}</p>
  </dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { assets } from '../../composables/studioState';
import { isStoredMedia } from '../../lib/mediaStorage';
import { t } from '../../lib/i18n';
import type { Asset } from '../../lib/types';
const emit = defineEmits<{ close: []; pick: [asset: Asset] }>();
const dialog = ref<HTMLDialogElement>();
const images = assets.value.filter(asset => asset.kind === 'image' && asset.status === 'completed' &&
  (asset.blob || isStoredMedia(asset.url) || asset.url?.startsWith('data:image/')))
  .map(asset => ({ asset, src: asset.blob ? URL.createObjectURL(asset.blob) : asset.url! }));
onMounted(() => dialog.value?.showModal());
onBeforeUnmount(() => { for (const image of images) if (image.asset.blob) URL.revokeObjectURL(image.src); });
</script>

<style scoped>
.library-grid { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); max-height: 60dvh; overflow: auto; }
.library-grid button { display: grid; padding: 6px; justify-content: stretch; }
.library-grid img { width: 100%; aspect-ratio: 1; object-fit: contain; border-radius: 8px; background: var(--bg-subtle); }
.library-grid span { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
</style>
