<template>
  <section class="studio-card studio-timeline" :aria-label="t('剪辑时间轴')">
    <header class="studio-card-head">
      <h2>{{ t('剪辑时间轴') }}</h2>
      <div class="studio-inline-actions">
        <button type="button" :disabled="busy || !selected || selected.index === 1" @click="move(-1)">
          <ChevronLeft :size="14" />{{ t('前移') }}
        </button>
        <button type="button" :disabled="busy || !selected || selected.index === shots.length" @click="move(1)">
          {{ t('后移') }}<ChevronRight :size="14" />
        </button>
        <button type="button" :disabled="busy || !selected" @click="emit('remove', selected!.node.id)">
          <Trash2 :size="14" />{{ t('删除分镜') }}
        </button>
        <button type="button" :disabled="busy || !hasDialogue" @click="emit('exportSrt')">{{ t('导出字幕') }}</button>
      </div>
    </header>

    <div class="studio-timeline-body">
      <label class="studio-subtitle-toggle">
        <input type="checkbox" :checked="includeSubtitles" :disabled="busy" @change="emit('toggleSubtitles', ($event.target as HTMLInputElement).checked)" />
        <span>{{ t('烧入对白字幕') }}</span>
      </label>

      <div class="studio-clip-strip" role="list">
        <button
          v-for="shot in shots"
          :key="shot.node.id"
          type="button"
          role="listitem"
          class="studio-clip"
          :class="{
            'is-selected': selectedId === shot.node.id,
            'is-ready': hasMedia(shot),
          }"
          :title="clipTitle(shot)"
          @click="select(shot.node.id)"
        >
          <span class="studio-clip-index">{{ String(shot.index).padStart(2, '0') }}</span>
          <strong>{{ shot.node.title || t('分镜 {index}', { index: shot.index }) }}</strong>
          <span class="studio-clip-dur">{{ t('{seconds} 秒', { seconds: formatSeconds(shot.duration) }) }}</span>
        </button>
        <button
          v-if="film"
          type="button"
          class="studio-clip is-film"
          :class="{ 'is-selected': filmSelected }"
          role="listitem"
          @click="emit('selectFilm')"
        >
          <span class="studio-clip-index"><Clapperboard :size="13" aria-hidden="true" /></span>
          <strong>{{ t('成片') }}</strong>
          <span class="studio-clip-dur">{{ t('{seconds} 秒', { seconds: formatSeconds(totalSeconds) }) }}</span>
        </button>
        <p v-if="!shots.length" class="studio-empty">{{ t('还没有分镜。点「添加分镜」开始。') }}</p>
      </div>

      <div v-if="selected" class="studio-timeline-inspector">
        <label class="studio-field">
          <span>{{ t('入点') }}</span>
          <input
            type="number"
            min="0"
            max="29.7"
            step="0.1"
            :disabled="busy || !hasMedia(selected)"
            :value="trimInValue(selected)"
            :aria-label="t('入点')"
            @change="onTrim('trimIn', $event)"
          />
        </label>
        <label class="studio-field">
          <span>{{ t('出点') }}</span>
          <input
            type="number"
            min="0.3"
            max="30"
            step="0.1"
            :disabled="busy || !hasMedia(selected)"
            :value="trimOutValue(selected)"
            :aria-label="t('出点')"
            @change="onTrim('trimOut', $event)"
          />
        </label>
        <label class="studio-field is-grow">
          <span>{{ t('对白·旁白') }}</span>
          <textarea
            rows="2"
            maxlength="2000"
            :disabled="busy"
            :value="selected.node.dialogue || ''"
            :placeholder="t('这段的对白会进字幕轨')"
            @input="onDialogue"
          />
        </label>
      </div>

      <p class="studio-timeline-status" role="status">{{ statusText }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Clapperboard, Trash2 } from 'lucide-vue-next';
import { filmShotSpan, type FilmAssemblyShot, type FilmEdge, type FilmNode } from '../../lib/filmCanvas';
import { t } from '../../lib/i18n';

const props = withDefaults(defineProps<{
  film: FilmNode | null;
  nodes: FilmNode[];
  edges: FilmEdge[];
  busy?: boolean;
  includeSubtitles?: boolean;
  progress?: string;
  targetSeconds?: number;
  selectedId?: string;
  filmSelected?: boolean;
}>(), {
  busy: false,
  includeSubtitles: true,
  progress: '',
  targetSeconds: 16,
  selectedId: '',
  filmSelected: false,
});

