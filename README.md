# livedoc —— 活文档维护器

**一个对象只有一份文档。** 每轮工作**就地更新**它，不是新建 `xxx-v2.md` / `xxx-20261127-1148.md` / `xxx-fix2.md`。

解决的是这个场景：AI 每做一轮就产出一份带日期的报告，三个月后 11 份文件躺在目录里，
没人知道该看哪份，「现在到底什么状态」要靠 diff 十几个文件才能拼出来。

## 两条互补的动作

| 章节 | 动作 | 效果 |
|---|---|---|
| `## 当前状态` | **整节替换** | 打开就是最新事实，不用翻历史 |
| `## 变更历史` | **只追加一行** | 谁在什么时候改了什么，一行不丢，旧行永不改写 |

`front matter` 的 `rev` 恒等于历史行数 —— 所以「绕过工具手改了正文」能被 `check` 抓出来。

```markdown
---
doc: report
package: rimkit
title: RimKit 审计报告
kind: report
rev: 3
updated: "2026-12-03T13:06:10+08:00"
verdict: 0B/0W/3H
status: 已交付
open: []
---

# RimKit 审计报告

## 当前状态

**结论：0 阻断 / 0 警告 / 3 提示。可用。**

## 变更历史

| rev | 时间 | 类型 | 结论 | 摘要 |
|---|---|---|---|---|
| 3 | 2026-12-03T13:06:10+08:00 | feat | 0B/0W/3H | 加运行日志 |
| 2 | 2026-12-03T13:06:09+08:00 | fix | 0B/0W/3H | 修完 rev1 的 12 条 |
| 1 | 2026-12-03T13:06:09+08:00 | audit | 5B/4W/3H | 首次审计 |
```

## 安装

零依赖，只要有 Node ≥ 18。

```bash
npm i -g @local/livedoc          # 或
npx @local/livedoc --help
```

不装也行，直接 `node bin/livedoc.mjs <命令>`。

## 用法

```bash
# 首次建立（同 package 已有活文档时会拒绝——这是故意的）
livedoc init --doc reports/rimkit.md --package rimkit --kind report --title "RimKit 审计报告"

# 每轮更新：正文给新的「当前状态」，工具负责 rev+1 与追加历史
livedoc update --doc reports/rimkit.md --body new-state.md \
        --note "修完 rev1 的 12 条" --verdict "0B/0W/3H" --tag fix

# 本轮没改结论，只记一笔
livedoc note --doc reports/rimkit.md --note "只跑回归，结论不变"

# 开新一轮前先读现状（只出「当前状态」，不刷历史）
livedoc show --doc reports/rimkit.md

# 收工前体检
livedoc check --dir reports

# 把散落的同包碎片并成一份
livedoc migrate --dir reports --package rimkit --body merged.md --force
```

### `--body` 接三种输入

1. **整份正文**（自带 `#` 标题与多个 `##`）→ 用它做骨架，它自带的「变更历史」会与旧历史**合并**
2. **只给「## 当前状态」一节** → 替换现有那一节
3. **一段裸内容** → 塞进「当前状态」

无论哪种，**「变更历史」都由工具保住并重挂** —— 历史是唯一丢不回来的东西。

## 命令

| 命令 | 用途 |
|---|---|
| `init` | 首次建立；拒绝同 package 的第二份 |
| `update` | 本轮：替换「当前状态」+ rev+1 + 追加历史 |
| `note` | 只追加一行，正文不动 |
| `show` | 只输出「当前状态」，供 AI 快速读 |
| `history` | 输出变更历史 |
| `check` | 体检：重复活文档 / rev 与历史不符 / 缺 updated |
| `list` | 列出目录里所有活文档 |
| `migrate` | 把同 package 的碎片历史并进一份 |

通用选项：`--json` 输出结构化结果（AI 用）。`check` 发现问题时退出码 **2**。

## 为什么不用现成方案

- **不用 changelog 生成器**：它们从 git 提交推历史，而这里的历史是「结论怎么变的」，不是提交。
- **不用 YAML 库**：本工具要零依赖（`npx` 直接跑、换机不装包），且只需一层扁平 key-value。
- **不做 WYSIWYG**：调用方给正文，工具只负责挂到位、记好账、保住历史。

## 设计纪律

- **原子写**：同目录 `.tmp` → `rename`。中途失败不留半个文件，也不留 `.tmp` 残骸。
- **不猜内容**：没有 front matter 的文件直接拒绝，不半解析。
- **失败可见**：退出码 0/1/2 分档，stderr 说明原因。
- **`rev` 唯一真相是行序**：外部带进来的 rev 号会被重排，避免与 front matter 打架。

## 已知边界

- 只支持**一层扁平**的 front matter（数组只有一维）。
- `setSection` 按 `## ` 二级标题切分；三级标题归入所属的二级节。
- 历史表固定五列（rev / 时间 / 类型 / 结论 / 摘要）；改列需自己编辑并同步 `historyRows`。
- 不做文件锁：同一文件被多个进程同时 update 时，后写的赢（单行小写入通常不会撞）。

## License

MIT
