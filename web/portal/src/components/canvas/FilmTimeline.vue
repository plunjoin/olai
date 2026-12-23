<template>
  <section class="film-timeline" :aria-label="t('剪辑时间轴')">
    <header class="film-timeline-head">
      <div class="film-timeline-title">
        <Clapperboard :size="15" aria-hidden="true" />
        <strong>{{ t('剪辑时间轴') }}</strong>
        <span>{{ t('{current}s / 目标 {target}s', { current: formatSeconds(totalSeconds), target: targetSeconds }) }}</span>
      </div>
      <div class="film-timeline-tools">
        <label class="film-timeline-subtitles">
          <input type="checkbox" :checked="includeSubtitles" :disabled="busy" @change="emit('toggleSubtitles', ($event.target as HTMLInputElement).checked)" />
          <span>{{ t('烧入对白字幕') }}</span>
        </label>
        <button type="button" :disabled="busy || !hasDialogue" @click="emit('exportSrt')">{{ t('导出 SRT 字幕') }}</button>
      </div>
    </header>

    <div class="film-timeline-body">
      <div class="film-timeline-transport">
        <button type="button" class="film-timeline-play" :disabled="!canPreview" :aria-label="playing ? t('暂停') : t('播放')" @click="togglePlay">
          <Pause v-if="playing" :size="16" />
          <Play v-else :size="16" />
        </button>
        <video
          v-if="previewUrl"
          ref="previewEl"
          class="film-timeline-preview"
          :src="previewUrl"
          playsinline
          preload="metadata"
          @timeupdate="onTimeUpdate"
          @ended="onEnded"
          @loadedmetadata="onMeta"
        />
        <p v-else class="film-timeline-preview-empty">{{ previewHint }}</p>
      </div>

      <div class="film-timeline-editor">
        <div class="film-timeline-track-wrap" ref="trackWrap" @click="seekFromTrack">
          <div class="film-timeline-track" role="list">
            <button
              v-for="shot in shots"
              :key="shot.node.id"
              type="button"
              role="listitem"
              class="film-timeline-clip"
              :class="{
                'is-selected': selectedId === shot.node.id,
                'is-ready': !!(shot.node.mediaUrl || shot.node.mediaBlob),
                'is-missing': !(shot.node.mediaUrl || shot.node.mediaBlob),
              }"
              :style="{ flexGrow: Math.max(0.8, shot.duration) }"
              :title="clipTitle(shot)"
              @click.stop="select(shot.node.id)"
            >
              <span class="film-timeline-clip-index">{{ String(shot.index).padStart(2, '0') }}</span>
              <span class="film-timeline-clip-dur">{{ formatSeconds(shot.duration) }}s</span>
              <span v-if="shot.node.dialogue?.trim()" class="film-timeline-clip-sub">{{ t('有字幕') }}</span>
            </button>
            <p v-if="!shots.length" class="film-timeline-empty">{{ t('还没有连入分镜。把视频节点连到成片，或点添加分镜。') }}</p>
          </div>
          <div
            v-if="shots.length && totalSeconds > 0"
            class="film-timeline-playhead"
            :style="{ left: playheadPercent + '%' }"
            aria-hidden="true"
          />
        </div>

        <div v-if="selected" class="film-timeline-inspector">
          <div class="film-timeline-inspector-head">
            <strong>{{ t('分镜 {index}', { index: selected.index }) }}</strong>
            <span>{{ selectedMark }}</span>
            <div class="film-timeline-shot-tools">
              <button type="button" :disabled="busy || selected.index === 1" :aria-label="t('前移')" @click="emit('reorder', selected.node.id, -1)"><ChevronLeft :size="15" /></button>
              <button type="button" :disabled="busy || selected.index === shots.length" :aria-label="t('后移')" @click="emit('reorder', selected.node.id, 1)"><ChevronRight :size="15" /></button>
              <button type="button" :disabled="busy" :aria-label="t('从成片去掉这段')" @click="emit('remove', selected.node.id)"><Trash2 :size="15" /></button>
            </div>
          </div>
          <div class="film-timeline-trim">
            <label>
              <span>{{ t('入点') }}</span>
              <input type="number" min="0" max="29.7" step="0.1" :disabled="busy || !hasMedia(selected)" :value="trimInValue(selected)" @change="onTrim('trimIn', $event)" />
            </label>
            <label>
              <span>{{ t('出点') }}</span>
              <input type="number" min="0.3" max="30" step="0.1" :disabled="busy || !hasMedia(selected)" :value="trimOutValue(selected)" @change="onTrim('trimOut', $event)" />
            </label>
          </div>
          <label class="film-timeline-dialogue">
            <span>{{ t('对白 / 旁白') }}</span>
            <textarea rows="2" maxlength="2000" :disabled="busy" :value="selected.node.dialogue || ''" :placeholder="t('这段的对白会进字幕轨；勾选烧入后会写进成片。')" @input="onDialogue" />
          </label>
        </div>
        <p v-else class="film-timeline-hint">{{ t('点选时间轴上的一段，可调顺序、入出点和字幕。') }}</p>

        <p class="film-timeline-status" role="status">{{ statusText }}</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Clapperboard, Pause, Play, Trash2 } from 'lucide-vue-next';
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
}>(), {
  busy: false,
  includeSubtitles: true,
  progress: '',
  targetSeconds: 16,
});

