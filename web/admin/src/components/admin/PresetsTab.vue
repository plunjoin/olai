<template>
  <div class="adm-stack">
    <section class="adm-card">
      <div class="adm-card-head">
        <div>
          <div class="adm-card-title">{{ t('角色与提示词风格') }}</div>
          <div class="adm-card-sub">{{ t('官方预设由后台统一维护，浏览器只会收到不透明编号，看不到正文。用户角色属于第二期功能。') }}</div>
        </div>
        <button type="button" class="adm-btn adm-btn-primary" :disabled="Boolean(busy)" @click="openCreate(chatScope)">{{ t('新增预设') }}</button>
      </div>
      <p v-if="message" class="adm-feedback" :data-tone="message.tone" role="status">{{ message.text }}</p>
      <div v-if="error" class="adm-feedback" data-tone="error" role="alert">{{ error }} <button type="button" class="adm-btn adm-btn-sm" @click="loadAll">{{ t('重试') }}</button></div>
      <p v-if="loading && !loaded" class="adm-note"><span class="adm-spinner" /> {{ t('加载中…') }}</p>

      <div v-for="scope in scopes" :key="scope" class="adm-setting-group">
        <div class="adm-card-head">
          <div class="adm-card-title">{{ SCOPE_LABEL[scope] }}</div>
          <button type="button" class="adm-btn" :disabled="Boolean(busy)" @click="openCreate(scope)">{{ t('新增预设') }}</button>
        </div>
        <div v-if="!grouped[scope]?.length" class="adm-empty">{{ t('该范围还没有预设。') }}</div>
        <div v-else class="adm-table-wrap">
          <table class="adm-table">
            <thead><tr><th>{{ t('名称') }}</th><th>{{ t('说明') }}</th><th>{{ t('启用') }}</th><th>{{ t('排序') }}</th><th>{{ t('版本') }}</th><th>{{ t('操作') }}</th></tr></thead>
            <tbody>
              <tr v-for="preset in grouped[scope]" :key="preset.id">
                <td>
                  <span>{{ preset.nameZh }}</span>
                  <span v-if="preset.builtinKey" class="adm-badge" data-tone="info">{{ t('内置预设') }}</span>
                </td>
                <td class="muted">{{ preset.summaryZh || '—' }}</td>
                <td><span class="adm-badge" :data-tone="preset.enabled ? 'ok' : 'warn'">{{ preset.enabled ? t('启用') : t('停用') }}</span></td>
                <td class="adm-mono">{{ preset.sortOrder }}</td>
                <td class="adm-mono">v{{ preset.version }}</td>
                <td>
                  <div class="adm-form-inline">
                    <button type="button" class="adm-btn adm-btn-sm" :disabled="Boolean(busy)" @click="openEdit(preset)">{{ t('编辑预设') }}</button>
                    <button type="button" class="adm-btn adm-btn-sm" :disabled="Boolean(busy)" @click="openTest(preset)">{{ t('试运行') }}</button>
                    <button v-if="preset.builtinKey" type="button" class="adm-btn adm-btn-sm" :disabled="Boolean(busy)" @click="restore(preset)">{{ t('恢复默认') }}</button>
                    <button type="button" class="adm-btn adm-btn-sm" :disabled="Boolean(busy)" @click="openHistory(preset)">{{ t('历史版本') }}</button>
                    <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" :disabled="Boolean(busy)" @click="remove(preset)">{{ t('删除') }}</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <AdminDrawer
      v-if="editor"
      :title="editor.id ? t('编辑预设') : t('新增预设')"
      :subtitle="SCOPE_LABEL[editor.scope]"
      :busy="busy === 'save'"
      :message="editorFeedback"
      @close="editor = null"
    >
      <div class="adm-form-grid">
        <label class="adm-field"><span>{{ t('中文名称') }}</span><input v-model="editor.form.nameZh" class="adm-input" maxlength="20" /></label>
        <label class="adm-field"><span>{{ t('英文名称') }}</span><input v-model="editor.form.nameEn" class="adm-input" maxlength="20" /></label>
        <label class="adm-field"><span>{{ t('中文说明') }}</span><input v-model="editor.form.summaryZh" class="adm-input" maxlength="80" /></label>
        <label class="adm-field"><span>{{ t('英文说明') }}</span><input v-model="editor.form.summaryEn" class="adm-input" maxlength="80" /></label>
        <label class="adm-field"><span>{{ t('排序') }}</span><input v-model.number="editor.form.sortOrder" class="adm-input" type="number" min="0" max="10000" /></label>
        <label class="adm-field adm-field-check"><input v-model="editor.form.enabled" type="checkbox" class="adm-check" /><span>{{ t('启用') }}</span></label>
        <label class="adm-field adm-field-wide"><span>{{ t('正文') }}</span><textarea v-model="editor.form.prompt" class="adm-textarea" rows="8" :maxlength="maxPrompt(editor.scope)" /></label>
        <label class="adm-field adm-field-wide"><span>{{ t('开场白（每行一条，最多四条）') }}</span><textarea v-model="editor.startersText" class="adm-textarea" rows="4" /></label>
      </div>
      <template #footer>
        <button type="button" class="adm-btn" :disabled="Boolean(busy)" @click="editor = null">{{ t('取消') }}</button>
        <button type="button" class="adm-btn" :disabled="Boolean(busy)" @click="openTestFromEditor">{{ t('试运行') }}</button>
        <button type="button" class="adm-btn adm-btn-primary" :disabled="Boolean(busy)" @click="saveEditor">{{ busy === 'save' ? t('保存中…') : t('保存修改') }}</button>
      </template>
    </AdminDrawer>

    <AdminDrawer
      v-if="tester"
      :title="t('试运行')"
      :subtitle="SCOPE_LABEL[tester.scope]"
      :busy="busy === 'test'"
      :message="testerFeedback"
      @close="tester = null"
    >
      <label class="adm-field"><span>{{ t('正文') }}</span><textarea v-model="tester.prompt" class="adm-textarea" rows="8" :maxlength="maxPrompt(tester.scope)" /></label>
      <label class="adm-field" style="margin-top: 12px"><span>{{ t('测试消息') }}</span><textarea v-model="tester.message" class="adm-textarea" rows="3" maxlength="10000" /></label>
      <div v-if="tester.reply" class="adm-note" style="margin-top: 12px"><strong>{{ t('回复') }}</strong><pre class="adm-pre">{{ tester.reply }}</pre></div>
      <template #footer>
        <button type="button" class="adm-btn" :disabled="Boolean(busy)" @click="tester = null">{{ t('关闭') }}</button>
        <button type="button" class="adm-btn adm-btn-primary" :disabled="Boolean(busy)" @click="runTest">{{ busy === 'test' ? t('运行中…') : t('运行') }}</button>
      </template>
    </AdminDrawer>

    <AdminDrawer
      v-if="history"
      :title="t('历史版本')"
      :busy="busy === 'history'"
      :message="historyFeedback"
      @close="history = null"
    >
      <p v-if="!history.versions.length" class="adm-empty">{{ t('还没有历史版本。') }}</p>
      <div v-for="version in history.versions" :key="version.id" class="adm-setting-group">
        <div class="adm-card-sub">v{{ version.version }} · {{ version.editor }} · {{ adminWhen(version.createdAt) }}</div>
        <pre class="adm-pre">{{ version.prompt }}</pre>
      </div>
      <template #footer>
        <button type="button" class="adm-btn" :disabled="Boolean(busy)" @click="history = null">{{ t('关闭') }}</button>
      </template>
    </AdminDrawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import AdminDrawer from '../ui/AdminDrawer.vue';
