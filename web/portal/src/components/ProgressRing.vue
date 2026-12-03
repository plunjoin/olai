<template>
  <LibraryProgressRing
    :progress="progress"
    :class-name="`audio-progress-ring ${className}`.trim()"
    :radius="46"
  />
</template>

<script setup lang="ts">
import { ProgressRing as LibraryProgressRing } from 'familiar-vue/progress-ring';

withDefaults(defineProps<{
  progress: number;
  className?: string;
}>(), {
  className: '',
});
</script>
