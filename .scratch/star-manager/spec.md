# GitHub / Gitee Star 管理器

Status: ready-for-agent

## Problem Statement

用户在 GitHub、Gitee 上积累了大量 Star 项目后，通常只剩下仓库名称、Owner 和平台描述，无法快速回忆项目用途。平台原生 Star 列表也不支持用户自己的说明、备注和标签，导致“记得需要某个功能，但找不到收藏过的项目”。

用户还需要在刚刚 Star 一个仓库时立即记录上下文，并希望用自然语言搜索、批量整理和发现新的开源项目。解决方案必须同时保护平台账号隔离、用户数据控制权、AI 请求范围和批量写入安全。

## Solution

交付一个面向 Chromium 系浏览器的 Manifest V3 扩展，首版支持 GitHub 和 Gitee。

- 以“平台账号 + 平台稳定仓库 ID”识别 Star 项目；GitHub/Gitee 账号、同平台多个账号互不绑定。
- 使用本地数据作为运行时主数据；GitHub Gist 是可选的加密云端备份、同步、导入和导出目标。Gitee 默认本地，是否把 Gitee 管理数据备份到 GitHub Gist 由用户单独选择。
- 提供工具栏弹窗和独立管理页面。弹窗完成当前仓库的快速备注，独立页面提供完整检索、编辑、批量操作、AI、冲突处理和设置。
- 在 GitHub/Gitee 仓库页与 Star 列表页通过内容脚本显示网页备注入口。DOM 抓取只负责即时交互，平台官方接口负责全量同步和事实数据。
- 用本地精确检索执行所有 Star 搜索。AI 只把自然语言转换为结构化查询并解释本地结果，不能代替本地数据源或捏造项目。
- AI 只拥有本项目的封闭工具集：查询、建议、批量生成、同步、官方平台搜索和打开链接。任何写入都先预览再确认；AI 不能执行 Star、取消 Star、Fork、评论、Issue 或任意网页自动化。
- 支持 OpenAI Chat、Responses、Images 和 Anthropic Messages 配置，支持用户主动发送图片分析，以及根据项目管理记录主动生成视觉卡片。
- 无项目自建后端、无项目账号体系、默认无遥测。API Key、OAuth Token、聊天记录和图片不进入 Gist 或普通导出。

## User Stories

### 平台账号与首次同步

1. As a GitHub 用户, I want to 连接一个 GitHub 账号, so that 我可以同步该账号的 Star 项目。
2. As a Gitee 用户, I want to 连接一个 Gitee 账号, so that 我可以同步该账号的 Star 项目。
3. As a 同时使用两个平台的用户, I want to 分别连接 GitHub 和 Gitee, so that 两个平台的身份和 Star 集合不会被错误合并。
4. As a 拥有个人和工作账号的用户, I want to 连接多个 GitHub 或多个 Gitee 账号, so that 每个账号的项目和管理记录都能独立维护。
5. As a 用户, I want to 只连接我选择的平台账号, so that 首次使用不被不必要的授权流程阻塞。
6. As a 用户, I want to 在首次授权后看到分页同步进度, so that 我知道哪些 Star 项目已经可以使用。
7. As a 用户, I want to 在初次同步未完成时仍能查看已有结果, so that 我不必等待整个列表完成才开始工作。
8. As a 用户, I want to 看到“结果可能不完整”的状态, so that 我不会把尚未同步的数据误认为没有匹配项目。
9. As a 用户, I want to 手动立即同步, so that 我可以在需要时刷新平台变化。
10. As a 用户, I want to 可选开启定时同步, so that 我可以在不持续后台请求的前提下保持数据较新。
11. As a 用户, I want to 在授权失败、限流或网络错误时保留最后成功数据, so that 暂时故障不会清空我的管理视图。
12. As a 用户, I want to 断开平台授权而不删除既有管理记录, so that 我可以停止同步但保留个人知识。

### Star 项目身份与生命周期

