# 01: GitHub 网页备注与本地管理闭环

**What to build:** 用户安装 Chromium 扩展后，可在 GitHub 仓库页对刚刚或已经 Star 的项目填写备注、说明和标签，并在独立管理页面查看、修改和删除这些个人内容。无需先完成 API 授权，刷新或浏览器重启后记录仍保留。本票将扩展初始化纳入真实用户路径，不交付空壳页面或模拟 Star 数据。

**Blocked by:** None (can start immediately).

**Status:** ready-for-human

## 范围与约束

- 基于 TypeScript、React 19、Tailwind CSS v4、Vite 和 Manifest V3；IndexedDB 保存本地业务数据。无自建后端，无默认遥测。
- 建立 Star Management Application 应用接口，负责用户操作和可观察状态。平台、备份、AI 等 Adapter 在后续实际需要时增加，不预建空实现。
- 使用词汇表中的 Star 项目、平台账号、项目管理记录；遵守本地优先、平台元数据与个人内容分离、DOM 仅即时增强的决策。
- 工具栏弹窗先提供当前项目快速编辑及打开独立页面；最近项目和全量快速搜索由后续票完成。

## Acceptance criteria

- [x] Chrome、Edge 均可加载扩展；真实 GitHub 仓库页点击 Star 成功后或再次打开已 Star 仓库时出现备注入口。
- [x] 只有确认仓库身份和页面 Star 状态后显示入口；识别不确定时不篡改平台状态、不阻塞原网站，并提示可使用独立管理页。
- [x] 备注、说明和扁平多标签可创建、修改、清除并持久化；平台描述与个人说明始终分开。标签规范大小写和首尾空白，不合并近义词。
- [x] 未 API 授权时保存待确认记录；平台用户身份无法确认时使用隔离的待认领区域，不猜测归属、不把页面当前登录账号等同于任一已连接账号。
- [x] 使用规范化 URL 暂存仓库身份，不按名称合并；平台稳定 ID 补齐后可安全继续关联。
- [x] 本地编辑离线可用；弹窗关闭、页面刷新和扩展后台重启不会丢失已保存内容。
- [x] 提供可实际使用的中文/英文、系统明暗主题和手动切换；新界面沿用同一机制。
- [x] 仅申请所需 GitHub 页面权限，不读取无关网页、不采集整页 HTML、不上传记录或遥测。
- [x] 应用接口行为测试覆盖记录持久化、待认领隔离、用户字段与平台字段分离；浏览器 smoke 覆盖真实入口、编辑、重开读取及识别失败不破坏网页。

## Coverage

对应用户故事：14、21–28、30、32–36、75、89–95 的本地闭环；平台 API 与列表页增强分别由后续票交付。

## Comments

### 2026-11-28 — 实现与验证

- 已实现 Manifest V3 扩展、GitHub 网页备注、工具栏快速编辑和独立管理页；没有预填或模拟的运行时 Star 数据。手工添加 URL 明确标记未认领、未确认 Star。
- 本地事务持久化、待确认身份隔离、稳定 ID 补齐/重命名、个人字段与平台描述分离、标签规范化、revision 并发冲突保护均已落地。
- 工程目录和约束见 `docs/engineering.md`，共享 tokens/主题/语言规范见 `docs/design-system.md`；AGENTS.md 已添加读取条件。配置 npm 锁文件、严格 TypeScript、ESLint、Prettier、EditorConfig、构建及 CI。
- 验证：`npm run check` 通过；`npm test` 共 19 条通过；`npm run build` 通过；`npm run test:smoke` 共 4 条通过（7.1 秒）。最后一次测试定位调整后再次执行静态检查通过。
- 浏览器 smoke 加载实际构建扩展，外部 GitHub DOM 使用受控 fixture；覆盖 Star 状态变更后入口、iframe 编辑、弹窗读取、清除、后台终止恢复、整浏览器重启、离线保存和跨窗口草稿冲突。fixture 不代表真实 GitHub 账号或真实 Star 请求已验收。
- 已通过实际浏览器查看中英文、系统深色/手动浅色、保存后刷新读取及 420px 窄屏布局；浏览器控制台未见应用错误。
- Standards / Spec 双轴代码审查已完成，无未解决发现；网页桥接另经整合检查。
- 首项保留未勾选：尚无获授权的真实登录账号用于 Chrome/Edge 平台 Star 验收。使用 `docs/browser-acceptance.md` 的步骤人工验收后记录浏览器版本和结果。当前状态表示实现已完成、等待该人工验收，不表示尚缺代码。
- 原生工具栏关闭不能拦截：未保存草稿有明确提示，保存成功的数据持久化；不承诺未保存草稿跨弹窗关闭恢复。

### 2026-11-28 — 真实平台最后验收

- 真实平台验收仓库：`https://github.com/steipete/CodexBar`；已在 Chrome 与 Edge 使用同一已 Star 页面，不执行自动 Star/Unstar，不读取或记录凭据。
- Chrome 157.0.8103.79：重新加载扩展并刷新仓库页后显示“编辑此仓库备注”；保存备注“票01验收 · Chrome”、说明和标签 `TypeScript, TYPESCRIPT, JS, javascript`，重开网页编辑器及独立管理页后仍读取；标签显示为 `typescript, js, javascript`。
- Edge 158.0.4370.45：重新加载扩展并刷新同一已 Star 仓库页后显示“编辑此仓库备注”；保存备注“票01验收 · Edge”、说明和同组标签，关闭并重开网页编辑器后仍读取；标签显示为 `typescript, js, javascript`。
- 两个浏览器均显示待 API 确认/账号隔离提示；未把页面登录名当作已连接平台账号。未进行 Star 取消、清除真实记录或账号切换，避免改变用户平台数据。
- 真实验收前发现 GitHub 新版表单外仓库头部 Star 控件，已补 `data-testid="repo-header-actions"` / `data-testid="star-button"` 的严格仓库名匹配、禁用状态观察、DOM 回归测试和 fixture smoke；旧版 form[action] 仍支持。
- 最后验收结论：首项通过；fixture smoke 与真实平台证据已区分。
