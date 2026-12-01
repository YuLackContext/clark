# Clark

我一直相信的是：当AI和我们拿到相同的工作信息时，已经能完全替代我们的知识工作。

我从7月份校招入职AI产品经理到今天，Clark已经自动被我调用了3906次，帮我顺利渡过了landing期，相信也会帮助到不同岗位上的你。

我认为Clark有几个功能上的亮点：

1. **无感**：给Agent安装后，正常和Agent对话，clark会自动记下你重要的prompt和AI的回复。
2. **灵活性**：你可以通过正常对话，让clark记下他应该记住的东西；切换Agent产品毫无影响，毕竟记忆都在本地，被Claude封号也不担心了。
3. **懂你的工作上下文**：一个人在岗位上的竞争力，往往取决于他拿到了多少信息+独特的判断，Agent也如是，有了我足够多的工作记忆，他变得更聪明了。

只要你用飞书，用飞书CLI，就能最大化发挥Clark的实力。以下为AI写的介绍和安装方法：

---

**你的 Agent 很聪明，就是记性不好。Clark 让它记住你的工作，每次都带着出处回复你。**

周一早上，你问 Agent：“OCR 识别率没达标，要不要换供应商？”

没有 Clark 的 Agent 会从头问你：哪个项目？目标多少？现在多少？之前怎么定的？

装了 Clark 的 Agent，回答之前会先翻一下记忆：

```text
$ clark recall "OCR 成功率没达标，要不要换供应商？怎么判断"
Clark recall | light_question
Scope: project:报销 App 改版
Facts:
- [metric/数据 2026-11-18] 上线判断看两个指标：单次报销平均耗时、OCR 一次识别成功率，后者目标 90%。 ← demo-meeting-1118
- [status/研发 2026-11-20] OCR 接入已完成，内部测试 200 张发票一次识别成功率 86%，主要失败在手写发票。 ← demo-chat-1120
- [risk/研发 2026-11-18] 财务系统的审批接口还没有测试环境，联调可能推迟一周，张三在跟财务确认。 ← demo-meeting-1118
- [plan/排期 2026-11-18] 计划 12-09 提测，12-16 灰度 10% 员工。 ← demo-meeting-1118
- [decision/产品 2026-11-04] 发票识别首期用第三方 OCR，不自研；识别失败时让用户手动补填金额和日期。 ← demo-meeting-1104
Thinking（历史判断，不是事实）:
- [decision_rule/active] 第三方能力的成功率没到上线目标时，先看失败集中在哪一类，能用产品兜底的不急着换供应商。 ← fact_b8e62f4ba16be6be
```

然后它会这样回答你：目标 90%，现在 86%，差的那部分基本是手写发票；首期已经定了识别失败时让用户手动补填；按你以前的判断，这种情况先别急着换供应商。每一条都标了出自哪次会议、哪条消息。

这一包大约 1KB。Agent 拿到的是这件事的来龙去脉，不是整个项目的聊天记录。

> 上面是仓库自带的示例数据（虚构的“报销 App”项目，人名用张三李四），在 [`examples/demo.jsonl`](examples/demo.jsonl)，装好后可以自己跑一遍。

## 为什么要做这个

和 Agent 一起干了几个月活之后，问题通常不是它“不聪明”，而是：

- **每次都要重新交代背景。** 上周定的范围、谁负责、指标口径，换个会话全忘了。
- **整段聊天记录塞进去也不行。** 又贵又慢，还容易被无关的内容带偏。
- **分不清哪些是真发生过的。** Agent 上次的推测，这次被它当成事实复述给你，而且说得很笃定。
- **口径改了好几轮。** 旧结论和新结论混在一起，它不知道哪条还算数。

Clark 只做一件事：让 Agent 在回答你之前，先拿到**这个问题相关的、有出处的、仍然有效的**那几条信息。

## 它的三条规矩

**1. 一件事一句话，没出处就写不进去。**
Clark 不存聊天记录和文档全文，只存“发生了什么”和“原文在哪”。没有来源的事实，写入时直接报错。

