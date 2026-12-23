<template>
  <article class="canvas-card video-canvas-card" :class="[`is-${data.kind}`, { 'is-running': running }]">
    <Handle type="target" :position="Position.Left" />

    <h2>
      <component :is="kindIcon" :size="17" />
      <span :title="title">{{ title }}</span>
      <button type="button" class="video-node-icon nodrag nopan" :aria-label="t('重命名')" :title="t('重命名')" @click="renameNode">
        <Pencil :size="14" />
      </button>
      <GripHorizontal :size="17" />
    </h2>

    <div v-if="incoming.length && data.kind !== 'film'" class="video-node-refs nodrag nopan">
      <span v-for="refItem in incoming" :key="refItem.node.id" class="video-ref-chip">
        <code>{{ refItem.token }}</code>
        <span>{{ refItem.node.title }}</span>
        <button type="button" :aria-label="t('移除参考：{title}', { title: refItem.node.title })" @click="emit('disconnect', refItem.node.id)">
          <X :size="12" />
        </button>
      </span>
    </div>

    <template v-if="data.kind === 'image'">
      <div v-if="displayUrl" class="video-node-media nodrag nopan">
        <button type="button" class="canvas-thumbnail" :aria-label="t('预览原图：{title}', { title })" @click.stop="previewOpen = true">
          <img :src="displayUrl" :alt="title" draggable="false" />
        </button>
        <div class="canvas-row">
          <button type="button" :disabled="busy" @click="emit('upload', id)">{{ t('替换') }}</button>
          <button type="button" :disabled="busy" :title="t('从我的库选择图片')" :aria-label="t('从我的库选择图片')" @click="emit('library', id)">
            <Library :size="15" />
          </button>
          <button type="button" :title="t('下载')" :aria-label="t('下载')" @click="emit('download', id)">
            <Download :size="15" />
          </button>
        </div>
      </div>
      <div v-else class="canvas-placeholder is-compact nodrag nopan">
        <button type="button" :disabled="busy" @click="emit('upload', id)"><Upload :size="14" />{{ t('上传图片') }}</button>
        <button type="button" :disabled="busy" @click="emit('library', id)"><Library :size="14" />{{ t('从我的库选择图片') }}</button>
      </div>
    </template>

    <template v-else-if="data.kind === 'video'">
      <div v-if="displayUrl" class="video-node-media nodrag nopan">
        <video :src="displayUrl" controls playsinline class="video-node-player" />
        <div class="canvas-row">
          <button type="button" :disabled="busy" @click="emit('upload', id)">{{ t('替换视频') }}</button>
          <button type="button" :title="t('下载')" :aria-label="t('下载')" @click="emit('download', id)">
            <Download :size="15" />
          </button>
        </div>
      </div>
    </template>

    <template v-else-if="data.kind === 'film'">
      <div v-if="displayUrl" class="video-node-media nodrag nopan">
        <video :src="displayUrl" controls playsinline class="video-node-player" />
        <div class="canvas-row">
          <button type="button" :title="t('下载')" :aria-label="t('下载')" @click="emit('download', id)">
            <Download :size="15" />{{ t('下载成片') }}
          </button>
        </div>
      </div>
      <label class="video-node-field nodrag nopan nowheel">
        <span>{{ t('这条片子讲什么') }}</span>
        <textarea
          v-model="data.content"
          rows="2"
          maxlength="8000"
          :placeholder="t('一句话讲完整条片子。拆分镜只填提示词，不会开始生成。')"
          @focus="emit('editing', true)"
          @blur="emit('editing', false)"
        />
      </label>
      <div class="canvas-parameter nodrag nopan">
        <span>{{ t('目标时长') }}</span>
        <input
          class="video-duration-input"
          type="number"
          min="6"
          max="180"
          step="1"
          :value="data.params.targetSeconds ?? 16"
          :aria-label="t('目标时长（秒）')"
          @change="setTargetSeconds"
        />
      </div>
      <div v-if="videoModels.length" class="canvas-parameter nodrag nopan">
        <span>{{ t('生成模型') }}</span>
        <Select
          :model-value="data.params.modelId || ''"
          :aria-label="t('选择生成模型')"
          :options="[{ value: '', label: t('默认模型') }, ...videoModels.map(model => ({ value: model.id, label: model.name }))]"
          @update:model-value="setModel"
        />
      </div>
      <p v-if="selectedModel" class="video-film-note">{{ modelPriceLabel(selectedModel) }}</p>
      <div class="canvas-row video-film-board-actions nodrag nopan">
        <button type="button" :disabled="busy || !canBoard" @click="emit('board', id)">{{ t('拆成这些分镜') }}</button>
        <button type="button" :disabled="busy || !hasScript" @click="emit('shotList', id)">{{ t('按脚本生成分镜清单') }}</button>
      </div>
      <p class="video-film-note">{{ t('按顺序拼成一段。用箭头调整先后。') }}</p>
      <ol v-if="shots.length" class="video-film-shots nodrag nopan">
        <li v-for="shot in shots" :key="shot.node.id">
          <strong>{{ t('分镜 {index}', { index: shot.index }) }}</strong>
          <span v-if="shotSummary(shot)">{{ shotSummary(shot) }}</span>
          <em>{{ shotMark(shot) }}</em>
          <span class="video-shot-actions">
            <button type="button" :disabled="busy || shot.index === 1" :aria-label="t('上移')" @click="emit('reorder', shot.node.id, -1)"><ChevronUp :size="14" /></button>
            <button type="button" :disabled="busy || shot.index === shots.length" :aria-label="t('下移')" @click="emit('reorder', shot.node.id, 1)"><ChevronDown :size="14" /></button>
            <button type="button" :aria-label="t('移除参考：{title}', { title: shot.node.title })" @click="emit('disconnect', shot.node.id)"><X :size="12" /></button>
          </span>
        </li>
      </ol>
      <p v-else class="video-film-note">{{ t('还没有连入分镜。把视频节点连到这里。') }}</p>
      <p v-if="shots.length" class="video-film-note">{{ t('共 {seconds} 秒', { seconds: totalSeconds }) }}</p>
      <div class="canvas-row nodrag nopan">
        <button type="button" :disabled="busy" @click="emit('addShot', id)"><Plus :size="14" />{{ t('添加分镜') }}</button>
      </div>
    </template>

    <label v-if="data.kind === 'text'" class="video-node-field nodrag nopan nowheel">
      <span>{{ t('正文') }}</span>
      <textarea
        v-model="data.content"
        rows="4"
        maxlength="8000"
        :placeholder="t('连入下游节点时，正文会拼进下游提示词…')"
        @focus="emit('editing', true)"
        @blur="emit('editing', false)"
      />
    </label>

    <label v-if="data.kind !== 'film'" class="video-node-field nodrag nopan nowheel">
      <span>{{ t('提示词') }}</span>
      <textarea
        v-model="data.prompt"
        rows="3"
        maxlength="8000"
        :placeholder="promptPlaceholder"
        @focus="emit('editing', true)"
        @blur="emit('editing', false)"
      />
    </label>

    <template v-if="data.kind === 'video'">
      <label class="video-node-field nodrag nopan nowheel">
        <span>{{ t('景别和机位') }}</span>
        <input
          v-model="data.framing"
          maxlength="200"
          :placeholder="t('例如：中景、特写、俯拍')"
          @focus="emit('editing', true)"
          @blur="emit('editing', false)"
        />
      </label>
      <label class="video-node-field nodrag nopan nowheel">
        <span>{{ t('运镜') }}</span>
        <input
          v-model="data.cameraMovement"
          maxlength="200"
          :placeholder="t('例如：固定、推进、横移、跟随')"
          @focus="emit('editing', true)"
          @blur="emit('editing', false)"
        />
      </label>
      <label class="video-node-field nodrag nopan nowheel">
        <span>{{ t('剧作分析') }}</span>
        <textarea
          v-model="data.dramaAnalysis"
          rows="3"
          maxlength="2000"
          :placeholder="t('这一镜在故事里做什么、情绪，以及和前后分镜怎么衔接')"
          @focus="emit('editing', true)"
          @blur="emit('editing', false)"
        />
      </label>
      <label class="video-node-field nodrag nopan nowheel">
        <span>{{ t('对白 / 旁白') }}</span>
        <textarea
          v-model="data.dialogue"
          rows="2"
          maxlength="8000"
          :placeholder="t('这个镜头中说的话…')"
          @focus="emit('editing', true)"
          @blur="emit('editing', false)"
        />
      </label>
      <label class="video-node-field nodrag nopan nowheel">
        <span>{{ t('音效备注') }}</span>
        <input
          v-model="data.soundNotes"
          maxlength="200"
          :placeholder="t('雨声、脚步声…')"
          @focus="emit('editing', true)"
          @blur="emit('editing', false)"
        />
      </label>
      <div class="video-node-elements nodrag nopan">
        <div class="video-node-attachments-head">
          <span>{{ t('挂到本镜') }}</span>
        </div>
        <p v-if="!workshopElements.length" class="video-film-note">{{ t('先在左侧创作管理里添加角色 / 元素 / 道具 / 服装 / 剧情。') }}</p>
        <div v-else class="video-element-chips">
          <label v-for="el in workshopElements" :key="el.id" class="video-element-chip">
            <input type="checkbox" :checked="isElementLinked(el.id)" @change="toggleElement(el.id, $event)" />
            <span>{{ el.name || el.kind }}</span>
          </label>
        </div>
      </div>
      <div class="video-node-keyframe nodrag nopan">
        <div class="video-node-attachments-head">
          <span>{{ t('关键帧') }}</span>
          <div class="canvas-row">
            <button type="button" :disabled="busy || keyframeRunning" @click="emit('generateKeyframe', id)">{{ data.keyframeUrl || data.keyframeBlob ? t('重新生成关键帧') : t('生成关键帧') }}</button>
            <button type="button" :disabled="busy" @click="emit('uploadKeyframe', id)">{{ data.keyframeUrl || data.keyframeBlob ? t('替换关键帧') : t('上传关键帧') }}</button>
            <button v-if="data.keyframeUrl || data.keyframeBlob" type="button" @click="clearKeyframe">{{ t('清除') }}</button>
          </div>
        </div>
        <div v-if="keyframePreview" class="video-attachment-thumb">
          <img :src="keyframePreview" alt="" />
        </div>
        <p v-if="keyframeRunning" class="video-film-note" role="status">{{ t('关键帧生成中…') }}</p>
        <p v-else-if="data.keyframeStatus === 'failed' && data.keyframeError" class="canvas-error" role="status">{{ data.keyframeError }}</p>
        <p class="video-film-note">{{ t('关键帧、上一镜末帧与角色参考图会合成一张参考拼图再传给视频；顺序见生成时的说明。') }}</p>
      </div>
      <label class="video-prev-frame nodrag nopan">
        <input type="checkbox" :checked="data.usePreviousFrame !== false" @change="setPreviousFrame($event)" />
        <span>{{ t('用上一镜末帧作参考') }}</span>
      </label>
      <div class="video-node-attachments nodrag nopan">
        <div class="video-node-attachments-head">
          <span>{{ t('本镜参考') }}</span>
          <div class="canvas-row">
            <button type="button" :disabled="busy || attachmentsFull" @click="emit('attachRef', id, 'image')">{{ t('挂参考图') }}</button>
            <button type="button" :disabled="busy || attachmentsFull" @click="emit('attachRef', id, 'video')">{{ t('挂参考视频') }}</button>
          </div>
        </div>
        <p v-if="!attachments.length" class="video-film-note">{{ t('直接挂在这个分镜上，不必另建节点再连线。连线参考仍然可用。') }}</p>
        <div v-for="item in attachments" :key="item.id" class="video-attachment-row">
          <div class="video-attachment-thumb">
            <img v-if="item.kind === 'image' && attachmentUrl(item)" :src="attachmentUrl(item)" alt="" />
            <video v-else-if="item.kind === 'video' && attachmentUrl(item)" :src="attachmentUrl(item)" muted playsinline />
            <span v-else>{{ item.kind === 'image' ? t('图片') : t('视频') }}</span>
          </div>
          <div class="video-attachment-meta">
            <strong>{{ item.kind === 'image' ? t('参考图') : t('参考视频') }}</strong>
            <span v-if="item.analysis" class="video-attachment-analysis">{{ item.analysis }}</span>
            <span v-else-if="item.kind === 'video'" class="video-film-note">{{ t('生成时会抽帧分析画面') }}</span>
            <input
              v-model="item.note"
              maxlength="1000"
              :placeholder="t('可选备注')"
              @focus="emit('editing', true)"
              @blur="emit('editing', false)"
            />
          </div>
          <button type="button" :aria-label="t('移除参考')" @click="emit('removeAttachment', id, item.id)"><X :size="12" /></button>
        </div>
      </div>
      <p v-if="videoRefNotice" class="video-node-notice" role="status">{{ videoRefNotice }}</p>
    </template>

    <template v-if="data.kind === 'image'">
      <div class="canvas-parameter nodrag nopan">
        <span>{{ t('图片比例') }}</span>
        <Select
          :model-value="data.params.ratio || '9:16'"
          :aria-label="t('图片比例')"
          :options="imageRatioOptions"
          @update:model-value="setParam('ratio', $event)"
        />
      </div>
      <div class="canvas-parameter nodrag nopan" role="group" :aria-label="t('清晰度')">
        <span>{{ t('清晰度') }}</span>
        <button
          v-for="size in FILM_IMAGE_SIZES"
          :key="size"
          type="button"
          :aria-pressed="(data.params.imageSize || '1K') === size"
          @click="setParam('imageSize', size)"
        >{{ size }}</button>
      </div>
    </template>

    <template v-else-if="data.kind === 'film'">
      <div class="canvas-parameter nodrag nopan" role="group" :aria-label="t('成片比例')">
        <span>{{ t('成片比例') }}</span>
        <button
          v-for="ratio in FILM_VIDEO_RATIOS"
          :key="ratio"
          type="button"
          :aria-pressed="(data.params.ratio || '9:16') === ratio"
          @click="setFilmRatio(ratio)"
        >{{ ratio }}</button>
      </div>
    </template>

    <template v-else-if="data.kind === 'video'">
      <div v-if="!displayUrl" class="canvas-row nodrag nopan">
        <button type="button" :disabled="busy" @click="emit('upload', id)"><Upload :size="14" />{{ t('上传视频') }}</button>
      </div>
      <div class="canvas-row nodrag nopan">
        <button type="button" :disabled="busy" @click="emit('duplicate', id)">{{ t('复制分镜') }}</button>
      </div>
      <p v-if="fedFilm" class="video-film-note">{{ t('比例跟成片 {ratio}', { ratio: fedFilm.params.ratio === '16:9' ? '16:9' : '9:16' }) }}</p>
      <div v-else class="canvas-parameter nodrag nopan" role="group" :aria-label="t('比例')">
        <span>{{ t('比例') }}</span>
        <button
          v-for="ratio in FILM_VIDEO_RATIOS"
          :key="ratio"
          type="button"
          :aria-pressed="(data.params.ratio || '9:16') === ratio"
          @click="setParam('ratio', ratio)"
        >{{ ratio }}</button>
      </div>
      <div class="canvas-parameter nodrag nopan">
        <span>{{ t('时长（秒）') }}</span>
        <input
          class="video-duration-input"
          type="number"
          :min="durationLimits.min"
          :max="durationLimits.max"
          step="1"
          :value="data.params.duration ?? 4"
          :aria-label="t('时长（秒）')"
          @change="setDuration"
        />
        <Select
          :model-value="data.params.resolution || '720p'"
          :aria-label="t('清晰度')"
          :options="videoResolutionOptions"
          @update:model-value="setParam('resolution', $event)"
        />
      </div>
      <div v-if="displayUrl" class="canvas-parameter nodrag nopan">
        <span>{{ t('入点') }}</span>
        <input
          class="video-duration-input"
          type="number"
          min="0"
          max="29.7"
          step="0.1"
          :value="data.params.trimIn ?? 0"
          :aria-label="t('入点')"
          @change="setTrim('trimIn', $event)"
        />
        <span>{{ t('出点') }}</span>
        <input
          class="video-duration-input"
          type="number"
          min="0.3"
          max="30"
          step="0.1"
          :value="data.params.trimOut ?? (data.params.trimIn ?? 0) + (data.params.duration ?? 4)"
          :aria-label="t('出点')"
          @change="setTrim('trimOut', $event)"
        />
      </div>
    </template>

    <p v-if="blockReason" class="video-film-note" role="status">{{ blockReason }}</p>
    <p v-else-if="ratioMismatch" class="video-film-note" role="status">{{ t('有分镜的比例和成片不一样，拼进去时会留边。') }}</p>
    <p v-if="notice" class="video-node-notice" role="status">{{ notice }}</p>
    <p v-if="data.error && !blockReason" class="canvas-error" role="status">{{ data.error }}</p>

    <div class="canvas-row nodrag nopan" :class="{ 'video-film-actions': data.kind === 'film' }">
      <template v-if="data.kind === 'film'">
        <button v-if="!running && pendingCount && !blockReason" type="button" class="canvas-primary" :disabled="uploading" @click="emit('assemble', id)">
          <Play :size="15" />{{ t('先生成分镜，再合成') }}
        </button>
        <button v-else-if="!running" type="button" class="canvas-primary" :disabled="uploading || !assemblyReady" @click="emit('assemble', id)">
          <Clapperboard :size="15" />{{ t('合成成片') }}
        </button>
        <button v-if="!running && failedCount" type="button" :disabled="uploading" @click="emit('retryFailed', id)">{{ t('重新生成失败的分镜') }} ({{ failedCount }})</button>
        <button v-if="!running" type="button" :disabled="uploading" @click="emit('exportSrt', id)">{{ t('导出 SRT 字幕') }}</button>
      </template>
      <template v-if="data.kind === 'film'">
        <label v-if="!running" class="video-film-subtitles">
          <input type="checkbox" :checked="includeSubtitles !== false" @change="emit('toggleSubtitles', ($event.target as HTMLInputElement).checked)" />
          <span>{{ t('合成时烧入对白字幕') }}</span>
        </label>
        <button v-else type="button" class="video-cancel-btn" @click="emit('cancel', id)">
          <LoaderCircle :size="15" class="spin" />{{ t('取消生成') }}
        </button>
      </template>
      <template v-else-if="data.kind === 'video' && fedFilm">
        <button v-if="!running" type="button" class="video-shot-side" :disabled="uploading || (!displayUrl && !shotReady)" @click="emit('run', id)">
          <Play :size="15" />{{ displayUrl ? t('重做这一段') : t('先看这一段') }}
        </button>
        <button v-else type="button" class="video-cancel-btn" @click="emit('cancel', id)">
          <LoaderCircle :size="15" class="spin" />{{ t('取消生成') }}
        </button>
      </template>
      <template v-else>
        <button v-if="!running" type="button" class="canvas-primary" :disabled="uploading" @click="emit('run', id)">
          <Play :size="15" />{{ runLabel }}
        </button>
        <button v-else type="button" class="video-cancel-btn" @click="emit('cancel', id)">
          <LoaderCircle :size="15" class="spin" />{{ t('取消生成') }}
        </button>
      </template>
    </div>

    <Handle type="source" :position="Position.Right" />
  </article>

  <Teleport v-if="previewOpen && displayUrl && data.kind === 'image'" to="body">
    <dialog
      ref="previewDialog"
      class="canvas-preview workspace-redesign"
      aria-labelledby="video-node-preview-title"
      @keydown.stop
      @keyup.stop
      @click.self="previewDialog?.close()"
      @close="previewOpen = false"
    >
      <header>
        <h2 id="video-node-preview-title">{{ title }}</h2>
        <button type="button" class="preview-close" autofocus :aria-label="t('关闭图片预览')" @click="previewDialog?.close()">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>
      <div class="preview-viewport">
        <img :src="displayUrl" :alt="title" />
      </div>
      <div class="preview-actions">
        <button type="button" class="preview-download" @click="emit('download', id)">
          <Download :size="16" aria-hidden="true" />{{ t('下载原图') }}
        </button>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { ChevronDown, ChevronUp, Clapperboard, Download, GripHorizontal, Image as ImageIcon, Library, LoaderCircle, Pencil, Play, Plus, Type, Upload, Video as VideoIcon, X } from 'lucide-vue-next';