const emit = defineEmits<{
  reorder: [shotId: string, direction: -1 | 1];
  remove: [shotId: string];
  trim: [shotId: string, trimIn: number, trimOut: number];
  dialogue: [shotId: string, dialogue: string];
  toggleSubtitles: [enabled: boolean];
  exportSrt: [];
  select: [shotId: string];
  selectFilm: [];
}>();

const localSelectedId = ref('');

const shots = computed<FilmAssemblyShot[]>(() => {
  if (!props.film) return [];
  const orderedIds = props.edges.filter(edge => edge.to === props.film!.id).map(edge => edge.from);
  const ordered = orderedIds
    .map(id => props.nodes.find(node => node.id === id && node.kind === 'video'))
    .filter((node): node is FilmNode => !!node);
  return ordered.map((node, index) => {
    const has = !!(node.mediaUrl || node.mediaBlob);
    const span = filmShotSpan(node);
    return {
      node,
      index: index + 1,
      duration: has ? span.length : (node.params.duration ?? 4),
      trimIn: has ? span.start : 0,
    };
  });
});

const totalSeconds = computed(() => shots.value.reduce((sum, shot) => sum + shot.duration, 0));
const selectedId = computed(() => props.selectedId || localSelectedId.value);
const selected = computed(() => shots.value.find(shot => shot.node.id === selectedId.value) || null);
const hasDialogue = computed(() => shots.value.some(shot => !!shot.node.dialogue?.trim()));
const readyCount = computed(() => shots.value.filter(shot => hasMedia(shot)).length);
const allReady = computed(() => shots.value.length >= 2 && readyCount.value === shots.value.length);

watch(shots, list => {
  if (!list.length) {
    localSelectedId.value = '';
    return;
  }
  if (!list.some(shot => shot.node.id === localSelectedId.value)) localSelectedId.value = list[0].node.id;
}, { immediate: true });

const statusText = computed(() => {
  if (props.progress) return props.progress;
  if (!shots.value.length) return t('添加分镜后，可在时间轴上剪辑。');
  if (shots.value.length < 2) return t('成片至少需要 2 段分镜，齐了会自动合并。');
  if (!allReady.value) {
    return t('已有视频 {ready}/{total}。全齐后会自动合并成片。', {
      ready: readyCount.value,
      total: shots.value.length,
    });
  }
  if (props.film?.status === 'running') return t('正在合并成片…');
  if (props.film?.mediaUrl || props.film?.mediaBlob) return t('成片已按当前顺序、裁切和字幕更新。');
  if (props.film?.error) return props.film.error;
  return t('分镜已齐，正在准备合并…');
});

function hasMedia(shot: FilmAssemblyShot) {
  return !!(shot.node.mediaUrl || shot.node.mediaBlob);
}
function formatSeconds(value: number) {
  return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '');
}
function clipTitle(shot: FilmAssemblyShot) {
  const name = shot.node.title || t('分镜 {index}', { index: shot.index });
  return name + ' · ' + formatSeconds(shot.duration) + 's';
}
function select(id: string) {
  localSelectedId.value = id;
  emit('select', id);
}
function move(direction: -1 | 1) {
  if (!selected.value) return;
  emit('reorder', selected.value.node.id, direction);
}
function trimInValue(shot: FilmAssemblyShot) {
  return shot.node.params.trimIn ?? 0;
}
function trimOutValue(shot: FilmAssemblyShot) {
  return shot.node.params.trimOut ?? (shot.node.params.trimIn ?? 0) + (shot.node.params.duration ?? 4);
}
function onTrim(key: 'trimIn' | 'trimOut', event: Event) {
  if (!selected.value) return;
  const input = event.target as HTMLInputElement;
  const value = Math.round(Number(input.value) * 10) / 10;
  const currentIn = trimInValue(selected.value);
  const currentOut = trimOutValue(selected.value);
  const nextIn = key === 'trimIn' ? value : currentIn;
  const nextOut = key === 'trimOut' ? value : currentOut;
  if (!Number.isFinite(value) || nextIn < 0 || nextIn >= 30 || nextOut > 30 || nextOut - nextIn < 0.3) {
    input.value = String(key === 'trimIn' ? currentIn : currentOut);
    return;
  }
  emit('trim', selected.value.node.id, nextIn, nextOut);
}
function onDialogue(event: Event) {
  if (!selected.value) return;
  emit('dialogue', selected.value.node.id, (event.target as HTMLTextAreaElement).value);
}
</script>
