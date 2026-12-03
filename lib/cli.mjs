#!/usr/bin/env node
/**
 * cli.mjs —— 命令行外壳
 *
 * 只做三件事：解析参数、调 lib 里的纯函数、把结果打到 stdout。
 * 所有业务逻辑在 doc.mjs，这里不含判断 —— 这样测试不用 spawn 进程。
 *
 * 输出约定：
 *   · stdout 只放结果（--json 时是机器可读 JSON，否则是人类可读表格）
 *   · stderr 只放错误
 *   · 退出码：0 成功 / 1 用法或运行错误 / 2 check 发现问题
 */

import { pathToFileURL } from 'node:url'

// ── 参数解析（不用 node:util 的 parseArgs：它不支持 `--key value` 与 `--key=value` 混用）──

export function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { out._.push(a); continue }
    const key = a.slice(2)
    const eq = key.indexOf('=')
    if (eq >= 0) { out[key.slice(0, eq)] = key.slice(eq + 1); continue }
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) { out[key] = true }
    else { out[key] = next; i++ }
  }
  return out
}

const HELP = `livedoc —— 活文档维护器（一个对象 = 一份文档，就地更新）

用法
  livedoc <命令> [选项]

命令
  init     --doc <path> [--package <n>] [--kind report|project|plan]
           [--title <t>] [--body <file>] [--note <s>] [--verdict <v>] [--status <s>] [--force]

  update   --doc <path> [--body <file>|--state <file>]
           [--note <s>] [--verdict <v>] [--status <s>] [--tag <t>]

  note     --doc <path> --note <s> [--verdict <v>] [--status <s>] [--tag <t>]

  show     --doc <path> [--json]
  history  --doc <path> [--json]
  check    --dir <dir> [--json]
  list     --dir <dir> [--json]
  migrate  --dir <dir> --package <n> --body <file> [--doc <out>] [--kind <k>] [--force]

核心约定
  · 「## 当前状态」每次 update 整节替换   → 读它 = 读最新事实
  · 「## 变更历史」只在最上面加一行      → 旧行永不改写
  · front matter 的 rev 恒等于历史行数    → check 能抓出绕过工具的手改

update 的 --body 接三种输入：
  整份正文 / 单独「## 当前状态」一节 / 一段裸内容。
  无论哪种，「变更历史」都由工具保住并重挂 —— 历史是唯一丢不回来的东西。

退出码
  0 成功   1 用法或运行错误   2 check 发现问题
`

export async function main(argv = process.argv.slice(2)) {
  const cmd = argv[0]
  const args = parseArgs(argv.slice(1))

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    process.stdout.write(HELP)
    return 0
  }

  let doc
  try {
    doc = await import('./doc.mjs')
  } catch (e) {
    process.stderr.write(`livedoc: 加载模块失败: ${e.message}\n`)
    return 1
  }

  const commands = {
    init: doc.init, update: doc.update, note: doc.note,
    show: doc.show, history: doc.history,
    check: doc.check, list: doc.list, migrate: doc.migrate
  }

  const fn = commands[cmd]
  if (!fn) {
    process.stderr.write(`livedoc: 未知命令: ${cmd}（可用：${Object.keys(commands).join(' / ')}）\n`)
    return 1
  }

  let result
  try {
    result = fn(args)
  } catch (e) {
    process.stderr.write(`livedoc: ${e.message}\n`)
    return 1
  }

  // check 有问题时退出码 2，让 CI / 脚本能区分"跑挂了"和"跑通了但发现脏东西"
  if (cmd === 'check' && !result.ok) {
    renderCheck(result, args.json)
    return 2
  }

  switch (cmd) {
    case 'check': renderCheck(result, args.json); break
    case 'list': renderList(result, args.json); break
    case 'show': renderShow(result, args.json); break
    case 'history': renderHistory(result, args.json); break
    default: process.stdout.write(JSON.stringify(result) + '\n')
  }
  return 0
}

// ── 渲染（人类可读时才用；--json 一律给结构化）──

function renderCheck(r, asJson) {
  if (asJson) { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return }
  process.stdout.write(`目录 ${r.dir}\n`)
  process.stdout.write(`活文档 ${r.liveDocs} 份 / package ${r.packages} 个 / 非活文档 ${r.nonLiveMd} 份\n`)
  if (r.problems.length === 0) {
    process.stdout.write('体检通过：没有重复活文档，rev 与历史一致\n')
    return
  }
  process.stdout.write(`问题 ${r.problems.length} 条：\n`)
  for (const p of r.problems) {
    process.stdout.write(`  [${p.kind}] ${p.package || p.file} — ${p.hint}\n`)
    if (p.files) process.stdout.write(`      ${p.files.join('\n      ')}\n`)
  }
}

function renderList(r, asJson) {
  if (asJson) { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return }
  for (const d of r.docs) {
    process.stdout.write(
      `${String(d.package).padEnd(28)} rev ${String(d.rev).padEnd(3)} ` +
      `${String(d.verdict ?? '—').padEnd(12)} ${d.updated}  ${d.file}\n`)
  }
}

function renderShow(r, asJson) {
  if (asJson) { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return }
  const bar = '─'.repeat(60)
  process.stdout.write(`${bar}\n`)
  if (r.meta) {
    process.stdout.write(`doc=${r.meta.package}  rev=${r.meta.rev}  updated=${r.meta.updated}\n`)
    process.stdout.write(`verdict=${r.meta.verdict}  status=${r.meta.status}\n`)
  }
  process.stdout.write(`${bar}\n${r.state}\n`)
}

function renderHistory(r, asJson) {
  if (asJson) { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return }
  for (const row of r.rows) process.stdout.write(row.join('  |  ') + '\n')
}

// 直接执行时跑 main；被 import（测试）时不动。
// 用 pathToFileURL 比字符串拼 file:// 可靠 —— Windows 盘符与空格都会让拼串失败。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => process.exit(code)).catch(e => {
    process.stderr.write(`livedoc: ${e && e.stack ? e.stack : e}\n`)
    process.exit(1)
  })
}
