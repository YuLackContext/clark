# Clark

给 AI agent（Codex、Claude Code 等）用的本地工作记忆。

它做三件事：

1. **只记一句话的事实，每条都挂来源。** 不存整段聊天记录和文档原文，只存“发生了什么”以及“去哪能看到原文”。
2. **事实和判断分开存。** “接口推迟一周”是事实；“第三方能力不达标时先看能不能用产品兜底”是判断。判断必须引用事实，召回时单独一栏，不会被当成事实复述。
3. **回答前按问题取一小包。** 一次默认 5 条左右，约 1KB，而不是把整个项目都塞进上下文。

```text
$ clark recall "报销 App 最大的风险是什么？"
Clark recall | light_question
Scope: project:报销 App 改版
Facts:
- [risk/研发 2026-11-18] 财务系统的审批接口还没有测试环境，联调可能推迟一周，张三在跟财务确认。 ← demo-meeting-1118
- [metric/数据 2026-11-18] 上线判断看两个指标：单次报销平均耗时、OCR 一次识别成功率，后者目标 90%。 ← demo-meeting-1118
- [status/研发 2026-11-20] OCR 接入已完成，内部测试 200 张发票一次识别成功率 86%，主要失败在手写发票。 ← demo-chat-1120
- [plan/排期 2026-11-18] 计划 12-09 提测，12-16 灰度 10% 员工。 ← demo-meeting-1118
- [summary/产品 2026-11-01] 报销 App 改版的目标是把一次报销从平均 6 步减到 3 步，首期只覆盖差旅和餐饮两类。 ← demo-prd-expense
```

（示例数据是虚构的，在 `examples/demo.jsonl`。）

## 适合谁

- 每天和 agent 一起推进多个项目，希望它记得上周定了什么、谁负责、口径改过几次；
- 希望 agent 引用的每句话都能追到来源；
- 不想把工作数据交给第三方记忆服务。所有数据都在本机的一个 SQLite 文件里。

不适合：需要多人共享的团队知识库，或者对海量文档做语义检索。

## 安装

### 让 Agent 帮你装（推荐）

把下面这段话发给你的 Agent（Claude Code、Codex 等能执行命令的都可以）：

```text
帮我安装 Clark 工作记忆：先执行 git clone https://github.com/YuLackContext/clark ~/.clark/app，然后读 ~/.clark/app/skills/clark/SKILL.md，按里面「安装」一节一步步做。
```

它会：

- 检查 Node.js 版本，建库；
- 把 [`skills/clark`](skills/clark/SKILL.md) 装进它自己的 skills 目录；
- 把“先召回”的规则给你看，你同意后才追加到 `~/.claude/CLAUDE.md` 或 `~/.codex/AGENTS.md`；
- 问你要不要接飞书，并检查 lark-cli 是否已登录；
- 帮你建好第一批项目。

装好以后，日常不用记命令：问工作问题时 Agent 会先召回；你说“把这个群同步进 Clark”“把这篇 PRD 记一下”，它会自己拉取、整理。

### 手动安装

需要 Node.js 22.5 或更高版本（用内置的 `node:sqlite`），没有其他依赖。

```bash
git clone https://github.com/YuLackContext/clark ~/.clark/app && cd ~/.clark/app
export PATH="$PWD/bin:$PWD/connectors/lark:$PATH"
clark init
```

数据默认放在仓库下的 `memory/`（已加入 `.gitignore`），可以用 `CLARK_HOME` 改到别处，比如 `export CLARK_HOME=~/.clark/memory`。

然后把 [`templates/AGENTS.md`](templates/AGENTS.md) 的内容追加到你的 `AGENTS.md` 或 `CLAUDE.md`，Agent 就会在回答前先跑 `clark recall`，并且只在出现新决策、范围、状态、风险、负责人、截止时间、指标时写入。

先用示例数据试一下：

```bash
CLARK_HOME=/tmp/clark-demo clark init
CLARK_HOME=/tmp/clark-demo clark import examples/demo.jsonl
CLARK_HOME=/tmp/clark-demo clark recall "OCR 成功率没达标应该怎么判断"
```

## 常用命令

