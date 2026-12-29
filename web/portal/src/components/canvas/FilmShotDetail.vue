<template>
  <section class="studio-card studio-detail" :aria-label="filmSelected ? t('成片设置') : t('分镜详情')">
    <header class="studio-card-head">
      <h2>{{ filmSelected ? t('成片设置') : t('分镜详情') }}</h2>
      <div v-if="shot" class="studio-detail-head-actions">
        <span class="studio-card-sub">{{ shotNumber ? t('分镜 {index}', { index: shotNumber }) : '' }}</span>
        <button type="button" class="studio-icon-btn" :aria-label="t('重命名')" :title="t('重命名')" :disabled="busy" @click="emit('rename', shot.id)">
          <Pencil :size="14" aria-hidden="true" />
        </button>
      </div>
      <span v-else-if="filmSelected && film" class="studio-card-sub">{{ film.title || t('成片') }}</span>
    </header>

    <template v-if="filmSelected && film">
      <label class="studio-field">
        <span>{{ t('这条片子讲什么') }}</span>
        <textarea
          :value="film.content"
          rows="3"
          maxlength="8000"
          :placeholder="t('一句话讲完整条片子。拆分镜只填提示词，不会开始生成。')"
          @input="patchFilm({ content: inputValue($event) })"
        />
      </label>

      <div class="studio-field-row">
        <label class="studio-field">
          <span>{{ t('目标时长') }}</span>
          <input
            type="number"
            min="6"
            :max="FILM_LIMITS.targetSeconds.max"
            step="1"
            :value="film.params.targetSeconds ?? 16"
            :aria-label="t('目标时长（秒）')"
            :disabled="busy"
            @change="setTargetSeconds"
          />
        </label>
        <label class="studio-field">
          <span>{{ t('生成模型') }}</span>
          <Select
            :model-value="film.params.modelId || ''"
            :aria-label="t('选择生成模型')"
            :options="modelOptions"
            :disabled="busy"
            @update:model-value="setModel"
          />
        </label>
      </div>

      <div class="studio-field">
        <span>{{ t('成片比例') }}</span>
        <div class="studio-inline-actions">
          <button
            v-for="ratio in FILM_VIDEO_RATIOS"
            :key="ratio"
            type="button"
            :aria-pressed="(film.params.ratio || '9:16') === ratio"
            :disabled="busy"
            @click="setFilmParam('ratio', ratio)"
          >{{ ratio }}</button>
        </div>
      </div>

      <div class="studio-inline-actions studio-film-board-actions">
        <button type="button" class="is-primary" :disabled="busy || !canBoard" @click="emit('board', film.id)">
          <Clapperboard :size="14" />{{ t('拆成这些分镜') }}
        </button>
        <button type="button" :disabled="busy || !hasScript" @click="emit('shotList')">
          <Sparkles :size="14" />{{ t('按脚本生成分镜清单') }}
        </button>
      </div>
      <p class="studio-hint">{{ t('按顺序拼成一段。顺序和裁切也在下方时间轴调整。') }}</p>
      <p v-if="film.error" class="studio-error" role="status">{{ film.error }}</p>
      <p v-if="film.status === 'running'" class="studio-hint" role="status">{{ t('正在合并成片…') }}</p>

      <footer class="studio-detail-actions">
        <button type="button" class="is-primary" :disabled="busy || !filmHasMedia" @click="emit('download', film.id)">
          <Download :size="14" />{{ t('下载成片') }}
        </button>
      </footer>
    </template>

    <p v-else-if="!shot" class="studio-empty">{{ t('左边选一个分镜，这里可以改提示词、景别、对白和关键帧。') }}</p>

    <template v-else>
      <label class="studio-field">
        <span>{{ t('名称') }}</span>
        <input
          :value="shot.title"
          maxlength="120"
          :placeholder="t('分镜 {index}', { index: shotNumber || 1 })"
          :disabled="busy"
          @input="patch({ title: inputValue($event) })"
        />
      </label>

      <label class="studio-field">
        <span>{{ t('提示词') }}</span>
        <textarea
          :value="shot.prompt"
          rows="4"
          maxlength="8000"
          :placeholder="t('这一段画面里发生什么')"
          @input="patch({ prompt: inputValue($event) })"
        />
      </label>

      <div class="studio-field-row">
        <label class="studio-field">
          <span>{{ t('景别和机位') }}</span>
          <input
            :value="shot.framing || ''"
            maxlength="200"
            :placeholder="t('中景、特写、俯拍')"
            @input="patch({ framing: inputValue($event) })"
          />
        </label>
        <label class="studio-field">
          <span>{{ t('运镜') }}</span>
          <input
            :value="shot.cameraMovement || ''"
            maxlength="200"
            :placeholder="t('固定、推进、横移')"
            @input="patch({ cameraMovement: inputValue($event) })"
          />
        </label>
      </div>

      <label class="studio-field">
        <span>{{ t('剧作分析') }}</span>
        <textarea
          :value="shot.dramaAnalysis || ''"
          rows="3"
          maxlength="2000"
          :placeholder="t('这一镜在故事里做什么、情绪，以及和前后分镜怎么衔接')"
          @input="patch({ dramaAnalysis: inputValue($event) })"
        />
      </label>

      <div class="studio-field-row">
        <label class="studio-field">
          <span>{{ t('对白·旁白') }}</span>
          <textarea
            :value="shot.dialogue || ''"
            rows="2"
            maxlength="8000"
            :placeholder="t('这个镜头中说的话…')"
            @input="patch({ dialogue: inputValue($event) })"
          />
        </label>
        <label class="studio-field">
          <span>{{ t('音效备注') }}</span>
          <input
            :value="shot.soundNotes || ''"
            maxlength="200"
            :placeholder="t('雨声、脚步声…')"
            @input="patch({ soundNotes: inputValue($event) })"
          />
        </label>
      </div>

      <div class="studio-field">
        <span>{{ t('挂到本镜') }}</span>
        <p v-if="!elements.length" class="studio-hint">{{ t('先在左边角色库里添加角色 / 场景 / 道具。') }}</p>
        <div v-else class="studio-chip-row">
          <button
            v-for="el in elements"
            :key="el.id"
            type="button"
            class="studio-chip"
            :class="{ 'is-on': isLinked(el.id) }"
            :aria-pressed="isLinked(el.id)"
            @click="toggleElement(el.id)"
          >{{ el.name || labels[el.kind] }}</button>
        </div>
      </div>

      <div class="studio-field">
        <span>{{ t('关键帧') }}</span>
        <div class="studio-inline-actions">
          <button type="button" :disabled="busy || keyframeRunning" @click="emit('generateKeyframe', shot.id)">
            <Sparkles :size="13" />{{ shot.keyframeUrl || shot.keyframeBlob ? t('重新生成关键帧') : t('生成关键帧') }}
          </button>
          <button type="button" :disabled="busy" @click="emit('uploadKeyframe', shot.id)">
            <Upload :size="13" />{{ shot.keyframeUrl || shot.keyframeBlob ? t('替换关键帧') : t('上传关键帧') }}
          </button>
          <button v-if="shot.keyframeUrl || shot.keyframeBlob" type="button" :disabled="busy" @click="clearKeyframe">{{ t('清除') }}</button>
        </div>
        <div v-if="keyframePreview" class="studio-keyframe-preview">
          <img :src="keyframePreview" alt="" />
        </div>
        <p v-if="keyframeRunning" class="studio-hint" role="status">{{ t('关键帧生成中…') }}</p>
        <p v-else-if="shot.keyframeStatus === 'failed' && shot.keyframeError" class="studio-error" role="status">{{ shot.keyframeError }}</p>
        <div class="studio-chip-row">
          <button
            type="button"
            class="studio-chip"
            :class="{ 'is-on': shot.usePreviousFrame !== false }"
            :aria-pressed="shot.usePreviousFrame !== false"
            @click="shot.usePreviousFrame = shot.usePreviousFrame === false"
          >
            <ImageIcon :size="13" />{{ t('用上一镜真实末帧作起始画面') }}
          </button>
        </div>
        <div class="studio-inline-actions">
          <button type="button" class="is-dashed" :disabled="busy || attachmentsFull" @click="emit('attachRef', shot.id, 'image')">
            <Paperclip :size="13" />{{ t('挂参考图') }}
          </button>
          <button type="button" class="is-dashed" :disabled="busy || attachmentsFull" @click="emit('attachRef', shot.id, 'video')">
            <Paperclip :size="13" />{{ t('挂参考视频') }}
          </button>
        </div>
        <div v-for="item in attachments" :key="item.id" class="studio-attachment-row">
          <span>{{ item.kind === 'image' ? t('参考图') : t('参考视频') }}</span>
          <input
            :value="item.note"
            maxlength="1000"
            :placeholder="t('可选备注')"
            @input="patchAttachment(item.id, { note: inputValue($event) })"
          />
          <button type="button" :aria-label="t('移除参考')" @click="emit('removeAttachment', shot.id, item.id)"><X :size="12" /></button>
        </div>
      </div>

      <div class="studio-field-row">
        <label class="studio-field">
          <span>{{ t('时长（秒）') }}</span>
          <input
            type="number"
            :min="durationLimits.min"
            :max="durationLimits.max"
            step="1"
            :value="shot.params.duration ?? 4"
            :aria-label="t('时长（秒）')"
            @change="setDuration"
          />
        </label>
        <label class="studio-field">
          <span>{{ t('清晰度') }}</span>
          <Select
            :model-value="shot.params.resolution || '720p'"
            :aria-label="t('清晰度')"
            :options="resolutionOptions"
            @update:model-value="setParam('resolution', $event)"
          />
        </label>
      </div>

      <div class="studio-field-row">
        <div class="studio-field">
          <span>{{ t('比例') }}</span>
          <div class="studio-inline-actions">
            <button
              v-for="ratio in FILM_VIDEO_RATIOS"
              :key="ratio"
              type="button"
              :aria-pressed="(shot.params.ratio || '9:16') === ratio"
              @click="setParam('ratio', ratio)"
            >{{ ratio }}</button>
          </div>
        </div>
        <div class="studio-field">
          <span>{{ t('入点·出点') }}</span>
          <div class="studio-inline-actions">
            <input
              type="number"
              min="0"
              max="29.7"
              step="0.1"
              :value="shot.params.trimIn ?? 0"
              :aria-label="t('入点')"
              @change="setTrim('trimIn', $event)"
            />
            <input
              type="number"
              min="0.3"
              max="30"
              step="0.1"
              :value="shot.params.trimOut ?? (shot.params.trimIn ?? 0) + (shot.params.duration ?? 4)"
              :aria-label="t('出点')"
              @change="setTrim('trimOut', $event)"
            />
          </div>
        </div>
      </div>

      <p v-if="shot.error" class="studio-error" role="status">{{ shot.error }}</p>

      <footer class="studio-detail-actions">
        <button type="button" class="is-primary" :disabled="busy || running" @click="emit('run', shot.id)">
          <LoaderCircle v-if="running" :size="14" class="spin" />
          <Sparkles v-else :size="14" />
          {{ running ? t('生成中…') : t('生成这一段') }}
        </button>
        <button type="button" :disabled="busy" @click="emit('upload', shot.id)"><Upload :size="14" />{{ t('上传视频') }}</button>
        <button type="button" :disabled="busy" @click="emit('duplicate', shot.id)"><Copy :size="14" />{{ t('复制分镜') }}</button>
        <button type="button" :disabled="busy || !hasMedia" @click="emit('download', shot.id)"><Download :size="14" />{{ t('下载') }}</button>
        <button type="button" class="is-danger" :disabled="busy" @click="emit('remove', shot.id)"><Trash2 :size="14" />{{ t('删除分镜') }}</button>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Clapperboard, Copy, Download, Image as ImageIcon, LoaderCircle, Paperclip, Pencil, Sparkles, Trash2, Upload, X } from 'lucide-vue-next';
