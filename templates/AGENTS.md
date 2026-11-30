# 工作记忆（Clark）

## 回答前

问题涉及项目、人、需求、会议、“之前说过什么”时，先跑：

```bash
clark recall "<用户的问题>"
```

- 直接用返回的事实回答，不用再翻文件。
- 结果写着 `Source required` 时，去读列出的来源再答。
- `Thinking` 栏是过去的判断，不是事实，引用时要说明。
- 回答里分清：事实、推断、建议、待确认。没有依据就直说。

## 回答后

只在本轮出现新决策、范围、状态、风险、负责人、截止时间、指标或稳定偏好时写入：

```bash
clark add-source --id <ID> --type <doc|meeting|im|chat> --title <标题> --locator <链接或位置>
clark add-fact --project <项目ID> --kind <kind> --text "<一句话>" --source <ID>
clark turn --message "<用户消息>" --action keep --reason "<为什么记>" --fact <FACT_ID>
```

- kind 只用：status / decision / scope / risk / task / metric / plan / summary / preference / fact。
- 一条事实只说一件事，80–240 字，不以日期开头（日期用 `--date`）。
- 口径变了就新写一条并加 `--supersedes <旧 FACT_ID>`，不要改旧记录。
- 闲聊、普通问答、重复信息不写，也不用留回执。

用户纠正了你、定了标准，或者新结果推翻了旧判断时，可以记一条判断（每轮最多 1 条）：

```bash
clark think add --kind decision_rule --text "<以后怎么判断>" --rationale "<依据>" --fact <FACT_ID>
```

只写结论和依据，不写推理过程，不写对用户的评价。
