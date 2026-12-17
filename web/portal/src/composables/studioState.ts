// Shared studio state. The chat, generation, video and music modules all
// read and write these refs; studio.ts re-exports them.
import { computed, ref, shallowRef } from 'vue';
import { publicServiceError } from '../lib/api';
import type { AccountState } from '../lib/account';
import type { Asset, Conversation, MediaKind, PublicModel, Settings } from '../lib/types';
import { DEFAULT_SETTINGS } from '../lib/types';
import { put } from '../lib/storage';
import { DEFAULT_STATUS, type StatusState } from '../lib/status';
import { t } from '../lib/i18n';
import { leakedTitle } from '../lib/titles';
import { notify } from './ui';

export const ready = ref(false);
export const loadError = ref('');
export const account = ref<AccountState>({ user: null, generationLimit: 1 });
export const settings = ref<Settings>({ ...DEFAULT_SETTINGS });
export { memoryState } from './memory';
export const conversations = ref<Conversation[]>([]);
export const assets = ref<Asset[]>([]);
export const activeId = ref('');
export const chatBusy = ref(false);
export const syncing = ref(false);
export const syncFailures = ref<string[]>([]);
export const modelCatalog = ref<PublicModel[]>([]);
export const modelSelection = ref<Record<string, string>>({});
export const aligningIds = ref<string[]>([]);
/** Works whose publish/withdraw request is in flight. */
export const visibilityBusyIds = ref<string[]>([]);
export const status = ref<StatusState>({ ...DEFAULT_STATUS });
export const creating = ref<Record<string, boolean>>({});
export const activeConversation = computed(() => conversations.value.find(item => item.id === activeId.value));
export const completedCount = computed(() => assets.value.filter(asset => asset.status === 'completed').length);
export const modelsFor = (kind: MediaKind | 'chat') => modelCatalog.value.filter(model => model.kind === kind);
export const activeAssets = (kind: MediaKind) => assets.value.filter(asset => asset.kind === kind);
export const kindBusy = (kind: MediaKind) => assets.value.some(asset => asset.kind === kind && asset.status === 'pending');

export const chatController = shallowRef<AbortController | null>(null);
export const jobs = new Map<string, AbortController>();
export const videoCoverAttempts = new Set<string>();

export const errorText = (error: unknown) => t(publicServiceError(error instanceof Error ? error.message : '发生未知错误，请重试。'));
export const persistError = (error: unknown) => notify(t('保存失败：{detail} 请下载重要内容备份。', { detail: errorText(error) }));

export function saveConversation(conversation: Conversation, persist = true) {
  conversations.value = [conversation, ...conversations.value.filter(item => item.id !== conversation.id)].sort((a, b) => b.updatedAt - a.updatedAt);
  if (persist) void put('conversations', conversation).catch(persistError);
}

export async function saveAsset(asset: Asset) {
  // Completion and cover updates are built from copies captured earlier. Keep a
  // title that was edited or generated while the work was still in flight.
  const current = assets.value.find(item => item.id === asset.id);
  // An instruction echo is not a name, so a later save may drop it. A real title
  // is kept when an in-flight update was copied before the title arrived.
  if (!asset.title && current?.title && !leakedTitle(current.title)) asset = { ...asset, title: current.title };
  assets.value = [asset, ...assets.value.filter(item => item.id !== asset.id)].sort((a, b) => b.createdAt - a.createdAt);
  try { await put('assets', asset); } catch (error) { persistError(error); }
}

/** Conversations whose AI title request is still in flight. */
export const titleRequests = new Set<string>();
export function touchConversation(id?: string) {
  if (!id) return;
  const conversation = conversations.value.find(item => item.id === id);
  if (conversation) saveConversation({ ...conversation, updatedAt: Date.now() });
}

export const delay = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
});
