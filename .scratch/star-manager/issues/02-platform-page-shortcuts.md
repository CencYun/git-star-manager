# 02: Gitee 网页备注与双平台快捷入口

**What to build:** Gitee 用户无需 GitHub 账号即可在仓库页快速备注；GitHub/Gitee 用户还可在 Star 列表页逐项打开填写弹窗，并从工具栏查看最近 Star 或最近修改的项目。所有入口操作同一份本地记录，不修改平台 Star 行为。

**Blocked by:** 01 — GitHub 网页备注与本地管理闭环。

**Status:** ready-for-human

## Acceptance criteria

- [ ] Gitee 仓库页对刚刚或已经 Star 的仓库显示备注入口；备注、说明、标签保存后可在独立页面和弹窗继续编辑。
- [x] GitHub、Gitee Star 列表页逐项显示入口，只针对确认身份和状态的仓库生效；滚动、动态加载、SPA 导航不产生重复按钮或重复提交。
- [x] 取消 Star 后隐藏入口但保留个人记录；不能因 DOM 消失或加载失败直接判定取消 Star。
- [x] 未 API 授权的 Gitee 记录与 GitHub 记录隔离；无法确认页面账号时保留待认领身份，不凭相似用户名自动绑定。
- [x] 工具栏展示当前仓库编辑入口、最近修改项目及已有数据中可确定的最近 Star 项目；未知 Star 时间不伪造。
- [x] 弹窗显示应用当前可用的同步状态，不为未连接账号伪造成功；可一键打开完整管理页。
- [x] 关闭某个平台网页增强后停止其页面注入并清理已注入入口；浏览器内置权限撤销后不影响本地管理能力。
- [x] DOM 识别失败仅非阻塞提示；平台原有 Star、取消 Star 和导航仍可操作，不采集或向外发送整页 HTML。
- [x] 通过应用接口验证各入口读写同一记录；平台 DOM fixture 和实际 Chromium 页面 smoke 覆盖动态列表、已有/刚 Star/取消状态及双平台隔离。
- [x] 新界面支持既有中英文、明暗主题与键盘操作；权限仅扩大到用户启用的必要 Gitee 页面。

## Coverage

对应用户故事：28–36、89；全量快速搜索由本地精确检索票提供，不要求平台 API 同步先完成。

## Comments

### 2026-12-02 — 实现与确定性验收

- 已实现 Gitee 仓库页、GitHub/Gitee Star 列表逐项备注及工具栏当前／最近项目入口；各入口共用本地记录。IndexedDB 版本升级保留原有 GitHub 数据和偏好；跨平台同名账号及相同稳定 ID 不合并。
- Gitee 默认关闭，仅在用户点击启用时请求可选 host 权限；关闭增强、撤权和运行时失效均清理入口，本地管理不依赖平台权限。无法确认 Gitee 页面账号时保持独立待认领身份，不解析或执行网页内联脚本猜测归属。
- 最近 Star 仅展示明确时间的数据；仓库更新时间、页面观察时间和排序不作为 Star 时间。未连接账号时明确显示仅本地，未接入平台同步。
- 最后代码变更后验证：`npm run typecheck`、`npm run lint`、`npm test -- tests/application.test.ts tests/page-bridge.test.ts`（108 条）、`npm run build`、`npm run test:smoke`（12 条）通过。也运行了完整 Vitest 命令；路由 fixture 的查询拼接问题已修正，最后针对该仓库全部两个测试文件重跑通过。
- Standards / Spec 双轴审查的问题均已修复并经定点复核：临时 DOM 丢失保留打开的草稿、Gitee 大小写身份不折叠、名为 `stars` 的仓库不误判为列表。浏览器回归覆盖这些路径、权限关闭／撤销、动态列表和跨入口编辑。
- 已查看真实构建扩展在受控 Gitee 页面中的中文深色编辑器和 420px 工具栏；fixture smoke 不等同于真实平台验收。无头权限确认采用浏览器站点设置预先允许 host，再走实际应用启用流程，详见 `docs/browser-acceptance.md`。
- 全局 `npm run format:check` 被未改动的 `.github/CONTRIBUTING.md`、`.github/PULL_REQUEST_TEMPLATE.md` 原有格式问题阻止；本次变更文件的 Prettier 检查通过，未修改无关文件。构建有依赖 zod 的 PURE 注释警告，不影响成功输出。
- 首项保留未勾选：仓库页流程已通过实际 Chromium fixture smoke，仍待测试者在真实 Chrome／Edge 登录页面验收 Gitee 与双平台列表，并人工接受／拒绝首次权限提示。未执行真实平台写操作；按 `docs/browser-acceptance.md` 完成人工验收后记录浏览器版本和结果。当前状态表示代码实现完成、等待人工验收。
