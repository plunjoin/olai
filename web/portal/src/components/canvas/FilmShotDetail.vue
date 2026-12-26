<template>
  <section class="studio-card studio-detail" :aria-label="t('分镜详情')">
    <header class="studio-card-head">
      <h2>{{ t('分镜详情') }}</h2>
      <span v-if="shot" class="studio-card-sub">{{ shotNumber ? t('分镜 {index}', { index: shotNumber }) : '' }}</span>
    </header>

    <p v-if="!shot" class="studio-empty">{{ t('左边选一个分镜，这里可以改提示词、景别、对白和关键帧。') }}</p>

    <template v-else>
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
            <ImageIcon :size="13" />{{ t('用上一镜末帧作参考') }}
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
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Copy, Download, Image as ImageIcon, LoaderCircle, Paperclip, Sparkles, Upload, X } from 'lucide-vue-next';
import Select from '../ui/Select.vue';
import { t } from '../../lib/i18n';
import {
  FILM_LIMITS, FILM_VIDEO_RATIOS, FILM_VIDEO_RESOLUTIONS, shotAttachments,
  type FilmNode, type FilmShotAttachment, type FilmVideoMode,
} from '../../lib/filmCanvas';
import { WORKSHOP_ELEMENT_LABELS, type WorkshopElement } from '../../lib/filmWorkshop';

const props = withDefaults(defineProps<{
  shot: FilmNode | null;
  elements?: WorkshopElement[];
  busy?: boolean;
  keyframeRunning?: boolean;
  videoMode?: FilmVideoMode;
  shotNumber?: number;
}>(), {
  elements: () => [],
  busy: false,
  keyframeRunning: false,
  videoMode: 'chat',
  shotNumber: 0,
});

const emit = defineEmits<{
  run: [nodeId: string];
  upload: [nodeId: string];
  duplicate: [nodeId: string];
  download: [nodeId: string];
  generateKeyframe: [nodeId: string];
  uploadKeyframe: [nodeId: string];
  attachRef: [nodeId: string, kind: 'image' | 'video'];
  removeAttachment: [nodeId: string, attachmentId: string];
}>();

const labels = WORKSHOP_ELEMENT_LABELS;
const resolutionOptions = FILM_VIDEO_RESOLUTIONS.map(value => ({ value, label: value }));
const durationLimits = computed(() => props.videoMode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds);
const running = computed(() => props.shot?.status === 'running');
const attachments = computed(() => (props.shot ? shotAttachments(props.shot) : []));
const attachmentsFull = computed(() => attachments.value.length >= FILM_LIMITS.shotAttachments);
const hasMedia = computed(() => !!(props.shot?.mediaUrl || props.shot?.mediaBlob));

function inputValue(event: Event) {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}
function patch(partial: Partial<FilmNode>) {
  if (!props.shot) return;
  Object.assign(props.shot, partial);
}
function setParam(key: 'ratio' | 'resolution', value: string) {
  if (!props.shot) return;
  props.shot.params = { ...props.shot.params, [key]: value };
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
