<template>
  <template v-if="models.length">
    <label class="field-label">
      {{ t('生成模型') }}
      <Select :model-value="selectedModel" :aria-label="t('选择生成模型')" :options="[{ value: '', label: t('默认模型') }, ...models.map(model => ({ value: model.id, label: model.name }))]" @update:model-value="emit('update:selectedModel', $event)" />
    </label>
    <p v-if="selectedModelModel" class="field-hint">{{ modelPriceLabel(selectedModelModel) }}</p>
  </template>

  <template v-if="kind === 'music'">
    <div class="music-mode-tabs" role="tablist" :aria-label="t('音乐创作模式')">
      <button type="button" role="tab" :aria-selected="mode === 'inspiration'" :class="{ selected: mode === 'inspiration' }" @click="emit('update:mode', 'inspiration')"><Sparkles :size="16" />{{ t('灵感模式') }}</button>
      <button type="button" role="tab" :aria-selected="mode === 'composer'" :class="{ selected: mode === 'composer' }" @click="emit('enterComposer')"><WandSparkles :size="16" />Composer</button>
    </div>
    <p class="field-hint mode-description">{{ mode === 'inspiration' ? t('写下故事、心情或几句歌词，自动整理为完整歌曲段落。') : useDraft ? t('编辑下方段落后直接生成；更换输入框中的灵感会重新整理歌曲。') : t('灵感已修改，下次生成会按新描述重新整理歌曲。') }}</p>
  </template>

  <template v-if="!embedded && (kind !== 'music' || mode === 'inspiration')">
    <div class="panel-title">
      <span><WandSparkles :size="17" />{{ t('描述你的灵感') }}</span>
      <span class="tiny-label">YOUR IDEA</span>
    </div>
    <textarea :value="localPrompt" class="prompt-input" :aria-label="t('{mode}描述', { mode: name })" :placeholder="placeholder" maxlength="10000" rows="5" @input="emit('update:localPrompt', ($event.target as HTMLTextAreaElement).value)" />
    <div class="prompt-counter">{{ localPrompt.length }} / 10000</div>
    <button
      type="button"
      class="secondary-button optimize-button"
      :disabled="optimizeLocked || !localPrompt.trim()"
      @click="emit('optimize')"
    >
      <LoaderCircle v-if="optimizing" :size="15" class="spin" /><WandSparkles v-else :size="15" />
      {{ optimizing ? t('正在优化…') : t('优化提示词') }}
    </button>
    <div v-if="optimizedPrompt" class="optimize-result">
      <span class="optimize-result-label">{{ t('优化后的提示词') }}</span>
      <p>{{ optimizedPrompt }}</p>
      <div class="optimize-result-actions">
        <button type="button" class="secondary-button small" @click="emit('acceptOptimized')">{{ t('使用优化结果') }}</button>
        <button type="button" class="secondary-button small" @click="emit('discardOptimized')">{{ t('放弃') }}</button>
      </div>
    </div>
    <p v-if="optimizeError" class="error-text" role="alert">{{ optimizeError }}</p>
  </template>

  <template v-if="kind === 'music'">
    <label class="checkbox-label"><input :checked="song.instrumental" type="checkbox" @change="patchSong({ instrumental: ($event.target as HTMLInputElement).checked })" />{{ t('纯音乐 · 无人声') }}</label>
    <label class="checkbox-label"><input :checked="generateCover" type="checkbox" @change="emit('update:generateCover', ($event.target as HTMLInputElement).checked)" />{{ t('生成封面') }}</label>
    <p class="field-hint">{{ t('根据歌曲主题与风格绘制封面，和音乐一起保存。') }}</p>

    <div v-if="mode === 'composer'" class="song-composer">
      <label class="field-label">{{ t('歌曲名称') }}<input :value="song.title" maxlength="100" :placeholder="t('给这首歌起个名字')" @input="patchSong({ title: ($event.target as HTMLInputElement).value })" /></label>
      <label class="field-label">{{ t('整体音乐方向') }}<textarea :value="song.style" rows="2" maxlength="2000" :placeholder="t('节奏、乐器、情绪、人声…')" @input="patchSong({ style: ($event.target as HTMLTextAreaElement).value })" /></label>
      <div class="section-sequence" :aria-label="t('歌曲段落顺序')">
        <span v-for="(section, index) in song.sections" :key="section.id">{{ index + 1 }}. {{ section.type }}</span>
      </div>
      <div v-for="(section, index) in song.sections" :key="section.id" class="song-section" :class="`section-${section.type}`">
        <div class="song-section-header">
          <span class="section-number">{{ String(index + 1).padStart(2, '0') }}</span>
          <Select :model-value="section.type" class-name="song-section-select" :aria-label="t('第 {n} 段类型', { n: index + 1 })" :options="SECTION_TYPES.map(type => ({ value: type, label: `${type} · ${SECTION_LABELS[type]}` }))" @update:model-value="patchSection(index, { type: asSectionType(String($event)) })" />
          <div class="section-actions">
            <button type="button" class="icon-button" :aria-label="t('上移第 {n} 段', { n: index + 1 })" :disabled="locked || index === 0" @click="emit('moveSection', index, -1)"><ArrowUp :size="14" /></button>
            <button type="button" class="icon-button" :aria-label="t('下移第 {n} 段', { n: index + 1 })" :disabled="locked || index === song.sections.length - 1" @click="emit('moveSection', index, 1)"><ArrowDown :size="14" /></button>
            <button type="button" class="icon-button" :aria-label="t('删除第 {n} 段', { n: index + 1 })" :disabled="locked || song.sections.length === 1" @click="emit('removeSection', index)"><Trash2 :size="14" /></button>
          </div>
        </div>
        <input :value="section.direction" :aria-label="t('第 {n} 段编曲', { n: index + 1 })" :placeholder="t('编曲方向，如：钢琴渐入，节奏逐渐加强')" maxlength="2000" @input="patchSection(index, { direction: ($event.target as HTMLInputElement).value })" />
        <textarea v-if="!song.instrumental" :value="section.lyrics" :aria-label="t('第 {n} 段歌词', { n: index + 1 })" rows="3" :placeholder="t('写下这一段的歌词…')" maxlength="6000" @input="patchSection(index, { lyrics: ($event.target as HTMLTextAreaElement).value })" />
      </div>
      <button type="button" class="secondary-button add-section" :disabled="locked || song.sections.length >= 30" @click="emit('addSection')"><Plus :size="16" />{{ t('添加段落') }}</button>
    </div>
  </template>

  <label class="field-label">{{ t('创作风格') }}</label>
  <div class="style-options">
    <button v-for="(styleOption, index) in styles" :key="styleOption" type="button" :class="{ selected: style === (index ? styleOption : '') }" @click="emit('update:style', index ? styleOption : '')">{{ styleOption }}</button>
  </div>

  <template v-if="kind !== 'music'">
    <div class="form-divider" />
    <template v-if="kind === 'image'">
      <label class="field-label">{{ t('画面比例') }}</label>
      <div class="aspect-options">
        <button v-for="item in [...IMAGE_RATIOS, 'custom']" :key="item" type="button" :class="{ selected: ratio === item }" @click="emit('update:ratio', item)">{{ item === 'auto' ? t('Auto · 自动') : item === 'custom' ? t('自定义') : item }}</button>
      </div>
      <label v-if="ratio === 'custom'" class="field-label">{{ t('自定义比例') }}<input :value="customRatio" :aria-label="t('自定义图片比例')" :placeholder="t('例如 2.35:1')" @input="emit('update:customRatio', ($event.target as HTMLInputElement).value)" /></label>
      <p class="field-hint">{{ t('自动模式会根据你的描述决定画面构图。') }}</p>
    </template>
    <template v-if="kind === 'image'">
      <label class="field-label">{{ t('生成数量') }}</label>
      <div class="count-options" role="radiogroup" :aria-label="t('生成数量')">
        <button v-for="item in IMAGE_COUNTS" :key="item" type="button" role="radio" :aria-checked="imageCount === item" :class="{ selected: imageCount === item }" @click="emit('update:imageCount', item)">x{{ item }}</button>
      </div>
    </template>
    <div class="settings-grid">
      <label v-if="kind === 'video'" class="field-label video-duration">
        <span class="video-duration-heading">{{ t('视频时长') }}<output>{{ t('{n} 秒', { n: duration }) }}</output></span>
        <input :value="duration" type="range" :aria-label="t('视频时长')" :aria-valuetext="t('{n} 秒', { n: duration })" :min="minimumDuration" :max="maximumDuration" step="1" @input="emit('update:duration', Number(($event.target as HTMLInputElement).value))" />
        <span class="video-duration-limits" aria-hidden="true"><span>{{ t('{n} 秒', { n: minimumDuration }) }}</span><span>{{ t('{n} 秒', { n: maximumDuration }) }}</span></span>
      </label>
      <label v-if="kind === 'video'" class="field-label">{{ t('画面比例') }}
        <Select :model-value="ratio" :aria-label="t('画面比例')" :options="[{ value: '16:9', label: t('16:9 · 横屏') }, { value: '9:16', label: t('9:16 · 竖屏') }]" @update:model-value="emit('update:ratio', String($event))" />
      </label>
      <label class="field-label">{{ kind === 'image' ? t('目标分辨率') : t('画质') }}
        <Select :model-value="quality" :aria-label="t('画质')" :options="qualityOptions" @update:model-value="emit('update:quality', String($event))" />
      </label>
      <label class="field-label">{{ t('联想等级') }}
        <Select :model-value="thinking" :aria-label="t('联想等级')" :options="[{ value: 'minimal', label: t('Minimal · 轻度') }, { value: 'medium', label: t('Medium · 适中') }, { value: 'high', label: t('High · 丰富') }]" @update:model-value="emit('update:thinking', String($event))" />
      </label>
    </div>
    <p v-if="kind === 'image'" class="field-hint">{{ imageMode === 'interactions' ? t('按所选分辨率请求生成，实际像素见作品卡片。自定义比例作为构图偏好。') : imageMode === 'upstream' ? t('按服务支持的尺寸请求生成，实际像素见作品卡片。') : t('当前服务仅将分辨率作为创作偏好，选择 4K 不保证输出 4K。实际像素见作品卡片。') }}</p>
    <div v-if="!embedded" class="reference-field">
      <label class="field-label">{{ t('参考图片（可选）') }}</label>
      <input ref="referenceInput" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden @change="emit('addReferences', $event)" />
      <div class="composer-attachments reference-list">
        <figure v-for="reference in references" :key="reference.url" class="attachment-preview">
          <img :src="reference.url" :alt="reference.file.name" :title="reference.file.name" />
          <button type="button" class="attachment-remove" :aria-label="t('移除附件')" @click="emit('removeReference', reference.url)"><X :size="12" /></button>
        </figure>
        <button v-if="references.length < 4" type="button" class="creation-plus composer-attach reference-add" :aria-label="t('添加参考图片')" :title="t('添加参考图片')" @click="referenceInput?.click()"><Plus :size="18" /></button>
      </div>
    </div>
  </template>

  <button v-if="kind === 'music' && mode === 'inspiration'" type="button" class="secondary-button organize-button" :disabled="locked || !prompt.trim()" @click="emit('organize')">
    <WandSparkles :size="16" />{{ organizing ? t('正在编排歌曲…') : t('整理段落并编辑') }}
  </button>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { ArrowDown, ArrowUp, LoaderCircle, Plus, Sparkles, Trash2, WandSparkles, X } from 'lucide-vue-next';
