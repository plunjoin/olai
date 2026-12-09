<template>
  <div class="plaza-shell profile-shell settings-page">
    <div v-if="toastText" class="toast" role="status">
      <CircleAlert :size="17" /><span>{{ toastText }}</span>
      <button :aria-label="t('关闭通知')" @click="clearToast"><X :size="15" /></button>
    </div>
    <PlazaRail :user="me" :short-film="shortFilm" />
    <div class="plaza-main">
      <main class="profile-main settings-main">
        <header class="settings-head">
          <h1>{{ t('设置') }}</h1>
          <p>{{ t('主页、私信提醒和创作偏好都在这里。') }}</p>
        </header>

        <div class="profile-content">
          <p v-if="accountError" class="profile-notice" role="alert">{{ accountError }}</p>

          <div class="account-columns">
            <div class="account-column">
              <section class="account-card">
                <div class="account-card-head"><h2>{{ t('创作服务') }}</h2></div>
                <p class="account-note">{{ t('连接由服务端统一管理，无需在浏览器配置。') }}</p>
                <div class="account-sync-actions">
                  <button type="button" class="secondary-button" :disabled="checking" @click="checkConnection">{{ checking ? t('正在检查…') : t('检查连接') }}</button>
                </div>
              </section>

              <section class="account-card">
                <div class="account-card-head"><h2>{{ t('对话偏好') }}</h2></div>
                <label class="settings-range">
                  <span class="settings-range-label">{{ t('创造性') }} <strong>{{ temperatureLabel }}</strong></span>
                  <input v-model.number="draft.temperature" type="range" min="0" max="2" step="0.1" :aria-label="t('创造性')" />
                </label>
                <div class="account-sync-actions">
                  <button type="button" class="secondary-button" @click="savePreferences">{{ t('保存设置') }}</button>
                </div>
              </section>

              <section class="account-card">
                <div class="account-card-head"><h2>{{ t('语言') }}</h2></div>
                <p class="account-note">{{ t('默认跟随设备语言，也可以固定为某一种。') }}</p>
                <div class="language-options" role="radiogroup" :aria-label="t('语言')">
                  <button
                    v-for="option in languageOptions"
                    :key="option.value"
                    type="button"
                    role="radio"
                    :aria-checked="preference === option.value"
                    class="language-option"
                    :class="{ 'is-selected': preference === option.value }"
                    @click="chooseLanguage(option.value)"
                  >
                    <span>{{ option.label }}</span>
                    <Check v-if="preference === option.value" :size="15" />
                  </button>
                </div>
              </section>

              <div class="privacy-note">
                <ShieldCheck :size="20" />
                <div>
                  <strong>{{ t('留住每一步灵感') }}</strong>
                  <p>{{ t('会话、作品与关联歌词保存在{target}，可随时下载。', { target: me ? t('你的账号') : t('当前浏览器') }) }}</p>
                </div>
              </div>
            </div>

            <div class="account-column">
              <p v-if="loading" class="profile-status">{{ t('正在打开设置…') }}</p>
              <section v-else-if="!me" class="account-card">
                <div class="account-card-head"><h2>{{ t('个人主页与隐私') }}</h2></div>
                <p class="account-note">{{ t('登录后可以设置主页、私信和提醒。') }}</p>
                <div class="account-sync-actions">
                  <RouterLink class="secondary-button" to="/login?next=%2Fsettings">{{ t('去登录') }}</RouterLink>
                </div>
              </section>
              <section v-else-if="privacyReady" class="account-card">
                <div class="account-card-head"><h2>{{ t('个人主页与隐私') }}</h2><span>{{ t('游客也可访问你的主页') }}</span></div>
                <p class="account-note">{{ t('主页地址、简介和下面的开关决定别人能看到什么。关闭后对应内容不再出现，也不会提示已隐藏。') }}</p>
                <label class="account-privacy-field">{{ t('主页地址') }}<input v-model="privacy.handle" maxlength="20" :aria-label="t('主页地址')" placeholder="river" /></label>
                <label class="account-privacy-field">{{ t('简介') }}<textarea v-model="privacy.bio" maxlength="160" :aria-label="t('简介')" /></label>
                <label class="account-privacy-field">{{ t('个人网址') }}<input v-model="privacy.website" maxlength="200" :aria-label="t('个人网址')" placeholder="https://" /></label>
                <CheckboxGroup
                  v-model="privacyVisibility"
                  class-name="account-privacy-switches"
                  :aria-label="t('个人主页可见性')"
                  :options="privacyOptions"
                />
                <MessageSettings
                  v-model="messageSettings"
                  :permissions="messagePermissions"
                  :permission-label="t('谁可以给我发私信')"
                  :channels-label="t('提醒')"
                  :disabled="privacyBusy"
                  :palette="messagePalette"
                />
                <div class="account-sync-actions">
                  <button type="button" class="secondary-button" :disabled="privacyBusy" @click="savePrivacy">{{ privacyBusy ? t('保存中…') : t('保存隐私设置') }}</button>
                  <RouterLink v-if="privacy.handle" class="secondary-button" :to="`/u/${privacy.handle}`">{{ t('查看我的主页') }}</RouterLink>
                  <RouterLink class="secondary-button" to="/account">{{ t('编辑资料') }}</RouterLink>
                </div>
                <p v-if="privacyNote" class="account-status" role="status">{{ privacyNote }}</p>
              </section>
            </div>
          </div>

          <template v-if="!loading">
            <MemoryPanel :cloud="Boolean(me)" variant="account" />
            <RolePanel :cloud="Boolean(me)" variant="account" />
          </template>
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { CheckboxGroup } from 'familiar-vue/forms';
import { MessageSettings, type MessageSettingsValue } from 'familiar-vue/messages';
import { Check, CircleAlert, ShieldCheck, X } from 'lucide-vue-next';
import MemoryPanel from '../components/MemoryPanel.vue';
import RolePanel from '../components/RolePanel.vue';
import PlazaRail from '../components/plaza/PlazaRail.vue';
import { accountRequest, type Account } from '../lib/account';
import { changeSettings } from '../composables/studio';
import { clearToast, notify, toastText } from '../composables/ui';
import { getLocalePreference, LOCALES, matchLocale, setLocalePreference, t, type LocalePreference } from '../lib/i18n';
import { getMyProfile, saveMyProfile, type MessagePermission, type PrivacySettings } from '../lib/people';
import { invalidateStatus, loadStatus } from '../lib/status';
import { loadSettings } from '../lib/storage';
import { DEFAULT_SETTINGS, type Settings } from '../lib/types';

