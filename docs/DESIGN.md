# 设计

## 为什么这样做

长期跟 agent 一起工作，问题通常不是“记不住”，而是：

- 把整段聊天记录或整篇文档塞进上下文，又贵又容易被无关内容带偏；
- 旧结论和新结论混在一起，agent 不知道哪条还有效；
- agent 自己的推断被当成事实复述，时间一长，没人分得清哪些是真发生过的。

Clark 的做法是：只存一句话的事实，每条都挂来源；判断单独存；回答前按问题挑一小包。

## 数据模型

一个 SQLite 文件（`$CLARK_HOME/clark.db`）。

```
projects ─┐
people  ──┼── facts ── fact_sources ── sources
          │     │
          │     └── thought_facts ── thoughts ── thought_links
          └── context_views / thinking_views（生成的排序清单）
turn_reviews（写入回执，只存消息哈希）
```

**facts**：已经发生的事。

- 必须至少关联一个 source，否则写入失败。
- `kind` 只有 10 个取值，`topic` 来自配置里的词表。agent 自己编的标签会被归一，原值存进 `kind_raw` / `topic_raw`。不做这一步的话，几个月后会有上千种 topic，按主题召回就失效了。
- 口径变了不改旧行：新事实带上 `supersedes_id`，旧事实变成 `superseded` 并写上 `valid_to`。

**thoughts**：判断、解法、假设、未决问题。

- 必须关联 fact 或 source，否则写入失败。
- 所依据的 fact 被替代后，`evidence_state` 会变成 `needs_review`，`doctor` 会报出来。
- 改成 `validated` / `refuted` 时，必须带上之前没引用过的证据。
- 召回结果里单独一栏输出，标明不是事实。

**sources**：只存定位（链接、消息 ID、本地路径）、标题、revision 和可选摘要。原文还在原系统里，需要时再去读。

## 召回

1. **判断问题类型**：用配置里的正则判断任务类型，以及是否要原文、是否要最新、是否要深挖。每类任务有自己的事实上限（4 / 5 / 8 / 12）。
2. **定位范围**：按名称、别名精确匹配，加上相关事实的得分，给项目和人打分。问 Clark 本身时，只带上用户点名的项目，避免被词面重叠带偏。
3. **打分**：中文按 2–4 字切片、英文按单词，在 topic / kind / 正文 / 项目名上加权匹配，再加上主题命中、生成视图里的排名、时间远近。
4. **挑选**：先放分数最高的一条；再按任务需要补齐类型（status / decision / risk…），补位的事实分数要达到第一名的一半；最后按分数排序。
5. **判断栏**：问方案、取舍、复盘时，再挑 0–4 条 thought。互相 `answers` 的问题和解法会一起加分。
6. **回源**：问原文、引用时一定给来源；问最新时，最新的相关事实超过 24/72 小时才要求回源。

为什么不用向量或 FTS：个人记忆通常是几千条事实，切片匹配就够准，结果也好解释；接 trigram FTS 会多出几 MB 索引，召回并没有变好。真要换，只改 `lib/recall.js` 里的打分部分。

预算按 agent 实际读到的文本包算，`clark eval` 会检查每条用例的字节数。

## 写入纪律

写得太多和写得太少一样有害。原型阶段要求每轮都留回执，结果大部分回合都选了“记”，判断也越记越多，很多是重复的。所以现在的默认是：

- 只有新决策、范围、状态、风险、负责人、截止时间、指标、稳定偏好才写 fact；
- 判断每轮最多 1 条，只在被纠正、定了标准、或者验证/推翻旧判断时写；
- 回执（`clark turn`）只在写入时留，用来回溯“这条是哪轮对话写的”，不存消息正文。

## 接入其他来源

`clark import file.jsonl` 是唯一的接入接口。每行一个记录：

```json
{"type":"source","id":"msg-123","source_type":"im","title":"项目群 11-20","locator":"chat:group/msg-123","project_id":"p1"}
{"type":"fact","ref":"f1","project_id":"p1","kind":"decision","text":"……","source_ids":["msg-123"]}
{"type":"thought","kind":"decision_rule","text":"……","fact_refs":["f1"]}
```

`ref` / `fact_refs` / `supersedes_ref` / `link_refs` 用来在同一个文件里互相引用，因为真实 ID 是内容哈希，事先不知道。整个文件在一个事务里导入，任何一行出错就全部回滚，并报出行号。

飞书、Slack、邮件、会议纪要的同步脚本只要能产出这种格式，就能接进来。

自带的 [`connectors/lark/clark-lark`](../connectors/lark/clark-lark) 是飞书的实现：通过 lark-cli 用用户自己的身份只读拉取，每条消息、每篇文档只产出一条 `source`（链接、版本号、500 字以内的摘要），不产出 fact。原因是“哪句话算决策”要结合项目背景判断，脚本里的关键词规则做不好，所以交给 agent 读完再写。拉取位置存在 `$CLARK_HOME/connectors/lark-cursors.json`，只在批次文件写成功后才前进。
