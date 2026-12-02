<template>
  <section :class="variant === 'account' ? 'account-card account-memory role-panel' : 'settings-section memory-section role-panel'">
    <div v-if="variant === 'account'" class="account-card-head">
      <h2><UserRound :size="16" />{{ t('我的角色') }}</h2>
      <span v-if="cloud">{{ roleState.roles.length }} / {{ roleState.limit }}</span>
    </div>
    <h3 v-else>
      <UserRound :size="16" />{{ t('我的角色') }}
      <span v-if="cloud" class="memory-count">{{ roleState.roles.length }} / {{ roleState.limit }}</span>
    </h3>
    <p :class="variant === 'account' ? 'account-note' : 'muted'">{{ t('写下只属于你的对话角色，只有你能看到和使用。') }}</p>

    <div v-if="!cloud" class="memory-guest">
      <LockKeyhole :size="19" />
      <div class="memory-guest-copy">
        <strong>{{ t('登录后创建我的角色') }}</strong>
        <p>{{ t('角色保存在你的账号里，换设备也能继续使用。') }}</p>
      </div>
      <a class="secondary-button memory-login" href="/login?next=%2Fchat">{{ t('去登录') }}</a>
    </div>

    <template v-else>
      <div v-if="roleLoading" class="memory-loading">{{ t('正在加载角色…') }}</div>
      <div v-else-if="!roleLoaded" class="memory-error" role="alert">
        <span>{{ roleError }}</span>
        <button type="button" class="memory-retry" @click="loadRolesData">{{ t('重试') }}</button>
      </div>
      <template v-else>
        <div v-if="roleError" class="memory-error" role="alert">
          <span>{{ roleError }}</span>
          <button type="button" class="memory-retry" @click="loadRolesData">{{ t('重试') }}</button>
        </div>

        <form class="memory-add role-add" @submit.prevent="addRole">
          <input v-model.trim="newName" :maxlength="20" :placeholder="t('角色名称（最多 20 字）')" :aria-label="t('角色名称')" :disabled="roleBusy || atLimit" />
          <textarea v-model="newPrompt" :maxlength="roleState.maxLength" rows="2" :placeholder="t('例如：你是我的写作搭档，回答简洁直接。')" :aria-label="t('角色正文')" :disabled="roleBusy || atLimit"></textarea>
          <div class="role-form-actions">
            <span class="memory-hint">{{ newRuneCount }} / {{ roleState.maxLength }} · {{ t('还可创建 {n} 个', { n: Math.max(0, roleState.limit - roleState.roles.length) }) }}</span>
            <button class="secondary-button" type="submit" :disabled="roleBusy || atLimit || !newName.trim() || !newPrompt.trim() || newRuneCount > roleState.maxLength">{{ addingRole ? t('处理中…') : t('创建角色') }}</button>
          </div>
        </form>
        <p v-if="atLimit" class="memory-hint">{{ t('角色数量已达上限（{n} 个），请先删除不再需要的角色。', { n: roleState.limit }) }}</p>

        <ul v-if="roleState.roles.length" class="memory-list">
          <li v-for="item in roleState.roles" :key="item.id" class="memory-item" :class="{ 'is-editing': editingId === item.id }">
            <template v-if="editingId === item.id">
              <input v-model.trim="editingName" :maxlength="20" :aria-label="t('角色名称')" />
              <textarea v-model="editingPrompt" :maxlength="roleState.maxLength" rows="4" :aria-label="t('角色正文')"></textarea>
              <div class="memory-edit-actions">
                <span class="memory-edit-count">{{ editingRuneCount }} / {{ roleState.maxLength }}</span>
                <button type="button" class="secondary-button small" :disabled="roleBusy" @click="cancelEdit">{{ t('取消') }}</button>
                <button type="button" class="primary-button small" :disabled="roleBusy || !editingName.trim() || !editingPrompt.trim() || editingRuneCount > roleState.maxLength" @click="saveEdit(item)">{{ t('保存') }}</button>
              </div>
            </template>
            <template v-else>
              <div class="memory-item-body">
                <p class="role-name">{{ item.name }}</p>
                <p class="role-prompt">{{ item.prompt }}</p>
              </div>
              <div class="memory-item-actions">
                <button type="button" class="icon-button" :aria-label="t('编辑角色')" :title="t('编辑角色')" :disabled="roleBusy" @click="startEdit(item)"><Pencil :size="14" /></button>
                <button type="button" class="icon-button danger-hover" :aria-label="t('删除角色')" :title="t('删除角色')" :disabled="roleBusy" @click="removeRole(item)"><Trash2 :size="14" /></button>
              </div>
            </template>
          </li>
        </ul>
        <div v-else class="memory-empty">
          <Sparkles :size="16" />
          <p>{{ t('还没有我的角色。创建一个，然后在对话里选择它。') }}</p>
        </div>
        <p v-if="roleState.roles.length" class="memory-save-hint">{{ t('角色的修改会立即保存，并同步到对话选择器。') }}</p>
      </template>
    </template>
  </section>

  <AppDialog v-if="deleteTarget && cloud && variant === 'account'" labelled-by="delete-role-title" described-by="delete-role-description" class-name="action-dialog" @close="deleteTarget = null">
    <button class="icon-button dialog-close" :aria-label="t('关闭弹窗')" @click="deleteTarget = null"><X :size="18" /></button>
    <div class="dialog-emblem danger"><BrandLogo :size="58" /></div>
    <h2 id="delete-role-title">{{ t('删除这个角色？') }}</h2>
    <p id="delete-role-description">{{ t('删除后无法恢复，正在使用该角色的会话会改用默认角色。') }}</p>
    <div class="action-dialog-footer">
      <button type="button" class="secondary-button" :data-dialog-focus="true" @click="deleteTarget = null">{{ t('取消') }}</button>
      <button type="button" class="danger-button" :disabled="roleBusy" @click="confirmDelete"><Trash2 :size="16" />{{ t('删除角色') }}</button>
    </div>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { LockKeyhole, Pencil, Sparkles, Trash2, UserRound, X } from 'lucide-vue-next';