import Select from '../ui/Select.vue';
import { modelPriceLabel } from '../../lib/modelPrices';
import { IMAGE_COUNTS, IMAGE_RATIOS } from '../../lib/generation';
import { SECTION_LABELS, SECTION_TYPES } from '../../lib/music';
import { t } from '../../lib/i18n';
import type { MediaKind, PublicModel, SongDraft, SongSection } from '../../lib/types';

function asSectionType(value: string): SongSection['type'] {
  return (SECTION_TYPES as readonly string[]).includes(value) ? value as SongSection['type'] : 'verse';
}

const props = defineProps<{
  kind: MediaKind;
  embedded: boolean;
  locked: boolean;
  name: string;
  placeholder: string;
  models: readonly PublicModel[];
  selectedModel: string;
  selectedModelModel?: PublicModel;
  mode: 'inspiration' | 'composer';
  useDraft: boolean;
  localPrompt: string;
  prompt: string;
  optimizeLocked: boolean;
  optimizing: boolean;
  optimizedPrompt: string;
  optimizeError: string;
  song: SongDraft;
  generateCover: boolean;
  styles: readonly string[];
  style: string;
  ratio: string;
  customRatio: string;
  imageCount: number;
  duration: number;
  minimumDuration: number;
  maximumDuration: number;
  quality: string;
  qualityOptions: readonly { value: string; label: string }[];
  thinking: string;
  imageMode: string;
  references: readonly { file: File; url: string }[];
  organizing: boolean;
}>();

const emit = defineEmits<{
  'update:selectedModel': [value: string];
  'update:mode': [value: 'inspiration' | 'composer'];
  enterComposer: [];
  'update:localPrompt': [value: string];
  optimize: [];
  acceptOptimized: [];
  discardOptimized: [];
  'update:song': [song: SongDraft];
  'update:generateCover': [value: boolean];
  moveSection: [index: number, offset: number];
  removeSection: [index: number];
  addSection: [];
  'update:style': [value: string];
  'update:ratio': [value: string];
  'update:customRatio': [value: string];
  'update:imageCount': [value: number];
  'update:duration': [value: number];
  'update:quality': [value: string];
  'update:thinking': [value: string];
  addReferences: [event: Event];
  removeReference: [url: string];
  organize: [];
}>();

const referenceInput = ref<HTMLInputElement | null>(null);

function patchSong(patch: Partial<SongDraft>) {
  emit('update:song', { ...props.song, ...patch });
}

function patchSection(index: number, patch: Partial<SongSection>) {
  const sections = props.song.sections.map((section, position) => position === index ? { ...section, ...patch } : section);
  emit('update:song', { ...props.song, sections });
}
</script>
