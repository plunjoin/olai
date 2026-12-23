<template>
  <aside class="film-workshop-panel" :aria-label="t('创作管理')">
    <header class="film-workshop-head">
      <h2>{{ t('创作管理') }}</h2>
      <p>{{ t('角色、元素、道具、服装和剧情都在这一页管理，挂到分镜后会写入提示词。') }}</p>
    </header>

    <section class="film-workshop-section">
      <h3>{{ t('剧情') }}</h3>
      <label class="film-workshop-field">
        <span>{{ t('一句话创意') }}</span>
        <textarea
          :value="local.idea"
          rows="2"
          maxlength="2000"
          :placeholder="t('例如：雨夜老街，黄雨衣女孩找到未来的信')"
          @input="patch({ idea: inputValue($event) })"
        />
      </label>
      <label class="film-workshop-field">
        <span>{{ t('剧情 / 脚本') }}</span>
        <textarea
          :value="local.script"
          rows="4"
          maxlength="8000"
          :placeholder="t('完整剧情或分场大纲。拆分镜时会参考这里。')"
          @input="patch({ script: inputValue($event) })"
        />
      </label>
      <div class="film-workshop-actions">
        <button type="button" class="film-workshop-primary" :disabled="busy || !canWriteScript" @click="emit('generateScript')">
          <Sparkles :size="14" />{{ local.script?.trim() ? t('重新生成脚本和风格') : t('根据创意生成脚本和风格') }}
        </button>
        <button type="button" :disabled="busy || !local.script?.trim()" @click="emit('generateShots')">
          <Clapperboard :size="14" />{{ t('按脚本生成分镜清单') }}
        </button>
      </div>
      <p v-if="scriptNotice" class="film-workshop-hint" role="status">{{ scriptNotice }}</p>
      <p class="film-workshop-hint">{{ t('生成脚本会同时写出风格圣经（角色外观、服装、美术风格、色调）。分镜清单会把对白、音效、景别、运镜和角色关联写到各分镜卡片上。') }}</p>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('关键帧') }}</h3>
      <div class="film-workshop-actions">
        <button type="button" :disabled="busy || !missingKeyframes" @click="emit('generateKeyframes', 'missing')">{{ t('生成缺失关键帧') }}{{ missingKeyframes ? ` (${missingKeyframes})` : '' }}</button>
        <button type="button" :disabled="busy || !failedKeyframes" @click="emit('generateKeyframes', 'failed')">{{ t('重新生成失败的关键帧') }}{{ failedKeyframes ? ` (${failedKeyframes})` : '' }}</button>
      </div>
      <p class="film-workshop-hint">{{ keyframeSummary }}</p>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('风格锁定') }}</h3>
      <p class="film-workshop-hint">{{ t('美术风格会写入每一镜提示词，避免忽而写实忽而漫画。') }}</p>
      <label class="film-workshop-field">
        <span>{{ t('美术风格') }}</span>
        <input
          :value="local.styleBible?.artStyle || ''"
          maxlength="2000"
          :placeholder="t('例如：日系漫画、赛璐璐上色、清晰线稿、竖屏漫剧')"
          @input="patchStyle({ artStyle: inputValue($event) })"
        />
      </label>
      <label class="film-workshop-field">
        <span>{{ t('色调') }}</span>
        <input
          :value="local.styleBible?.palette || ''"
          maxlength="1000"
          :placeholder="t('例如：潮湿霓虹、冷青与暖黄对比')"
          @input="patchStyle({ palette: inputValue($event) })"
        />
      </label>
      <label class="film-workshop-field">
        <span>{{ t('角色外观') }}</span>
        <textarea
          :value="local.styleBible?.appearance || ''"
          rows="2"
          maxlength="2000"
          :placeholder="t('全片角色总述，可与角色库条目叠加')"
          @input="patchStyle({ appearance: inputValue($event) })"
        />
      </label>
      <label class="film-workshop-field">
        <span>{{ t('服装') }}</span>
        <textarea
          :value="local.styleBible?.wardrobe || ''"
          rows="2"
          maxlength="2000"
          :placeholder="t('全片服装总述')"
          @input="patchStyle({ wardrobe: inputValue($event) })"
        />
      </label>
    </section>

    <section class="film-workshop-section">
      <div class="film-workshop-section-head">
        <h3>{{ t('角色库 / 元素') }}</h3>
        <div class="film-workshop-kinds" role="tablist">
          <button
            v-for="kind in kinds"
            :key="kind"
            type="button"
            role="tab"
            :aria-selected="filter === kind"
            @click="filter = kind"
          >{{ labels[kind] }}</button>
        </div>
      </div>
      <div class="film-workshop-actions">
        <button type="button" @click="addElement(filter)"><Plus :size="14" />{{ t('添加{kind}', { kind: labels[filter] }) }}</button>
      </div>
      <ul v-if="visible.length" class="film-workshop-list">
        <li v-for="el in visible" :key="el.id" :class="{ 'is-selected': selectedId === el.id }">
          <button type="button" class="film-workshop-item" @click="selectedId = el.id">
            <strong>{{ el.name || labels[el.kind] }}</strong>
            <span>{{ el.description || el.appearance || t('尚未填写设定') }}</span>
          </button>
          <button type="button" class="film-workshop-remove" :aria-label="t('删除')" @click="removeElement(el.id)"><Trash2 :size="14" /></button>
        </li>
      </ul>
      <p v-else class="film-workshop-hint">{{ t('还没有{kind}。添加后可挂到各个分镜上反复使用。', { kind: labels[filter] }) }}</p>

      <div v-if="selected" class="film-workshop-editor">
        <label class="film-workshop-field">
          <span>{{ t('名称') }}</span>
          <input :value="selected.name" maxlength="80" @input="updateElement(selected.id, { name: inputValue($event) })" />
        </label>
        <label class="film-workshop-field">
          <span>{{ t('描述') }}</span>
          <textarea :value="selected.description" rows="3" maxlength="2000" @input="updateElement(selected.id, { description: inputValue($event) })" />
        </label>
        <label v-if="selected.kind === 'character' || selected.kind === 'wardrobe'" class="film-workshop-field">
          <span>{{ t('外观') }}</span>
          <textarea :value="selected.appearance || ''" rows="2" maxlength="1000" @input="updateElement(selected.id, { appearance: inputValue($event) })" />
        </label>
        <label v-if="selected.kind === 'character' || selected.kind === 'wardrobe'" class="film-workshop-field">
          <span>{{ t('服装') }}</span>
          <textarea :value="selected.wardrobe || ''" rows="2" maxlength="1000" @input="updateElement(selected.id, { wardrobe: inputValue($event) })" />
        </label>
        <div class="film-workshop-ref">
          <span>{{ t('参考图') }}</span>
          <div v-if="selected.referenceUrl || selected.referenceBlob" class="film-workshop-ref-preview">
            <img :src="refPreview(selected)" alt="" />
            <button type="button" @click="clearRef(selected.id)">{{ t('移除') }}</button>
          </div>
          <button v-else type="button" @click="pickRef(selected.id)">{{ t('上传参考图') }}</button>
          <p class="film-workshop-hint">{{ t('生成视频时会把关键帧、上一镜末帧、角色参考图等合成一张参考拼图再上传（接口仍只能带 1 张图）。优先级：关键帧 → 上一镜末帧 → 角色/元素参考 → 挂载图。') }}</p>
        </div>
      </div>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('连续性') }}</h3>
      <label class="film-workshop-check">
        <input type="checkbox" :checked="!!local.useContinuousShot" @change="patch({ useContinuousShot: inputChecked($event) })" />
        <span>{{ t('连续长镜头（task 模式用 extend_from 衔接上一镜）') }}</span>
      </label>
      <label class="film-workshop-check">
        <input type="checkbox" :checked="local.usePreviousFrame !== false" @change="patch({ usePreviousFrame: inputChecked($event) })" />
        <span>{{ t('默认用上一镜末帧作本镜参考图') }}</span>
      </label>
      <label class="film-workshop-check">
        <input type="checkbox" :checked="local.includeSubtitles !== false" @change="patch({ includeSubtitles: inputChecked($event) })" />
        <span>{{ t('合成成片时烧入对白字幕') }}</span>
      </label>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('配乐') }}</h3>
      <div class="film-workshop-actions">
        <button type="button" :disabled="busy" @click="emit('generateMusic')">{{ local.musicUrl || local.musicBlob ? t('重新生成配乐') : t('生成配乐') }}</button>
        <button type="button" :disabled="busy" @click="pickMusic">{{ t('上传配乐') }}</button>
        <button v-if="local.musicUrl || local.musicBlob" type="button" @click="clearMusic">{{ t('清除配乐') }}</button>
      </div>
      <p v-if="local.musicStatus === 'pending'" class="film-workshop-hint">{{ t('配乐生成中…') }}</p>
      <p v-else-if="local.musicError" class="film-workshop-error">{{ local.musicError }}</p>
      <audio v-else-if="musicPreview" :src="musicPreview" controls class="film-workshop-audio" />
      <p v-else class="film-workshop-hint">{{ t('可选。合成成片时混入背景音乐。') }}</p>
    </section>

    <input ref="imageInput" hidden type="file" accept="image/*" @change="onImagePicked" />
    <input ref="musicInput" hidden type="file" accept="audio/*" @change="onMusicPicked" />
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Clapperboard, Plus, Sparkles, Trash2 } from 'lucide-vue-next';
import { t } from '../../lib/i18n';
import {
  WORKSHOP_ELEMENT_KINDS, WORKSHOP_ELEMENT_LABELS, createWorkshopElement, emptyStyleBible, workshopOf,
  type FilmWorkshop, type WorkshopElement, type WorkshopElementKind, type WorkshopStyleBible,
} from '../../lib/filmWorkshop';
import type { FilmCanvasProject } from '../../lib/filmCanvas';

