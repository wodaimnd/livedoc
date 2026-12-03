/**
 * 活文档核心行为测试
 *
 * 每条都对应一个真实踩过的坑，不是形式检查：
 *   1. init 必须拒绝同 package 的第二份          ← 病根就是"又建了一个"
 *   2. update 必须保住标题与历史                  ← 第一版把两者都冲掉过
 *   3. rev 必须恒等于历史行数                     ← 外部 rev 混进来会让 check 永远报错
 *   4. --body 三种输入都要接得住                  ← AI 粘一节/整份/裸内容三种都常见
 *   5. migrate 要合并历史而不是覆盖               ← 合并时把旧历史丢掉等于销毁证据
 *   6. 坏 front matter 要报错而不是猜             ← 猜错会写坏别人的文件
 *   7. 原子写不能留 .tmp                          ← 残留会被 check 当成活文档候选
 *   8. check 要抓出 duplicate 与 rev 不符         ← 这是"绕过工具手改"的唯一探针
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  init, update, note, show, history, check, list, migrate, findSiblings
} from '../lib/doc.mjs'
import { historyRows, setSection, renumberHistory, SEC_STATE, SEC_HISTORY } from '../lib/sections.mjs'
import { splitFrontMatter } from '../lib/frontmatter.mjs'
import { writeAtomic, readIfExists } from '../lib/io.mjs'

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'livedoc-test-'))
}

function write(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text, 'utf8')
  return p
}

// ── 1 ──

test('init 拒绝同 package 的第二份活文档', () => {
  const d = tmpdir()
  const a = path.join(d, 'a.md')
  init({ doc: a, package: 'pkg', title: 'A' })

  const b = path.join(d, 'b.md')
  assert.throws(
    () => init({ doc: b, package: 'pkg', title: 'B' }),
    /已有管 pkg 的活文档/
  )
  // 加 --force 才能并存
  init({ doc: b, package: 'pkg', title: 'B', force: true })
  assert.equal(findSiblings(d, 'pkg').length, 2)
})

test('init 对已存在的同一文件也拒绝', () => {
  const d = tmpdir()
  const a = path.join(d, 'a.md')
  init({ doc: a, package: 'p1' })
  assert.throws(() => init({ doc: a, package: 'p1' }), /已存在/)
})

// ── 2 ──

test('update 保住标题与历史，只换当前状态', () => {
  const d = tmpdir()
  const doc = path.join(d, 'x.md')
  init({ doc, package: 'x', title: '原标题', note: '建立' })

  const s = write(path.join(d, 's.md'), '## 当前状态\n\n第二轮内容。\n')
  update({ doc, body: s, note: '第二轮', tag: 'fix' })

  const text = readIfExists(doc)
  assert.match(text, /# 原标题/, '标题必须还在')
  assert.match(text, /第二轮内容/, '新状态必须写进去')
  const rows = historyRows(splitFrontMatter(text).body)
  assert.equal(rows.length, 2, '历史应有两行')
  assert.equal(rows[0][4], '第二轮', '新的在最上面')
  assert.equal(rows[1][4], '建立', '旧的还在下面')
})

test('update 给整份正文时，自带的历史要并入而不是覆盖', () => {
  const d = tmpdir()
  const doc = path.join(d, 'x.md')
  init({ doc, package: 'x', title: 'X', note: '第一轮' })

  const full = write(path.join(d, 'full.md'), [
    '# X（新骨架）', '',
    '## 概览', '概览内容', '',
    '## 变更历史', '',
    '| rev | 时间 | 类型 | 结论 | 摘要 |',
    '|---|---|---|---|---|',
    '| 99 | 2026-01-01T00:00:00+08:00 | legacy | — | 外部带进来的 |',
    ''
  ].join('\n'))
  update({ doc, body: full, note: '换骨架', tag: 'refactor' })

  const text = readIfExists(doc)
  assert.match(text, /# X（新骨架）/, '整份正文的标题生效')
  assert.match(text, /概览内容/, '新增章节保留')
  assert.match(text, /外部带进来的/, '外部历史并入')
  assert.match(text, /第一轮/, '原历史没丢')
  const rows = historyRows(splitFrontMatter(text).body)
  assert.equal(rows.length, 3, '原 1 + 外部 1 + 本轮 1')
})

// ── 3 ──

test('rev 恒等于历史行数（外部 rev 号会被重排）', () => {
  const d = tmpdir()
  const doc = path.join(d, 'x.md')
  init({ doc, package: 'x', note: 'r1' })

  const full = write(path.join(d, 'f.md'), [
    '# X', '',
    '## 变更历史', '',
    '| rev | 时间 | 类型 | 结论 | 摘要 |',
    '|---|---|---|---|---|',
    '| 99 | 2026-01-01T00:00:00+08:00 | legacy | — | 外部 |',
    '| 98 | 2026-01-02T00:00:00+08:00 | legacy | — | 外部2 |',
    ''
  ].join('\n'))
  const r = update({ doc, body: full, note: 'r2' })

  const { meta, body } = splitFrontMatter(readIfExists(doc))
  const rows = historyRows(body)
  assert.equal(meta.rev, rows.length, 'front matter rev 必须等于行数')
  assert.equal(meta.rev, r.rev)
  // rev 列连续：从上到下 = 总行数…1
  assert.deepEqual(rows.map(x => Number(x[0])), [4, 3, 2, 1])
})

// ── 4 ──

test('--body 三种输入：整份 / 带表头的一节 / 裸内容', () => {
  for (const [label, content, expect] of [
    ['整份', '# T\n\n## 当前状态\n\n整份给的内容\n', /整份给的内容/],
    ['一节', '## 当前状态\n\n一节给的内容\n', /一节给的内容/],
    ['裸内容', '裸给的内容\n', /裸给的内容/]
  ]) {
    const d = tmpdir()
    const doc = path.join(d, 'x.md')
    init({ doc, package: 'x', title: 'T' })
    const s = write(path.join(d, 's.md'), content)
    update({ doc, body: s, note: label })
    const text = readIfExists(doc)
    assert.match(text, expect, `${label} 输入应写进去`)
    // 关键：不能出现两个「当前状态」表头
    const count = (text.match(/^## 当前状态\s*$/gm) || []).length
    assert.equal(count, 1, `${label} 输入后「当前状态」表头必须只有 1 个，实际 ${count}`)
  }
})

// ── 5 ──

test('migrate 合并兄弟文档的历史，按时间升序', () => {
  const d = tmpdir()
  const a = path.join(d, 'a.md')
  const b = path.join(d, 'b.md')
  init({ doc: a, package: 'm', note: '早的' })
  init({ doc: b, package: 'm', note: '晚的', force: true })

  const out = path.join(d, `m.md`)
  const bodyFile = write(path.join(d, 'body.md'), '# M\n\n## 当前状态\n\n合并后。\n')
  const r = migrate({ dir: d, package: 'm', body: bodyFile, doc: out })

  const text = readIfExists(out)
  assert.match(text, /合并后/, '新正文生效')
  assert.match(text, /早的/, 'a 的历史并入')
  assert.match(text, /晚的/, 'b 的历史并入')
  const rows = historyRows(splitFrontMatter(text).body)
  assert.equal(rows.length, 2)
  assert.equal(Number(splitFrontMatter(text).meta.rev), 2, 'rev 等于合并后行数')
  assert.equal(r.rev, 2)
})

test('migrate 不给 --force 且目标已存在时拒绝', () => {
  const d = tmpdir()
  const out = path.join(d, 'm.md')
  init({ doc: out, package: 'm' })
  const bodyFile = write(path.join(d, 'body.md'), '# M\n\n## 当前状态\n\nX\n')
  assert.throws(
    () => migrate({ dir: d, package: 'm', body: bodyFile, doc: out }),
    /migrate 会覆盖正文/
  )
})

// ── 6 ──

test('没有 front matter 的文件被拒绝，不会被猜', () => {
  const d = tmpdir()
  const doc = write(path.join(d, 'plain.md'), '# 普通 markdown\n\n没有 front matter\n')
  assert.throws(() => update({ doc, note: 'x' }), /没有 front matter/)
  assert.throws(() => note({ doc, note: 'x' }), /不是活文档/)
})

test('坏 front matter（只有开头没有结尾）当作没有处理', () => {
  const d = tmpdir()
  const doc = write(path.join(d, 'bad.md'), '---\npackage: x\n\n# 正文\n')
  const { meta } = splitFrontMatter(readIfExists(doc))
  assert.equal(meta, null, '未闭合的 front matter 必须判为 null，不能半解析')
})

// ── 7 ──

test('原子写不留 .tmp 残留', () => {
  const d = tmpdir()
  const p = path.join(d, 'sub', 'x.md')
  writeAtomic(p, 'hello')
  assert.equal(readIfExists(p), 'hello')
  const leftovers = fs.readdirSync(path.dirname(p)).filter(n => n.endsWith('.tmp'))
  assert.deepEqual(leftovers, [], '不能留下 .tmp')
})

test('原子写建出中间目录', () => {
  const d = tmpdir()
  const p = path.join(d, 'a', 'b', 'c', 'x.md')
  writeAtomic(p, 'deep')
  assert.equal(readIfExists(p), 'deep')
})

// ── 8 ──

test('check 抓出重复活文档', () => {
  const d = tmpdir()
  init({ doc: path.join(d, 'a.md'), package: 'dup' })
  init({ doc: path.join(d, 'b.md'), package: 'dup', force: true })
  const r = check({ dir: d })
  assert.equal(r.ok, false)
  const p = r.problems.find(x => x.kind === 'duplicate-live-doc')
  assert.ok(p, '应报 duplicate-live-doc')
  assert.equal(p.files.length, 2)
})

test('check 抓出 rev 与历史行数不符', () => {
  const d = tmpdir()
  const doc = path.join(d, 'x.md')
  init({ doc, package: 'x', note: 'r1' })
  // 手改：把 rev 改成 9，历史还是 1 行
  const text = readIfExists(doc).replace(/^rev: \d+$/m, 'rev: 9')
  fs.writeFileSync(doc, text, 'utf8')

  const r = check({ dir: d })
  assert.equal(r.ok, false)
  const p = r.problems.find(x => x.kind === 'rev-history-mismatch')
  assert.ok(p, '应报 rev-history-mismatch')
  assert.equal(p.rev, 9)
  assert.equal(p.rows, 1)
})

test('check 干净的目录返回 ok', () => {
  const d = tmpdir()
  init({ doc: path.join(d, 'a.md'), package: 'p1' })
  init({ doc: path.join(d, 'b.md'), package: 'p2' })
  const r = check({ dir: d })
  assert.equal(r.ok, true)
  assert.deepEqual(r.problems, [])
  assert.equal(r.packages, 2)
})

// ── 附加：分节工具的直接测试 ──

test('setSection 替换整节而不碰邻节', () => {
  const body = '# T\n\n## 甲\n\n甲内容\n\n## 当前状态\n\n旧状态\n\n## 变更历史\n\n| rev |\n|---|\n| 1 |\n'
  const out = setSection(body, SEC_STATE, '新状态')
  assert.match(out, /甲内容/, '前一节不受影响')
  assert.match(out, /新状态/)
  assert.doesNotMatch(out, /旧状态/)
  assert.match(out, /\| 1 \|/, '后一节不受影响')
})

test('renumberHistory 把乱序 rev 排成连续', () => {
  const body = `## ${SEC_HISTORY}\n\n| rev | 时间 | 类型 | 结论 | 摘要 |\n|---|---|---|---|---|\n| 7 | t | a | - | x |\n| 3 | t | b | - | y |\n`
  const out = renumberHistory(body)
  const rows = historyRows(out)
  assert.deepEqual(rows.map(r => Number(r[0])), [2, 1])
})

test('note 不改正文，只加一行', () => {
  const d = tmpdir()
  const doc = path.join(d, 'x.md')
  init({ doc, package: 'x', note: 'r1' })
  const before = show({ doc })
  note({ doc, note: '只记一笔' })
  const after = show({ doc })
  assert.equal(before.state, after.state, '当前状态不该变')
  assert.equal(historyRows(splitFrontMatter(readIfExists(doc)).body).length, 2)
})

test('list 按 updated 倒序', () => {
  const d = tmpdir()
  init({ doc: path.join(d, 'a.md'), package: 'a' })
  init({ doc: path.join(d, 'b.md'), package: 'b' })
  const r = list({ dir: d })
  assert.equal(r.docs.length, 2)
  assert.ok(r.docs[0].updated >= r.docs[1].updated)
})

test('show 的 state 只含当前状态，不含历史', () => {
  const d = tmpdir()
  const doc = path.join(d, 'x.md')
  init({ doc, package: 'x', note: 'r1' })
  const r = show({ doc })
  assert.match(r.state, /当前状态/)
  assert.doesNotMatch(r.state, /变更历史/)
})
