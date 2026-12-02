// English translations, keyed by the Simplified Chinese source string.
// Scope: app shell — sidebar, top bar, settings, shared dialogs, home, toasts raised by Studio.
// Shared wording lives in web/shared/i18n and is overridden below.

import shared from '@shared/i18n/en/shell';

const local: Record<string, string> = {
  // Settings dialog · long-term memory
  '长期记忆': 'Long-term memory',
  '记住你的称呼、偏好和长期目标，让小o在之后的对话里更懂你。': 'Remember your name, preferences and long-term goals so Olai understands you better in future chats.',
  '登录后开启长期记忆': 'Sign in to enable long-term memory',
  '记忆保存在你的账号里，换设备也能继续使用。': 'Memories live in your account and follow you across devices.',
  '去登录': 'Sign in',
  '正在加载记忆…': 'Loading memories…',
  '重试': 'Try again',
  '在对话中使用记忆': 'Use memory in chats',
  '关闭后，记忆会保留，但不会加入对话。': 'When off, memories are kept but never added to chats.',
  '自动记住对话中的偏好': 'Automatically remember preferences',
  '开启后，每轮回答结束时会额外整理一次记忆。': 'When on, each reply is followed by a small memory review.',
  '例如：更喜欢简洁、直接的回答': 'For example: I prefer concise, direct answers',
  '添加记忆': 'Add memory',
  '处理中…': 'Working…',
  '添加': 'Add',
  '记忆数量已达上限（{n} 条），请先删除不再需要的记忆。': 'Memory is full ({n} items). Delete some before adding more.',
  '自动记录': 'Automatic',
  '手动添加': 'Manual',
  '编辑记忆': 'Edit memory',
  '删除记忆': 'Delete memory',
  '保存': 'Save',
  '还没有记忆。添加一条，或开启自动记录。': 'No memories yet. Add one, or turn on automatic capture.',
  '清空全部记忆': 'Clear all memories',
  '清空全部记忆？': 'Clear all memories?',
  '所有记忆会从账号中删除，之后对话将不再使用它们。此操作无法撤销。': 'Every memory will be removed from your account and future chats will stop using them. This cannot be undone.',
  '记忆的修改会立即保存。': 'Memory changes are saved immediately.',
  '已添加记忆': 'Memory added',
  '记忆已更新': 'Memory updated',
  '已删除记忆': 'Memory deleted',
  '已清空全部记忆': 'All memories cleared',
  '记忆设置已保存': 'Memory settings saved',
  '记忆操作失败，请重试。': 'Memory operation failed. Please try again.',
  '创作完成，已加入你的作品库。发布到广场后大家就能看到。': 'Done — your work is in the library. Publish it to the gallery for everyone to see.',
  '下载 Olai': 'Download Olai',
  '返回首页': 'Back to home',
  'iOS 和 Android 应用已发布，可从官方商店下载。也可以直接在网页里使用。': 'The iOS and Android apps are available from their official stores. You can also use Olai right here on the web.',
  'iOS 和 Android 应用正在准备上架。这个页面会留给正式发布后的下载入口。现在也可以先在网页里使用。': 'The iOS and Android apps are being prepared for the stores. This page will hold the official download links after launch. You can use Olai on the web right now.',
  '当前版本 {version}': 'Current version {version}',
  'iPhone 和 iPad': 'iPhone and iPad',
  'Android 手机和平板': 'Android phones and tablets',
  '即将上架': 'Coming soon',
  '版本 {version}': 'Version {version}',
  '下载': 'Download',
  '网页版': 'Web app',
  '现在就能用，无需安装': 'Available now, no install needed',
  '打开 Olai': 'Open Olai',
  '更新说明': 'Release notes',
  // Chat presets
  '切换角色': 'Switch persona',
  '默认角色': 'Default persona',
  '所选角色已失效，已改用默认角色。': 'The selected persona is no longer available; switched to the default.',
};

export default { ...shared, ...local };