import Select from '../ui/Select.vue';
import {
  FILM_IMAGE_RATIOS, FILM_IMAGE_SIZES, FILM_LIMITS, FILM_VIDEO_RATIOS, FILM_VIDEO_RESOLUTIONS,
  filmFedBy, filmHeldReason, filmShotSpan, filmShotsToGenerate, planFilmAssembly, shotAttachments, shotReadyForGeneration,
  type FilmAssemblyShot, type FilmNode, type FilmRef, type FilmShotAttachment, type FilmVideoMode,
} from '../../lib/filmCanvas';
import { modelPriceLabel } from '../../lib/modelPrices';
import type { WorkshopElement } from '../../lib/filmWorkshop';
import type { PublicModel } from '../../lib/types';
import { promptAction } from '../../composables/dialog';
import { t, tIn } from '../../lib/i18n';

const props = withDefaults(defineProps<{
  id: string;
  data: FilmNode;
  incoming: FilmRef[];
  graphNodes: FilmNode[];
  graphEdges: { id: string; from: string; to: string }[];
  videoMode: FilmVideoMode;
  previewBlob?: Blob;
  uploading?: boolean;
  notice?: string;
  videoModels?: PublicModel[];
  workshopElements?: WorkshopElement[];
  includeSubtitles?: boolean;
  hasScript?: boolean;
  canBoard?: boolean;
  keyframeRunning?: boolean;
}>(), { workshopElements: () => [], includeSubtitles: true, hasScript: false, canBoard: false, keyframeRunning: false });