const me = ref<Account | null>(null);
const shortFilm = ref(false);
const loading = ref(true);
const accountError = ref('');
const checking = ref(false);
const privacyReady = ref(false);
const privacyBusy = ref(false);
const privacyNote = ref('');
const draft = ref<Settings>(typeof window === 'undefined' ? { ...DEFAULT_SETTINGS } : loadSettings());
const preference = ref<LocalePreference>(typeof window === 'undefined' ? 'auto' : getLocalePreference());
const privacy = ref<PrivacySettings>({
  handle: '', bio: '', website: '', showWorks: true, showFavorites: false, showBio: true, showJoined: true, showFollows: true,
  allowMessages: true, messagePermission: 'everyone', notifyReply: true, notifyMention: true, notifyLike: true, notifySystem: true, banner: '',
});
const messagePalette = { ink: 'var(--plaza-ink, #1e1c19)', slab: '#fff', accent: 'var(--plaza-ink, #1e1c19)', accentInk: '#fff' };
const deviceTags = typeof navigator === 'undefined' ? [] : (navigator.languages?.length ? [...navigator.languages] : [navigator.language]);
const deviceLabel = LOCALES.find(item => item.code === matchLocale(deviceTags))?.label ?? '';
const languageOptions = computed<{ value: LocalePreference; label: string }[]>(() => [
  { value: 'auto', label: t('跟随设备（{language}）', { language: deviceLabel }) },
  ...LOCALES.map(item => ({ value: item.code as LocalePreference, label: item.label })),
]);
const temperatureLabel = computed(() => Number.isFinite(draft.value.temperature) ? draft.value.temperature.toFixed(1) : DEFAULT_SETTINGS.temperature.toFixed(1));
const messagePermissions = computed(() => [
  { value: 'everyone', label: t('任何人'), hint: t('任何登录的人都可以发私信。') },
  { value: 'followers', label: t('关注我的人'), hint: t('只有关注了你的人可以发私信。') },
  { value: 'following', label: t('我关注的人'), hint: t('只有你关注的人可以发私信。') },
  { value: 'mutual', label: t('互相关注'), hint: t('只有互相关注的人可以发私信。') },
  { value: 'none', label: t('禁止所有人'), hint: t('关闭私信。') },
]);
const messageSettings = computed<MessageSettingsValue>({
  get: () => ({
    permission: privacy.value.messagePermission || 'everyone',
    channels: [
      { id: 'reply', label: t('回复'), hint: t('有人评论了你的作品'), enabled: privacy.value.notifyReply },
      { id: 'mention', label: t('@我'), hint: t('有人在评论里提到你'), enabled: privacy.value.notifyMention },
      { id: 'like', label: t('收到的赞'), hint: t('有人收藏了你的作品'), enabled: privacy.value.notifyLike },
      { id: 'system', label: t('系统通知'), hint: t('账号与平台提醒'), enabled: privacy.value.notifySystem },
    ],
  }),
  set: value => {
    const enabled = (id: string, fallback: boolean) => value.channels.find(channel => channel.id === id)?.enabled ?? fallback;
    const permission: MessagePermission = (['everyone', 'followers', 'following', 'mutual', 'none'] as const).includes(value.permission as MessagePermission)
      ? value.permission as MessagePermission
      : 'everyone';
    privacy.value = {
      ...privacy.value,
      messagePermission: permission,
      allowMessages: permission !== 'none',
      notifyReply: enabled('reply', privacy.value.notifyReply),
      notifyMention: enabled('mention', privacy.value.notifyMention),
      notifyLike: enabled('like', privacy.value.notifyLike),
      notifySystem: enabled('system', privacy.value.notifySystem),
    };
  },
});
const privacyOptions = computed(() => [
  { value: 'showWorks', label: t('公开作品') },
  { value: 'showFavorites', label: t('公开收藏') },
  { value: 'showBio', label: t('公开简介与网址') },
  { value: 'showJoined', label: t('公开加入时间') },
  { value: 'showFollows', label: t('公开关注数') },
]);
const privacyVisibility = computed({
  get: () => privacyOptions.value.filter(option => privacy.value[option.value as keyof PrivacySettings]).map(option => option.value),
  set: values => {
    for (const option of privacyOptions.value) {
      privacy.value[option.value as keyof PrivacySettings] = values.includes(option.value) as never;
    }
  },
});