const emit = defineEmits<{
  reorder: [shotId: string, direction: -1 | 1];
  remove: [shotId: string];
  trim: [shotId: string, trimIn: number, trimOut: number];
  dialogue: [shotId: string, dialogue: string];
  toggleSubtitles: [enabled: boolean];
  exportSrt: [];
}>();

const selectedId = ref('');
const playing = ref(false);
const currentTime = ref(0);
const mediaDuration = ref(0);
const previewEl = ref<HTMLVideoElement | null>(null);
const previewObjectUrl = ref('');
const trackWrap = ref<HTMLElement | null>(null);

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
const selected = computed(() => shots.value.find(shot => shot.node.id === selectedId.value) || null);
const hasDialogue = computed(() => shots.value.some(shot => !!shot.node.dialogue?.trim()));
const readyCount = computed(() => shots.value.filter(shot => shot.node.mediaUrl || shot.node.mediaBlob).length);
const allReady = computed(() => shots.value.length >= 2 && readyCount.value === shots.value.length);

watch(shots, list => {
  if (!list.length) {
    selectedId.value = '';
    return;
  }
  if (!list.some(shot => shot.node.id === selectedId.value)) selectedId.value = list[0].node.id;
}, { immediate: true });

const previewUrl = computed(() => previewObjectUrl.value || props.film?.mediaUrl || '');

watch(() => props.film?.mediaBlob, blob => {
  if (previewObjectUrl.value) URL.revokeObjectURL(previewObjectUrl.value);
  previewObjectUrl.value = blob instanceof Blob ? URL.createObjectURL(blob) : '';
  currentTime.value = 0;
  playing.value = false;
}, { immediate: true });

onBeforeUnmount(() => {
  if (previewObjectUrl.value) URL.revokeObjectURL(previewObjectUrl.value);
});

const canPreview = computed(() => !!previewUrl.value);
const playheadPercent = computed(() => {
  const total = mediaDuration.value || totalSeconds.value;
  if (!total) return 0;
  return Math.min(100, Math.max(0, (currentTime.value / total) * 100));
});

const previewHint = computed(() => {
  if (!shots.value.length) return t('分镜连上成片后，会在这里预览。');
  if (!allReady.value) return t('分镜视频齐了就会自动合并成片，并在这里预览。');
  if (props.film?.status === 'running' || props.progress) return t('正在合并成片…');
  return t('成片还没出来，稍等自动合并。');
});

const statusText = computed(() => {
  if (props.progress) return props.progress;
  if (!shots.value.length) return t('添加分镜后，可在时间轴上剪辑。');
  if (shots.value.length < 2) return t('成片至少需要 2 段分镜，齐了会自动合并。');
  if (!allReady.value) {
    return t('已有视频 {ready}/{total}。全齐后会在尾部自动合并。', {
      ready: readyCount.value,
      total: shots.value.length,
    });
  }
  if (props.film?.status === 'running') return t('正在合并成片…');
  if (props.film?.mediaUrl || props.film?.mediaBlob) return t('成片已按当前顺序、裁切和字幕更新。');
  if (props.film?.error) return props.film.error;
  return t('分镜已齐，正在准备合并…');
});

const selectedMark = computed(() => {
  if (!selected.value) return '';
  const seconds = t('{seconds} 秒', { seconds: formatSeconds(selected.value.duration) });
  if (hasMedia(selected.value)) return seconds + ' · ' + t('已有视频');
  return seconds + ' · ' + t('还没有视频');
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
  selectedId.value = id;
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
function togglePlay() {
  const el = previewEl.value;
  if (!el || !previewUrl.value) return;
  if (el.paused) {
    void el.play().then(() => { playing.value = true; }).catch(() => { playing.value = false; });
  } else {
    el.pause();
    playing.value = false;
  }
}
function onTimeUpdate() {
  const el = previewEl.value;
  if (!el) return;
  currentTime.value = el.currentTime;
}
function onEnded() {
  playing.value = false;
}
function onMeta() {
  const el = previewEl.value;
  if (!el) return;
  mediaDuration.value = Number.isFinite(el.duration) ? el.duration : 0;
}
function seekFromTrack(event: MouseEvent) {
  const el = previewEl.value;
  const wrap = trackWrap.value;
  if (!el || !wrap || !previewUrl.value) return;
  const rect = wrap.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  const total = mediaDuration.value || totalSeconds.value;
  el.currentTime = ratio * total;
  currentTime.value = el.currentTime;
}
</script>
