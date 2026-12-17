<template>
  <dialog ref="dialog" class="canvas-dialog" aria-labelledby="video-project-title" @close="emit('close')" @keydown.stop>
    <header>
      <h2 id="video-project-title">{{ t('视频画布项目') }}</h2>
      <button :aria-label="t('关闭')" @click="dialog?.close()"><X :size="18" /></button>
    </header>
    <div class="project-actions">
      <button class="canvas-primary" @click="emit('action', 'new')"><Plus :size="16" />{{ t('新建画布') }}</button>
      <button @click="emit('action', 'rename')"><Pencil :size="15" />{{ t('重命名') }}</button>
      <button @click="emit('action', 'copy')"><Copy :size="15" />{{ t('复制画布') }}</button>
      <button @click="emit('action', 'delete')"><Trash2 :size="15" />{{ t('删除画布') }}</button>
    </div>
    <div class="project-list">
      <button v-for="project in entries" :key="project.id" :aria-current="project.id === active.id" @click="emit('action', 'switch', project.id)">
        <Video :size="18" />
        <span>
          {{ project.title }}
          <small>{{ t('{n} 个节点', { n: project.nodes.length }) }} · {{ new Date(project.updatedAt).toLocaleString(intlLocale()) }}</small>
        </span>
        <Check v-if="project.id === active.id" :size="18" />
      </button>
    </div>
    <template v-if="legacyProjects.length">
      <p class="legacy-heading">{{ t('旧版短片项目') }}</p>
      <div class="project-list legacy-list">
        <button v-for="item in legacyProjects" :key="item.id" @click="emit('openLegacy', item)">
          <Film :size="18" />
          <span>
            {{ item.title }}
            <small>{{ new Date(item.updatedAt).toLocaleString(intlLocale()) }}</small>
          </span>
        </button>
      </div>
    </template>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Copy, Film, Pencil, Plus, Trash2, Video, X } from 'lucide-vue-next';
import type { FilmCanvasProject } from '../../lib/filmCanvas';
import type { VideoWorkflowProject } from '../../lib/videoWorkflow';
import { intlLocale, t } from '../../lib/i18n';

const props = withDefaults(defineProps<{
  projects: FilmCanvasProject[];
  active: FilmCanvasProject;
  legacyProjects?: VideoWorkflowProject[];
}>(), { legacyProjects: () => [] });

const emit = defineEmits<{
  close: [];
  action: [action: 'new' | 'rename' | 'copy' | 'delete' | 'switch', id?: string];
  openLegacy: [project: VideoWorkflowProject];
}>();

const entries = computed(() => [
  props.projects.find(p => p.id === props.active.id) ?? props.active,
  ...props.projects.filter(p => p.id !== props.active.id),
]);
const dialog = ref<HTMLDialogElement>();
onMounted(() => dialog.value?.showModal());
</script>

<style scoped>
.project-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-block: 8px 16px; }
.project-actions button:last-child { color: #ab3939; }
.project-list { display: grid; gap: 4px; max-height: 44dvh; overflow: auto; }
.project-list button { justify-content: start; text-align: start; padding: 12px; gap: 12px; }
.project-list span { flex: 1; overflow-wrap: anywhere; }
.project-list small { display: block; color: var(--text-secondary); margin-top: 4px; font-size: 12px; }
.project-list button[aria-current=true] { color: var(--canvas-active); background: var(--canvas-tint); }
.legacy-heading { margin: 16px 0 6px; font-size: 12px; font-weight: 600; color: var(--text-secondary); }
.legacy-list { max-height: 22dvh; }
</style>
