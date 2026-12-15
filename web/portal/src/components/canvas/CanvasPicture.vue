<template>
  <h2><ImageIcon :size="17" /><span :title="title">{{ title }}</span><GripHorizontal :size="17" /></h2>
  <template v-if="data.mediaId">
    <div v-if="data.hidden" class="canvas-placeholder">{{ t('图片已隐藏') }}</div>
    <CanvasImage v-else :media-id="data.mediaId" :user="user" :title="title" />
    <div class="canvas-row nodrag nopan">
      <button :title="t('重命名')" :aria-label="t('重命名')" @click="rename"><Pencil :size="16" /></button>
      <button :title="t('收藏')" :aria-label="t('收藏')" :aria-pressed="!!data.favorite" @click="data.favorite = !data.favorite">
        <Star :size="17" :fill="data.favorite ? 'currentColor' : 'none'" />
      </button>
      <button :aria-label="data.hidden ? t('显示图片') : t('隐藏图片')" :title="data.hidden ? t('显示图片') : t('隐藏图片')" @click="data.hidden = !data.hidden">
        <component :is="data.hidden ? Eye : EyeOff" :size="16" />
      </button>
      <slot name="actions" />
    </div>
  </template>
  <slot v-else />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Eye, EyeOff, GripHorizontal, Image as ImageIcon, Pencil, Star } from 'lucide-vue-next';
import type { CanvasData } from '../../lib/canvas';
import { t } from '../../lib/i18n';
import { promptAction } from '../../composables/dialog';
import CanvasImage from './CanvasImage.vue';
const props = defineProps<{ data: CanvasData; user: string | null; label: string }>();
const title = computed(() => props.data.title || props.label);
async function rename() {
  const next = await promptAction(t('重命名图片'), t('仅修改当前画布中的名称。'), title.value, t('图片名称'));
  if (next) props.data.title = next;
}
</script>
