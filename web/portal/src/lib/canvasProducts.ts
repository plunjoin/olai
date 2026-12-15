import { ref } from 'vue';
import type { XYPosition } from '@vue-flow/core';
import { canvases } from './storage';
import { checkImage, storedId } from './canvasStorage';
import { blobFromDataURL, isStoredMedia } from './mediaStorage';
import { readImageResolution } from './imageResolution';
import { notify, uid } from '../composables/ui';
import { t } from './i18n';
import type { Asset } from './types';
import type { CanvasStore, useCanvasEditor } from './canvasEditor';

export function useCanvasProducts(store: CanvasStore, editor: ReturnType<typeof useCanvasEditor>, user: string | null) {
  const fileInput = ref<HTMLInputElement>();
  const library = ref(false);
  const uploading = ref(false);
  let target: string | undefined;
  function choose(fromLibrary: boolean, id?: string) {
    if (uploading.value || editor.locked.value) return;
    target = id;
    if (fromLibrary) library.value = true;
    else fileInput.value?.click();
  }
  async function product(item: Asset | File, id?: string, position?: XYPosition) {
    if (uploading.value || editor.locked.value) return;
    const project = store.active.value.id;
    uploading.value = true;
    library.value = false;
    try {
      const file = item instanceof File;
      const title = (file ? item.name : item.title || item.prompt || t('商品图')).slice(0, 100);
      let mediaId: string;
      if (!file && isStoredMedia(item.url)) {
        mediaId = storedId(item.url);
        await canvases.readMedia(mediaId, user);
      } else {
        const blob = checkImage(file ? item : item.blob ?? blobFromDataURL(item.url!));
        await readImageResolution(blob);
        mediaId = await canvases.storeMedia(blob, uid(), user);
      }
      if (!store.isCurrent(project) || editor.locked.value) return;
      if (!id) editor.add('product', { mediaId, title }, position);
      else {
        const node = store.flow.findNode(id);
        if (node?.type === 'product') Object.assign(node.data, { mediaId, title, hidden: false });
      }
    } catch (error) {
      if (store.isCurrent(project)) notify(error instanceof Error ? error.message : t('图片上传失败，请重试。'));
    } finally { uploading.value = false; }
  }
  function picked(item: Asset) { return product(item, target); }
  function upload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void product(file, target);
  }
  return { fileInput, library, uploading, choose, picked, upload, product };
}
