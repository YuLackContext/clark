---
name: clark
description: Clark 本地工作记忆。回答涉及项目、人、需求、会议、“之前定过什么”的问题前，先用 clark recall 取相关事实；本轮出现新决策、范围、状态、风险、负责人、截止时间、指标时写入；用户说“同步飞书”“把这个群/这篇文档记进 Clark”时，用 lark-cli 拉取并整理成事实。用户第一次要求安装 Clark 时，按本文「安装」一节执行。
---

# Clark

Clark 把工作信息存成一句话的事实，每条都挂来源，存在本机一个 SQLite 文件里。回答前按问题取一小包，通常 1–3KB。

下文 `CLARK` 指 Clark 的安装目录，默认 `~/.clark/app`。

## 安装

用户第一次让你安装时，按顺序做。每一步失败就停下，告诉用户哪一步、什么报错，不要跳过。

1. **检查 Node.js**：`node -v` 要 ≥ 22.5（Clark 用内置的 `node:sqlite`，没有其他依赖）。版本不够就让用户升级，不要替用户装。
2. **拿到代码**：`CLARK` 不存在就执行 `git clone https://github.com/YuLackContext/clark ~/.clark/app`；已存在就进去 `git pull`。
3. **建库**：执行 `~/.clark/app/bin/clark init`，再执行 `~/.clark/app/bin/clark stats`，确认能输出。数据在 `~/.clark/app/memory/`，已被 `.gitignore` 排除，`git pull` 不会动它。
4. **让命令能直接调用**：如果 `~/.local/bin` 在 `PATH` 里，就执行：
   ```bash
   ln -sf ~/.clark/app/bin/clark ~/.local/bin/clark
   ln -sf ~/.clark/app/connectors/lark/clark-lark ~/.local/bin/clark-lark
   ```
   不在 `PATH` 里，就不建链接，下文和第 6 步的规则里都写绝对路径 `~/.clark/app/bin/clark`。
5. **装上这个 skill**：把 `~/.clark/app/skills/clark` 链接到你自己的 skills 目录，这样 `git pull` 后自动更新。
   - Claude Code：`mkdir -p ~/.claude/skills && ln -sfn ~/.clark/app/skills/clark ~/.claude/skills/clark`
   - Codex：`mkdir -p ~/.codex/skills && ln -sfn ~/.clark/app/skills/clark ~/.codex/skills/clark`
   - 其他 agent：放到它读取 skill 或规则的目录；没有这种目录就跳过这一步。
6. **加一条常驻规则**：skill 不一定每次都被触发，所以要在全局规则文件里写一句“先召回”。把 `~/.clark/app/templates/AGENTS.md` 的内容给用户看，用户同意后再追加到：
   - Claude Code：`~/.claude/CLAUDE.md`
   - Codex：`~/.codex/AGENTS.md`

   文件里已经有 Clark 段落就不要重复追加。
7. **飞书（可选）**：问用户要不要接飞书。要接的话：
   - `lark-cli --version` 能运行，就执行 `lark-cli auth status` 看是否已登录。
   - 没装 lark-cli，就请用户按 https://github.com/larksuite/cli 的说明安装。
   - 没登录，就请用户自己执行 `lark-cli auth login` 完成授权。授权要在浏览器里确认，不要替用户操作。
8. **建第一个项目**：问用户最近在推进的 1–3 个项目，逐个执行：
   ```bash
   clark add-project --id <英文短ID> --title <项目名> --alias <别名,简称>
   ```
9. **汇报**：告诉用户装在哪、数据在哪、改了哪些文件、飞书是否接通。

## 回答前：召回

问题涉及项目、人、需求、会议，或者“之前说过什么”时，先执行：

```bash
clark recall "<用户的问题>"
```

- 直接用返回的事实回答。结果不够就加 `--deep`。
- 结果写着 `Source required` 时，去读列出的来源再回答；来源是飞书的，就用下面「回源」一节的命令。
- `Thinking` 栏是过去的判断，不是事实。引用时要说明是判断。
- 回答里分清：事实、推断、建议、待确认。没有依据就直接说没有。