**2. 事实归事实，判断归判断。**
“接口推迟一周”是事实；“第三方能力不达标时，先看能不能用产品兜底”是判断。判断必须引用事实，召回时单独一栏，标明“不是事实”。它依据的事实后来被推翻了，这条判断会自动标成“待复核”。

**3. 口径变了不改旧账。**
新结论写一条新事实，指向它替代的旧事实。旧的标成已失效，但不删，随时能查“这事前后改过几次”。

## 30 秒装好：一句话发给你的 Agent

Claude Code、Codex，或者别的能执行命令的 Agent 都可以。把这句话原样发给它：

```text
帮我安装 Clark 工作记忆：先执行 git clone https://github.com/YuLackContext/clark ~/.clark/app，然后读 ~/.clark/app/skills/clark/SKILL.md，按里面「安装」一节一步步做。
```

它会自己完成这些：

1. 检查 Node.js 版本（需要 22.5 以上），建好本地数据库；
2. 把 [Clark skill](skills/clark/SKILL.md) 装进它自己的 skills 目录；
3. 把“回答前先查记忆”这条规则**先拿给你看**，你点头后才写进 `~/.claude/CLAUDE.md` 或 `~/.codex/AGENTS.md`；
4. 问你要不要接飞书，并检查 lark-cli 有没有登录；
5. 问你最近在推进哪几个项目，帮你建好。

哪一步失败，它会停下来告诉你卡在哪，不会跳过。

## 装好以后，日常是这样的

基本不用记命令，跟 Agent 正常说话就行：

| 你说 | Agent 做什么 |
|---|---|
| “报销那个项目现在什么情况？” | 先 `clark recall`，按项目取出最新状态、风险和排期，每条带出处 |
| “提测改到 12 月 16 号了” | 写一条新事实，指向旧的“12-09 提测”，旧的那条标成已失效 |
| “把这个群最近的消息同步进 Clark” | 用 lark-cli 拉消息，读完挑出有决策、有变化的几条记下来，“收到”“好的”不记 |
| “这篇 PRD 记一下” | 读全文，提炼出目标、范围、关键决策、指标、排期这几类事实 |
| “你上次那个说法不对，应该先看失败分布” | 改正事实，再记一条判断，下次类似问题会带上 |
| “飞书里原话怎么说的？” | 不凭记忆回答，拿来源里的链接回去读原文 |

## 先玩一下示例数据

不想先装进自己的 Agent？在仓库里直接跑：

```bash
git clone https://github.com/YuLackContext/clark && cd clark
export PATH="$PWD/bin:$PATH"

CLARK_HOME=/tmp/clark-demo clark init
CLARK_HOME=/tmp/clark-demo clark import examples/demo.jsonl
CLARK_HOME=/tmp/clark-demo clark recall "报销 App 最大的风险是什么？"
CLARK_HOME=/tmp/clark-demo clark recall "报销改版 跨币种 做不做"
```

没有第三方依赖，不用 `npm install`。

## 接飞书

