/**
 * doc.mjs —— 活文档的七个操作
 *
 * 每个操作都是一个纯函数：收 args 对象，返回结果对象，出错就 throw。
 * 不碰 process.exit / process.stdout —— 那些是 cli.mjs 的事。
 * 这样测试能直接调，不用 spawn 子进程。
 */

import fs from 'node:fs'
import path from 'node:path'
import { readIfExists, writeAtomic, nowIso, listMarkdown } from './io.mjs'
import { splitFrontMatter, serializeFrontMatter } from './frontmatter.mjs'
import {
  SEC_STATE, SEC_HISTORY, setSection, prependHistoryRow, renumberHistory,
  historyRows, stateSection, mkRow, tableCell, findSection
} from './sections.mjs'

export const TOOL = 'livedoc/1.0'
export const DOC_KINDS = new Set(['report', 'project', 'plan'])

/**
 * 在 dir 里找所有自称管 pkg 的活文档。
 * 这是 init 拒绝重复的依据，也是 migrate 收集历史的来源。
 */
export function findSiblings(dir, pkg) {
  const hits = []
  for (const n of listMarkdown(dir)) {
    const p = path.join(dir, n)
    const text = readIfExists(p)
    if (text === null) continue
    const { meta } = splitFrontMatter(text)
    if (meta && meta.package === pkg) hits.push(p)
  }
  return hits
}

function defaultBody(title, kind, note) {
  const what = {
    report: '这份文档记录该对象的审计/复查结论。每轮**就地更新**「当前状态」，不要另建文件。',
    project: '这份文档是该对象的权威描述。每轮**就地更新**，不要另建 README-xxx.md。',
    plan: '这份文档是该项目的计划。推进时**就地更新**「当前状态」，不要另建 PLAN-v2.md。'
  }[kind]
  return [
    `# ${title}`, '',
    `> 本文件是活文档。${what}`,
    '> 读它 = 读最新事实；想知道怎么变过来的，看文末「变更历史」（只追加不改写）。', '',
    `## ${SEC_STATE}`, '',
    '（待填写）', '',
    `## ${SEC_HISTORY}`, '',
    '| rev | 时间 | 类型 | 结论 | 摘要 |', '|---|---|---|---|---|',
    mkRow(1, nowIso(), 'init', '—', note || '建立文档'), ''
  ].join('\n')
}

// ── init ────────────────────────────────────────────────

export function init(args) {
  const docPath = args.doc || (args._ && args._[0])
  if (!docPath) throw new Error('init 需要 --doc <path>')
  const pkg = args.package || path.basename(docPath, '.md')
  const kind = args.kind || 'report'
  if (!DOC_KINDS.has(kind)) throw new Error(`--kind 只能是 ${[...DOC_KINDS].join(' / ')}`)

  if (fs.existsSync(docPath) && !args.force) {
    throw new Error(`已存在 ${docPath}。想更新它用 update，想覆盖重建才加 --force`)
  }

  if (!args.force) {
    const dup = findSiblings(path.dirname(docPath), pkg)
      .filter(p => path.resolve(p) !== path.resolve(docPath))
    if (dup.length) {
      throw new Error(
        `目录里已有管 ${pkg} 的活文档：\n  ${dup.join('\n  ')}\n` +
        `请用 update 更新那份；确实要另开一份才加 --force`)
    }
  }

  const title = args.title || pkg
  const meta = {
    doc: kind, package: pkg, title, kind,
    rev: 1, updated: nowIso(),
    verdict: args.verdict || '—', status: args.status || '进行中',
    open: [], tool: TOOL
  }
  const body = args.body
    ? fs.readFileSync(args.body, 'utf8')
    : defaultBody(title, kind, args.note)
  writeAtomic(docPath, serializeFrontMatter(meta) + '\n' + body.replace(/^(\s*\n)+/, ''))
  return { ok: true, doc: docPath, rev: 1, created: true }
}

