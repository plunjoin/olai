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
      <p class="film-workshop-hint">{{ t('生成脚本会同时写出美术风格、色调，并把角色外观和服装写进下方角色库和服装库。分镜清单会把对白、音效、景别、运镜和角色关联写到各分镜卡片上。') }}</p>
    </section>

    <section class="film-workshop-section">
      <h3>{{ t('关键帧') }}</h3>
      <div class="film-workshop-actions">
        <button type="button" :disabled="busy || !missingKeyframes" @click="emit('generateKeyframes', 'missing')">{{ t('生成缺失关键帧') }}{{ missingKeyframes ? ' (' + missingKeyframes + ')' : '' }}</button>
        <button type="button" :disabled="busy || !failedKeyframes" @click="emit('generateKeyframes', 'failed')">{{ t('重新生成失败的关键帧') }}{{ failedKeyframes ? ' (' + failedKeyframes + ')' : '' }}</button>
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
      <p class="film-workshop-hint">{{ t('角色外观和服装在下方角色库、服装库里用设定图管理。') }}</p>
    </section>

    <section class="film-workshop-section film-library">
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
          >{{ labels[kind] }}<small v-if="countOf(kind)"> {{ countOf(kind) }}</small></button>
        </div>
      </div>
      <div class="film-workshop-actions">
        <button type="button" @click="addElement(filter)"><Plus :size="14" />{{ t('添加{kind}', { kind: labels[filter] }) }}</button>
        <button
          v-if="missingSheets"
          type="button"
          :disabled="busy"
          @click="emit('generateElementSheet', missingSheetIds)"
        ><ImagePlus :size="14" />{{ t('生成缺失设定图') }} ({{ missingSheets }})</button>
      </div>

      <div v-if="visible.length" class="film-library-grid">
        <article
          v-for="el in visible"
          :key="el.id"
          class="film-library-card"
          :class="{ 'is-selected': selectedId === el.id, 'is-generating': isGenerating(el.id) }"
        >
          <button type="button" class="film-library-thumb" :aria-label="el.name || labels[el.kind]" @click="selectedId = selectedId === el.id ? '' : el.id">
            <img v-if="hasRef(el)" :src="refPreview(el)" alt="" loading="lazy" />
            <span v-else class="film-library-placeholder">
              <component :is="kindIcon(el.kind)" :size="26" />
              <small>{{ t('尚无设定图') }}</small>
            </span>
            <span v-if="isGenerating(el.id)" class="film-library-busy">{{ t('设定图生成中…') }}</span>
            <span v-if="linkedCount(el.id)" class="film-library-badge">{{ t('已挂 {n} 镜', { n: linkedCount(el.id) }) }}</span>
          </button>
          <div class="film-library-meta">
            <strong>{{ el.name || labels[el.kind] }}</strong>
            <span>{{ cardSummary(el) }}</span>
          </div>
          <div class="film-library-card-actions">
            <button type="button" :disabled="busy" @click="emit('generateElementSheet', [el.id])">
              <Sparkles :size="13" />{{ hasRef(el) ? t('重新生成设定图') : t('生成设定图') }}
            </button>
            <button type="button" :disabled="busy" @click="pickRef(el.id)">
              <Upload :size="13" />{{ hasRef(el) ? t('替换') : t('上传') }}
            </button>
          </div>
          <p v-if="sheetErrors?.[el.id]" class="film-workshop-error">{{ sheetErrors[el.id] }}</p>
        </article>
      </div>
      <div v-else class="film-library-empty">
        <component :is="kindIcon(filter)" :size="28" />
        <p>{{ t('还没有{kind}。添加后可生成或上传设定图，再挂到各个分镜上反复使用。', { kind: labels[filter] }) }}</p>
        <button type="button" @click="addElement(filter)"><Plus :size="14" />{{ t('添加{kind}', { kind: labels[filter] }) }}</button>
      </div>
      <p v-if="visible.length" class="film-workshop-hint">{{ t('点卡片可查看和修改文字设定。设定图会和关键帧、上一镜末帧一起合成参考拼图，交给视频生成。') }}</p>

      <div v-if="selected" class="film-workshop-editor film-library-detail">
        <div class="film-library-detail-head">
          <div class="film-library-detail-thumb">
            <img v-if="hasRef(selected)" :src="refPreview(selected)" alt="" />
            <component :is="kindIcon(selected.kind)" v-else :size="22" />
          </div>
          <div class="film-library-detail-title">
            <strong>{{ selected.name || labels[selected.kind] }}</strong>
            <span>{{ labels[selected.kind] }} · {{ linkedCount(selected.id) ? t('已挂 {n} 镜', { n: linkedCount(selected.id) }) : t('还没挂到分镜') }}</span>
          </div>
          <button type="button" class="film-workshop-remove" :aria-label="t('收起')" @click="selectedId = ''"><X :size="14" /></button>
        </div>
        <div class="film-library-detail-actions">
          <button type="button" :disabled="busy" @click="emit('generateElementSheet', [selected.id])">
            <Sparkles :size="13" />{{ hasRef(selected) ? t('重新生成设定图') : t('生成设定图') }}
          </button>
          <button type="button" :disabled="busy" @click="pickRef(selected.id)">
            <Upload :size="13" />{{ hasRef(selected) ? t('替换设定图') : t('上传设定图') }}
          </button>
          <button v-if="hasRef(selected)" type="button" @click="clearRef(selected.id)">{{ t('移除设定图') }}</button>
        </div>
        <div class="film-library-detail-actions">
          <button type="button" class="film-workshop-primary" :disabled="!shotTotal" @click="emit('linkElement', selected.id, 'selected')">
            <Link2 :size="13" />{{ selectedShots ? t('挂到所选分镜 ({n})', { n: selectedShots }) : t('挂到全部分镜') }}
          </button>
          <button v-if="selectedShots && shotTotal > selectedShots" type="button" @click="emit('linkElement', selected.id, 'all')">{{ t('挂到全部分镜') }}</button>
          <button v-if="linkedCount(selected.id)" type="button" @click="emit('unlinkElement', selected.id)">{{ t('从分镜移除') }}</button>
        </div>
        <p v-if="!shotTotal" class="film-workshop-hint">{{ t('画布上还没有分镜，先拆分镜或生成分镜清单。') }}</p>
        <p v-else-if="selectedShots" class="film-workshop-hint">{{ t('已在画布上选中 {n} 个分镜。', { n: selectedShots }) }}</p>

        <details class="film-library-text">
          <summary>{{ t('文字设定（辅助）') }}</summary>
          <label class="film-workshop-field">
            <span>{{ t('名称') }}</span>
            <input :value="selected.name" maxlength="80" @input="updateElement(selected.id, { name: inputValue($event) })" />
          </label>
          <label class="film-workshop-field">
            <span>{{ t('描述') }}</span>
            <textarea :value="selected.description" rows="2" maxlength="2000" @input="updateElement(selected.id, { description: inputValue($event) })" />
          </label>
          <label v-if="selected.kind === 'character' || selected.kind === 'wardrobe'" class="film-workshop-field">
            <span>{{ t('外观') }}</span>
            <textarea :value="selected.appearance || ''" rows="2" maxlength="2000" @input="updateElement(selected.id, { appearance: inputValue($event) })" />
          </label>
          <label v-if="selected.kind === 'character' || selected.kind === 'wardrobe'" class="film-workshop-field">
            <span>{{ t('服装') }}</span>
            <textarea :value="selected.wardrobe || ''" rows="2" maxlength="2000" @input="updateElement(selected.id, { wardrobe: inputValue($event) })" />
          </label>
        </details>
        <button type="button" class="film-library-delete" @click="removeElement(selected.id)"><Trash2 :size="13" />{{ t('删除这个{kind}', { kind: labels[selected.kind] }) }}</button>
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
        <button type="button" :disabled="busy" @click="emit('generateMusic')">{{ local.musicUrl || hasMusicBlob ? t('重新生成配乐') : t('生成配乐') }}</button>
        <button type="button" :disabled="busy" @click="pickMusic">{{ t('上传配乐') }}</button>
        <button v-if="local.musicUrl || hasMusicBlob" type="button" @click="clearMusic">{{ t('清除配乐') }}</button>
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
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue';
import { BookOpen, Clapperboard, ImagePlus, Link2, MapPin, Package, Plus, Shirt, Sparkles, Trash2, Upload, UserRound, X } from 'lucide-vue-next';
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
  /** 正在生成设定图的角色 / 服装条目。 */
  sheetRunningIds?: string[];
  sheetErrors?: Record<string, string>;
  /** 画布上选中的分镜数；为 0 时「挂到分镜」作用于全部分镜。 */
  selectedShots?: number;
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
  generateElementSheet: [elementIds: string[]];
  linkElement: [elementId: string, scope: 'selected' | 'all'];
  unlinkElement: [elementId: string];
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
const musicBlobKeys = new WeakMap<Blob, number>();
let musicBlobKeySeq = 0;
function revokeMusicPreviewUrls() {
  for (const [key, url] of [...objectUrls.entries()]) {
    if (!key.startsWith('music:')) continue;
    URL.revokeObjectURL(url);
    objectUrls.delete(key);
  }
}
// 模板表达式里的 Blob 会解析成组件实例属性（undefined），instanceof 直接抛错，所以在脚本里判断。
const hasMusicBlob = computed(() => local.value.musicBlob instanceof Blob);
const musicPreview = computed(() => {
  const ws = local.value;
  // 只用真正的 Blob：序列化后的普通对象会让 createObjectURL 抛错。
  if (ws.musicBlob instanceof Blob) {
    let id = musicBlobKeys.get(ws.musicBlob);
    if (!id) {
      id = ++musicBlobKeySeq;
      musicBlobKeys.set(ws.musicBlob, id);
    }
    const key = 'music:' + id;
    const existing = objectUrls.get(key);
    if (existing) return existing;
    revokeMusicPreviewUrls();
    const url = URL.createObjectURL(ws.musicBlob);
    objectUrls.set(key, url);
    return url;
  }
  revokeMusicPreviewUrls();
  // 同站 /api/media/… 可直接播；外链留给服务端内联，避免 CSP 拦截。
  const url = ws.musicUrl || '';
  return url.startsWith('/') || url.startsWith('blob:') ? url : '';
});

