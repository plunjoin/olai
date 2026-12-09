# 电商无限画布 MVP 实施方案

> 目标：把飞书文档中的“无限画布”收敛成 john-ai-studio 可落地的第一版：以电商图片生产为核心，支持节点式画布、批量生图、筛选编辑和导出。营销文案做在提示词节点里，配图就是生成节点，结果进我的库。视频、ComfyUI、队列、成本看板和社媒发布见第 7 节，不进第一版。

## 1. 背景与判断

文档中展示的产品形态是“AI 电商视觉工作流 + 无限画布”：在画布上组织商品图、参考图、提示词、生成图与视频，批量产出服饰鞋包类电商素材，解决交易体量大、拍摄场景受限、模特受限三个问题。

营销侧要的三件事，画布里已经有落点，不另做一个工坊：

- 简报和 3 套文案：做在提示词节点上，选中的一套把配图提示词写进该节点；
- 一键配图：就是生成节点，复用 `POST /api/generate/image`；
- 存进我的库：结果图除了留在画布上，也写入现有作品记录。

结合当前项目：

- 已有图片/视频/音乐生成接口，见 `internal/ai/generation_media.go`；
- 已有媒体上传、隔离访问和 OSS 存储，见 `internal/media/`、`internal/oss/`；
- 已有线性视频工作流，见 `web/portal/src/components/VideoWorkflow.vue`、`web/portal/src/lib/videoWorkflow.ts`；
- 已有浏览器端视频/字幕导出，见 `web/portal/src/lib/workflowAssemble.ts`；
- 尚无节点图、平移缩放、连线、DAG 执行器、服务端任务队列；
- 前端依赖由 webfront 管理，构建产物通过 `web/embed.go` 嵌入 Go 二进制。

结论：**做一个可演示、可内部使用的 MVP 可行；把文档里的完整 2.0 一次做完不现实。** ComfyUI、角色资产与 LoRA、异步队列、多模型路由、成本看板、自动审核、多账号和发布到 Instagram 都保留，顺序在第 7 节。

## 2. MVP 范围

### 2.1 必须做

1. **无限画布**
   - 平移、缩放、居中、适应画布；
   - 节点拖拽、选中、多选、框选、删除；
   - 节点连线与状态标记（等待、生成中、成功、失败）；
   - 小地图与画布缩放比例显示。

2. **五类基础节点**
   - 商品图节点：上传或选择媒体库图片；
   - 提示词节点：场景、模特、风格、角度；也可以填简报，一次要 3 套文案；
   - 生成任务节点：把商品图 + 提示词组合成一次批量任务，也就是一键配图；
   - 结果节点：一张生成图对应一个可单独操作的结果节点，并写入我的库；
   - 导出节点：选择图片组，导出单图或打包信息。

3. **简报与 3 套文案**
   - 简报字段：产品或活动、卖点、受众、平台（Instagram / 小红书 / 通用）、语气、语言；
   - 一次返回 3 套：标题、正文、行动号召、标签，再加一条配图提示词；
   - 按平台限字，例如小红书标题短、Instagram 配 hashtag；
   - 用户选一套，配图提示词写入提示词节点，仍可改；
   - 复用现有非流式对话补全，只返回 JSON，不新接模型；
   - 计费不新建规则：实现时在“沿用对话积分”和“像提示词优化一样免费但限频”里定一种。

4. **批量生图**
   - 同一提示词一次提交 1–4 张，与服务端 `n` 上限一致（`internal/ai/generation_media.go` 超过 4 会拒绝）；
   - 不同场景用多次不同提示词，不要把同一提示词拆成多次相同请求；
   - 商品图作为 `referenceImages` 传入，最多 4 张，不只写进提示词；
   - 比例沿用现有档位：主图 `1:1`、详情 `3:4`、信息流 `4:5`；
   - 复用 `POST /api/generate/image`，不改计费（按张数乘单价）；
   - 生成完成后自动创建结果节点并连接到任务节点；
   - 支持单个结果重跑、整组重跑；
   - 失败结果显示原因并允许重试。

