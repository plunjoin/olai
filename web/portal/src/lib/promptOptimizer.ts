import { request } from './api';
import { getLocale } from './i18n';

/** The creative targets the server can rewrite a prompt for. */
export type OptimizeKind = 'image' | 'video' | 'music' | 'chat';

/** Keep a prompt excerpt under a rune cap without splitting surrogate pairs. */
function clampRunes(value: string, max: number): string {
  const runes = Array.from(value);
  return runes.length > max ? runes.slice(0, max).join('') : value;
}

/**
 * Ask the server to rewrite a prompt into a richer one for the creation
 * models. The rewrite is free but rate limited. The caller decides whether to
 * keep the result; an empty string means the service had nothing to offer.
 */
export async function optimizePrompt(options: {
  text: string;
  kind: OptimizeKind;
  locale?: string;
  styleId?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const trimmed = options.text.trim();
  if (!trimmed) return '';
  const body = {
    kind: options.kind,
    text: clampRunes(trimmed, 4000),
    locale: options.locale || getLocale(),
    ...(options.styleId ? { styleId: options.styleId } : {}),
  };
  const response = await request('prompt/optimize', {
    method: 'POST',
    body: JSON.stringify(body),
    signal: options.signal,
  }, true);
  const data = await response.json();
  return typeof data?.optimized === 'string' ? data.optimized.trim() : '';
}