import AppDialog from './AppDialog.vue';
import BrandLogo from './BrandLogo.vue';
import { createRole, deleteRole, loadRoles, runeLength, updateRole, type UserRole } from '../lib/roles';
import { markRolesChanged, roleState } from '../composables/roles';
import { notify } from '../composables/ui';
import { t } from '../lib/i18n';

const props = withDefaults(defineProps<{ cloud?: boolean; variant?: 'settings' | 'account' }>(), {
  cloud: false,
  variant: 'settings',
});

const roleLoading = ref(false);
const roleLoaded = ref(false);
const roleBusy = ref(false);
const addingRole = ref(false);
const roleError = ref('');
const newName = ref('');
const newPrompt = ref('');
const editingId = ref('');
const editingName = ref('');
const editingPrompt = ref('');
const deleteTarget = ref<UserRole | null>(null);

const newRuneCount = computed(() => runeLength(newPrompt.value));
const editingRuneCount = computed(() => runeLength(editingPrompt.value));
const atLimit = computed(() => roleState.value.roles.length >= roleState.value.limit);

const roleText = (error: unknown) => t(error instanceof Error && error.message ? error.message : '角色操作失败，请重试。');

async function loadRolesData() {
  if (!props.cloud) return;
  roleLoading.value = true;
  roleError.value = '';
  try {
    roleState.value = await loadRoles();
    roleLoaded.value = true;
  } catch (error) {
    roleLoaded.value = false;
    roleError.value = roleText(error);
  } finally {
    roleLoading.value = false;
  }
}

async function addRole() {
  const name = newName.value.trim();
  const prompt = newPrompt.value.trim();
  if (!name || !prompt || roleBusy.value || atLimit.value) return;
  roleBusy.value = true;
  addingRole.value = true;
  roleError.value = '';
  try {
    const item = await createRole(name, prompt);
    roleState.value = { ...roleState.value, roles: [...roleState.value.roles, item] };
    newName.value = '';
    newPrompt.value = '';
    markRolesChanged();
    notify(t('角色已创建'));
  } catch (error) {
    roleError.value = roleText(error);
  } finally {
    roleBusy.value = false;
    addingRole.value = false;
  }
}

function startEdit(item: UserRole) {
  editingId.value = item.id;
  editingName.value = item.name;
  editingPrompt.value = item.prompt;
}

function cancelEdit() {
  editingId.value = '';
  editingName.value = '';
  editingPrompt.value = '';
}

async function saveEdit(item: UserRole) {
  const name = editingName.value.trim();
  const prompt = editingPrompt.value.trim();
  if (!name || !prompt || roleBusy.value) return;
  roleBusy.value = true;
  roleError.value = '';
  try {
    const updated = await updateRole(item.id, name, prompt);
    roleState.value = {
      ...roleState.value,
      roles: roleState.value.roles.map(entry => entry.id === item.id ? updated : entry),
    };
    cancelEdit();
    markRolesChanged();
    notify(t('角色已更新'));
  } catch (error) {
    roleError.value = roleText(error);
  } finally {
    roleBusy.value = false;
  }
}

async function removeRole(item: UserRole) {
  if (roleBusy.value) return;
  if (props.variant === 'account') {
    deleteTarget.value = item;
    return;
  }
  await confirmDelete(item);
}

async function confirmDelete(item?: UserRole) {
  const target = item ?? deleteTarget.value;
  deleteTarget.value = null;
  if (!target || roleBusy.value) return;
  roleBusy.value = true;
  roleError.value = '';
  try {
    await deleteRole(target.id);
    roleState.value = { ...roleState.value, roles: roleState.value.roles.filter(entry => entry.id !== target.id) };
    if (editingId.value === target.id) cancelEdit();
    markRolesChanged();
    notify(t('角色已删除'));
  } catch (error) {
    roleError.value = roleText(error);
  } finally {
    roleBusy.value = false;
  }
}

onMounted(() => { if (props.cloud) void loadRolesData(); });
</script>
