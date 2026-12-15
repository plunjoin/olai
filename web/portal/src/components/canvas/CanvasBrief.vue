<template>
  <dialog ref="dialog" class="canvas-brief nodrag nopan nowheel" aria-labelledby="canvas-brief-title"
    @keydown.stop @keyup.stop @cancel.prevent="dialog?.close()" @close="emit('close')">
    <header>
      <h2 id="canvas-brief-title">{{ t('营销简报') }}</h2>
      <button type="button" class="brief-close" :aria-label="t('关闭营销简报')" @click="dialog?.close()">
        <X :size="18" aria-hidden="true" />
      </button>
    </header>
    <div class="brief-layout">
      <form @submit.prevent="generate">
        <fieldset :disabled="busy || !!draft">
          <label v-for="field in fields" :key="field.key">
            <span class="brief-label">
              {{ t(field.label) }}
              <small>{{ lengthOf(brief[field.key]) }} / {{ limits[field.key] }}</small>
            </span>
            <textarea v-model="brief[field.key]" :rows="field.key === 'sellingPoints' ? 3 : 1"
              :required="field.key === 'product'" :placeholder="t(field.placeholder)"
              @input.capture="checkLength($event, field.key)" />
            <span v-if="overflow === field.key" class="brief-error" role="alert">{{ t('超出字数限制，本次修改未生效。') }}</span>
          </label>
          <div class="brief-options">
            <label>{{ t('发布平台') }}
              <select v-model="brief.platform">
                <option value="generic">{{ t('通用') }}</option>
                <option value="instagram">Instagram</option>
                <option value="xiaohongshu">{{ t('小红书') }}</option>
              </select>
            </label>
            <label>{{ t('文案语言') }}
              <select v-model="brief.locale">
                <option v-for="locale in LOCALES" :key="locale.code" :value="locale.code">{{ locale.label }}</option>
              </select>
            </label>
          </div>
          <button type="submit" class="brief-primary" :disabled="!brief.product.trim()">
            {{ busy ? t('正在生成文案…') : data.copies ? t('重新生成 3 套文案') : t('生成 3 套文案') }}
          </button>
        </fieldset>
        <p v-if="error" class="brief-error" role="alert">{{ error }}</p>
      </form>

      <div class="brief-output">
        <section :aria-busy="busy">
          <h3 ref="copyHeading" tabindex="-1">{{ t('营销文案') }}</h3>
          <template v-if="current">
            <div class="brief-row" role="group" :aria-label="t('预览文案')">
              <button v-for="(copy, index) in data.copies" :key="index" type="button" :aria-pressed="index === active"
                :disabled="!!draft" @click="preview(index)">
                <Check v-if="applied(copy)" :size="15" :aria-label="t('已采用')" />{{ t('文案 {n}', { n: index + 1 }) }}
              </button>
            </div>
            <form v-if="draft" class="brief-edit" @submit.prevent="saveCopy">
              <label>{{ t('标题') }}<input v-model.trim="draft.title" required :maxlength="brief.platform === 'xiaohongshu' ? 20 : 100" /></label>
              <label>{{ t('正文') }}<textarea v-model.trim="draft.body" required rows="5" maxlength="2000" /></label>
              <label>{{ t('行动号召') }}<input v-model.trim="draft.cta" required maxlength="200" /></label>
              <label>{{ t('标签（用空格分隔）') }}<input v-model="tags" required /></label>
              <label>{{ t('配图提示词') }}<textarea v-model.trim="draft.imagePrompt" rows="3" required maxlength="2000" /></label>
              <div class="brief-row"><button class="brief-apply" type="submit">{{ t('保存文案') }}</button><button type="button" @click="draft = undefined">{{ t('取消') }}</button></div>
            </form>
            <article v-else>
              <strong>{{ current.title }}</strong>
              <p>{{ current.body }}</p>
              <p>{{ current.cta }}</p>
              <p class="brief-tags">{{ current.tags.join(' ') }}</p>
              <details>
                <summary>{{ t('查看配图提示词') }}</summary>
                <p>{{ current.imagePrompt }}</p>
              </details>
            </article>
            <div v-if="!draft" class="brief-row">
              <button type="button" :disabled="busy" @click="draft = { ...current }; tags = current.tags.join(' ')">{{ t('编辑文案') }}</button>
              <button type="button" aria-live="polite" @click="copyText(current)">
                <Copy :size="15" aria-hidden="true" />{{ clipboard === 'copied' ? t('已复制') : t('复制文案') }}
              </button>
              <button type="button" class="brief-apply" :disabled="applied(current)" @click="apply(current)">
                {{ applied(current) ? t('已采用') : data.prompt ? t('替换当前提示词') : t('采用配图提示词') }}
              </button>
            </div>
            <label v-if="clipboard === 'manual'" role="status">
              {{ t('复制失败，请手动选择文本复制。') }}
              <textarea ref="manual" rows="4" readonly :value="formatMarketingCopy(current)" @focus="manual?.select()" />
            </label>
          </template>
          <p v-else class="brief-note" role="status">
            {{ busy ? t('正在生成文案…') : t('填写简报生成文案，或直接用下方的场景预设编写提示词。') }}
          </p>
        </section>

        <section>
          <h3>{{ t('场景预设') }}</h3>
          <p class="brief-note">{{ t('点击追加场景描述，并将已连接的任务设为对应比例、1K、1 张。') }}</p>
          <div class="brief-row">
            <button v-for="scene in scenes" :key="scene.title" type="button" class="brief-scene" @click="append(scene)">
              {{ t(scene.title) }} <small>{{ scene.params.aspectRatio }}</small>
            </button>
          </div>
          <label>
            <span class="brief-label">{{ t('配图提示词') }} <small>{{ lengthOf(data.prompt ?? '') }} / {{ limits.prompt }}</small></span>
            <textarea v-model="data.prompt" rows="4" :placeholder="t('描述商品、场景和光线…')" @input.capture="checkLength($event, 'prompt')" />
          </label>
          <p v-if="overflow === 'prompt'" class="brief-error" role="alert">{{ t('提示词不能超过 4000 字，已保留原内容。请缩短后重试。') }}</p>
        </section>
      </div>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { Check, Copy, X } from 'lucide-vue-next';
