# Star 管理器

面向 Chromium 的本地优先扩展。支持 GitHub/Gitee 仓库页及 Star 列表页即时备注、工具栏快速编辑和独立管理页；备注、个人说明、标签保存在扩展自己的 IndexedDB 中。

## 开发

使用 Node.js 22.12+（推荐 24 LTS）和 npm；提交并使用唯一的 `package-lock.json`。

`npm ci` 安装依赖；`npm run dev` 打开 Vite 本地开发环境，访问 `/manager.html`。开发环境使用同一应用实现及独立的 IndexedDB，不包含演示 Star 数据，也不读取平台页面。完整网页增强需要加载构建后的扩展。

`npm run build` 输出 `dist/`。在 Chrome 的 `chrome://extensions` 或 Edge 的 `edge://extensions` 开启开发者模式，选择“加载已解压的扩展程序”并选中 `dist`。更新构建后重新加载扩展，再刷新平台页面。生产包不依赖 Vite 服务。

## 使用

1. 在 GitHub/Gitee 自己完成 Star，或打开已经 Star 的仓库。扩展只在仓库身份及可见 Star 状态都确认时显示备注入口，不代替用户执行平台操作。Star 列表中的每个已确认项目也可单独编辑；缺失或加载中的 DOM 不代表取消 Star。
2. 填写备注、个人说明和逗号/换行分隔的标签，明确点击保存。也可通过工具栏编辑当前项目，或进入独立管理页。
3. 页面未识别时，独立页仍能编辑已有记录，并可按规范 GitHub/Gitee URL 手工添加“未认领、未确认 Star”的本地记录。
4. 所有界面提供中文/英文及跟随系统、浅色、深色主题。清除个人内容保留仓库和平台描述。工具栏列出最近修改的个人记录，以及已有数据中时间明确的最近 Star；未知时间不推算。同步状态显示账号连接及同步完整度。
5. 在管理页按平台启用或关闭网页备注。Gitee 默认关闭，启用时才申请 `https://gitee.com/*` 可选权限；拒绝授权不启用。关闭增强会清理已有页面入口，撤销站点权限不影响本地记录和管理页。
6. 在管理页可分别连接多个 GitHub/Gitee 平台账号并手动刷新。Token 由你本地提供，不打包 OAuth secret；扩展仅申请用户点击连接时所需的平台 API host 权限。GitHub 推荐 Fine-grained PAT 的 `Starring: read`，Classic PAT 可不选 scope 读取公开 Star。失败或限流会保留最后成功数据，并提供页数、读取数、时间和错误状态。
7. Gitee 账号身份可以单独确认，但 Gitee 官方已于 2025-07-03 停用用户 Star 列表 API，因此扩展不能导入 Gitee Star；会明确显示不可同步，不会以网页列表或 GitHub 身份冒充全量结果。建议只给身份 Token `user_info` 权限。当前没有配置 GitHub/Gitee OAuth 登录。
8. 管理页提供本地精确检索：关键词按空白分词，每个词须命中所选字段之一，不区分大小写；标签筛选采用规范化后的完全匹配，多标签须同时满足。可组合平台、平台账号、Star 状态、有无备注/说明和可访问状态，按最近 Star、最近个人修改、仓库更新时间或名称排序；未知时间排后且不推算。默认只列出页面/API 已确认 Star，手工记录从“未确认 Star”入口查看；深链接仍可打开被筛选隐藏的记录。
9. 工具栏可快速搜索并打开匹配项目或携带相同条件的完整结果。结果显示实际条件、命中数和各数据来源的最后成功同步时间/完整度；无结果也不代表平台全部收藏中没有匹配项。搜索仅覆盖项目名、Owner、仓库路径、平台描述、Topics、备注、说明和标签，不搜索 README、代码、Issue、Release，无需 AI 或网络。

页面登录名只形成待 API 确认的隔离区域，**不是已连接的平台账号**。GitHub 与 Gitee 即使登录名或稳定仓库 ID 相同也相互隔离；Gitee 不需要 GitHub 账号。登录名不明时按当前浏览器标签页会话隔离，不从列表所属用户、Owner 或相似用户名推断归属；浏览器重启后不自动认领旧记录。旧记录仍保留在独立页。

保存成功后即可离线编辑；取消 Star、关闭弹窗、重启后台及浏览器不会删除已保存的内容。未保存的工具栏草稿不会持久化；浏览器原生关闭弹窗无法拦截，关闭前请点击保存。独立管理页可导出版本化 JSON，并在导入前预览字段合并；卸载扩展、删除扩展数据或丢失浏览器配置文件且没有备份时会丢失本地数据。

### Local Search Interface

`StarManagementApplication.search(LocalSearchQuery)` 返回 `LocalSearchResult`：真实 `projectIds`、同一快照的 `projects`、`total`、规范化后的 `query`、字段白名单 `coverage` 及按来源分列的 `completeness`。类型在 `src/application/types.ts`，严格运行时校验与执行位于 `src/application/local-search.ts`。扩展页面通过类型化 `{ type: 'search', query }` 消息调用；内容脚本无检索权限。