const emit = defineEmits<{
  editing: [active: boolean];
  disconnect: [fromId: string];
  upload: [nodeId: string];
  library: [nodeId: string];
  attachRef: [nodeId: string, kind: 'image' | 'video'];
  removeAttachment: [nodeId: string, attachmentId: string];
  uploadKeyframe: [nodeId: string];
  generateKeyframe: [nodeId: string];
  shotList: [nodeId: string];
  retryFailed: [nodeId: string];
  toggleSubtitles: [enabled: boolean];
  download: [nodeId: string];
  duplicate: [nodeId: string];
  run: [nodeId: string];
  assemble: [nodeId: string];
  addShot: [nodeId: string];
  board: [nodeId: string];
  reorder: [nodeId: string, direction: -1 | 1];
  cancel: [nodeId: string];
  exportSrt: [nodeId: string];
}>();

const running = computed(() => props.data.status === 'running');
const busy = computed(() => running.value || !!props.uploading);
const kindIcon = computed(() => {
  if (props.data.kind === 'image') return ImageIcon;
  if (props.data.kind === 'video') return VideoIcon;
  if (props.data.kind === 'film') return Clapperboard;
  return Type;
});
const title = computed(() => {
  if (props.data.title) return props.data.title;
  if (props.data.kind === 'image') return tIn('workflow', '图片');
  if (props.data.kind === 'video') return tIn('workflow', '视频');
  if (props.data.kind === 'film') return tIn('workflow', '成片');
  return tIn('workflow', '文本');
});
const shots = computed<FilmAssemblyShot[]>(() => {
  if (props.data.kind !== 'film') return [];
  return props.incoming.filter(ref => ref.node.kind === 'video').map((ref, index) => {
    const hasMedia = !!(ref.node.mediaUrl || ref.node.mediaBlob);
    const span = filmShotSpan(ref.node);
    return {
      node: ref.node,
      index: index + 1,
      duration: hasMedia ? span.length : (ref.node.params.duration ?? 4),
      trimIn: hasMedia ? span.start : 0,
    };
  });
});
const videoModels = computed(() => (props.videoModels || []).filter(model => model.kind === 'video' && model.id));
const selectedModel = computed(() => videoModels.value.find(model => model.id === props.data.params.modelId));
const failedCount = computed(() => props.data.kind === 'film'
  ? shots.value.filter(shot => shot.node.status === 'failed' && !shot.node.mediaUrl && !shot.node.mediaBlob).length
  : 0);
