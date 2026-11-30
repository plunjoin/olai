<template>
  <header class="plaza-topbar">
    <div class="plaza-search" :class="{ 'has-tags': selectedTags.length }">
      <Search :size="18" stroke-width="1.8" />
      <span v-for="tag in selectedTags" :key="tag" class="plaza-search-chip">
        <span>#{{ tag }}</span>
        <button type="button" :aria-label="t('移除标签：{tag}', { tag })" @click="emit('removeTag', tag)"><X :size="12" /></button>
      </span>
      <input
        :value="search"
        type="search"
        :aria-label="t('搜索作品')"
        :placeholder="t('搜索作品、风格或提示词，输入 # 标签后回车')"
        @input="emit('update:search', ($event.target as HTMLInputElement).value)"
        @keydown.enter.prevent="emit('commitTags')"
      />
      <button v-if="search || selectedTags.length" type="button" class="plaza-search-clear" :aria-label="t('清除搜索')" @click="emit('clearSearch')"><X :size="15" /></button>
    </div>
    <div class="plaza-topbar-actions">
      <RouterLink v-if="user" class="plaza-topbar-account" to="/account" :aria-label="t('我的账号 · {name}', { name: accountName })">
        <AccountAvatar :name="accountName" :avatar="user.avatar" :size="28" />
        <span>{{ accountName }}</span>
      </RouterLink>
      <RouterLink v-else class="plaza-topbar-login" to="/login">{{ t('登录') }}</RouterLink>
    </div>
  </header>

  <nav v-if="!detailOpen || !narrow" class="plaza-tabs" :aria-label="t('作品筛选')">
    <div class="plaza-tab-list" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        role="tab"
        :aria-selected="filter === tab.key"
        :class="{ 'is-active': filter === tab.key }"
        @click="emit('changeFilter', tab.key)"
      >{{ tab.label }}<span v-if="tab.key === 'favorites' && favoriteTotal" class="plaza-tab-count">{{ favoriteTotal }}</span></button>
    </div>
    <form v-if="folderPending" class="plaza-folder-picker" @submit.prevent="emit('saveFolder')">
      <span>{{ t('收藏到') }}</span>
      <select :aria-label="t('选择收藏分类')" @change="emit('chooseFolder', ($event.target as HTMLSelectElement).value)">
        <option value="">{{ t('未分类') }}</option>
        <option v-for="folder in folders" :key="folder.id" :value="folder.id">{{ folder.name }}</option>
      </select>
      <input :value="folderName" maxlength="24" :aria-label="t('新分类名称')" :placeholder="t('新建分类')" @input="emit('update:folderName', ($event.target as HTMLInputElement).value)" />
      <button type="submit">{{ t('创建') }}</button>
    </form>
    <div class="plaza-sort" role="group" :aria-label="t('作品排序')">
      <button type="button" :class="{ 'is-active': sort === 'new' }" :aria-pressed="sort === 'new'" @click="emit('changeSort', 'new')"><Clock3 :size="14" />{{ t('最新') }}</button>
      <button type="button" :class="{ 'is-active': sort === 'hot' }" :aria-pressed="sort === 'hot'" @click="emit('changeSort', 'hot')"><Flame :size="14" />{{ t('最热') }}</button>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { Clock3, Flame, Search, X } from 'lucide-vue-next';
import AccountAvatar from '../AccountAvatar.vue';
import type { Account } from '../../lib/account';
import type { GallerySort } from '../../lib/gallery';
import type { FavoriteFolder } from '../../lib/people';
import { t } from '../../lib/i18n';

type Filter = 'all' | 'image' | 'video' | 'music' | 'favorites';

defineProps<{
  search: string;
  selectedTags: readonly string[];
  user: Account | null;
  accountName: string;
  detailOpen: boolean;
  narrow: boolean;
  tabs: readonly { key: Filter; label: string }[];
  filter: Filter;
  favoriteTotal: number;
  folderPending: boolean;
  folders: readonly FavoriteFolder[];
  folderName: string;
  sort: GallerySort;
}>();

const emit = defineEmits<{
  'update:search': [value: string];
  'update:folderName': [value: string];
  removeTag: [tag: string];
  commitTags: [];
  clearSearch: [];
  changeFilter: [filter: Filter];
  chooseFolder: [folder: string];
  saveFolder: [];
  changeSort: [sort: GallerySort];
}>();
</script>