// ── update ──────────────────────────────────────────────

/**
 * 本轮更新：替换「当前状态」、rev+1、追加历史行。
 *
 * --body 接三种输入，且**绝不能把「变更历史」搞丢**：
 *   1. 整份正文（自带 # 标题与多个 ##）→ 用它做骨，把它自己的历史剥掉后与旧历史合并
 *   2. 只给「## 当前状态」一节         → 替换现有那一节
 *   3. 裸内容                          → 塞进「当前状态」
 * 早先不加区分地整份替换，结果把历史表连同标题一起冲掉了 —— 历史是唯一丢不回来的东西。
 */
export function update(args) {
  const docPath = args.doc || (args._ && args._[0])
  if (!docPath) throw new Error('update 需要 --doc <path>')
  const text = readIfExists(docPath)
  if (text === null) throw new Error(`找不到 ${docPath}。首次建立用 init`)

  const { meta, body } = splitFrontMatter(text)
  if (!meta) throw new Error(`${docPath} 没有 front matter，不是活文档。要么补 front matter，要么用 init --force 重建`)

  const rev = Number(meta.rev || 0) + 1
  const updated = nowIso()
  const verdict = args.verdict !== undefined ? args.verdict : meta.verdict
  const status = args.status !== undefined ? args.status : meta.status
  const tag = args.tag || 'update'
  const note = args.note || '（无摘要）'

  let newBody = body
  let bodyChanged = false

  const source = args.body || args.state
  if (source) {
    const incoming = fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, '')
    const hasOtherH2 = /^##\s+(?!当前状态)\S/m.test(incoming)
    if (hasOtherH2) {
      // 整份正文：抽出它自带的「变更历史」，剩下的当新骨，历史统一重建
      const incLines = incoming.split(/\r?\n/)
      const incSec = findSection(incLines, SEC_HISTORY)
      const carried = incSec ? historyRows(incoming) : []
      const skeleton = incSec
        ? [...incLines.slice(0, incSec.start), ...incLines.slice(incSec.end)].join('\n')
        : incoming
      newBody = skeleton
      const merged = [...historyRows(body), ...carried]
      if (merged.length) {
        newBody = newBody.replace(/\s+$/, '') +
          `\n\n## ${SEC_HISTORY}\n\n| rev | 时间 | 类型 | 结论 | 摘要 |\n|---|---|---|---|---|\n`
        for (const r of merged.slice().reverse()) {
          newBody = prependHistoryRow(newBody, '|' + r.map(tableCell).join('|') + '|')
        }
      }
    } else {
      newBody = setSection(newBody, SEC_STATE, incoming)
    }
    bodyChanged = true
  }

  newBody = renumberHistory(prependHistoryRow(newBody, mkRow(rev, updated, tag, verdict, note)))

  // rev 的唯一真相是历史行数：先落历史、再按行数回填 front matter，
  // 这样即使外部带进来几行历史，rev 也不会和表对不上。
  const revFinal = historyRows(newBody).length || rev
  const newMeta = { ...meta, rev: revFinal, updated, verdict, status }
  writeAtomic(docPath, serializeFrontMatter(newMeta) + '\n' + newBody.replace(/^(\s*\n)+/, ''))
  return { ok: true, doc: docPath, rev: revFinal, bodyChanged, verdict, status }
}

// ── note ────────────────────────────────────────────────