const pendingCount = computed(() => props.data.kind === 'film' ? filmShotsToGenerate(props.data, props.graphNodes, props.graphEdges).length : 0);
const assemblyReady = computed(() => props.data.kind === 'film' && planFilmAssembly(props.data, props.graphNodes, props.graphEdges).ok);
const totalSeconds = computed(() => shots.value.reduce((sum, shot) => sum + shot.duration, 0));
function shotSummary(shot: FilmAssemblyShot) {
  const craft = [shot.node.framing?.trim(), shot.node.cameraMovement?.trim()].filter(Boolean).join(' · ');
  const prompt = shot.node.prompt.trim();
  if (craft && prompt) return craft + ' — ' + prompt;
  if (prompt) return prompt;
  if (craft) return craft;
  const label = t('分镜 {index}', { index: shot.index });
  return shot.node.title !== label ? shot.node.title : '';
}
function shotMark(shot: FilmAssemblyShot) {
  const seconds = t('{seconds} 秒', { seconds: shot.duration });
  if (shot.node.mediaUrl || shot.node.mediaBlob) return `${seconds} · ${t('已有视频')}`;
  if (!shot.node.prompt.trim()) return `${seconds} · ${t('还没有视频')}`;
  return seconds;
}
const fedFilm = computed(() => props.data.kind === 'video' ? filmFedBy(props.data.id, props.graphNodes, props.graphEdges) : undefined);
const attachments = computed(() => shotAttachments(props.data));
const workshopElements = computed(() => props.workshopElements || []);
const keyframeObjectUrl = ref('');
watch(() => props.data.keyframeBlob, blob => {
  if (keyframeObjectUrl.value) URL.revokeObjectURL(keyframeObjectUrl.value);
  keyframeObjectUrl.value = blob ? URL.createObjectURL(blob) : '';
}, { immediate: true });
const keyframePreview = computed(() => keyframeObjectUrl.value || props.data.keyframeUrl || '');
function isElementLinked(id: string) {
  return !!props.data.elementIds?.includes(id);
}
function toggleElement(id: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  const current = new Set(props.data.elementIds || []);
  if (checked) current.add(id); else current.delete(id);
  props.data.elementIds = [...current];
}
function clearKeyframe() {
  props.data.keyframeUrl = undefined;
  props.data.keyframeBlob = undefined;
}
function setPreviousFrame(event: Event) {
  props.data.usePreviousFrame = (event.target as HTMLInputElement).checked;
}
const attachmentsFull = computed(() => attachments.value.length >= FILM_LIMITS.shotAttachments);
const shotReady = computed(() => shotReadyForGeneration(props.data, props.incoming));
const attachmentObjectUrls = new Map<string, string>();
function attachmentUrl(item: FilmShotAttachment) {
  if (item.mediaBlob) {
    const existing = attachmentObjectUrls.get(item.id);
    if (existing) return existing;
    const url = URL.createObjectURL(item.mediaBlob);
    attachmentObjectUrls.set(item.id, url);
    return url;
  }
  return item.mediaUrl || '';
}
watch(attachments, () => {
  const live = new Set(attachments.value.map(item => item.id));
  for (const [id, url] of [...attachmentObjectUrls.entries()]) {
    if (live.has(id)) continue;
    URL.revokeObjectURL(url);
    attachmentObjectUrls.delete(id);
  }
}, { deep: true });
const blockReason = computed(() => {
  if (props.data.kind !== 'film' || assemblyReady.value) return '';
  return filmHeldReason(props.data, props.graphNodes, props.graphEdges);
});
const ratioMismatch = computed(() => {
  if (props.data.kind !== 'film') return false;
  const ratio = props.data.params.ratio === '16:9' ? '16:9' : '9:16';
  return shots.value.some(shot => (shot.node.mediaUrl || shot.node.mediaBlob) && (shot.node.params.ratio === '16:9' ? '16:9' : '9:16') !== ratio);
});
const durationLimits = computed(() => props.videoMode === 'task' ? FILM_LIMITS.taskSeconds : FILM_LIMITS.chatSeconds);
const imageRatioOptions = FILM_IMAGE_RATIOS.map(value => ({ value, label: value }));
const videoResolutionOptions = FILM_VIDEO_RESOLUTIONS.map(value => ({ value, label: value }));