import Select from '../ui/Select.vue';
import { t } from '../../lib/i18n';
import {
  FILM_LIMITS, FILM_VIDEO_RATIOS, FILM_VIDEO_RESOLUTIONS, shotAttachments,
  type FilmNode, type FilmShotAttachment, type FilmVideoMode,
} from '../../lib/filmCanvas';
import { WORKSHOP_ELEMENT_LABELS, type WorkshopElement } from '../../lib/filmWorkshop';

type CatalogModel = { id: string; name: string };

const props = withDefaults(defineProps<{
  shot: FilmNode | null;
  film?: FilmNode | null;
  filmSelected?: boolean;
  elements?: WorkshopElement[];
  busy?: boolean;
  keyframeRunning?: boolean;
  videoMode?: FilmVideoMode;
  shotNumber?: number;
  videoModels?: CatalogModel[];
  canBoard?: boolean;
  hasScript?: boolean;
}>(), {
  film: null,
  filmSelected: false,
  elements: () => [],
  busy: false,
  keyframeRunning: false,
  videoMode: 'chat',
  shotNumber: 0,
  videoModels: () => [],
  canBoard: false,
  hasScript: false,
});

const emit = defineEmits<{
  run: [nodeId: string];
  upload: [nodeId: string];
  duplicate: [nodeId: string];
  download: [nodeId: string];
  remove: [nodeId: string];
  rename: [nodeId: string];
  board: [nodeId: string];
  shotList: [];
  generateKeyframe: [nodeId: string];
  uploadKeyframe: [nodeId: string];
  attachRef: [nodeId: string, kind: 'image' | 'video'];
  removeAttachment: [nodeId: string, attachmentId: string];
}>();