13. As a 用户, I want to 让项目由平台稳定仓库 ID 识别, so that 仓库改名或转移 Owner 后仍能找到原记录。
14. As a 用户, I want to 在缺少稳定 ID 时使用规范化仓库 URL 暂存, so that 网页快速备注不必等待 API 授权。
15. As a 用户, I want to 在 ID 和 URL 都无法确认时看到待人工匹配状态, so that 插件不会把同名仓库错误合并。
16. As a 用户, I want to 在取消 Star 后保留备注、说明和标签, so that 平台收藏状态变化不会删除我的个人信息。
17. As a 用户, I want to 默认隐藏已取消 Star 的项目, so that 日常浏览仍聚焦当前收藏。
18. As a 用户, I want to 通过筛选查看已取消 Star 的项目, so that 我可以恢复或清理历史记录。
19. As a 用户, I want to 在仓库被删除、改为私有或失去权限时看到可访问状态, so that 我能区分项目消失、权限不足和临时同步失败。
20. As a 用户, I want to 让不可访问仓库的个人记录继续存在, so that 平台状态不会抹掉我的说明。

### 个人管理记录

21. As a 用户, I want to 为 Star 项目填写简短备注, so that 我能快速记录下一步行动。
22. As a 用户, I want to 为 Star 项目填写较完整说明, so that 我能记录用途、适用场景和自己的理解。
23. As a 用户, I want to 为一个项目添加多个扁平标签, so that 我可以按领域、用途或处理状态归类。
24. As a 用户, I want to 看到平台描述与个人说明分开, so that 平台原文变化不会覆盖我的判断。
25. As a 用户, I want to 修改或删除自己的备注、说明和标签, so that 管理记录可以持续维护。
26. As a 用户, I want to 标签在大小写和首尾空白上保持一致, so that 同一标签不会因输入格式产生重复筛选项。
27. As a 用户, I want to 相似标签不被系统自动合并, so that 系统不会未经授权改变我的分类语义。

### 网页即时备注

28. As a 用户, I want to 在 GitHub 仓库页刚点击 Star 后看到“备注”按钮, so that 我可以在记忆最清晰时记录原因。
29. As a 用户, I want to 在 Gitee 仓库页刚点击 Star 后看到“备注”按钮, so that 两个平台拥有一致的即时记录体验。
30. As a 用户, I want to 在已经 Star 的仓库页再次打开时看到“备注”入口, so that 历史项目也能快速补充资料。
31. As a 用户, I want to 在 Star 列表页的项目旁看到“备注”入口, so that 我可以连续整理大量项目。
32. As a 用户, I want to 在轻量弹窗中同时填写备注、说明和标签, so that 我不必离开当前平台页面。
33. As a 未完成插件 API 授权的用户, I want to 先保存页面识别出的本地记录, so that 页面快速备注不被授权流程阻塞。
34. As a 用户, I want to 在网页识别失败时仍能使用弹窗和独立管理页, so that DOM 改版不会破坏核心管理能力。
35. As a 用户, I want to 看到网页入口只在仓库身份和 Star 状态确认后出现, so that 快速入口不会绑定错误项目。
36. As a 用户, I want to 平台原有 Star 操作在插件识别失败时继续正常工作, so that 扩展不会破坏原网站。

### 本地精确检索

37. As a 用户, I want to 搜索项目名称、Owner 和仓库路径, so that 我可以按记忆中的项目身份定位仓库。
38. As a 用户, I want to 搜索平台描述和 Topics, so that 我可以按项目公开用途查找。
39. As a 用户, I want to 搜索备注、说明和标签, so that 我可以按自己的知识体系查找。
40. As a 用户, I want to 按平台和平台账号筛选, so that 我可以只查看指定数据来源。
41. As a 用户, I want to 按当前 Star、已取消 Star、可访问状态筛选, so that 我可以控制结果生命周期范围。
42. As a 用户, I want to 按标签、有无备注和有无说明筛选, so that 我可以找到待整理项目。
43. As a 用户, I want to 按最近 Star、最近修改、仓库更新时间或名称排序, so that 我可以用合适顺序浏览结果。
44. As a 用户, I want to 默认只看到当前仍 Star 的项目, so that 普通检索不会被历史记录干扰。
45. As a 用户, I want to 看到检索条件、命中数量和同步完整度, so that 我能判断结果是否可靠。
46. As a 用户, I want to 在 AI 参与时仍由本地索引执行检索, so that 自然语言搜索不会漏掉项目或制造假结果。
47. As a 用户, I want to 看到 AI 对关键词的扩展, so that 我能理解自然语言查询如何变成精确条件。
48. As a 用户, I want to 明确知道首版不搜索 README、代码、Issue 和 Release, so that 我不会误解索引覆盖范围。

### 候选项目发现

