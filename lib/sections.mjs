/**
 * sections.mjs —— 正文分节操作
 *
 * 活文档的全部魔法就在这两个动作上：
 *   setSection         整节替换（「当前状态」用它 → 打开就是最新事实）
 *   prependHistoryRow  表格顶部插一行（「变更历史」用它 → 只追加不改写）
 *
 * renumberHistory 是后补的：外部传进来的历史行带着别人家的 rev 号，
 * 混进来会和本文件的 rev 打架，之后 check 会永远报 mismatch。rev 的唯一真相是行序。
 */

export const SEC_STATE = '当前状态'
export const SEC_HISTORY = '变更历史'

export function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 找 `## name` 这一节的 [start, end) 行区间；找不到返回 null */
export function findSection(lines, name) {
  const head = new RegExp(`^##\\s+${escapeRe(name)}\\s*$`)
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (head.test(lines[i].trimEnd())) { start = i; break }
  }
  if (start < 0) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+\S/.test(lines[i])) { end = i; break }
  }
  return { start, end }
}

/**
 * 整节替换；不存在则追加到文末。
 *
 * 调用方给的片段可能自带 `## 当前状态` 表头（AI 直接粘一节过来最常见），
 * 再拼一次表头就会变成两个 —— 先剥掉。
 * 表头不一定在第一行：`# 标题` 后面跟 `## 当前状态` 也是常见形态（整份正文但只有这一节）。
 */
export function setSection(body, name, newContent) {
  const lines = body.split(/\r?\n/)
  const sec = findSection(lines, name)

  let content = String(newContent ?? '').replace(/^\uFEFF/, '').replace(/\s+$/, '')

  // 片段自己带这一节：只取那一节的正文，丢掉它的表头与外层结构
  const innerLines = content.split(/\r?\n/)
  const innerSec = findSection(innerLines, name)
  if (innerSec) {
    content = innerLines.slice(innerSec.start + 1, innerSec.end).join('\n')
      .replace(/^\s*\n/, '').replace(/\s+$/, '')
  }

  const block = [`## ${name}`, '', ...content.split(/\r?\n/), '']
  if (!sec) {
    return body.replace(/\s+$/, '') + '\n\n' + block.join('\n')
  }
  const before = lines.slice(0, sec.start)
  const after = lines.slice(sec.end)
  return [...before, ...block, ...after].join('\n').replace(/\n{4,}/g, '\n\n\n')
}

/** 表格单元格转义：竖线会撑破表格 */
export function tableCell(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
}

/** 历史表格的一行 */
export function mkRow(rev, when, tag, verdict, note) {
  return '| ' + [rev, when, tag, verdict, note].map(tableCell).join(' | ') + ' |'
}

/** 在「变更历史」表格里插入一行（新的在最上面） */
export function prependHistoryRow(body, row) {
  const lines = body.split(/\r?\n/)
  const sec = findSection(lines, SEC_HISTORY)
  if (!sec) {
    return body.replace(/\s+$/, '') + '\n' + [
      '', `## ${SEC_HISTORY}`, '',
      '| rev | 时间 | 类型 | 结论 | 摘要 |', '|---|---|---|---|---|',
      row, ''
    ].join('\n')
  }
  let insertAt = -1
  for (let i = sec.start + 1; i < sec.end; i++) {
    const t = lines[i].trim()
    if (/^\|[\s:|-]+\|?\s*$/.test(t) && t.includes('-')) { insertAt = i + 1; break }
  }
  if (insertAt < 0) {
    lines.splice(sec.start + 1, 0, '', '| rev | 时间 | 类型 | 结论 | 摘要 |', '|---|---|---|---|---|', row)
  } else {
    lines.splice(insertAt, 0, row)
  }
  return lines.join('\n')
}

/**
 * 重排历史表的 rev 列：最底下一行 = 1，往上递增，最上面一行 = 总行数。
 *
 * 为什么要这个：外部传入的历史行（整份正文替换、migrate 合并时）带着别人家的 rev 号，
 * 混进来会和本文件的 rev 打架 —— 表里有 rev 9、front matter 却是 rev 4，
 * 之后 check 就会永远报 rev-history-mismatch。rev 的唯一真相是行序。
 */
export function renumberHistory(body) {
  const lines = body.split(/\r?\n/)
  const sec = findSection(lines, SEC_HISTORY)
  if (!sec) return body

  const rowIdx = []
  for (let i = sec.start + 1; i < sec.end; i++) {
    const t = lines[i].trim()
    if (!t.startsWith('|')) continue
    if (/^\|[\s:|-]+\|?\s*$/.test(t)) continue
    const cells = t.replace(/^\||\|$/g, '').split('|').map(s => s.trim())
    if (cells[0] === 'rev') continue
    rowIdx.push(i)
  }
  const total = rowIdx.length
  rowIdx.forEach((lineNo, idx) => {
    const cells = lines[lineNo].trim().replace(/^\||\|$/g, '').split('|').map(s => s.trim())
    cells[0] = String(total - idx)   // 最上面是最新
    lines[lineNo] = '| ' + cells.join(' | ') + ' |'
  })
  return lines.join('\n')
}

/** 读历史表的所有数据行（不含表头与分隔线） */
export function historyRows(body) {
  const lines = body.split(/\r?\n/)
  const sec = findSection(lines, SEC_HISTORY)
  if (!sec) return []
  const rows = []
  for (let i = sec.start + 1; i < sec.end; i++) {
    const t = lines[i].trim()
    if (!t.startsWith('|')) continue
    if (/^\|[\s:|-]+\|?\s*$/.test(t)) continue
    const cells = t.replace(/^\||\|$/g, '').split('|').map(s => s.trim())
    if (cells[0] === 'rev') continue
    rows.push(cells)
  }
  return rows
}

/** 取「当前状态」那一节的正文；没有该节就返回整份正文 */
export function stateSection(body) {
  const lines = body.split(/\r?\n/)
  const sec = findSection(lines, SEC_STATE)
  return sec ? lines.slice(sec.start, sec.end).join('\n').trimEnd() : body.trimEnd()
}