```bash
clark add-project --id expense-app --title "报销 App 改版" --alias 报销,expense
clark add-source  --id prd-v3 --type doc --title "报销 PRD v3" --locator https://example.com/prd-v3 --project expense-app
clark add-fact    --project expense-app --kind decision --source prd-v3 \
                  --text "发票识别首期用第三方 OCR，不自研"

# 口径变了：新写一条，指向旧的
clark add-fact    --project expense-app --kind decision --source meeting-1201 \
                  --text "发票识别改为自研，第三方只做兜底" --supersedes fact_xxxx

# 记一条判断，必须引用事实
clark think add --kind decision_rule --fact fact_xxxx \
                --text "第三方能力不达标时，先看失败集中在哪类，能用产品兜底的不急着换"

clark recall "发票识别现在怎么做"
clark recall --deep "报销改版有哪些遗漏"   # 扩大到 12 条
clark recall --json "..."                  # 调试用
```

全部命令见 `clark help`。

## 配置

`clark init` 会把 [`config/default.json`](config/default.json) 复制到 `$CLARK_HOME/config.json`，按自己的工作改：

- `topics`：主题词表。事实的 topic 只能取这里的值，agent 编的新标签会按 `pattern` 自动归到最接近的主题。
- `intents`：识别问题类型的关键词，比如什么算“要原文”、什么算“要最新”。
- `focus_kinds`：问“风险”时优先给 risk 类事实，问“进展”时优先给 status。
- `quality_checklists`：写方案类问题时，提醒 agent 检查的维度。

改完配置跑一次 `clark normalize-labels`，已有事实会按新词表重新归类，原标签保留在 `topic_raw`。

## 接入飞书

Clark 自己不连飞书，而是通过 [lark-cli](https://github.com/larksuite/cli)（飞书官方命令行工具）用**你自己的账号只读**拉取。授权由你在 lark-cli 里完成，Clark 不保存任何飞书凭证。

```text
lark-cli（你的登录） → clark-lark（整理成来源记录） → clark import → Agent 读完判断，写成事实
```

```bash
lark-cli auth login                                    # 一次性，浏览器里确认授权

# 群消息：第一次拉最近 7 天，之后从上次的位置继续
clark-lark chat --chat-id oc_xxx --project expense-app --out inbox/chat.jsonl
clark import inbox/chat.jsonl

# 文档：记下标题、版本号和开头摘要
clark-lark doc --doc https://xxx.feishu.cn/docx/xxx --project expense-app --out inbox/doc.jsonl
clark import inbox/doc.jsonl
```

这一步只建来源索引：每条消息、每篇文档对应一条来源，带链接、版本号和不超过 500 字的摘要。哪些内容值得记成事实，由 Agent 读完之后用 `clark add-fact --source lark-msg-om_xxx` 写入，闲聊和“收到”不会进来。具体流程写在 [`skills/clark/SKILL.md`](skills/clark/SKILL.md#从飞书同步)，装了 skill 的 Agent 会照着做。

几条规则：

- 拉取位置只在写进 `--out` 文件成功后才更新。导入失败时，重新导入同一个文件就行，不会漏消息。
- 没权限、授权过期、群 ID 写错时，会报出是哪个群或哪篇文档、什么原因，不会当成“没有新消息”。
- 需要原文时，Agent 拿来源里的链接，再用 `lark-cli` 回源读取。本地只有摘要。

### 接其他来源（Slack、邮件、会议纪要）

`clark import` 是通用接口。任何脚本只要能输出 JSON Lines，就能接进来，[`connectors/lark/clark-lark`](connectors/lark/clark-lark) 可以当参考实现：

```bash
your-sync-script > batch.jsonl
clark import batch.jsonl
```

格式见 [`docs/DESIGN.md`](docs/DESIGN.md#接入其他来源)。整个文件在一个事务里导入，任何一行有问题就全部回滚，并报出行号。

## 保证召回质量

```bash
clark eval --cases my_cases.json   # 每条用例：问题、应该命中的事实、不该出现的内容、最大字节数
clark doctor                       # 没有来源的事实、依据已失效的判断、过期视图
npm test
```

改了配置或召回逻辑，先跑 `clark eval`。

## 设计取舍

- **不用向量检索。** 个人记忆一般是几千条事实，中文 2–4 字切片加字段权重就够准，结果也能解释“为什么选了这条”。
- **不自动合并语义相近的事实。** 只合并文字完全相同的，宁可多一条，也不悄悄丢信息。
- **出错就报错，不兜底。** 没有来源的事实、没有依据的判断、不存在的 ID，都会直接写入失败。

更多见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## License

MIT © YuLackContext
