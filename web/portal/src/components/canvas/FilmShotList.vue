<template>
  <section class="studio-card studio-shots" :aria-label="t('分镜列表')">
    <header class="studio-card-head">
      <h2>{{ t('分镜列表') }}</h2>
      <button type="button" class="studio-card-action" :disabled="busy || !film" @click="emit('addShot')">
        <Plus :size="14" aria-hidden="true" />{{ t('添加分镜') }}
      </button>
    </header>

    <ol v-if="shots.length" class="studio-shot-list">
      <li v-for="(shot, index) in shots" :key="shot.id">
        <button
          type="button"
          class="studio-shot-item"
          :class="{ 'is-active': shot.id === selectedId }"
          @click="emit('select', shot.id)"
        >
          <strong>{{ shot.title || t('分镜 {index}', { index: index + 1 }) }}</strong>
          <span>{{ shotSummary(shot, index) }}</span>
        </button>
      </li>
    </ol>
    <p v-else class="studio-empty">{{ t('还没有分镜。点「添加分镜」开始，或在设计稿里按脚本拆分镜。') }}</p>

    <button
      v-if="film"
      type="button"
      class="studio-shot-film"
      :class="{ 'is-active': filmSelected }"
      @click="emit('selectFilm')"
    >
      <strong>{{ t('成片') }}</strong>
      <span>{{ filmSummary }}</span>
    </button>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Plus } from 'lucide-vue-next';
import { t } from '../../lib/i18n';
import { filmShotSpan, type FilmNode } from '../../lib/filmCanvas';

const props = withDefaults(defineProps<{
  shots: FilmNode[];
  film?: FilmNode | null;
  selectedId?: string;
  filmSelected?: boolean;
  busy?: boolean;
}>(), {
  film: null,
  selectedId: '',
  filmSelected: false,
  busy: false,
});

const emit = defineEmits<{
  select: [shotId: string];
  selectFilm: [];
  addShot: [];
}>();

function shotDuration(shot: FilmNode) {
  const hasMedia = !!(shot.mediaUrl || shot.mediaBlob);
  return hasMedia ? filmShotSpan(shot).length : (shot.params.duration ?? 4);
}

function shotSummary(shot: FilmNode, index: number) {
  const seconds = t('{seconds} 秒', { seconds: shotDuration(shot) });
  const text = (shot.prompt || shot.dialogue || shot.framing || '').trim().split('\n')[0];
  const label = text ? `${text.slice(0, 18)}${text.length > 18 ? '…' : ''}` : t('分镜 {index}', { index: index + 1 });
  return `${label} · ${seconds}`;
}

const filmSummary = computed(() => {
  const film = props.film;
  if (!film) return '';
  const ready = props.shots.filter(shot => shot.mediaUrl || shot.mediaBlob).length;
  const seconds = props.shots.reduce((sum, shot) => sum + shotDuration(shot), 0);
  if (!props.shots.length) return t('还没有分镜');
  if (film.mediaUrl || film.mediaBlob) return t('{count} 段已合成 · {seconds} 秒', { count: props.shots.length, seconds: Math.round(seconds) });
  return t('{ready}/{total} 段已就绪 · {seconds} 秒', { ready, total: props.shots.length, seconds: Math.round(seconds) });
});
</script>
