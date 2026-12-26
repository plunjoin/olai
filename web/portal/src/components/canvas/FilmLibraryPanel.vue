<template>
  <section class="studio-card studio-library" :aria-label="t('角色库')">
    <header class="studio-card-head">
      <h2>{{ t('角色库') }}</h2>
      <button
        type="button"
        class="studio-card-link"
        :aria-pressed="sheetView"
        :title="t('只看有设定图的元素')"
        @click="sheetView = !sheetView"
      >{{ t('设定图') }}</button>
    </header>

    <div class="studio-library-tabs" role="tablist" :aria-label="t('角色库')">
      <button
        v-for="kind in kinds"
        :key="kind"
        type="button"
        role="tab"
        :aria-selected="filter === kind"
        @click="filter = kind"
      >{{ labels[kind] }}<small v-if="countOf(kind)"> {{ countOf(kind) }}</small></button>
    </div>

    <div v-if="visible.length" class="studio-library-grid" :class="{ 'is-sheet': sheetView }">
      <article
        v-for="el in visible"
        :key="el.id"
        class="studio-library-card"
        :class="{ 'is-generating': isGenerating(el.id), 'is-selected': selectedId === el.id }"
      >
        <button
          type="button"
          class="studio-library-thumb"
          :style="{ background: gradient(el.kind) }"
          :aria-label="el.name || labels[el.kind]"
          @click="selectedId = selectedId === el.id ? '' : el.id"
        >
          <img v-if="hasRef(el)" :src="refPreview(el)" alt="" loading="lazy" />
          <span v-else class="studio-library-placeholder">
            <component :is="kindIcon(el.kind)" :size="22" aria-hidden="true" />
            <small>{{ t('尚无设定图') }}</small>
          </span>
          <span v-if="isGenerating(el.id)" class="studio-library-busy">{{ t('设定图生成中…') }}</span>
          <span v-if="linkedCount(el.id)" class="studio-library-badge">{{ t('已挂 {n} 镜', { n: linkedCount(el.id) }) }}</span>
        </button>
        <div class="studio-library-meta">
          <strong>{{ el.name || labels[el.kind] }}</strong>
          <span>{{ cardSummary(el) }}</span>
        </div>
        <div v-if="!sheetView" class="studio-library-actions">
          <button type="button" :disabled="busy" @click="emit('generateElementSheet', [el.id])">
            <Sparkles :size="13" />{{ hasRef(el) ? t('重新生成设定图') : t('生成设定图') }}
          </button>
          <button type="button" :disabled="busy" @click="pickRef(el.id)">
            <Upload :size="13" />{{ hasRef(el) ? t('替换') : t('上传') }}
          </button>
        </div>
      </article>
    </div>

    <div v-else class="studio-library-empty">
      <component :is="kindIcon(filter)" :size="26" aria-hidden="true" />
      <p>{{ t('还没有{kind}。添加后可以生成设定图，再挂到各个分镜上。', { kind: labels[filter] }) }}</p>
    </div>

    <div v-if="selected" class="studio-library-detail">
      <div v-if="selected.kind === 'character' || selected.kind === 'wardrobe'" class="studio-library-look">
        <div class="studio-library-look-sheet">
          <img v-if="hasRef(selected)" :src="refPreview(selected)" alt="" />
          <span v-else class="studio-library-placeholder">
            <component :is="kindIcon(selected.kind)" :size="28" aria-hidden="true" />
            <small>{{ t('尚无设定图') }}</small>
          </span>
        </div>
        <div class="studio-library-look-copy">
          <p v-if="selected.appearance?.trim()"><strong>{{ t('外观') }}</strong>{{ selected.appearance }}</p>
          <p v-if="selected.wardrobe?.trim()"><strong>{{ t('服装') }}</strong>{{ selected.wardrobe }}</p>
          <p v-if="!hasRef(selected) && !selected.appearance?.trim() && !selected.wardrobe?.trim()" class="studio-hint">{{ t('外观和服装用设定图表示。生成或上传设定图后，这张图会作为该条目的参考。') }}</p>
        </div>
      </div>
      <details class="studio-library-text" open>
        <summary>{{ t('名称和描述') }}</summary>
        <label class="studio-field">
          <span>{{ t('名称') }}</span>
          <input
            :value="selected.name"
            maxlength="80"
            :placeholder="labels[selected.kind]"
            @input="updateElement(selected.id, { name: inputValue($event) })"
          />
        </label>
        <label class="studio-field">
          <span>{{ t('描述') }}</span>
          <textarea
            :value="selected.description"
            rows="2"
            maxlength="2000"
            @input="updateElement(selected.id, { description: inputValue($event) })"
          />
        </label>
      </details>
      <div class="studio-library-actions">
        <button type="button" :disabled="!shots.length" @click="emit('linkElement', selected.id, 'all')">
          <Link2 :size="13" />{{ t('挂到全部分镜') }}
        </button>
        <button v-if="linkedCount(selected.id)" type="button" @click="emit('unlinkElement', selected.id)">
          {{ t('从分镜移除') }}
        </button>
        <button type="button" class="is-danger" @click="removeElement(selected.id)">
          <Trash2 :size="13" />{{ t('删除这个{kind}', { kind: labels[selected.kind] }) }}
        </button>
      </div>
    </div>

    <footer class="studio-library-foot">
      <button type="button" @click="addElement(filter)"><Plus :size="14" />{{ t('添加{kind}', { kind: labels[filter] }) }}</button>
      <button type="button" :disabled="busy || !missingSheets" @click="emit('generateElementSheet', missingSheetIds)">
        <ImagePlus :size="14" />{{ t('生成设定图') }}{{ missingSheets ? ' (' + missingSheets + ')' : '' }}
      </button>
    </footer>

    <input ref="imageInput" hidden type="file" accept="image/*" @change="onImagePicked" />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue';