const promptPlaceholder = computed(() => {
  if (props.data.kind === 'image') return t('描述想生成的画面，连入图片可作参考…');
  if (props.data.kind === 'video') return fedFilm.value ? t('这一段画面里发生什么') : t('描述视频画面与动作，可连入首帧图片、参考视频或文本…');
  return t('输入想法或要求，让 AI 生成文本正文…');
});

const videoRefNotice = computed(() => {
  if (props.data.kind !== 'video') return '';
  if (!props.incoming.some(ref => ref.node.kind === 'video')) return '';
  return t('参考视频不能直接传给视频接口，生成时会把动作和运镜说明写进提示词。');
});

const runLabel = computed(() => {
  if (props.data.kind === 'image') return t('生成图片');
  if (props.data.kind === 'video') return t('生成视频');
  return t('生成文本');
});

const blobUrl = ref('');
watch(() => props.previewBlob, blob => {
  if (blobUrl.value) URL.revokeObjectURL(blobUrl.value);
  blobUrl.value = blob ? URL.createObjectURL(blob) : '';
}, { immediate: true });

onBeforeUnmount(() => {
  if (blobUrl.value) URL.revokeObjectURL(blobUrl.value);
  if (keyframeObjectUrl.value) URL.revokeObjectURL(keyframeObjectUrl.value);
  for (const url of attachmentObjectUrls.values()) URL.revokeObjectURL(url);
  attachmentObjectUrls.clear();
});

