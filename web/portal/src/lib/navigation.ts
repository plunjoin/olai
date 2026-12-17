import type { Component } from 'vue';
import {
  Bell, Compass, Film, Image as ImageIcon, LayoutGrid, MessageSquare, Music2, Video, Workflow,
} from 'lucide-vue-next';

export type NavigationKey = 'chat' | 'image' | 'video' | 'music' | 'gallery' | 'messages' | 'library' | 'workflow' | 'canvas';

export interface NavigationItem {
  key: NavigationKey;
  to: string;
  label: string;
  icon: Component;
}

/** One navigation order for the plaza, workspace rail and mobile drawer. */
export function primaryNavigation(): NavigationItem[] {
  const items: NavigationItem[] = [
    { key: 'gallery', to: '/', label: '作品广场', icon: Compass },
    { key: 'chat', to: '/chat', label: 'AI 对话', icon: MessageSquare },
    { key: 'image', to: '/image', label: '图像', icon: ImageIcon },
    { key: 'video', to: '/video', label: '视频画布', icon: Video },
    { key: 'music', to: '/music', label: '音乐', icon: Music2 },
    { key: 'library', to: '/library', label: '我的库', icon: LayoutGrid },
  ];
  items.push({ key: 'canvas', to: '/canvas', label: '电商画布', icon: Workflow });
  // Messages sits last so the rail and mobile drawer pin it at the bottom.
  items.push({ key: 'messages', to: '/messages', label: '消息中心', icon: Bell });
  return items;
}

export function isNavigationActive(item: NavigationItem, path: string, routeName: unknown) {
  if (item.key === 'gallery') return routeName === 'home' || routeName === 'gallery';
  return path === item.to || path.startsWith(`${item.to}/`);
}