Clark 自己不连飞书，而是通过飞书官方的命令行工具 [lark-cli](https://github.com/larksuite/cli)，用**你自己的账号、只读地**拉取。授权在 lark-cli 里完成，Clark 不碰任何飞书凭证。

```text
lark-cli（你的登录）
   ↓  拉群消息 / 文档
clark-lark（整理成“来源”：链接、版本号、500 字以内的摘要）
   ↓
clark import
   ↓
Agent 读完，判断哪些值得记，写成事实
```

```bash
lark-cli auth login      # 一次性，在浏览器里确认授权

# 群消息：第一次拉最近 7 天，之后每次从上次的位置接着拉
clark-lark chat --chat-id oc_xxx --project expense-app --out inbox/chat.jsonl
clark import inbox/chat.jsonl

# 文档：记下标题、版本号和开头摘要
clark-lark doc --doc https://xxx.feishu.cn/docx/xxx --project expense-app --out inbox/doc.jsonl
clark import inbox/doc.jsonl
```

为什么不让脚本直接生成事实？因为“哪句话算决策”要结合项目背景判断，关键词规则做不好。所以脚本只负责把来源整理好，判断留给 Agent。具体流程写在 [skill 的「从飞书同步」一节](skills/clark/SKILL.md#从飞书同步)。

几个让人放心的细节：

- **不漏**：只有批次文件写成功，才会记下这次拉到哪了。导入失败的话，重新导入同一个文件就行。
- **不瞎报**：没权限、授权过期、群 ID 写错时，会报出是哪个群、什么原因，不会悄悄当成“没有新消息”。
- **不越权**：只读。发消息、改文档这些事，skill 明确要求 Agent 必须等你开口。

### Slack、邮件、会议纪要也行

`clark import` 是通用入口，任何脚本只要能输出 JSON Lines 就能接进来。[`connectors/lark/clark-lark`](connectors/lark/clark-lark) 可以拿来当参考：

```bash
your-sync-script > batch.jsonl
clark import batch.jsonl
```

整个文件在一个事务里导入，任何一行有问题就全部回滚，并告诉你是第几行。格式见 [设计文档](docs/DESIGN.md#接入其他来源)。

## 想手动用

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

## 按你的工作调一调

`clark init` 会把 [`config/default.json`](config/default.json) 复制到 `$CLARK_HOME/config.json`，可以改这几项：

- `topics`：主题词表。Agent 很爱给每条事实现编一个新标签，几个月下来会有上千种。Clark 会在写入时把它们归到这张表里最接近的主题，原标签另外保留。
- `intents`：哪些说法算“要原文”、哪些算“要最新”，决定什么时候必须回源。
- `focus_kinds`：问“风险”时优先给风险类事实，问“进展”时优先给状态类事实。
- `quality_checklists`：问方案类问题时，提醒 Agent 检查哪几个维度。

改完跑一次 `clark normalize-labels`，已有事实会按新词表重新归类。

## 它故意不做的事

- **不用向量检索。** 个人工作记忆一般就几千条，按中文词切片、按字段加权就够准，还能说清“为什么选了这条”。
- **不悄悄合并“差不多”的事实。** 只合并一字不差的。宁可多一条，也不丢信息。
- **不兜底。** 没来源的事实、没依据的判断、不存在的 ID，一律直接报错，不会默默写进一条半残的记录。
- **不存聊天记录。** 写入时只留一张“写了哪几条、为什么写”的回执，消息本身只存一个哈希值。
- **不上传。** 所有数据都在你本机的一个 SQLite 文件里。

## 怎么知道它记得准

```bash
clark eval --cases my_cases.json   # 召回回归：该命中的事实有没有命中、不该出现的有没有出现、包有没有超大小
clark doctor                       # 体检：没来源的事实、依据已失效的判断、过期的排序视图
npm test
```

改了配置或召回逻辑，先跑一遍 `clark eval`。示例数据自带 6 条用例，可以照着写自己的。

## 常见问题

**数据存在哪？**
默认在仓库下的 `memory/`，已加入 `.gitignore`，`git pull` 不会动它。想放别处，设置 `CLARK_HOME`，比如 `export CLARK_HOME=~/.clark/memory`。

**换电脑怎么办？**
把 `$CLARK_HOME` 整个目录拷过去就行，里面就是一个数据库文件和一份配置。

**跟 Claude / ChatGPT 自带的记忆有什么不一样？**
自带记忆一般记的是你的偏好，由模型自己总结。Clark 记的是工作事实：每条带出处，能看到口径的变化，判断和事实分开存，数据在你自己手里。两者可以同时用。

**能给团队一起用吗？**
现在不行。Clark 是给一个人和他的 Agent 用的，没有权限和多人同步。

**适合什么样的人？**
同时推进好几个项目、每天和 Agent 一起干活、希望它记得上周定了什么的人。如果你要的是全公司知识库，或者在海量文档里做语义搜索，Clark 不是为这个设计的。

## 想了解更多

- [设计文档](docs/DESIGN.md)：数据模型、召回怎么打分、为什么写入要克制
- [Agent skill](skills/clark/SKILL.md)：Agent 安装和日常使用时照着做的说明
- [规则模板](templates/AGENTS.md)：放进 `AGENTS.md` / `CLAUDE.md` 的那段规则

## License

MIT © YuLackContext
