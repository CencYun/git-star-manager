# GitHub Star Manager

以 GitHub Star 仓库管理为方向的项目，目前处于仓库初始化阶段。

当前仓库仅包含协作规范与工程技能配置，尚无应用源码、依赖清单、构建脚本或测试。因此，暂不提供安装、启动或部署命令。

## 仓库结构

```text
.
├── README.md                         # 项目说明
├── AGENTS.md                         # 工程技能配置入口
├── .gitmessage                       # Git 提交信息模板
├── .github/
│   ├── CONTRIBUTING.md               # 贡献指南
│   └── PULL_REQUEST_TEMPLATE.md      # Pull Request 模板
└── docs/agents/
    ├── issue-tracker.md              # 本地任务管理约定
    ├── triage-labels.md              # 任务分诊状态映射
    └── domain.md                     # 领域文档读取规则
```

## 任务与规格

项目使用本地 Markdown 文件管理任务与规格，具体约定见[任务管理说明](docs/agents/issue-tracker.md)：

- 功能规格：`.scratch/<feature-slug>/spec.md`。
- 实现任务：`.scratch/<feature-slug>/issues/<NN>-<slug>.md`，从 `01` 开始编号，每个任务独立成文件。
- 分诊状态：在任务文件顶部附近记录 `Status:`，使用[分诊状态映射](docs/agents/triage-labels.md)中定义的状态值。

`.scratch/` 及其内容在实际创建任务时按需添加。

## 领域文档与工程技能

工程技能的入口为 [AGENTS.md](AGENTS.md)，领域文档采用单上下文布局：根目录的 `GLOSSARY.md` 保存术语，`docs/adr/` 保存架构决策记录。两者按需创建，缺失时不阻塞工作。

读取及维护规则见[领域文档说明](docs/agents/domain.md)。工程技能的仓库配置可直接在 `docs/agents/` 下修改。

## 参与贡献

提交改动前请阅读[贡献指南](.github/CONTRIBUTING.md)，创建 Pull Request 时填写 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md)。

提交信息遵循 Conventional Commits，例如：

```text
docs: 添加项目说明与协作规范
```

如需在本地启用仓库提供的[提交信息模板](.gitmessage)，可运行：

```sh
git config --local commit.template .gitmessage
```