import { adminApi, adminWhen, errorMessage, type FeedbackMessage } from '../../lib/admin';
import { t } from '../../lib/i18n';

type PresetScope = 'chat' | 'optimize-image' | 'optimize-video' | 'optimize-music';
interface PromptPreset {
  id: string; scope: PresetScope; nameZh: string; nameEn: string;
  summaryZh: string; summaryEn: string; prompt: string; starters: string;
  enabled: boolean; sortOrder: number; builtinKey: string; version: number;
}
interface PresetVersion { id: string; version: number; prompt: string; editor: string; createdAt: number }
interface PresetForm {
  nameZh: string; nameEn: string; summaryZh: string; summaryEn: string;
  prompt: string; starters: string[]; enabled: boolean; sortOrder: number;
}
interface EditorState { id: string; scope: PresetScope; form: PresetForm; startersText: string }
interface TesterState { scope: PresetScope; prompt: string; message: string; reply: string }
interface HistoryState { id: string; versions: PresetVersion[] }

const chatScope: PresetScope = 'chat';
const scopes: PresetScope[] = ['chat', 'optimize-image', 'optimize-video', 'optimize-music'];
const SCOPE_LABEL: Record<PresetScope, string> = {
  chat: t('对话角色'), 'optimize-image': t('图像优化风格'),
  'optimize-video': t('视频优化风格'), 'optimize-music': t('音乐优化风格'),
};
const data = ref<Record<PresetScope, PromptPreset[]>>({ chat: [], 'optimize-image': [], 'optimize-video': [], 'optimize-music': [] });
const grouped = computed(() => data.value);
const loaded = ref(false);
const loading = ref(true);
const busy = ref('');
const error = ref('');
const message = ref<FeedbackMessage>(null);
const editor = ref<EditorState | null>(null);
const editorError = ref('');
const tester = ref<TesterState | null>(null);
const testerError = ref('');
const history = ref<HistoryState | null>(null);
const historyError = ref('');
const editorFeedback = computed<FeedbackMessage>(() => editorError.value ? { tone: 'error', text: editorError.value } : null);
const testerFeedback = computed<FeedbackMessage>(() => testerError.value ? { tone: 'error', text: testerError.value } : null);
const historyFeedback = computed<FeedbackMessage>(() => historyError.value ? { tone: 'error', text: historyError.value } : null);

