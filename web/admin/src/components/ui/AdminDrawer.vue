<template>
  <LibraryDrawer
    :labelled-by="titleId"
    :busy="busy"
    :class-name="`adm-drawer-host ${className}`.trim()"
    :side="side"
    :close-on-backdrop="closeOnBackdrop"
    :lock-scroll="lockScroll"
    @close="emit('close')"
  >
    <section class="adm-drawer" :data-side="side">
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
  </LibraryDrawer>
</template>

<script setup lang="ts">
import { useId } from 'vue';
import { Drawer as LibraryDrawer } from 'familiar-vue/drawer';
import { t } from '../../lib/i18n';
import type { FeedbackMessage } from '../../lib/admin';

const props = withDefaults(defineProps<{
  title: string;
  subtitle?: string;
  busy?: boolean;
  message?: FeedbackMessage;
  className?: string;
  side?: 'left' | 'right' | 'top' | 'bottom';
  closeOnBackdrop?: boolean;
  lockScroll?: boolean;
}>(), {
  subtitle: '',
  busy: false,
  message: null,
  className: '',
  side: 'right',
  closeOnBackdrop: true,
  lockScroll: true,
});

const emit = defineEmits<{ close: [] }>();
const titleId = `adm-drawer-${useId()}`;

function requestClose() {
  if (!props.busy) emit('close');
}
</script>