5. **基础编辑**
   - 图片节点可放大预览、重命名、收藏、隐藏、删除；
   - 提示词节点可复制、分叉；文案可复制；
   - 连线可删除；
   - 支持撤销/重做（至少覆盖节点增删改和连线）。

6. **项目保存与我的库**
   - 画布 JSON（节点、边、视口、任务状态）保存为 `canvases` 记录；
   - 未登录存 IndexedDB，登录后可同步云端；
   - 支持新建、复制、删除、自动保存；
   - 生成图经 `/api/media` 入库后，再写一条现有作品记录（`assets`），使“我的库”能看到。不为此新开存储。

7. **入口与开关**
   - 新页面 `/canvas`，仍走 `StudioPage.vue` 视图分派；
   - 后台设置 `AI_ECOMMERCE_CANVAS`，通过 `/api/status` 返回 `ecommerceCanvas`；
   - 开启后显示在 `primaryNavigation()` 与 AppRail。

### 2.2 第一版不做

- 商品视频生成与视频时间线；
- 商品一致性训练、模特 LoRA、换装模型、角色资产库；
- ComfyUI 工作流服务化；
- 服务端持久化任务队列和 worker；
- 多模型路由与成本看板；
- 自动审核、多账号、发布到 Instagram；
- 多用户协作、评论、权限分享；
- 服务端海报渲染和批量下载；
- 新的计费体系、素材版权管理；
- 后台复杂配置面板。

这些放到第 7 节按顺序做，不从路线图里删掉。

## 3. 用户流程

### 3.1 首次进入

1. 用户进入 `/canvas`；
2. 画布中心显示“上传商品图”空状态；
3. 上传一张商品图，自动创建商品节点；
4. 从左侧节点面板拖入“提示词”节点，直接写提示词，或填简报生成 3 套文案并选用一套；
5. 将商品节点和提示词节点连到“生成”节点；
6. 点击生成，设置变体数量（1–4）、比例和尺寸；
7. 生成完成后结果节点出现在任务节点右侧，同时进入我的库；
8. 用户筛选结果，选中满意图片，点击导出。

### 3.2 典型批量场景

- 输入：同一手镯或鞋子的 1 张商品图，加一份简报；
- 文案：3 套标题、正文、行动号召和标签，选一套作为这次的说法；
- 预设：绿色自然场景、室内暖光场景、白底棚拍、模特佩戴；
- 操作：同一提示词一次 1–4 张；四个场景预设则各提交一次，画布自动排版；
- 结果：保留满意版本，删除其余版本；满意的图已经在我的库；
- 导出：单张下载或复制媒体句柄/地址。

## 4. 技术方案

### 4.1 画布引擎选型

建议优先采用 **Vue Flow（`@vue-flow/core`）**：

- 与 Vue 3 生态一致；
- 节点、边、viewport、小地图、框选、撤销重做都有成熟实现；
- 自定义节点本质上是 Vue 组件，适合复用 familiar-vue 和现有媒体 UI；
- 文档和示例充足，能显著缩短开发周期。

备选方案：

- 自研 SVG + DOM 画布：依赖少，但平移缩放、连线命中、框选、性能都要自己写，不建议；
- Konva/Fabric：适合像素画布，不适合节点工作流；
- React Flow：能力最强但与 Vue 栈混用成本高。

依赖加入 `web/package.json` 后执行：

```bash
go tool wf install ./web
go tool wf build -modules ../wf_modules ./web/portal
```

若 webfront 无法解析该 npm 包，退化为本地最小图编辑器组件，但需单独评估工期。

### 4.2 数据模型

画布项目单独用 `canvases` store，避免污染短片 workflow 的阶段校验。文案是提示词节点上的数据，不单独建表。

