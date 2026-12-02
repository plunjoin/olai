// English translations, keyed by the Simplified Chinese source string.
// Scope: error and status messages produced outside components — client libraries in src/lib
// Shared wording lives in web/shared/i18n and is overridden below.

import shared from '@shared/i18n/en/errors';

const local: Record<string, string> = {
  '一次最多生成 4 张图片。': 'You can generate up to 4 images at once.',
  // Server: long-term memory
  '请先登录后管理记忆。': 'Sign in before managing memories.',
  '记忆内容需要 1–280 个字符。': 'A memory must be between 1 and 280 characters.',
  '这条记忆已经存在。': 'This memory already exists.',
  '记忆数量已达上限，请先删除不再需要的记忆。': 'Memory is full. Delete some notes before adding more.',
  '这条记忆不存在或已被删除。': 'This memory does not exist or was already deleted.',
  '记忆服务暂不可用，请稍后重试。': 'The memory service is unavailable right now. Please try again later.',
  '记忆操作过于频繁，请稍后再试。': 'Too many memory changes. Please try again shortly.',
  '记忆设置无效。': 'Invalid memory settings.',
  '记忆接口未返回有效数据。': 'The memory endpoint returned invalid data.',
  '当前已登录其他账号，请先退出后再用 Google 登录。': 'A different account is currently signed in. Sign out, then sign in with Google.',
  '此账号使用 Google 登录，请继续用 Google 登录。': 'This account signs in with Google. Continue with Google.',
  '此账号使用第三方登录，请继续使用对应的第三方方式登录。': 'This account uses a third-party sign-in. Continue with the same provider.',
  '所选预设不可用，已改用默认角色。': 'The selected preset is unavailable; the default persona will be used.',
  '优化风格无效。': 'The selected optimizer style is invalid.',
};

export default { ...shared, ...local };