const labels = WORKSHOP_ELEMENT_LABELS;
const resolutionOptions = FILM_VIDEO_RESOLUTIONS.map(value => ({ value, label: value }));
const modelOptions = computed(() => [
  { value: '', label: t('默认模型') },
  ...props.videoModels.map(model => ({ value: model.id, label: model.name })),
]);
const durationLimits = computed(() => props.videoMode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds);
const running = computed(() => props.shot?.status === 'running');
const attachments = computed(() => (props.shot ? shotAttachments(props.shot) : []));
const attachmentsFull = computed(() => attachments.value.length >= FILM_LIMITS.shotAttachments);
const hasMedia = computed(() => !!(props.shot?.mediaUrl || props.shot?.mediaBlob));
const filmHasMedia = computed(() => !!(props.film?.mediaUrl || props.film?.mediaBlob));

function inputValue(event: Event) {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}
function patch(partial: Partial<FilmNode>) {
  if (!props.shot) return;
  Object.assign(props.shot, partial);
}
function patchFilm(partial: Partial<FilmNode>) {
  if (!props.film) return;
  Object.assign(props.film, partial);
}
function setParam(key: 'ratio' | 'resolution', value: string) {
  if (!props.shot) return;
  props.shot.params = { ...props.shot.params, [key]: value };
}
function setFilmParam(key: 'ratio', value: string) {
  if (!props.film) return;
  props.film.params = { ...props.film.params, [key]: value };
}
function setModel(value: string) {
  if (!props.film) return;
  const next = { ...props.film.params };
  if (props.videoModels.some(model => model.id === value)) next.modelId = value;
  else delete next.modelId;
  props.film.params = next;
}
function setTargetSeconds(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = Number(input.value);
  if (!props.film) return;
  if (!Number.isInteger(value) || value < FILM_LIMITS.targetSeconds.min || value > FILM_LIMITS.targetSeconds.max) {
    input.value = String(props.film.params.targetSeconds ?? 16);
    return;
  }
  props.film.params = { ...props.film.params, targetSeconds: value };
}
function setDuration(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = Number(input.value);
  if (!props.shot) return;
  if (!Number.isInteger(value) || value < durationLimits.value.min || value > durationLimits.value.max) {
    input.value = String(props.shot.params.duration ?? 4);
    return;
  }
  props.shot.params = { ...props.shot.params, duration: value };
}
function setTrim(key: 'trimIn' | 'trimOut', event: Event) {
  const input = event.target as HTMLInputElement;
  const value = Math.round(Number(input.value) * 10) / 10;
  if (!props.shot) return;
  const currentIn = props.shot.params.trimIn ?? 0;
  const currentOut = props.shot.params.trimOut ?? currentIn + (props.shot.params.duration ?? 4);
  const nextIn = key === 'trimIn' ? value : currentIn;
  const nextOut = key === 'trimOut' ? value : currentOut;
  if (!Number.isFinite(value) || nextIn < 0 || nextIn >= 30 || nextOut > 30 || nextOut - nextIn < 0.3) {
    input.value = String(key === 'trimIn' ? currentIn : currentOut);
    return;
  }
  props.shot.params = { ...props.shot.params, trimIn: nextIn, trimOut: nextOut };
}
function isLinked(id: string) {
  return !!props.shot?.elementIds?.includes(id);
}
function toggleElement(id: string) {
  if (!props.shot) return;
  const current = new Set(props.shot.elementIds || []);
  if (current.has(id)) current.delete(id); else current.add(id);
  props.shot.elementIds = [...current];
}
function patchAttachment(id: string, partial: Partial<FilmShotAttachment>) {
  if (!props.shot) return;
  props.shot.attachments = attachments.value.map(item => item.id === id ? { ...item, ...partial } : item);
}
function clearKeyframe() {
  if (!props.shot) return;
  props.shot.keyframeUrl = undefined;
  props.shot.keyframeBlob = undefined;
  props.shot.keyframeStatus = undefined;
  props.shot.keyframeError = undefined;
}

const keyframeObjectUrl = ref('');
watch(() => props.shot?.keyframeBlob, blob => {
  if (keyframeObjectUrl.value) URL.revokeObjectURL(keyframeObjectUrl.value);
  keyframeObjectUrl.value = blob instanceof Blob ? URL.createObjectURL(blob) : '';
}, { immediate: true });
const keyframePreview = computed(() => keyframeObjectUrl.value || props.shot?.keyframeUrl || '');

onBeforeUnmount(() => {
  if (keyframeObjectUrl.value) URL.revokeObjectURL(keyframeObjectUrl.value);
});
</script>