例如 `{ text: 'offline database', fields: ['note', 'platformDescription'], tags: ['work'], starState: 'active', sort: 'starred-desc' }` 要求两个词分别命中所选字段，且具有完全匹配的 `work` 标签。未知字段、空字段集合、不支持的筛选/排序及不存在或跨平台不匹配的账号均以 `invalid` 拒绝，不能静默放宽查询。

### Gist 自动同步

先创建或选择加密的 Secret Gist 备份，再勾选要同步的范围并启用自动同步。新设备可以先预览备份以查看范围。输入同一份独立备份密码解锁后，各设备可合并不同字段的改动。同字段冲突可从管理页或工具栏的数量链接进入独立比较页，逐项确认。关闭浏览器或手动锁定后，重新输入密码可继续同步。

### AI 对话

在管理页打开「AI 对话」，新建并手动选择 OpenAI Chat、Responses 或 Anthropic Messages 配置。填写完整 POST 地址和模型 ID。服务需要认证时，把 API Key 填入专用字段。界面会显示每次发送的目标。HTTPS 是默认选项，本地或内网 HTTP 需要显式确认。

扩展直接向所选模型发送文字并在当前浏览器保存历史。所选服务可能按其数据政策保留收到的内容。可以取消请求或清理单轮、会话与全部本地历史。

在「对话操作」里选择「搜索本地 Star」，用支持工具调用的模型生成查询条件。扩展在所选账号范围内检索，显示所有命中及同步完整度。可以选中一个结果继续询问，或生成备注、说明和标签建议。界面会显示发送给模型的项目字段，个人记录变更须经预览和确认。聊天也可启动指定账号的同步或打开已验证的仓库。

### 候选项目发现

在「AI 对话」选择「发现仓库」，指定 GitHub 或 Gitee，再用支持工具调用的模型描述需求。搜索使用官方公开仓库接口，无需连接账号。选中「保存候选」后，可从管理页打开「已保存的候选项目」，编辑备注和标签或批量删除。

在仓库页面手动 Star 后，回到候选列表选择同平台的已连接账号，点击「我已 Star · 验证并预览」，检查备注和标签后确认转入。已有管理记录的个人字段全部保留，包括用户清空的值。无法完整转入个人字段时，候选继续保留。Gitee 官方 API 已下线单仓库 Star 查询，Gitee 候选保留在候选列表。

### AI 图片与视觉卡片

给支持图片的对话配置勾选「此聊天模型支持图片输入」。每次可选择、粘贴或拖入一张 PNG、JPEG 或 WebP，最大 3 MiB。每个配置版本首次发送图片前会显示服务商和发送范围。聊天提供分析建议。历史只记录附件状态和对话内容，可主动保存或删除本地附件。

在 AI 页切换到「视觉卡片」，或从管理页的项目详情打开。选择 OpenAI Images 配置，填写以 `/images` 结尾的 API 基础地址和支持 PNG 输出的 GPT Image 模型 ID。生成前勾选要发送的备注、说明或标签并核对原文。编辑需要自己选一张图片并填写指令。预览后可保存到项目，每个项目保留一张卡片，可单独导出或删除。图片和对话都留在独立的本地存储，JSON 和 Gist 备份仅包含原有项目数据。

## 验证

- `npm run check`：TypeScript、ESLint、Prettier 检查。
- `npm test -- tests/application.test.ts`：应用接口契约（真实 IndexedDB 语义的内存实现，重开数据库、隔离、身份补齐和并发编辑）。
- `npm test -- tests/page-bridge.test.ts`：GitHub/Gitee 仓库及 Star 列表 DOM Adapter 的识别与安全降级。
- `npm test -- tests/local-search.test.ts tests/background.test.ts`：结构化本地检索、全部字段/筛选/排序、部分同步、提交后更新与消息权限。
- `npm test -- tests/ai-chat.test.ts tests/ai-actions.test.ts tests/ai-images.test.ts` 验证对话配置、三种协议、工具权限、本地检索、建议确认和图片流程。
- `npx playwright install chromium` 后，`npm run build && npm run test:smoke`：加载真实构建扩展，验证网页入口、动态列表、双平台隔离、权限开关、表单保存、重开、后台重启和识别失败。受控平台 DOM fixture 属于浏览器 Adapter seam，不等同于真实登录账号的 Star 验收。

真实平台人工验收步骤见 [浏览器验收](docs/browser-acceptance.md)。本项目不需要云端密钥或自建后端。

## 维护入口

- [工程约束](docs/engineering.md)：目录、依赖方向、数据不变量和扩展消息权限。
- [样式规范](docs/design-system.md)：统一 tokens、共享 UI、主题及语言。
- [词汇表](GLOSSARY.md)、[已接受的决策](docs/adr/)、[规格和票据](.scratch/star-manager/)。