import type { CanvasData, ImageParams, MarketingCopy } from '../../lib/canvas';
import { LOCALES, t } from '../../lib/i18n';
import { briefLimits, formatMarketingCopy, generateMarketingCopies, promptLimit, scenePrompt, scenes } from '../../lib/marketingCopy';
import { lockBodyScroll } from '../../lib/scrollLock';

const props = defineProps<{ data: CanvasData }>();
const emit = defineEmits<{ close: []; preset: [params: ImageParams] }>();
const fields = [
  { key: 'product', label: '产品或活动（必填）', placeholder: '例如：春季新款翡翠手镯' },
  { key: 'sellingPoints', label: '核心卖点', placeholder: '例如：手工打磨、轻盈贴腕' },
  { key: 'audience', label: '目标受众', placeholder: '例如：喜欢简约配饰的通勤族' },
  { key: 'tone', label: '语气', placeholder: '例如：自然、亲切' },
] as const;
const limits = { ...briefLimits, prompt: promptLimit };
const lengthOf = (text: string) => [...text].length;
const brief = computed(() => props.data.brief!);
const dialog = ref<HTMLDialogElement | null>(null);
const copyHeading = ref<HTMLElement | null>(null);
const manual = ref<HTMLTextAreaElement | null>(null);
const overflow = ref<keyof typeof limits>();
const busy = ref(false);
const error = ref('');
const clipboard = ref<'idle' | 'copied' | 'manual'>('idle');
const active = ref(Math.max(0, props.data.copies?.findIndex(applied) ?? -1));
const current = computed(() => props.data.copies?.[active.value]);
const draft = ref<MarketingCopy>();
const tags = ref('');
function saveCopy() {
  if (!draft.value || !current.value) return;
  const list = tags.value.trim().split(/\s+/);
  if (list.length > 10 || list.some(tag => !tag || lengthOf(tag) > 40 || (brief.value.platform === 'instagram' && !/^#[^#\s]+$/u.test(tag)))) {
    error.value = t('请填写 1–10 个标签，每个最多 40 字；Instagram 标签以 # 开头。');
    return;
  }
  if (![draft.value.title, draft.value.body, draft.value.cta, draft.value.imagePrompt].every(text => text.trim())) {
    error.value = t('请完整填写文案。'); return;
  }
  if (props.data.prompt === current.value.imagePrompt) props.data.prompt = draft.value.imagePrompt;
  Object.assign(current.value, draft.value, { tags: list });
  error.value = '';
  draft.value = undefined;
}
const controller = new AbortController();
let releaseScroll: (() => void) | undefined;

onMounted(() => {
  dialog.value?.showModal();
  releaseScroll = lockBodyScroll();
});
onBeforeUnmount(() => {
  controller.abort();
  releaseScroll?.();
});

// Check Unicode code points before v-model writes. Native maxlength counts UTF-16 units and silently clips pastes.
function checkLength(event: Event, key: keyof typeof limits) {
  if ((event as InputEvent).isComposing) return;
  const input = event.target as HTMLTextAreaElement;
  if (lengthOf(input.value) > limits[key]) {
    input.value = key === 'prompt' ? props.data.prompt ?? '' : brief.value[key];
    overflow.value = key;
  } else if (overflow.value === key) overflow.value = undefined;
}

async function generate() {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  const target = props.data;
  try {
    const copies = await generateMarketingCopies(brief.value, controller.signal);
    if (!dialog.value?.open || props.data !== target) return;
    target.copies = copies;
    preview(0);
    await nextTick();
    copyHeading.value?.focus();
  } catch (cause) {
    if (!controller.signal.aborted) error.value = cause instanceof Error && !(cause instanceof TypeError)
      ? t(cause.message) : t('文案生成失败，请检查网络后重试。');
  } finally {
    busy.value = false;
  }
}

function preview(index: number) {
  active.value = index;
  clipboard.value = 'idle';
}
function applied(copy: MarketingCopy) {
  return props.data.prompt === copy.imagePrompt || props.data.prompt?.startsWith(`${copy.imagePrompt}\n`) === true;
}
function apply(copy: MarketingCopy) {
  props.data.prompt = copy.imagePrompt;
  overflow.value = undefined;
}
function append(scene: typeof scenes[number]) {
  const prompt = scenePrompt(props.data.prompt ?? '', scene);
  if (lengthOf(prompt) > promptLimit) {
    overflow.value = 'prompt';
    return;
  }
  props.data.prompt = prompt;
  overflow.value = undefined;
  emit('preset', { ...scene.params });
}
async function copyText(copy: MarketingCopy) {
  try {
    await navigator.clipboard.writeText(formatMarketingCopy(copy));
    if (copy === current.value) clipboard.value = 'copied';
  } catch {
    if (copy !== current.value) return;
    clipboard.value = 'manual';
    await nextTick();
    manual.value?.focus();
  }
}
</script>

<style scoped>
.canvas-brief {
  width: min(880px, 100vw - 32px);
  max-width: none;
  max-height: calc(100dvh - 32px);
  margin: auto;
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-surface);
  color: var(--text-primary);
  box-shadow: 0 18px 64px #25262826;
  overflow: hidden;
  font: inherit;
  user-select: text;
}
.canvas-brief[open] { display: flex; flex-direction: column; }
.canvas-brief::backdrop { background: #181c2780; }
.canvas-brief header, .brief-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.canvas-brief header { padding: 8px 12px 8px 24px; border-bottom: 1px solid var(--border-color); }
.canvas-brief :is(h2, h3, p, fieldset) { margin: 0; }
.canvas-brief h2 { font-size: 18px; }
.canvas-brief h3 { font-size: 15px; }
.brief-layout {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  align-items: start;
  overflow: auto;
  overscroll-behavior: contain;
}
.brief-layout form, .brief-output { padding: 22px 24px; min-width: 0; }
.brief-output { display: grid; gap: 20px; border-left: 1px solid var(--border-subtle); }
.brief-output section, .canvas-brief form, .canvas-brief fieldset { display: grid; gap: 12px; min-width: 0; }
.brief-output section + section { padding-top: 18px; border-top: 1px solid var(--border-subtle); }
.canvas-brief fieldset { border: 0; padding: 0; gap: 16px; }
.brief-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.canvas-brief label { display: grid; gap: 6px; min-width: 0; font-size: 13px; font-weight: 500; }
.canvas-brief small { font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; color: var(--text-secondary); }
.canvas-brief :is(input, textarea, select) {
  width: 100%; min-width: 0; min-height: 40px; padding: 8px 10px;
  font: inherit; font-size: 14px; font-weight: 400; line-height: 1.5; resize: vertical;
  border: 1px solid var(--border-color); border-radius: var(--radius-sm);
  color: var(--text-primary); background: var(--bg-surface); user-select: text;
}
.canvas-brief textarea::placeholder { color: var(--text-secondary); }
.canvas-brief :focus-visible { outline: 2px solid var(--canvas-active); outline-offset: 2px; }
.brief-row { display: flex; gap: 8px; flex-wrap: wrap; }
.canvas-brief button {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 36px; padding: 6px 12px; border: 1px solid var(--border-color);
  border-radius: var(--radius-sm); background: var(--bg-surface); color: var(--text-primary);
  font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
}
.canvas-brief button.brief-close { width: 44px; height: 44px; border: 0; }
.canvas-brief button.brief-primary { background: var(--canvas-active); color: white; border: none; min-height: 42px; font-size: 14px; }
.canvas-brief button.brief-primary:enabled:hover { background: #284cb6; }
.canvas-brief button[aria-pressed] { flex: 1; }
.canvas-brief button[aria-pressed=true], .canvas-brief button.brief-apply { color: var(--canvas-active); background: var(--canvas-tint); border-color: var(--canvas-active); }
.canvas-brief button[aria-pressed=true]:enabled:hover, .canvas-brief button.brief-apply:enabled:hover { background: #dfe8ff; }
.canvas-brief button.brief-apply:disabled { opacity: 1; }
.canvas-brief button.brief-scene { flex: 1 0 118px; justify-content: space-between; }
.canvas-brief article { display: grid; gap: 8px; overflow-wrap: anywhere; line-height: 1.65; }
.canvas-brief article :is(strong, p) { white-space: pre-wrap; }
.canvas-brief summary { cursor: pointer; font-size: 13px; }
.brief-note, .canvas-brief details { color: var(--text-secondary); font-size: 13px; }
.brief-tags { color: var(--canvas-active); }
.brief-error { color: #b42318; font-size: 13px; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .canvas-brief { width: calc(100vw - 16px); max-height: calc(100dvh - 16px); }
  .canvas-brief header { padding: 4px 6px 4px 16px; }
  .brief-layout { grid-template-columns: minmax(0, 1fr); }
  .brief-layout form, .brief-output { padding: 16px; }
  .brief-output { border-left: none; border-top: 1px solid var(--border-subtle); padding-bottom: max(16px, env(safe-area-inset-bottom)); }
  .canvas-brief :is(input, textarea, select) { font-size: 16px; min-height: 44px; }
  .canvas-brief button, .canvas-brief button.brief-primary { min-height: 44px; padding-inline: 8px; }
}
</style>