function chooseLanguage(value: LocalePreference) {
  if (value === preference.value) return;
  preference.value = value;
  setLocalePreference(value);
}
function savePreferences() {
  changeSettings({ ...draft.value }, true);
}
async function checkConnection() {
  if (checking.value) return;
  checking.value = true;
  try {
    invalidateStatus();
    const status = await loadStatus();
    notify(status.ready ? t('创作服务已连接。') : t('创作服务尚未就绪，请联系服务提供方。'));
  } catch (cause) {
    notify(cause instanceof Error ? cause.message : t('创作服务尚未就绪，请联系服务提供方。'));
  } finally {
    checking.value = false;
  }
}
async function savePrivacy() {
  privacyBusy.value = true;
  privacyNote.value = '';
  try {
    privacy.value = (await saveMyProfile(privacy.value)).profile;
    privacyNote.value = t('隐私设置已保存。');
  } catch (cause) {
    privacyNote.value = cause instanceof Error ? cause.message : t('隐私设置暂不可用，请稍后重试。');
  } finally {
    privacyBusy.value = false;
  }
}

onMounted(async () => {
  try {
    const state = await accountRequest('me');
    me.value = state.user;
    shortFilm.value = Boolean(state.shortFilm);
    if (state.user) {
      privacy.value = (await getMyProfile()).profile;
      privacyReady.value = true;
    }
  } catch (cause) {
    accountError.value = cause instanceof Error ? cause.message : t('账号服务暂不可用。');
  } finally {
    loading.value = false;
  }
});
</script>
