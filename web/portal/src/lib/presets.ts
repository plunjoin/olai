import { getLocale } from './i18n';

/** A public preset as exposed by the server. The prompt body is never sent. */
export interface ChatPreset {
  id: string;
  name: string;
  summary: string;
  starters: string[];
}

let cached: ChatPreset[] | null = null;
let inflight: Promise<ChatPreset[]> | null = null;

function sanitize(value: unknown): ChatPreset[] {
  if (!Array.isArray(value)) return [];
  const items: ChatPreset[] = [];
  for (const entry of value) {
    const raw = entry as Partial<ChatPreset>;
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^prs_[a-f0-9]{24}$/.test(raw.id)) continue;
    const starters = Array.isArray(raw.starters) ? raw.starters.filter((item): item is string => typeof item === 'string').slice(0, 4) : [];
    items.push({
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name : '',
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      starters,
    });
  }
  return items;
}

export function loadChatPresets(): Promise<ChatPreset[]> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = fetch(`/api/prompt-presets?scope=chat&locale=${encodeURIComponent(getLocale())}`, { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error('presets');
        const body = await response.json();
        const items = sanitize(body?.presets);
        cached = items;
        return items;
      })
      .catch(() => [] as ChatPreset[])
      .finally(() => { inflight = null; });
  }
  return inflight;
}
