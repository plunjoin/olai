// English translations, keyed by the Simplified Chinese source string.
// Scope: account dialog and admin console.
// Shared wording lives in web/shared/i18n and is overridden below.

import shared from '@shared/i18n/en/admin';

const local: Record<string, string> = {
  '使用 Google 登录': 'Sign in with Google',
  '第三方登录会自动创建账号；该邮箱已有账号时直接关联。邀请码会一并带入。': 'Third-party sign-in creates an account automatically, or links to an existing one with the same email. Any invite code is carried over.',
  'Google 登录尚未配置，请使用邮箱登录。': 'Google sign-in is not configured. Use email instead.',
  '已取消 Google 授权。': 'Google authorization was cancelled.',
  'Google 登录会话已过期，请重试。': 'Your Google sign-in session expired. Try again.',
  '暂时无法连接 Google，请稍后重试或联系管理员检查服务器网络代理。': 'Google is temporarily unreachable. Try again later, or ask an administrator to check the server network proxy.',
  'Google 授权失败，请重试。': 'Google authorization failed. Try again.',
  '无法读取 Google 账号信息，请重试。': 'Could not read your Google account. Try again.',
  'Google 账号没有可用的已验证邮箱，请先在 Google 验证邮箱。': 'Your Google account has no verified email. Verify an email on Google first.',
  'Google 登录失败，请重试。': 'Google sign-in failed. Try again.',
  '昵称会显示在工作台与账号中心，最多 24 个字符；留空时显示邮箱前缀。': 'Your display name appears in the workspace and account center. Up to 24 characters; leave it empty to use your email prefix.',
  '昵称不能超过 24 个字符。': 'The display name must be 24 characters or fewer.',
  // First-run setup
  '首次部署': 'First deployment',
  '初始化 Olai': 'Set up Olai',
  '创建第一个管理员账号，并设置只有你知道的后台入口。': 'Create the first administrator and choose an admin entry only you know.',
  '创建第一个管理员账号，完成站点初始化。': 'Create the first administrator to finish setting up the site.',
  '创建第一个后台管理员账号，完成站点初始化。': 'Create the first admin console account to finish setting up the site.',
  '后台管理员账号与门户账号相互独立；请分别保管密码。': 'Admin console accounts are independent of portal accounts; keep each password safe.',
  '初始化完成后，请使用该账号登录管理后台。': 'After setup, sign in to the admin console with this account.',
  '正在检查安装状态…': 'Checking setup status…',
  '管理员账号': 'Administrator account',
  '昵称（可选）': 'Display name (optional)',
  '站点与安全': 'Site & security',
  '不能使用默认的 /admin。请保存好该地址；设置后原入口会立即失效。': 'The default /admin cannot be used. Keep this address safe: the old entry stops working immediately after setup.',
  '公开站点地址（可选）': 'Public site origin (optional)',
  '反向代理部署时填写；本地开发或直接访问可留空。': 'Set this behind a reverse proxy; leave blank for local development or direct access.',
  '运行环境': 'Runtime',
  '配置与数据库': 'Configuration & database',
  '当前版本未使用 Redis；会话与限流保存在主数据库。': 'This version does not use Redis; sessions and rate limits live in the primary database.',
  '基础配置与账号保存在当前数据库（{database}）；数据库类型在启动前通过 DATABASE_URL 选择，运行中不能切换。': 'Settings and accounts live in the current database ({database}). The database type is chosen through DATABASE_URL before startup and cannot be switched at runtime.',
  '安装令牌': 'Setup token',
  '安装令牌由部署者在环境变量 SETUP_TOKEN 中设置。': 'The setup token is set by the deployer in the SETUP_TOKEN environment variable.',
  '正在初始化…': 'Setting up…',
  '完成初始化': 'Finish setup',
  '站点已完成初始化，正在返回首页…': 'This site is already set up. Returning to the home page…',
  '初始化完成后，后台只能通过你设置的安全入口访问。': 'After setup, the admin console is reachable only through the entry you set.',
  '初始化完成后即可登录并开始使用。': 'Once set up, you can sign in and start using the site.',
  '无法读取安装状态。': 'Could not read setup status.',
  '请输入有效的邮箱地址。': 'Enter a valid email address.',
  '请输入 8–128 位密码。': 'Enter a password of 8–128 characters.',
  '请输入安装令牌。': 'Enter the setup token.',
  '初始化失败，请稍后重试。': 'Setup failed. Try again later.',
  '该邮箱已有账号，请更换管理员邮箱。': 'That email already has an account. Choose another administrator email.',
  '公开站点地址必须是完整的 http(s) 地址，且不能包含路径、查询或锚点。': 'The public site origin must be a complete http(s) address with no path, query or fragment.',
  // Admin shell
  '后台入口仍是默认的 {path}，容易被扫描到。建议在“系统设置”中改为自定义安全入口。':
    'The admin entry is still the default {path}, which is easy to scan for. Change it to a custom path under Settings.',
  '去修改': 'Change it',
  '这里修改的配置保存在数据库中，立即生效；.env 中的同名变量作为默认值。': 'Changes here are stored in the database and take effect immediately. Same-named .env variables act as defaults.',
  '端口、数据库地址、首次管理员白名单等启动变量仍由 ': 'Startup variables such as port, database URL and the initial admin allowlist are still controlled by ',
  '管理员邮箱': 'Admin emails',
  '默认 /admin，至少 4 个字符；建议改为不易猜测的路径，例如 /console-x7k2。修改后原入口立即失效，请保存好新地址。': 'Defaults to /admin with at least 4 characters. Use an unguessable path such as /console-x7k2. The old entry stops working immediately after saving, so keep the new address safe.',
  '操作': 'Action',
};

export default { ...shared, ...local };