/** 只记一笔，正文不动。用于"这轮没改结论，只跑了回归" */
export function note(args) {
  const docPath = args.doc || (args._ && args._[0])
  if (!docPath) throw new Error('note 需要 --doc <path>')
  const text = readIfExists(docPath)
  if (text === null) throw new Error(`找不到 ${docPath}`)
  const { meta, body } = splitFrontMatter(text)
  if (!meta) throw new Error(`${docPath} 不是活文档`)

  const rev = Number(meta.rev || 0) + 1
  const updated = nowIso()
  const newBody = renumberHistory(prependHistoryRow(body, mkRow(
    rev, updated, args.tag || 'note',
    args.verdict !== undefined ? args.verdict : (meta.verdict ?? '—'),
    args.note || '（无摘要）')))

  const revFinal = historyRows(newBody).length || rev
  const newMeta = { ...meta, rev: revFinal, updated }
  if (args.verdict !== undefined) newMeta.verdict = args.verdict
  if (args.status !== undefined) newMeta.status = args.status
  writeAtomic(docPath, serializeFrontMatter(newMeta) + '\n' + newBody.replace(/^(\s*\n)+/, ''))
  return { ok: true, doc: docPath, rev: revFinal, bodyChanged: false }
}

// ── show / history ──────────────────────────────────────

export function show(args) {
  const docPath = args.doc || (args._ && args._[0])
  if (!docPath) throw new Error('show 需要 --doc <path>')
  const text = readIfExists(docPath)
  if (text === null) throw new Error(`找不到 ${docPath}`)
  const { meta, body } = splitFrontMatter(text)
  return { ok: true, meta, state: stateSection(body) }
}

export function history(args) {
  const docPath = args.doc || (args._ && args._[0])
  if (!docPath) throw new Error('history 需要 --doc <path>')
  const text = readIfExists(docPath)
  if (text === null) throw new Error(`找不到 ${docPath}`)
  const { body } = splitFrontMatter(text)
  return { ok: true, rows: historyRows(body) }
}

// ── check ───────────────────────────────────────────────

/**
 * 体检：重复活文档 + rev 与历史是否对得上 + 缺 updated。
 *
 * rev-history-mismatch 抓的是「手改了正文却没走 update」：历史只追加，
 * 表里行数应该恒等于 rev。对不上就说明有人绕过了工具。
 */
export function check(args) {
  const dir = args.dir || (args._ && args._[0]) || '.'
  if (!fs.existsSync(dir)) throw new Error(`目录不存在: ${dir}`)

  const docs = []
  const raw = []
  for (const n of listMarkdown(dir)) {
    const p = path.join(dir, n)
    const text = readIfExists(p)
    if (text === null) continue
    const { meta } = splitFrontMatter(text)
    if (meta && meta.doc) docs.push({ file: n, path: p, meta })
    else raw.push(n)
  }

  const byPkg = new Map()
  for (const d of docs) {
    const k = d.meta.package || '?'
    if (!byPkg.has(k)) byPkg.set(k, [])
    byPkg.get(k).push(d)
  }

  const problems = []
  for (const [pkg, list] of byPkg) {
    if (list.length > 1) {
      problems.push({
        kind: 'duplicate-live-doc',
        package: pkg,
        files: list.map(d => d.file),
        hint: `同一个 package 有 ${list.length} 份活文档。留一份（通常 rev 最大的那份），其余内容并入后删除`
      })
    }
  }
  for (const d of docs) {
    const text = readIfExists(d.path)
    const { body } = splitFrontMatter(text)
    const rows = historyRows(body).length
    const rev = Number(d.meta.rev || 0)
    if (rev > 0 && rows > 0 && rows !== rev) {
      problems.push({
        kind: 'rev-history-mismatch',
        package: d.meta.package,
        file: d.file, rev, rows,
        hint: `front matter rev=${rev} 但历史有 ${rows} 行。历史只追加，通常说明有人手改了正文没走 update`
      })
    }
    if (!d.meta.updated) {
      problems.push({
        kind: 'missing-updated', package: d.meta.package, file: d.file,
        hint: 'front matter 缺 updated'
      })
    }
  }

  return {
    ok: problems.length === 0,
    dir, liveDocs: docs.length, packages: byPkg.size, nonLiveMd: raw.length,
    problems,
    byPackage: [...byPkg.entries()].map(([pkg, list]) => ({
      package: pkg,
      rev: Math.max(...list.map(d => Number(d.meta.rev || 0))),
      verdict: list[0].meta.verdict,
      status: list[0].meta.status,
      file: list[0].file,
      count: list.length
    }))
  }
}