function emptyForm(): PresetForm {
  return { nameZh: '', nameEn: '', summaryZh: '', summaryEn: '', prompt: '', starters: [], enabled: true, sortOrder: 0 };
}
function maxPrompt(_scope: PresetScope) { return 4000; }
function decodeStarters(value: string) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}
async function loadScope(scope: PresetScope) {
  const result = await adminApi<{ presets: PromptPreset[] }>(`/api/admin/prompt-presets?scope=${encodeURIComponent(scope)}`);
  data.value = { ...data.value, [scope]: result.presets ?? [] };
}
async function loadAll() {
  loading.value = true;
  try {
    await Promise.all(scopes.map(loadScope));
    loaded.value = true;
    error.value = '';
  } catch (failure) { error.value = errorMessage(failure, '加载失败。'); }
  finally { loading.value = false; }
}
function openCreate(scope: PresetScope) {
  tester.value = null; history.value = null; editorError.value = '';
  editor.value = { id: '', scope, form: emptyForm(), startersText: '' };
  message.value = null;
}
function openEdit(preset: PromptPreset) {
  tester.value = null; history.value = null; editorError.value = '';
  const starters = decodeStarters(preset.starters);
  editor.value = {
    id: preset.id, scope: preset.scope,
    form: {
      nameZh: preset.nameZh, nameEn: preset.nameEn, summaryZh: preset.summaryZh, summaryEn: preset.summaryEn,
      prompt: preset.prompt, starters, enabled: preset.enabled, sortOrder: preset.sortOrder,
    },
    startersText: starters.join('\n'),
  };
}
function openTest(preset: PromptPreset) {
  editor.value = null; history.value = null; testerError.value = '';
  tester.value = { scope: preset.scope, prompt: preset.prompt, message: '', reply: '' };
}
function openTestFromEditor() {
  const current = editor.value;
  if (!current) return;
  history.value = null; testerError.value = '';
  tester.value = { scope: current.scope, prompt: current.form.prompt, message: '', reply: '' };
}
async function saveEditor() {
  const current = editor.value;
  if (!current) return;
  const form = current.form;
  form.starters = current.startersText.split('\n').map(line => line.trim()).filter(Boolean);
  busy.value = 'save'; editorError.value = ''; message.value = null;
  try {
    const body = JSON.stringify({ ...form, scope: current.scope });
    if (current.id) {
      await adminApi(`/api/admin/prompt-presets/${encodeURIComponent(current.id)}`, { method: 'PUT', body });
    } else {
      await adminApi('/api/admin/prompt-presets', { method: 'POST', body });
    }
    message.value = { tone: 'ok', text: current.id ? t('预设已更新。') : t('预设已新增。') };
    editor.value = null;
    await loadScope(current.scope);
  } catch (failure) { editorError.value = errorMessage(failure, '保存失败。'); }
  finally { busy.value = ''; }
}
async function remove(preset: PromptPreset) {
  if (!window.confirm(t('确认删除该预设？'))) return;
  busy.value = 'delete'; message.value = null;
  try {
    await adminApi(`/api/admin/prompt-presets/${encodeURIComponent(preset.id)}`, { method: 'DELETE' });
    message.value = { tone: 'ok', text: t('预设已删除。') };
    await loadScope(preset.scope);
  } catch (failure) { message.value = { tone: 'error', text: errorMessage(failure, '删除失败。') }; }
  finally { busy.value = ''; }
}
async function restore(preset: PromptPreset) {
  if (!window.confirm(t('确认恢复为内置默认文案？当前修改会被覆盖，历史版本仍会保留。'))) return;
  busy.value = 'restore'; message.value = null;
  try {
    await adminApi(`/api/admin/prompt-presets/${encodeURIComponent(preset.id)}`, { method: 'POST', body: JSON.stringify({ action: 'restore' }) });
    message.value = { tone: 'ok', text: t('预设已恢复默认。') };
    await loadScope(preset.scope);
  } catch (failure) { message.value = { tone: 'error', text: errorMessage(failure, '恢复失败。') }; }
  finally { busy.value = ''; }
}
async function openHistory(preset: PromptPreset) {
  editor.value = null; tester.value = null; historyError.value = '';
  history.value = { id: preset.id, versions: [] };
  busy.value = 'history';
  try {
    const result = await adminApi<{ versions: PresetVersion[] }>(`/api/admin/prompt-presets/${encodeURIComponent(preset.id)}/history`);
    if (history.value?.id === preset.id) history.value.versions = result.versions ?? [];
  } catch (failure) { historyError.value = errorMessage(failure, '加载失败。'); }
  finally { busy.value = ''; }
}
async function runTest() {
  const current = tester.value;
  if (!current) return;
  if (!current.message.trim()) { testerError.value = t('请输入测试消息。'); return; }
  busy.value = 'test'; testerError.value = ''; current.reply = '';
  try {
    const result = await adminApi<{ reply: string }>('/api/admin/prompt-presets/test', {
      method: 'POST', body: JSON.stringify({ prompt: current.prompt, message: current.message }),
    });
    current.reply = result.reply || t('模型返回了空回复。');
  } catch (failure) { testerError.value = errorMessage(failure, '试运行失败。'); }
  finally { busy.value = ''; }
}
onMounted(loadAll);
</script>