const props = defineProps<{
  project: FilmCanvasProject;
  busy?: boolean;
  scriptNotice?: string;
  missingKeyframes?: number;
  failedKeyframes?: number;
  shotCount?: number;
}>();

const emit = defineEmits<{
  change: [workshop: FilmWorkshop];
  generateScript: [];
  generateShots: [];
  generateKeyframes: [scope: 'missing' | 'failed'];
  generateMusic: [];
  uploadMusic: [file: File];
  uploadElementRef: [elementId: string, file: File];
}>();

const filter = ref<WorkshopElementKind>('character');
const selectedId = ref<string>('');
const imageInput = ref<HTMLInputElement | null>(null);
const musicInput = ref<HTMLInputElement | null>(null);
const pendingRefId = ref('');
const objectUrls = new Map<string, string>();

const canWriteScript = computed(() => !!(local.value.idea?.trim() || local.value.script?.trim()));
const keyframeSummary = computed(() => props.shotCount
  ? t('共 {total} 个分镜，缺关键帧 {missing} 个，失败 {failed} 个。关键帧会作为该分镜生成视频时的参考图。', { total: props.shotCount, missing: props.missingKeyframes ?? 0, failed: props.failedKeyframes })
  : t('画布上还没有分镜。先拆分镜或按脚本生成分镜清单。'));