// ── list ────────────────────────────────────────────────

export function list(args) {
  const dir = args.dir || (args._ && args._[0]) || '.'
  if (!fs.existsSync(dir)) throw new Error(`目录不存在: ${dir}`)
  const rows = []
  for (const n of listMarkdown(dir)) {
    const text = readIfExists(path.join(dir, n))
    if (text === null) continue
    const { meta } = splitFrontMatter(text)
    if (!meta || !meta.doc) continue
    rows.push({
      file: n, package: meta.package, rev: Number(meta.rev || 0),
      updated: meta.updated, verdict: meta.verdict, status: meta.status
    })
  }
  rows.sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
  return { ok: true, docs: rows }
}

// ── migrate ─────────────────────────────────────────────

/**
 * 把同 package 的多份活文档历史并进一份。
 * 正文由调用方给（碎片报告正文结构各异，工具猜不了"该留哪段"）。
 */
export function migrate(args) {
  const dir = args.dir
  if (!dir) throw new Error('migrate 需要 --dir <reports 目录>')
  const pkg = args.package
  if (!pkg) throw new Error('migrate 需要 --package <名字>')
  const out = args.doc || path.join(dir, `${pkg}.md`)

  if (fs.existsSync(out) && !args.force) {
    throw new Error(`${out} 已存在。migrate 会覆盖正文，确认后加 --force`)
  }
  if (!args.body) throw new Error('migrate 需要 --body <新正文文件>')
  const body = fs.readFileSync(args.body, 'utf8')

  // 收拢历史：目标文件自己的 + 目录里所有同 package 的其它活文档，按时间升序
  const collected = []
  const outText = readIfExists(out)
  if (outText) {
    for (const r of historyRows(splitFrontMatter(outText).body)) collected.push(r)
  }
  for (const p of findSiblings(dir, pkg)) {
    if (path.resolve(p) === path.resolve(out)) continue
    const t2 = readIfExists(p)
    if (!t2) continue
    for (const r of historyRows(splitFrontMatter(t2).body)) collected.push(r)
  }

  // 去重（时间+摘要相同视为同一条）
  const seen = new Set()
  const uniq = []
  for (const r of collected) {
    const key = `${r[1]}|${r[4]}`
    if (seen.has(key)) continue
    seen.add(key)
    uniq.push(r)
  }
  uniq.sort((a, b) => String(a[1]).localeCompare(String(b[1])))

  const meta = {
    doc: args.kind || 'report', package: pkg, title: args.title || pkg,
    kind: args.kind || 'report',
    rev: Math.max(uniq.length, 1), updated: nowIso(),
    verdict: args.verdict || '—', status: args.status || '进行中',
    open: [], tool: TOOL
  }

  let newBody = body.replace(/^\uFEFF/, '')
  // 传入正文自带的「变更历史」先剥掉，最后统一重建，避免两套历史并存
  const bLines = newBody.split(/\r?\n/)
  const bSec = findSection(bLines, SEC_HISTORY)
  if (bSec) newBody = [...bLines.slice(0, bSec.start), ...bLines.slice(bSec.end)].join('\n')

  newBody = newBody.replace(/\s+$/, '') +
    `\n\n## ${SEC_HISTORY}\n\n| rev | 时间 | 类型 | 结论 | 摘要 |\n|---|---|---|---|---|\n`
  for (const r of uniq.slice().reverse()) {
    newBody = prependHistoryRow(newBody, '|' + r.map(tableCell).join('|') + '|')
  }
  newBody = renumberHistory(newBody)

  const revFinal = historyRows(newBody).length || 1
  meta.rev = revFinal
  writeAtomic(out, serializeFrontMatter(meta) + '\n' + newBody.replace(/^(\s*\n)+/, ''))

  return { ok: true, doc: out, rev: revFinal, mergedHistoryRows: uniq.length }
}