49. As a 用户, I want to 用 AI 搜索 GitHub/Gitee 上的新项目, so that 我可以发现尚未 Star 的候选项目。
50. As a 用户, I want to 看到候选项目的可验证平台 URL、平台和推荐理由, so that 我可以自行核实来源。
51. As a 用户, I want to 把候选项目与 Star 项目分开查看, so that 未确认项目不会污染收藏列表。
52. As a 用户, I want to 给候选项目添加临时备注和标签, so that 我可以在决定是否 Star 前记录想法。
53. As a 用户, I want to 确认后将候选项目转为管理项目, so that 进入 Star 集合的动作仍由我在平台上完成。
54. As a 用户, I want to 看不到没有可靠来源的模型输出, so that 模型不会凭空创建仓库记录。
55. As a 用户, I want to 首版候选搜索使用官方平台搜索, so that 结果地址和元数据更容易验证。

### AI 管理助手

56. As a 用户, I want to 创建多个命名 AI 配置, so that 我可以分别使用不同服务商、模型或本地模型。
57. As a 用户, I want to 配置 OpenAI Chat、Responses、Images 或 Anthropic Messages 协议, so that 我可以使用已有模型接口。
58. As a 用户, I want to 配置 endpoint、模型和能力标记, so that 插件不会假设每个模型都支持图片或流式输出。
59. As a 用户, I want to 在聊天中上传、粘贴或拖入图片, so that AI 可以分析项目截图、架构图和报错截图。
60. As a 用户, I want to 在发送图片前看到当前服务商和发送提示, so that 我知道图片会离开本机并发送给谁。
61. As a 用户, I want to 根据项目管理记录主动生成视觉卡片, so that Images 协议有明确的管理场景。
62. As a 用户, I want to 在生成视觉卡片前看到要发送的字段, so that 我可以控制项目内容范围。
63. As a 用户, I want to 让 AI 搜索本地 Star 项目, so that 我可以使用自然语言表达检索条件。
64. As a 用户, I want to 让 AI 查看我明确选中的项目, so that AI 可以基于项目上下文给出建议。
65. As a 用户, I want to 让 AI 生成备注、说明和标签建议, so that 整理大量项目更高效。
66. As a 用户, I want to 让 AI 发起同步或打开项目链接, so that 对话可以连接到本项目允许的操作。
67. As a 用户, I want to 阻止 AI 执行 Star、取消 Star、Fork、评论和 Issue, so that AI 不会代表我在平台上做外部写操作。
68. As a 用户, I want to 阻止 AI 读取任意网页、执行脚本或系统命令, so that AI 不是通用浏览器代理。
69. As a 用户, I want to 在单条 AI 写入前看到预览, so that 我可以拒绝错误内容。
70. As a 用户, I want to 在批量 AI 写入前看到目标数量、列表和逐项变更, so that “所有项目”不会变成不可控的写操作。
71. As a 用户, I want to 取消运行中的聊天、图片或批量任务, so that 网络慢或范围过大时不会被迫等待。
72. As a 用户, I want to 看到逐项失败结果, so that 部分成功时我知道哪些记录仍需处理。
73. As a 用户, I want to 对话记录只保存在本地, so that 聊天上下文不会默认同步到云端。
74. As a 用户, I want to 单独删除 AI 对话和任务记录, so that 我可以清理可能包含敏感内容的本地历史。

### Gist、导入导出与冲突

75. As a 用户, I want to 在本地离线管理 Star 项目, so that 网络故障不会阻塞核心功能。
76. As a 用户, I want to 可选启用 GitHub Gist 同步, so that 我可以在设备之间恢复个人管理记录。
77. As a 用户, I want to 为 GitHub 和 Gitee 数据分别选择是否备份, so that Gitee 数据不会因为 GitHub 身份被默认绑定。
78. As a 用户, I want to 本地每次变更经过防抖后自动同步, so that Gist 保存接近实时的管理数据而不为每次按键请求网络。
79. As a 用户, I want to 在 Gist 失败时继续本地编辑, so that 云端故障不会造成数据不可用。
80. As a 用户, I want to 把 Gist 内容默认客户端加密, so that 获得 Secret Gist URL 的人不能直接读取我的备注和说明。
81. As a 用户, I want to 在新设备输入独立加密密码后恢复 Gist, so that 云端密文仍可跨设备使用。
82. As a 用户, I want to 被明确告知忘记加密密码无法恢复, so that 我不会把密码丢失误认为可由项目方找回。
83. As a 用户, I want to 导出版本化 JSON, so that 我可以离开扩展或建立离线备份。
84. As a 用户, I want to 导入前看到版本、数量和差异, so that 导入不会静默覆盖本地数据。
85. As a 用户, I want to 在导入冲突时选择本地值、导入值或字段合并, so that 两台设备的内容都不会丢失。
86. As a 用户, I want to 看到独立的冲突列表, so that 复杂合并不会被隐藏在普通同步状态中。
87. As a 用户, I want to 在删除本地平台数据、断开授权和删除 Gist 时看到不同影响范围, so that 高风险操作不会被混淆。
88. As a 用户, I want to 导出不包含 API Key、OAuth Token、图片和聊天记录, so that 备份文件本身不会成为凭据泄露源。

