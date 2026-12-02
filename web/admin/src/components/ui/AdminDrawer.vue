<template>
  <Teleport to="body">
    <div class="adm-drawer-backdrop" role="presentation" @click.self="requestClose">
      <section
        ref="panel"
        class="adm-drawer"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        @keydown="onKeydown"
      >
        <header class="adm-drawer-head">
          <div>
            <h2 :id="titleId">{{ title }}</h2>
            <p v-if="subtitle" class="adm-card-sub">{{ subtitle }}</p>
          </div>
          <button type="button" class="adm-btn adm-btn-sm adm-drawer-close" :disabled="busy" :aria-label="t('关闭')" @click="requestClose"><span aria-hidden="true">×</span></button>
        </header>
        <div class="adm-drawer-body">
          <p v-if="message" class="adm-feedback" :data-tone="message.tone" role="status">{{ message.text }}</p>
          <slot />
        </div>
        <footer v-if="$slots.footer" class="adm-drawer-foot">
          <slot name="footer" />
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, useId } from 'vue';
import { t } from '../../lib/i18n';
import type { FeedbackMessage } from '../../lib/admin';

const props = withDefaults(defineProps<{
  title: string;
  subtitle?: string;
  busy?: boolean;
  message?: FeedbackMessage;
}>(), {
  subtitle: '',
  busy: false,
  message: null,
});

const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement | null>(null);
const titleId = `adm-drawer-${useId()}`;
let restoreFocus: HTMLElement | null = null;

function requestClose() {
  if (!props.busy) emit('close');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation();
    requestClose();
    return;
  }
  if (event.key !== 'Tab' || !panel.value) return;
  const focusable = Array.from(
    panel.value.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'),
  ).filter(element => element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.value)) {
    event.preventDefault();
    first.focus();
  }
}

onMounted(() => {
  restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  panel.value?.focus();
});
onUnmounted(() => restoreFocus?.focus());
</script>