const kinds = WORKSHOP_ELEMENT_KINDS;
const labels = WORKSHOP_ELEMENT_LABELS;
const local = computed(() => workshopOf(props.project));
const visible = computed(() => (local.value.elements || []).filter(el => el.kind === filter.value));
const selected = computed(() => (local.value.elements || []).find(el => el.id === selectedId.value));
const musicPreview = computed(() => {
  const ws = local.value;
  if (ws.musicBlob) {
    const key = 'music';
    const existing = objectUrls.get(key);
    if (existing) return existing;
    const url = URL.createObjectURL(ws.musicBlob);
    objectUrls.set(key, url);
    return url;
  }
  return ws.musicUrl || '';
});

watch(visible, list => {
  if (selectedId.value && !list.some(el => el.id === selectedId.value)) selectedId.value = list[0]?.id || '';
  if (!selectedId.value && list[0]) selectedId.value = list[0].id;
});

function inputValue(event: Event) {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}
function inputChecked(event: Event) {
  return (event.target as HTMLInputElement).checked;
}
function patch( partial: Partial<FilmWorkshop>) {
  emit('change', { ...local.value, ...partial });
}
function patchStyle(partial: Partial<WorkshopStyleBible>) {
  const style = { ...emptyStyleBible(), ...(local.value.styleBible || {}), ...partial };
  patch({ styleBible: style });
}
function addElement(kind: WorkshopElementKind) {
  const el = createWorkshopElement(kind);
  const elements = [...(local.value.elements || []), el];
  selectedId.value = el.id;
  filter.value = kind;
  patch({ elements });
}
function removeElement(id: string) {
  const elements = (local.value.elements || []).filter(el => el.id !== id);
  if (selectedId.value === id) selectedId.value = '';
  patch({ elements });
}
function updateElement(id: string, partial: Partial<WorkshopElement>) {
  const elements = (local.value.elements || []).map(el => el.id === id ? { ...el, ...partial } : el);
  patch({ elements });
}
function pickRef(id: string) {
  pendingRefId.value = id;
  imageInput.value?.click();
}
function clearRef(id: string) {
  updateElement(id, { referenceUrl: undefined, referenceBlob: undefined });
}
function onImagePicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const id = pendingRefId.value;
  input.value = '';
  pendingRefId.value = '';
  if (!file || !id) return;
  emit('uploadElementRef', id, file);
}
function pickMusic() { musicInput.value?.click(); }
function onMusicPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) emit('uploadMusic', file);
}
function clearMusic() {
  patch({ musicUrl: undefined, musicBlob: undefined, musicStatus: 'idle', musicError: undefined });
}
function refPreview(el: WorkshopElement) {
  if (el.referenceBlob) {
    const existing = objectUrls.get(el.id);
    if (existing) return existing;
    const url = URL.createObjectURL(el.referenceBlob);
    objectUrls.set(el.id, url);
    return url;
  }
  return el.referenceUrl || '';
}