### 弹窗、独立页面和隐私

89. As a 用户, I want to 在工具栏弹窗中快速查看当前项目和同步状态, so that 我可以在几秒内完成常用操作。
90. As a 用户, I want to 在独立页面查看完整列表、详情、筛选和批量工具, so that 复杂管理不受弹窗尺寸限制。
91. As a 用户, I want to 在设置中选择中文或英文, so that 我可以使用熟悉的界面语言。
92. As a 用户, I want to 跟随系统明暗主题或手动切换, so that 长时间使用时界面舒适。
93. As a 用户, I want to 看到扩展只申请 GitHub/Gitee 和我配置的模型域名权限, so that 无关网页不会被读取。
94. As a 用户, I want to 让项目方不接触我的 Star、备注、图片和密钥, so that 本地优先设计真正减少数据托管。
95. As a 用户, I want to 默认关闭遥测, so that 使用行为不会在没有明确同意时上传。

## Implementation Decisions

### 领域规则

- Star 项目按平台账号隔离。唯一身份优先使用平台稳定仓库 ID，缺失时使用规范化 URL；不按名称自动合并。
- 候选项目是尚未确认 Star 的外部项目，不能进入 Star 项目集合。
- 平台元数据与项目管理记录分开；平台同步可以更新名称、描述、Topics、状态和时间，但不能删除用户备注、说明或标签。
- 取消 Star、断开授权、仓库删除、仓库私有化或失去权限都不会自动删除项目管理记录。
- 标签是扁平多值文本；规范化大小写和首尾空白，不自动合并相似标签。

### 最高测试 seam

所有用户可见流程优先通过一个 `Star Management Application` 的应用接口测试。该接口负责把平台同步、本地检索、用户管理记录、备份、AI 工具确认和任务状态组合成用户可观察的结果；UI、内容脚本和 service worker 只通过消息适配器调用它。

平台、Gist、AI 协议和浏览器页面各自是该应用接口以下的 Adapter seam。它们可以用内存 adapter 替换，不把网络、DOM 或模型响应暴露给验收测试。这样大多数行为测试只跨越一个最高 seam，适配器测试只覆盖各外部协议的映射与错误。

### 扩展运行模型

- 使用 TypeScript、React 19、Vite、Tailwind CSS v4 和 Chromium Manifest V3。
- MV3 service worker 负责消息路由、同步调度、平台/Gist 请求和任务检查点；不能依赖 service worker 进程内状态保持任务。
- 工具栏弹窗和独立管理页共享领域应用接口和 UI 语言；弹窗只提供快速路径，独立页面提供完整流程。
- 内容脚本只作用于 GitHub/Gitee 官方页面，识别仓库身份、Star 状态和页面变化，并通过最小结构化消息调用应用接口；不能把整页 HTML 发送给 AI。
- 浏览器权限最小化：平台页面权限与用户明确配置的 AI endpoint 权限分离；本地/内网 endpoint 需要显式配置和提示。
- 使用 IndexedDB 保存本地 Star 数据、索引、任务检查点、冲突和非敏感设置；凭据与业务数据分离，浏览器扩展本地存储不被当作硬件密钥库。

### 平台与同步接口

- GitHub、Gitee 通过独立 Platform Adapter 实现授权、分页 Star 同步、仓库身份解析和官方项目搜索；平台差异不泄漏到 UI 或 AI 工具。
- 首次授权全量同步；支持手动同步、打开独立页面时检查、用户可选定时同步。默认不强制持续后台请求。
- 同步保存分页/游标检查点、最后成功快照、错误、完成度和最后同步时间。失败保留旧数据；未完成时返回 `可能不完整` 状态。
- API 优先使用官方授权；Token fallback 仅本地保存。若 Gitee 某项官方能力不足，明确降级为本地或网页入口，不用 GitHub 身份替代。
- 仓库重命名或转移由稳定 ID 解析；无法确认时进入人工匹配，不静默绑定同名仓库。