// 切换分类时收起详情；不再默认展开第一条，免得一排输入框抢在卡片前面。
watch(filter, () => { selectedId.value = ''; });
watch(visible, list => {
  if (selectedId.value && !list.some(el => el.id === selectedId.value)) selectedId.value = '';
});

const KIND_ICONS: Record<WorkshopElementKind, Component> = {
  character: UserRound, scene: MapPin, prop: Package, wardrobe: Shirt, plot: BookOpen,
};
function kindIcon(kind: WorkshopElementKind) { return KIND_ICONS[kind]; }
function countOf(kind: WorkshopElementKind) {
  return (local.value.elements || []).filter(el => el.kind === kind).length;
}
// 刷新后从记录里读回的 Blob 会变成普通对象 {}，只有真正的 Blob 才算有设定图。
function hasRef(el: WorkshopElement) { return !!(el.referenceUrl || el.referenceBlob instanceof Blob); }
function isGenerating(id: string) { return !!props.sheetRunningIds?.includes(id); }
const missingSheetIds = computed(() => visible.value.filter(el => !hasRef(el)).map(el => el.id));
const missingSheets = computed(() => missingSheetIds.value.length);
const shotTotal = computed(() => props.shotCount ?? 0);
const shotNodes = computed(() => (props.project.nodes || []).filter(node => node.kind === 'video'));
function linkedCount(id: string) {
  return shotNodes.value.filter(node => node.elementIds?.includes(id)).length;
}
function cardSummary(el: WorkshopElement) {
  const text = [el.appearance, el.wardrobe, el.description].map(v => (v || '').trim()).filter(Boolean).join(' · ');
  return text || t('尚未填写设定');
}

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
const blobUrls = new WeakMap<Blob, string>();
function refPreview(el: WorkshopElement) {
  if (el.referenceBlob instanceof Blob) {
    // 按 Blob 缓存，替换 / 重新生成设定图后显示新图。
    const existing = blobUrls.get(el.referenceBlob);
    if (existing) return existing;
    const url = URL.createObjectURL(el.referenceBlob);
    blobUrls.set(el.referenceBlob, url);
    objectUrls.set(url, url);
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

/* 角色库 / 服装库：以设定图卡片为主 */
.film-workshop-panel button { white-space: nowrap; flex: 0 0 auto; }
.film-workshop-kinds button small { opacity: .7; font-size: 10px; }
.film-library-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 8px; }
.film-library-card {
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
  border: 1px solid #e6e4ef; border-radius: 10px; background: #fff; padding: 6px;
}
.film-library-card.is-selected { border-color: #6d55d9; box-shadow: 0 0 0 2px #e4defb; }
.film-library-thumb {
  position: relative; display: block; width: 100%; aspect-ratio: 3 / 4; padding: 0 !important;
  border: 0 !important; border-radius: 8px !important; overflow: hidden; background: #f1eff7 !important; cursor: pointer;
}
.film-library-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.film-library-placeholder {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  color: #8b84a3; background: repeating-linear-gradient(135deg, #f4f2fa 0 10px, #eeebf6 10px 20px);
}
.film-library-placeholder small { font-size: 11px; }
.film-library-busy {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,.75); color: #6d55d9; font-size: 12px; font-weight: 600;
}
.film-library-badge {
  position: absolute; left: 6px; top: 6px; padding: 2px 6px; border-radius: 999px;
  background: rgba(29,27,36,.72); color: #fff; font-size: 10px;
}
.film-library-meta { min-width: 0; padding: 0 2px; }
.film-library-meta strong { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.film-library-meta span {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  margin-top: 2px; color: var(--text-secondary, #6b6578); font-size: 11px; line-height: 1.35;
}
.film-library-card-actions, .film-library-detail-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.film-library-card-actions button, .film-library-detail-actions button, .film-library-empty button, .film-library-delete {
  display: inline-flex; align-items: center; gap: 3px;
  border: 1px solid #ddd8e8; border-radius: 8px; background: #fff; padding: 5px 8px; font: inherit; font-size: 12px; cursor: pointer;
}
.film-library-card-actions button:disabled, .film-library-detail-actions button:disabled { opacity: .5; cursor: not-allowed; }
.film-library-card .film-workshop-error { margin: 0; }
.film-library-empty {
  display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center;
  padding: 18px 12px; margin-bottom: 8px; border: 1px dashed #d6d0e6; border-radius: 10px; color: #8b84a3;
}
.film-library-empty p { margin: 0; font-size: 12px; line-height: 1.45; }
.film-library-detail { display: grid; gap: 8px; }
.film-library-detail-head { display: flex; align-items: center; gap: 8px; }
.film-library-detail-thumb {
  flex: 0 0 auto; width: 48px; height: 64px; border-radius: 8px; overflow: hidden; background: #f1eff7;
  display: flex; align-items: center; justify-content: center; color: #8b84a3;
}
.film-library-detail-thumb img { width: 100%; height: 100%; object-fit: cover; }
.film-library-detail-title { flex: 1 1 auto; min-width: 0; }
.film-library-detail-title strong { display: block; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.film-library-detail-title span { display: block; margin-top: 2px; font-size: 11px; color: var(--text-secondary, #6b6578); }
.film-library-detail .film-workshop-remove { margin-left: auto; }
.film-library-text { border-top: 1px solid #eeecf4; padding-top: 6px; }
.film-library-text summary { cursor: pointer; font-size: 12px; color: var(--text-secondary, #6b6578); margin-bottom: 6px; }
.film-library-delete { justify-self: start; color: #a93227; }
@media (max-width: 960px) {
  .film-workshop-panel { width: 100%; max-height: 42dvh; border-right: 0; border-bottom: 1px solid #e6e4ef; }
}
</style>
