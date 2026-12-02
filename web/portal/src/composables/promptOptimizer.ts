import { ref } from 'vue';
import { optimizePrompt as callOptimize, type OptimizeKind } from '../lib/promptOptimizer';
import type { ChatPreset } from '../lib/presets';
import { t } from '../lib/i18n';

/**
 * Prompt rewriting for one composer. The rewrite is a suggestion only: the
 * caller accepts it into the composer or discards it, and nothing is generated
 * on the server.
 */
export function usePromptOptimizer() {
  /** A rewrite is in flight. */
  const optimizing = ref(false);
  /** The rewritten prompt waiting for the user to accept or discard it. */
  const optimizedPrompt = ref('');
  /** The last failure, shown next to the composer. */
  const optimizeError = ref('');

  /** Rewrite a prompt for a creation model. Returns the new text, or ''. */
  async function optimize(text: string, kind: OptimizeKind, style?: ChatPreset | null): Promise<string> {
    const source = text.trim();
    if (!source || optimizing.value) return '';
    optimizing.value = true;
    optimizeError.value = '';
    // Drop any earlier rewrite so the panel never mixes a stale result with a
    // fresh failure.
    optimizedPrompt.value = '';
    try {
      const rewritten = await callOptimize({ text: source, kind, styleId: style?.id });
      if (!rewritten) {
        optimizeError.value = t('优化失败，请重试。');
        return '';
      }
      optimizedPrompt.value = rewritten;
      return rewritten;
    } catch (error) {
      optimizeError.value = t(error instanceof Error ? error.message : '优化失败，请重试。');
      return '';
    } finally {
      optimizing.value = false;
    }
  }

  /** Take the rewritten prompt and clear the preview. */
  function acceptOptimized(): string {
    const rewritten = optimizedPrompt.value;
    optimizedPrompt.value = '';
    optimizeError.value = '';
    return rewritten;
  }

  /** Drop the rewritten prompt and keep the user's own text. */
  function discardOptimized() {
    optimizedPrompt.value = '';
    optimizeError.value = '';
  }

  return { optimizing, optimizedPrompt, optimizeError, optimize, acceptOptimized, discardOptimized };
}