### 本地检索接口

- Local Search 接受平台、账号、Star 状态、标签、字段、关键词和排序等结构化条件。
- 返回匹配项目 ID、总数、实际条件、排序、索引覆盖范围和同步完整度。
- 精确检索只覆盖项目名、Owner、仓库路径、平台描述、Topics、备注、说明和标签；首版不索引 README、代码、Issue、Release，不建立向量索引。
- AI 查询流程是“模型解析意图 → 应用校验结构化条件 → 本地检索 → 模型解释结果”。模型不能直接声称访问了完整 Star 数据。

### AI Provider 与工具接口

- 支持多个命名 AIProviderProfile，每个 profile 声明协议、endpoint、模型、能力和本地 credential reference。
- Chat、Responses、Images、Anthropic Messages 使用统一的内部消息/流事件/能力接口；协议特有字段在 Adapter 内转换，能力缺失必须显式报错。
- OpenAI Chat/Responses 和 Anthropic Messages 的图片输入通过多模态消息；Images 单独用于视觉卡片生成/编辑，不把两者混为一个能力。
- AI Tool Executor 只注册本项目工具：本地检索、查看选中项目、生成项目管理记录建议、发起同步、官方平台搜索、打开链接、视觉卡片预览。
- 工具输出经过 schema 校验；目标集合由本地检索确定；写入工具只生成待确认变更，不直接提交。
- 单条和批量写入均需要用户确认。批量任务分批处理，逐项记录成功、失败、取消、待确认；取消不回滚已确认写入。
- 图片和项目字段发送前显示服务商与范围；图片默认只发送本次请求，不保存到 Gist。
- AI 对话和 AIJob 只保存在本地，可单独清理；不导出、不同步，除非用户另行选择。

### 数据与备份

- 核心实体包括 PlatformAccount、Repository、StarMembership、ProjectRecord、CandidateProject、SyncCheckpoint、BackupState、FieldConflict、AIProviderProfile、Conversation 和 AIJob。
- `StarMembership` 的唯一键是平台账号与仓库；`ProjectRecord` 也按同一组合关联，保证多个账号 Star 同一仓库时仍是独立记录。
- Gist 是可选云端备份 Adapter，不是运行时数据库。变更经防抖后写入；离线或失败时保留待同步状态。
- Gitee 管理数据是否进入 GitHub Gist 由用户按平台选择，不产生账号绑定。
- Gist 和完整 JSON 使用版本号；保存稳定仓库引用、Star 状态、必要平台元数据和项目管理记录，不保存密钥、图片或聊天。
- 默认使用客户端加密的版本化 JSON：加密密码不出本机、不进入 Gist 或导出；新设备恢复需输入密码；忘记密码无法恢复。Secret Gist 只减少发现范围，不被描述为真正私有。
- 若用户明确关闭客户端加密，产品必须显示 Secret Gist 可由 URL 持有者读取的风险后才能继续；这是显式高级选项，不是默认路径。
- 导入先校验版本、解密、解析和显示差异；匹配使用平台/稳定 ID，缺 ID 时使用规范化 URL；默认不覆盖。
- 多设备同步按字段合并；同一字段并发修改形成 FieldConflict，保留本地值、云端值、时间和版本，独立页面解决。不能采用无条件最后写入获胜。

### 隐私、权限和错误

- 无自建后端、项目账号体系和默认遥测。
- AI 请求由扩展直接发送到用户配置 endpoint；项目方不代理请求、不接触密钥和内容；endpoint 失败不静默切换。
- API Key/OAuth Token 不能进入 Gist、JSON、聊天记录和错误日志；日志脱敏。
- 图片和项目字段发送前必须显示当前 provider；模型第三方处理受其服务政策约束。
- 页面脚本识别失败不阻塞平台原有功能，不把不确定 DOM 状态写成事实；弹窗和独立页面始终可用。
- 断开授权、删除本地平台数据和删除 Gist是三个独立操作，各自显示影响范围并二次确认。

## Testing Decisions