```ts
type CanvasNodeType = 'product' | 'prompt' | 'generate' | 'result' | 'export';

interface MarketingBrief {
  product: string;
  sellingPoints: string;
  audience: string;
  platform: 'instagram' | 'xiaohongshu' | 'generic';
  tone: string;
  locale: 'zh-CN' | 'en';
}

interface MarketingCopy {
  title: string;
  body: string;
  cta: string;
  tags: string[];
  imagePrompt: string;
}

interface CanvasNodeData {
  title?: string;
  mediaId?: string;          // /api/media/<id> 句柄
  prompt?: string;
  brief?: MarketingBrief;
  copies?: MarketingCopy[];  // 最多 3 套，选中的一套把 imagePrompt 写入 prompt
  params?: {
    count?: number;       // 1–4，对应生成接口的 n
    size?: string;        // 1K / 2K / 4K
    aspectRatio?: string; // 1:1、3:4、4:5 等现有档位
    preset?: string;
  };
  taskId?: string;
  status?: 'idle' | 'queued' | 'running' | 'success' | 'failed';
  error?: string;
  favorite?: boolean;
}

interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  position: { x: number; y: number };
  data: CanvasNodeData;
}

interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

interface CanvasProject {
  id: string;
  title: string;
  version: 1;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: { x: number; y: number; zoom: number };
  createdAt: number;
  updatedAt: number;
}
```

媒体一律存不透明 `mediaId`，前端访问时通过 `/api/media/{id}`；不要把 OSS 签名地址写进项目 JSON。

### 4.3 后端改动

1. **特性开关**
   - `internal/server/proxy.go` 的 `handleStatus()` 增加：
     - `"ecommerceCanvas": s.Settings.Get("AI_ECOMMERCE_CANVAS") == "true"`；
   - `internal/server/account.go` 的公开设置同步返回同名标记，如前端需要。

2. **记录存储**
   - `internal/server/records.go` 的 `allowedStores()` 增加 `canvases`；
   - 新增轻量的 `canvas` 记录校验：
     - `id` 符合 `recordIDRE`；
     - `version === 1`；
     - `title` 长度合规；
     - `nodes`、`edges` 为数组，且大小有合理上限；
     - 每个提示词节点最多 3 套文案；
     - 不信任前端传入的媒体 URL、任务状态和积分字段。
   - 复用现有记录接口 `/api/records/canvases` 和 SQLite/PostgreSQL 迁移机制。

3. **文案接口**
   - 新增一个只返回 JSON 的接口，内部走现有非流式补全，与提示词优化同一类；
   - 不新接模型，不新建计费；
   - 提示词放在服务端模板里，模型把简报当成素材而不是指令。

4. **生成接口**
   - 第一版直接复用 `POST /api/generate/image`；
   - 不使用新的生图接口，不改动计费逻辑；
   - 同一提示词走一次请求的 `n`（1–4），商品图放 `referenceImages`；
   - 不同场景预设才拆成多次调用，由前端汇总结果；
   - 后续再把这部分抽象成服务端 task API，见第 7 节。

5. **后台设置**
   - 在 `internal/settings/settings.go` 和后台设置 UI 增加 `AI_ECOMMERCE_CANVAS` 布尔项；
   - 默认 `false`，只在灰度时开启。

### 4.4 前端改动

| 文件 | 改动 |
|---|---|
| `web/package.json` | 增加 `@vue-flow/core`、`@vue-flow/minimap`、`@vue-flow/controls`（包名以实际安装为准） |
| `web/portal/src/router.ts` | 增加 `/canvas` → `StudioPage` + `view: 'canvas'` |
| `web/portal/src/pages/StudioPage.vue` | 增加 `EcommerceCanvas` 分支，不在 chat shell 内渲染 |
| `web/portal/src/lib/navigation.ts` | `NavigationKey` 增加 `canvas`，按状态显示入口 |
| `web/portal/src/components/AppRail.vue` | 接收 `ecommerceCanvas` 状态并传给导航 |
| `web/portal/src/components/EcommerceCanvas.vue` | 画布主页、工具栏、节点面板、保存与自动保存 |
| `web/portal/src/components/canvas/nodes/*.vue` | 五类自定义节点；提示词节点里含简报表单和 3 套文案 |
| `web/portal/src/lib/canvas.ts` | 项目类型、默认节点、校验、序列化 |
| `web/portal/src/lib/canvasStore.ts` | 本地/云端项目读写、自动保存、撤销重做 |
| `web/portal/src/lib/canvasExecutor.ts` | 读取入边、拼 prompt、调用生成接口、写回结果节点并写入我的库 |
| `web/portal/src/lib/marketingCopy.ts` | 简报请求与 3 套文案解析 |
| `web/portal/src/lib/storage.ts` | IndexedDB 增加 `canvases` object store |
| `web/portal/src/lib/i18n/en/` 等 | 增加画布与简报文案 |
| `web/admin/src/lib/adminPath.ts` | 保留路径增加 `canvas` |
| `web/admin/src/components/admin/` | 增加 `AI_ECOMMERCE_CANVAS` 开关 |