import { BookOpen, ImagePlus, Link2, MapPin, Package, Plus, Shirt, Sparkles, Trash2, Upload, UserRound } from 'lucide-vue-next';
import { t } from '../../lib/i18n';
import {
  WORKSHOP_ELEMENT_KINDS, WORKSHOP_ELEMENT_LABELS, createWorkshopElement,
  type FilmWorkshop, type WorkshopElement, type WorkshopElementKind,
} from '../../lib/filmWorkshop';
import type { FilmNode } from '../../lib/filmCanvas';

const props = withDefaults(defineProps<{
  workshop: FilmWorkshop;
  /** 全部分镜，用来算每个元素挂了几镜。 */
  nodes?: FilmNode[];
  busy?: boolean;
  sheetRunningIds?: string[];
  sheetErrors?: Record<string, string>;
}>(), {
  nodes: () => [],
  busy: false,
  sheetRunningIds: () => [],
  sheetErrors: () => ({}),
});

const emit = defineEmits<{
  change: [workshop: FilmWorkshop];
  generateElementSheet: [elementIds: string[]];
  uploadElementRef: [elementId: string, file: File];
  linkElement: [elementId: string, scope: 'selected' | 'all'];
  unlinkElement: [elementId: string];
}>();

const filter = ref<WorkshopElementKind>('character');
const sheetView = ref(false);
const selectedId = ref('');
const imageInput = ref<HTMLInputElement | null>(null);
const pendingRefId = ref('');

const kinds = WORKSHOP_ELEMENT_KINDS;
const labels = WORKSHOP_ELEMENT_LABELS;
const elements = computed(() => props.workshop.elements || []);
const visible = computed(() => elements.value.filter(el => el.kind === filter.value));
const selected = computed(() => elements.value.find(el => el.id === selectedId.value));
const shots = computed(() => props.nodes.filter(node => node.kind === 'video'));
const missingSheetIds = computed(() => visible.value.filter(el => !hasRef(el)).map(el => el.id));
const missingSheets = computed(() => missingSheetIds.value.length);

watch(filter, () => { sheetView.value = false; selectedId.value = ''; });

const KIND_ICONS: Record<WorkshopElementKind, Component> = {
  character: UserRound, scene: MapPin, prop: Package, wardrobe: Shirt, plot: BookOpen,
};
const KIND_GRADIENT: Record<WorkshopElementKind, string> = {
  character: 'linear-gradient(140deg, #f8b76b, #e4572e)',
  scene: 'linear-gradient(140deg, #86d6c6, #2a9d8f)',
  prop: 'linear-gradient(140deg, #ffd97d, #e2a03f)',
  wardrobe: 'linear-gradient(140deg, #c0a6ee, #6d55d9)',
  plot: 'linear-gradient(140deg, #9fb8d8, #4a6fa5)',
};
function kindIcon(kind: WorkshopElementKind) { return KIND_ICONS[kind]; }
function gradient(kind: WorkshopElementKind) { return KIND_GRADIENT[kind]; }
function countOf(kind: WorkshopElementKind) { return elements.value.filter(el => el.kind === kind).length; }
// 刷新后从记录里读回的 Blob 会变成普通对象，只有真正的 Blob 才算有设定图。
function hasRef(el: WorkshopElement) { return !!(el.referenceUrl || el.referenceBlob instanceof Blob); }
function isGenerating(id: string) { return !!props.sheetRunningIds.includes(id); }
function linkedCount(id: string) { return props.nodes.filter(node => node.elementIds?.includes(id)).length; }
function cardSummary(el: WorkshopElement) {
  const text = [el.appearance, el.wardrobe, el.description].map(value => (value || '').trim()).filter(Boolean).join(' · ');
  return text || t('尚未填写设定');
}
function inputValue(event: Event) {
  return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
}

function patch(partial: Partial<FilmWorkshop>) {
  emit('change', { ...props.workshop, ...partial });
}
function addElement(kind: WorkshopElementKind) {
  const el = createWorkshopElement(kind);
  emit('change', { ...props.workshop, elements: [...elements.value, el] });
  selectedId.value = el.id;
}
function updateElement(id: string, partial: Partial<WorkshopElement>) {
  emit('change', {
    ...props.workshop,
    elements: elements.value.map(el => el.id === id ? { ...el, ...partial } : el),
  });
}
function removeElement(id: string) {
  if (selectedId.value === id) selectedId.value = '';
  emit('change', { ...props.workshop, elements: elements.value.filter(el => el.id !== id) });
}

function pickRef(id: string) {
  pendingRefId.value = id;
  imageInput.value?.click();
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

const blobUrls = new WeakMap<Blob, string>();
// WeakMap 不能遍历，单独记一份 URL 供卸载时回收。
const createdUrls = new Set<string>();
function refPreview(el: WorkshopElement) {
  if (el.referenceBlob instanceof Blob) {
    const existing = blobUrls.get(el.referenceBlob);
    if (existing) return existing;
    const url = URL.createObjectURL(el.referenceBlob);
    blobUrls.set(el.referenceBlob, url);
    createdUrls.add(url);
    return url;
  }
  return el.referenceUrl || '';
}

onBeforeUnmount(() => {
  for (const url of createdUrls) URL.revokeObjectURL(url);
  createdUrls.clear();
});
</script>
