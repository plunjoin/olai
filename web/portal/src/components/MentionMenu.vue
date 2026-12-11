<template>
  <div v-if="open" class="mention-menu" @mousedown.prevent>
    <p v-if="error" class="mention-menu-note" role="alert">{{ error }}</p>
    <p v-else-if="loading && !people.length" class="mention-menu-note">{{ t('正在查找…') }}</p>
    <p v-else-if="!people.length" class="mention-menu-note">{{ idle ? t('输入名字或主页地址') : t('没有找到可以 @ 的人') }}</p>
    <ul v-else role="listbox" :aria-label="t('提到某人')">
      <li v-for="(person, index) in people" :key="person.id" role="presentation">
        <button
          type="button"
          role="option"
          :aria-selected="index === active"
          :class="{ 'is-active': index === active }"
          @mouseenter="active = index"
          @click="emit('pick', person)"
        >
          <AccountAvatar :name="person.name" :avatar="person.avatar" :size="28" />
          <span>
            <strong>{{ person.name }}</strong>
            <small>@{{ person.id }}</small>
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import AccountAvatar from './AccountAvatar.vue';
import { t } from '../lib/i18n';
import type { ShareUser } from '../lib/people';

const props = defineProps<{ open: boolean; people: ShareUser[]; loading: boolean; error: string; idle?: boolean }>();
const emit = defineEmits<{ pick: [person: ShareUser] }>();

const active = ref(0);

watch(() => props.people, () => { active.value = 0; });

/** Arrow keys and Enter belong to the list while it is open. */
function onKey(event: KeyboardEvent): boolean {
  if (!props.open || !props.people.length) return false;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active.value = (active.value + step + props.people.length) % props.people.length;
    return true;
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    const person = props.people[active.value];
    if (person) emit('pick', person);
    return true;
  }
  return false;
}

defineExpose({ onKey });
</script>