## 回答后：写入

只在本轮出现新决策、范围、状态、风险、负责人、截止时间、指标或稳定偏好时写入。闲聊、普通问答、重复信息都不写。

```bash
clark add-source --id <ID> --type <doc|meeting|im|chat> --title <标题> --locator <链接或位置>
clark add-fact --project <项目ID> --kind <kind> --text "<一句话>" --source <ID>
clark turn --message "<用户消息>" --action keep --reason "<为什么记>" --fact <FACT_ID>
```

- kind 只能用这 10 个：status、decision、scope、risk、task、metric、plan、summary、preference、fact。
- 一条事实只说一件事，不以日期开头；日期用 `--date YYYY-MM-DD` 传。
- 口径变了就新写一条，加 `--supersedes <旧 FACT_ID>`，不要改旧记录。
- 用户纠正了你、定了标准，或者新结果推翻了旧判断时，可以写一条判断，每轮最多 1 条：`clark think add --kind decision_rule --text "..." --rationale "..." --fact <FACT_ID>`。

## 从飞书同步

Clark 不直接连飞书，是通过 `lark-cli` 用用户自己的身份**只读**拉取。`clark-lark` 把拉到的消息和文档整理成来源记录；哪些内容值得记成事实，由你读过之后判断。

### 群消息

1. 找群 ID（如果用户没给）：
   ```bash
   lark-cli im +chat-search --as user --query "<群名关键词>"
   ```
2. 拉取消息：
   ```bash
   clark-lark chat --chat-id oc_xxx --project <项目ID> --out ~/.clark/app/memory/inbox/lark-$(date +%Y%m%d-%H%M).jsonl
   ```
   - 第一次拉最近 7 天，之后从上次的位置继续。要指定时间，用 `--since 2026-11-20` 或 `--since 14d`。
   - 只有写进 `--out` 文件成功，才会记下这次拉到的位置；导入失败的话，重新导入这个文件就行，不会漏消息。
3. 导入来源：
   ```bash
   clark import <上一步的文件>
   ```
4. 读这个文件，逐条判断。消息里有决策、范围、状态变化、风险、负责人、截止时间、指标时，写一条事实，`--source` 用这一行的 `id`（形如 `lark-msg-om_xxx`）。“收到”“好的”、临时约时间、重复转发不写。一批消息通常只能提炼出几条事实，没有值得记的就一条也不写。
5. 事实写完后删掉这个 inbox 文件。消息的摘要已经在来源记录里了，原文仍在飞书。

### 文档

```bash
clark-lark doc --doc <文档链接> --project <项目ID> --out ~/.clark/app/memory/inbox/doc-$(date +%Y%m%d-%H%M).jsonl
clark import <上一步的文件>
lark-cli docs +fetch --as user --doc <文档链接> --doc-format markdown
```

读完全文，提炼 3–10 条事实：目标、范围、关键决策、指标、排期、风险。`--source` 用 `lark-doc-<文档ID>`。文档改版后再同步一次，来源的 `revision` 会更新；口径变了的事实用 `--supersedes` 替换。

### 回源

- 消息：来源的 `locator` 是飞书消息链接。要看上下文，执行 `lark-cli im +messages-mget --as user --message-ids om_xxx`。
- 文档：执行 `lark-cli docs +fetch --as user --doc <locator>`。只需要某一段时，加 `--scope keyword --keyword <关键词>`。

### 边界

- 只读。不要用 `lark-cli` 发消息、改文档、改权限，除非用户在这一轮明确要求。
- 拉取失败时，把 `clark-lark` 报的群 ID 或文档链接和原因原样告诉用户，不要拿空结果当“没有新消息”。
- 授权过期或缺权限时，让用户自己执行 `lark-cli auth login`。

## 维护

```bash
clark doctor              # 检查：没有来源的事实、依据已失效的判断、过期视图
clark normalize-labels    # 改了 config.json 的主题词表后，用它重新归类
cd ~/.clark/app && git pull   # 更新 Clark；数据不受影响
```
