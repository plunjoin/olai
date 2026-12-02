<template>
  <AdminDrawer :title="t('修改后台密码')" :subtitle="t('修改后其他设备上的后台登录会立即失效；门户账号密码不受影响。')" :busy="busy" :message="message" @close="close">
    <form id="adm-password-form" class="adm-form" @submit.prevent="submit">
      <label class="adm-field">
        <span>{{ t('当前密码') }}</span>
        <input ref="currentInput" v-model="current" class="adm-input" type="password" name="current-password" autocomplete="current-password" required minlength="8" maxlength="128" :disabled="busy" />
      </label>
      <label class="adm-field">
        <span>{{ t('新密码') }}</span>
        <input v-model="next" class="adm-input" type="password" name="new-password" autocomplete="new-password" required minlength="8" maxlength="128" :disabled="busy" />
      </label>
      <label class="adm-field">
        <span>{{ t('确认新密码') }}</span>
        <input v-model="confirmation" class="adm-input" type="password" name="confirm-password" autocomplete="new-password" required minlength="8" maxlength="128" :disabled="busy" />
      </label>
    </form>
    <template #footer>
      <button type="button" class="adm-btn" :disabled="busy" @click="close">{{ t('完成') }}</button>
      <button type="submit" form="adm-password-form" class="adm-btn adm-btn-primary" :disabled="busy">{{ busy ? t('保存中…') : t('保存新密码') }}</button>
    </template>
  </AdminDrawer>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AdminDrawer from '../ui/AdminDrawer.vue';
import { t } from '../../lib/i18n';

const emit = defineEmits<{ close: [] }>();
const current = ref('');
const next = ref('');
const confirmation = ref('');
const currentInput = ref<HTMLInputElement | null>(null);
const busy = ref(false);
const message = ref<{ tone: 'ok' | 'error'; text: string } | null>(null);

function close() {
  if (!busy.value) emit('close');
}

async function submit() {
  if (busy.value) return;
  message.value = null;
  if (next.value.length < 8 || next.value.length > 128) {
    message.value = { tone: 'error', text: t('请输入 8–128 位新密码。') };
    return;
  }
  if (next.value !== confirmation.value) {
    message.value = { tone: 'error', text: t('两次输入的新密码不一致。') };
    return;
  }
  busy.value = true;
  try {
    const response = await fetch('/api/admin/auth/password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ currentPassword: current.value, password: next.value }),
    });
    if (response.status === 401) {
      window.location.reload();
      return;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(t(data?.error?.message || '保存失败，请稍后重试。'));
    current.value = '';
    next.value = '';
    confirmation.value = '';
    message.value = { tone: 'ok', text: t('密码已更新，其他后台会话已失效。') };
  } catch (failure) {
    message.value = { tone: 'error', text: failure instanceof Error ? failure.message : t('无法连接服务端，请稍后重试。') };
  } finally {
    busy.value = false;
  }
}

onMounted(() => currentInput.value?.focus());
</script>
