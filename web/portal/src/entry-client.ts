import { createApp } from 'vue';
import App from './App.vue';
import { createAppRouter } from './router';
import { setLocale, type Locale } from './lib/i18n';
import './styles/index.css';

const bootstrapElement = document.getElementById('__WF_BOOTSTRAP__');
const props: Record<string, unknown> = bootstrapElement ? JSON.parse(bootstrapElement.textContent || '{}') : {};
if (props.locale === 'en' || props.locale === 'zh-CN') setLocale(props.locale as Locale);

const router = createAppRouter();
const app = createApp(App);
app.use(router);
app.provide('bootstrap', props);
router.isReady().then(() => app.mount('#root'));