- 测试只验证用户可观察结果和应用接口契约，不验证 React 组件树、CSS class、DOM selector 的内部排列或具体 adapter 私有实现。
- 最高 seam 是 `Star Management Application` 应用接口；大多数行为测试使用 in-memory Platform、Backup、AI 和 Clock adapter，避免网络和模型非确定性。
- `Project Catalog` 测试：多平台/多账号隔离、项目管理记录与平台元数据分离、取消 Star/断开授权/不可访问状态不丢记录、稳定 ID 重命名保持关联、同名仓库不误合并。
- `Sync Engine` 测试：分页完成度、检查点恢复、部分失败保留旧快照、限流/网络错误、未完成时检索结果标记不完整、手动与定时触发不重复运行。
- `Local Search` 测试：字段搜索、标签/账号/平台/状态筛选、排序、无结果与不完整索引、结构化查询校验；测试结果必须能回溯到具体 Star 项目。
- `Page Bridge` 测试：GitHub/Gitee 页面身份解析、刚 Star/已 Star/取消 Star 的入口状态、SPA DOM 变化、识别失败不破坏原网页、未授权时待确认记录。
- `Backup Adapter` 测试：版本校验、客户端加密/解密、错误密码拒绝、缺字段迁移、Gist 写入防抖、ETag/版本冲突、字段级合并、导入预览、密钥/聊天/图片不落盘到备份。
- `AI Provider Adapter` 测试：各协议文本/图片/流式事件转换、能力声明、协议错误、取消、超时和敏感信息脱敏；使用固定 fixture，不调用真实模型。
- `AI Tool Executor` 测试：工具白名单、结构化查询由本地执行、无来源候选拒绝、写入预览不改变数据、确认后写入、批量部分失败、取消保留状态、禁止外部副作用。
- `Project Management UI` 测试：弹窗快速路径、独立页完整路径、筛选/编辑/冲突解决/导入预览、中文/英文、暗色主题、键盘和可访问名称；只断言用户可见行为。
- 当前仓库没有既有应用测试先例；第一批实现应建立上述应用接口的契约测试和平台/AI adapter fixture 测试，之后再增加实际 Chromium 页面 smoke 测试。

## Out of Scope

- 自建后端、项目账号体系、团队协作、组织共享和服务端集中存储。
- 代替用户 Star、取消 Star、Fork、评论、Issue、关注或任何平台写操作。
- 通用 AI 浏览器代理、任意网页读取、任意 JavaScript、系统命令或模型自主执行。
- GitHub 与 Gitee 账号自动映射、邮箱关联、仓库自动合并。
- README、代码、Issue、Release 的默认全文索引。
- 首版向量语义搜索、自动标签合并、标签层级/颜色/图标和自定义主题编辑器。
- 通用网络搜索；候选项目首版只来自 GitHub/Gitee 官方搜索。
- AI 对话、图片和密钥的默认云端同步。
- 默认遥测、项目方代理 AI 请求、项目方托管 API Key。
- Safari、Firefox 等非 Chromium 浏览器的首发兼容承诺；架构保留后续验证空间。
- 图像生成以外的通用图片资产库；项目视觉卡片需要用户主动生成和保存。

## Further Notes

- GitHub 官方文档明确说明 Secret Gist 不是真正私有：不出现在发现页和搜索中，但拿到 URL 的人可以读取。因此默认采用客户端加密；若开放明文选项，必须在界面明确风险。
- GitHub REST 文档提供认证用户 Star 列表及单仓库 Star 状态接口，Star 响应包含 `starred_at` 与仓库稳定 ID；实现仍需按官方权限和分页契约验证。
- MV3 的 service worker 会休眠，所有同步和 AI 任务必须有持久检查点；内容脚本、扩展页和 service worker 通过消息通信，不共享隐式可变内存。
- React 官方建议将外部可变状态通过 `useSyncExternalStore` 接入 UI；本方案的领域应用接口和持久层状态应保持在 React 外部，React 只订阅可观察快照。
- Tailwind CSS v4 采用 CSS-first 配置和官方 Vite plugin；视觉 tokens 放在 CSS 主题层，不把领域状态规则散落在样式配置中。
- Gitee OAuth、Star 列表分页、稳定仓库 ID、搜索能力和权限 scope 在实现前必须使用其官方文档逐项核实；若能力差异存在，保持 Platform Adapter 隔离并按产品规则降级。
- 方案已按 `ready-for-agent` 发布；实现顺序建议为：领域与本地存储 → GitHub/Gitee adapter → 本地检索 → 弹窗/独立页 → 页面增强 → Gist 加密备份 → AI provider/tool → Images 视觉卡片。