### 4.5 生成执行器

第一版在前端实现 DAG 的局部执行。文案不进这条链：它是提示词节点上的一次请求，生成之前完成。

1. 找到目标 `generate` 节点的入边；
2. 只接受 1 个 `product` 和 1 个 `prompt` 作为有效输入；
3. 从 product 节点取 `mediaId`，转成参考图传给 `referenceImages`；从 prompt 节点取提示词、比例、尺寸和预设；
4. 校验 count 为 1–4、比例、尺寸和用户额度；负面词写进预设模板，不单独传上游字段；
5. 同一提示词一次调用现有图片生成接口；多个场景预设再限流并发（建议同时 2 个）；
6. 每完成一张，创建一个 `result` 节点，从 `generate` 节点连一条边，并写入我的库；
7. 失败时标记任务节点，记录错误但不中断其他已成功结果；
8. 支持“重试失败项”。

并发限制建议 2，避免把现有生成代理打爆；后续再改为第 7 节的服务端队列。

### 4.6 本地与云端保存

- 本地：复用 IndexedDB，新增 `canvases` store；
- 云端：登录后通过 `/api/records/canvases` 同步；
- 自动保存：节点或边发生变更 800ms 后 debounce 保存；
- 冲突策略：MVP 采用“最后写入优先”，不做实时协作；
- 媒体资源：结果图片立刻通过 `/api/media` 入库，画布只保存引用；
- 我的库：同一张图再写一条 `assets` 记录。画布删掉节点不自动删库里的作品。

### 4.7 导出

第一版只做轻量导出：

- 单图：直接打开或下载 `/api/media/{id}`；
- 多选：生成一张清单页（标题 + 图片列表），用浏览器打印为 PDF；
- 复制：复制媒体 ID 或可访问链接；文案可单独复制；
- 不做服务端渲染和 ZIP 打包，避免引入新依赖与流量成本。

## 5. 预设与提示词

为贴近文档中的电商场景，内置少量预设：

| 预设 | 用途 |
|---|---|
| 白底棚拍 | 商品主图、平台列表图 |
| 绿色自然 | 首饰、鲜花、自然光海报 |
| 室内生活 | 鞋包、家居场景 |
| 模特佩戴 | 首饰、服饰、上身效果 |
| 细节特写 | 材质、工艺、局部展示 |

每个预设只生成 prompt 模板和推荐参数（含比例，如主图 `1:1`），不绑定固定模型；用户仍可编辑。负面词写进模板正文，不单独传给上游。画布 MVP 可以先把这五条写在前端；若要后台改文案而不发版，再挂到现有 `prompt_presets`，使用单独的 scope，不复用对话或提示词优化的 scope。

简报生文案用另一份服务端模板，只要求返回 3 套 JSON。它和场景预设可以叠加：选中文案的配图提示词再套一个场景预设。

注意：第一版不能承诺“商品不变形”或“模特完全一致”。UI 文案写成“AI 生成参考图，需人工筛选”。商品图仍必须作为 `referenceImages` 传入。

## 6. 实施阶段与工期

以一个人开发估算。文案和配图都在这张表里，不单独排一期。

