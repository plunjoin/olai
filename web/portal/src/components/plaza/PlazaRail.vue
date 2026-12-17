<template>
  <aside class="plaza-rail" :aria-label="t('主导航')">
    <AppRail :user="user">
      <template #settings>
        <RouterLink
          class="app-rail-btn"
          :class="{ 'is-active': route.name === 'settings' }"
          to="/settings"
          :aria-label="t('设置')"
          :aria-current="route.name === 'settings' ? 'page' : undefined"
          :data-tip="t('设置')"
        >
          <SettingsIcon :size="20" :stroke-width="1.7" />
        </RouterLink>
      </template>
    </AppRail>
  </aside>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { Settings as SettingsIcon } from 'lucide-vue-next';
import AppRail from '../AppRail.vue';
import { t } from '../../lib/i18n';
import type { Account } from '../../lib/account';

withDefaults(defineProps<{ user?: Account | null }>(), { user: null });
const route = useRoute();
</script>
