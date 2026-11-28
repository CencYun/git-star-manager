# 工程约束

## 目录与依赖方向

采用单包应用，不为空的未来功能预建 packages、抽象仓储或 Adapter。

- `src/application/`：Star Management Application 应用接口、领域校验和事务持久化；不依赖 React、页面 DOM 或 Chrome API。
- `src/runtime/`：类型化消息协议、扩展/开发环境客户端；负责把调用送到应用接口，不复制业务规则。
- `src/entrypoints/`：MV3 后台、内容脚本、三个 React 页面入口；只负责装配生命周期。
- `src/page/`：GitHub 页面识别与补充入口；平台差异限制在此。
- `src/ui/`：共享表单、显示、语言和样式；UI 通过 ApplicationClient 读写数据。
- `public/`：静态扩展 manifest 与商店描述的语言资源。
- `tests/`：应用契约及页面 Adapter 行为测试；`tests/browser/`：构建扩展 smoke。
- `scripts/`：构建装配。service worker 输出 ESM，内容脚本输出单一 IIFE；Chrome 内容脚本不能依赖顶层 ESM import。

新功能先放在能独立解释其行为的位置；出现第二个真实使用者时再提取共享逻辑。平台 API、备份、AI 在对应票实际需要时接入，维持应用接口为最高测试 seam。

## 代码与工程化

TypeScript strict，外部输入先运行时校验，再进入业务事务。避免 `any`、非空断言和忽略诊断；用可区分联合表示确认/未确认状态。函数、变量用 camelCase，React 显示模块用 PascalCase，目录及非 React 文件用 kebab-case。共享符号直接从所有者导入，避免无行为的层层 re-export。

ESLint 约束 Hooks 和代码错误；Prettier 是唯一格式来源；EditorConfig 和 Git 属性固定 UTF-8、两空格、LF。依赖及锁文件一起提交。工具版本声明和命令以 `package.json` 为准；CI 执行静态检查、行为测试、构建和局部浏览器 smoke。

测试从应用接口观察用户结果，保持真实 IndexedDB 事务语义；页面 Adapter 使用固定 DOM fixture，浏览器 smoke 使用真实构建产物。人工在线验收不混入确定性测试。任何测试均不依赖个人 GitHub 账号、已有浏览器数据或平台写入。

## 数据不变量

1. 平台元数据和项目管理记录分开存储、分开校验。网页观察只能更新平台字段；保存/清除个人内容不能改写平台描述。
2. 页面登录名只是待确认区域，不是 OAuth 身份。已知页面登录名、不同未知会话、手工未认领记录相互隔离；未知身份绝不自动认领。
3. 缺少稳定 ID 时按规范化 GitHub URL 暂存；名称不是身份。稳定 ID 补齐和重命名保持原记录 ID。稳定 ID 与既有 URL 产生歧义时保留两边、报告冲突，不静默合并。
4. 保存附带记录 revision；只有匹配当前 revision 的事务能提交。并发旧草稿报冲突，不最后写入覆盖；清除也是受 revision 保护的个人字段更新。
5. 标签只 trim、转小写、去空值及完全相同值；不推断同义词。用户文本仅作为纯文本显示。
6. IndexedDB 事务决定写入顺序和完成时点。成功响应在事务提交之后发送；worker 进程内变量不能作为业务真相。修改 schema 必须提升数据库版本并提供保留旧用户记录的迁移。

## 扩展与隐私

所有业务写入由后台应用处理。消息校验来源扩展 ID、发送页面、消息 schema；GitHub 顶层内容脚本只能观察当前仓库、读取外观偏好或在用户点击时打开管理页，不能列出所有个人记录或写入个人内容。

只请求 GitHub host、当前活动标签页临时访问和用于未知身份会话隔离的 storage 权限。内容脚本运行于 isolated world，自己的 UI 使用 Shadow DOM；网页编辑器为同一扩展的 iframe。只传结构化仓库字段，不采集整页 HTML。页面识别不确定时保留原站功能并提供独立页降级；绝不把点击 Star 视为 Star 成功。

本票不发业务网络请求、遥测或远程代码。新增权限、网络目标、数据发送或高风险删除必须在对应票明确目的并更新本文件和验收说明。日志不包含个人内容或未来凭据。
