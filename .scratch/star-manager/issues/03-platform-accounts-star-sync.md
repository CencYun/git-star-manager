# 03: GitHub 与 Gitee 多账号连接及 Star 全量同步

**What to build:** 用户独立连接一个或多个 GitHub/Gitee 平台账号，首次连接后即可在完整管理页查看分页导入的真实 Star 项目，手动刷新，并在失败时继续使用已有数据。两平台不互相绑定，Gitee 用户不需要 GitHub 身份。

**Blocked by:** 01 — GitHub 网页备注与本地管理闭环。

**Status:** ready-for-human

## 范围与约束

- 以两个真实 Platform Adapter 实现授权、账号识别和分页 Star 读取；复用同一应用接口，不建设独立平台业务分支。
- 先核实官方授权、分页、scope 和稳定仓库 ID。不能把需要保密的 OAuth client secret 打包进扩展；采用官方适用于公开客户端的方式，不支持时提供明确的本地 Token 连接路径，不引入自建后端。
- 官方确实不提供的字段显示未知，不伪造；不得用 GitHub 账号替代 Gitee 身份或用 DOM 列表假装全量 API 成功。

## Acceptance criteria

- [ ] 每个平台均可单独连接；同平台多个账号拥有各自的凭据、Star 集合和管理记录，界面可识别当前来源。
- [ ] 首次连接自动分页同步，手动同步可更新；展示进度、已读取数量、最后成功时间和错误，未读完时明确结果可能不完整。
- [ ] 保存可恢复的同步检查点；网络失败、限流、失效授权不会清空最后成功数据，不报告全量完成，不将缺失分页误标为取消 Star。
- [ ] 保存平台稳定仓库 ID、规范 URL、名称、Owner、平台描述、可用的 Topics/Star 时间/更新时间；平台字段与个人记录分开更新。
- [ ] 网页暂存记录只能在平台、仓库和账号归属均确认后合并；存在歧义时要求用户认领，不跨账号覆盖。
- [ ] 断开账号清除该连接凭据并停止后续请求，但保留管理记录；删除该账号本地数据是独立二次确认操作，不能误删其他账号。
- [ ] Token/OAuth 凭据不暴露给内容脚本、模型、普通设置导出或日志；没有平台写操作权限需求时不索取不必要 scope。
- [ ] 平台官方能力不足时显示具体限制和可用本地/Token 路径；不得把缺失能力伪装为完成。
- [ ] 通过最高应用接口测试多账号隔离、分页完整度、部分失败与认领；用平台响应 fixture 验证 Adapter，并在 Chrome/Edge 验证真实连接和列表路径。
- [ ] 用户可只连接 Gitee 完整使用同步功能；无需先完成 Gitee 网页增强票。

## Comments

- GitHub 的本地 Token 路径、只读 Star 分页 Adapter、IndexedDB 检查点、隔离、失败保留、账号断开／删除、认领、进度 UI 和平台响应 fixture 已实现。Token 指引推荐 Fine-grained `Starring: read`；不需要平台写权限。当前扩展没有配置 OAuth 客户端，因此连接不是 OAuth 登录。
- Gitee 身份可通过单独本地 Token 确认，但官方已明确下线用户 Star 列表 API，无法实现这张票要求的 Gitee Star 全量导入。Gitee API Adapter 如实标记为不可用，不读订阅／收藏替代接口、不抓 DOM 冒充完整列表。官方公告：https://gitee.com/oschina/Official_1/blob/master/README.md；官方 Swagger：https://gitee.com/api/v5/swagger_doc。
- GitHub 权限依据：https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens?apiVersion=2026-03-10#user-permissions-for-starring 。OAuth 官方流程见 https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps；若交换流程需要 client secret，不将密钥打包到扩展。
- 余项：票据要求的“只连接 Gitee 即可完成全量 Star 同步”与官方 API 退役事实冲突；需产品/维护者决定是否接受“仅身份连接、Star 列表不可同步”的降级。Chrome/Edge 使用真实账号的联网验收也尚未执行；测试 fixture 不代表平台通过。

## Coverage

对应用户故事：1–9、11–15；平台定时同步与复杂仓库生命周期由后续票扩展。