onBeforeUnmount(() => {
  for (const url of objectUrls.values()) URL.revokeObjectURL(url);
  objectUrls.clear();
});
</script>

<style scoped>
.film-workshop-panel {
  flex: 0 0 auto;
  width: min(340px, 100%);
  max-height: 100%;
  overflow: auto;
  padding: 16px 14px 28px;
  border-right: 1px solid #e6e4ef;
  background: #fbfafd;
  color: var(--text-primary, #1d1b24);
}
.film-workshop-head h2 { margin: 0 0 6px; font-size: 16px; }
.film-workshop-head p, .film-workshop-hint { margin: 0 0 10px; color: var(--text-secondary, #6b6578); font-size: 12px; line-height: 1.45; }
.film-workshop-section { margin-top: 18px; }
.film-workshop-section h3 { margin: 0 0 8px; font-size: 13px; font-weight: 700; }
.film-workshop-section-head { display: grid; gap: 8px; margin-bottom: 8px; }
.film-workshop-field { display: grid; gap: 4px; margin-bottom: 8px; font-size: 12px; color: var(--text-secondary, #6b6578); }
.film-workshop-field input, .film-workshop-field textarea {
  width: 100%; border: 1px solid #ddd8e8; border-radius: 8px; padding: 8px 10px;
  font: inherit; color: inherit; background: #fff; resize: vertical;
}
.film-workshop-kinds { display: flex; flex-wrap: wrap; gap: 4px; }
.film-workshop-kinds button, .film-workshop-actions button, .film-workshop-ref button, .film-workshop-remove {
  border: 1px solid #ddd8e8; border-radius: 8px; background: #fff; padding: 6px 10px; font: inherit; cursor: pointer;
}
.film-workshop-kinds button[aria-selected='true'] { color: #6d55d9; background: #f0edff; border-color: #cfc6f3; }
.film-workshop-primary { color: #fff !important; background: #6d55d9 !important; border-color: #6d55d9 !important; }
.film-workshop-actions button:disabled { opacity: .5; cursor: not-allowed; }
.film-workshop-actions button { display: inline-flex; align-items: center; gap: 4px; }
.film-workshop-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.film-workshop-list { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 4px; }
.film-workshop-list li { display: flex; gap: 4px; align-items: stretch; }
.film-workshop-list li.is-selected .film-workshop-item { background: #f0edff; border-color: #cfc6f3; }
.film-workshop-item {
  flex: 1; text-align: left; border: 1px solid #ece9f4; border-radius: 8px; background: #fff; padding: 8px 10px; cursor: pointer;
}
.film-workshop-item strong { display: block; font-size: 13px; }
.film-workshop-item span { display: block; margin-top: 2px; color: var(--text-secondary, #6b6578); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.film-workshop-editor { border: 1px solid #e6e4ef; border-radius: 10px; padding: 10px; background: #fff; }
.film-workshop-ref { display: grid; gap: 6px; margin-top: 8px; font-size: 12px; }
.film-workshop-ref-preview { display: flex; align-items: center; gap: 8px; }
.film-workshop-ref-preview img { width: 56px; height: 56px; object-fit: cover; border-radius: 8px; background: #eee; }
.film-workshop-check { display: flex; gap: 8px; align-items: flex-start; margin-bottom: 8px; font-size: 12px; line-height: 1.4; }
.film-workshop-audio { width: 100%; margin-top: 6px; }
.film-workshop-error { color: #a93227; font-size: 12px; }
@media (max-width: 960px) {
  .film-workshop-panel { width: 100%; max-height: 42dvh; border-right: 0; border-bottom: 1px solid #e6e4ef; }
}
</style>