const displayUrl = computed(() => blobUrl.value || props.data.mediaUrl || '');

const previewOpen = ref(false);
const previewDialog = ref<HTMLDialogElement | null>(null);
watch(previewDialog, el => { if (el && !el.open) el.showModal(); });

async function renameNode() {
  const next = await promptAction(t('重命名节点'), t('仅修改当前画布中的名称。'), title.value, t('名称'));
  if (next) props.data.title = next;
}

function setParam(key: 'ratio' | 'imageSize' | 'resolution', value: string) {
  props.data.params = { ...props.data.params, [key]: value };
}

function setFilmRatio(ratio: string) {
  setParam('ratio', ratio);
  for (const shot of shots.value) {
    if (shot.node.mediaUrl || shot.node.mediaBlob) continue;
    shot.node.params = { ...shot.node.params, ratio };
  }
}

function setDuration(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = Number(input.value);
  if (!Number.isInteger(value) || value < durationLimits.value.min || value > durationLimits.value.max) {
    input.value = String(props.data.params.duration ?? 4);
    return;
  }
  props.data.params = { ...props.data.params, duration: value };
}

function setTargetSeconds(event: Event) {
  const input = event.target as HTMLInputElement;
  const value = Number(input.value);
  if (!Number.isInteger(value) || value < 6 || value > 180) {
    input.value = String(props.data.params.targetSeconds ?? 16);
    return;
  }
  props.data.params = { ...props.data.params, targetSeconds: value };
}

function setModel(value: string) {
  const modelId = videoModels.value.some(model => model.id === value) ? value : '';
  const next = { ...props.data.params };
  if (modelId) next.modelId = modelId;
  else delete next.modelId;
  props.data.params = next;
}

function setTrim(key: 'trimIn' | 'trimOut', event: Event) {
  const input = event.target as HTMLInputElement;
  const value = Math.round(Number(input.value) * 10) / 10;
  const currentIn = props.data.params.trimIn ?? 0;
  const currentOut = props.data.params.trimOut ?? currentIn + (props.data.params.duration ?? 4);
  const nextIn = key === 'trimIn' ? value : currentIn;
  const nextOut = key === 'trimOut' ? value : currentOut;
  if (!Number.isFinite(value) || nextIn < 0 || nextIn >= 30 || nextOut > 30 || nextOut - nextIn < 0.3) {
    input.value = String(key === 'trimIn' ? currentIn : currentOut);
    return;
  }
  props.data.params = { ...props.data.params, trimIn: nextIn, trimOut: nextOut };
}
</script>