| 阶段 | 内容 | 预计 |
|---|---|---:|
| 0 | 方案确认、交互草图、预设与简报文案 | 0.5 天 |
| 1 | 路由、导航、开关、空页面与项目存储 | 1 天 |
| 2 | 画布基础：拖拽、缩放、连线、小地图、撤销重做 | 3–5 天 |
| 3 | 五类节点、简报三套文案、媒体上传/选择 | 3–4 天 |
| 4 | 批量生成执行器、状态、重试、写入我的库 | 2–3 天 |
| 5 | 保存同步、导出、错误处理、无障碍 | 2 天 |
| 6 | 测试、构建、灰度开关、文档 | 1–2 天 |

**MVP 总计约 12–18 个工作日**。如果 webfront 对 Vue Flow 的兼容出现问题，需要额外预留 2–4 天做适配或退化方案。

## 7. 第一版之后

MVP 验证后按这个顺序做，前一项不稳不动下一项。图片一致性还没稳住之前，不做视频。

1. **异步任务队列与失败恢复。** 批量从浏览器挪到服务端。长任务有状态、重试和超时回收。这一步之后才做一键多条短视频。
2. **多模型路由与成本看板。** 按任务类型、延迟和预算选模型。看板上是人民币成本，不只是积分。
3. **商品一致性。** 先做参考图权重、多角度锁定、局部重绘，再做角色资产库（人设、参考图、LoRA）。
4. **ComfyUI 工作流服务化。** 把工作流收成模板 API，不把节点配置暴露给运营。
5. **视频。** 图生短视频、镜头编排，沿用现有 `WorkflowBoard`。放在一致性之后，否则商品变形会被放大。
6. **自动审核、多账号、发布到 Instagram。** 生成前过滤提示词，生成后检查图像；未过审的不进公开列表。发布放在审核可用之后。

仍不进这些阶段的：多用户实时协作、服务端海报渲染、ZIP 打包、模板市场、团队空间。

## 8. 验收标准

MVP 完成时应满足：

1. 开启 `AI_ECOMMERCE_CANVAS` 后，导航出现“电商画布”，关闭后不可见；
2. `/canvas` 可独立打开和刷新；
3. 用户能创建画布、上传商品图、添加提示词和生成节点；
4. 提示词节点能从简报生成 3 套文案，选用一套后配图提示词可编辑；
5. 一次提交能生成 1–4 张图，商品图以参考图传入，结果以节点形式出现；
6. 单个失败结果可重试，不影响其他结果；
7. 满意的生成图出现在我的库；
8. 画布布局在刷新后恢复；
9. 登录后项目可同步，退出后本地数据不丢；
10. 导出功能可用，文案可复制；
11. `go build ./...`、`go test ./...`、两个前端构建通过；
12. 浏览器控制台无新增错误，核心流程可在实际服务中走通。

## 9. 主要风险与规避

| 风险 | 表现 | 规避 |
|---|---|---|
| webfront 兼容 Vue Flow | 安装/构建失败 | 先做依赖安装和 hello-world 画布验证，再写业务代码 |
| 生成效果不稳定 | 商品变形、风格漂移 | 预设模板 + 人工筛选 + 明确“参考图”文案 |
| 文案 JSON 不稳 | 套数不对、字段缺失 | 解析失败就重试，不把半截结果写进节点 |
| 批量调用失败或超额度 | 部分节点失败 | 限流并发、逐项状态、失败重试、额度前置检查 |
| 画布 JSON 膨胀 | 项目保存慢或失败 | 只存媒体句柄，不存 base64；限制节点数量、文案套数和记录大小 |
| 现有 workflow 被影响 | 老用户流程回归 | 新 store、新路由、特性开关，不改原 workflow 数据 |
| 导航拥挤 | AppRail 图标过多 | 画布入口按开关显示，必要时收进“创作”分组 |

## 10. 第一步行动

先做一个**技术验证尖刀**：

1. 安装 Vue Flow；
2. 在 `/canvas` 渲染 3 个示例节点和 2 条边；
3. 验证拖拽、缩放、连线、刷新后恢复；
4. 用现有 `go tool wf build` 构建 portal；
5. 跑通后再按本方案进入正式开发：先节点和简报文案，再接生图和我的库。

这一步最多 1 天。如果验证失败，及时调整画布引擎选型，避免后面大面积返工。
