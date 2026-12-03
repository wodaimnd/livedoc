/**
 * frontmatter.mjs —— front matter 读写
 *
 * 为什么自己写而不是用 js-yaml：
 *   · 本工具要能零依赖跑（npx 直接用，换机不装包）
 *   · 我们只需要一层扁平的 key: value，数组只有一维
 *   · YAML 的完整语义（锚点、多行、嵌套）在这里是负担，还会把"写错了"变成"看起来对"
 *
 * 支持：字符串（可带引号）、数字、true/false、一维数组 [a, b, c]
 * 不支持（会原样当字符串存）：嵌套 map、多行标量、锚点
 */

const KEY_ORDER = ['doc', 'package', 'title', 'kind', 'rev', 'updated', 'verdict', 'status', 'open', 'tool']

/**
 * 拆出 front matter 与正文。
 * 没有 front matter 时 meta 为 null —— 调用方靠这个判断"这压根不是活文档"。
 */
export function splitFrontMatter(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  if (!src.startsWith('---')) return { meta: null, body: src, hadFm: false }
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src)
  if (!m) return { meta: null, body: src, hadFm: false }
  return { meta: parseFrontMatter(m[1]), body: src.slice(m[0].length), hadFm: true }
}

export function parseFrontMatter(block) {
  const meta = {}
  for (const raw of String(block).split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line || line.trimStart().startsWith('#')) continue
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]
    const val = m[2].trim()
    if (val === '') { meta[key] = ''; continue }
    if (val.startsWith('[') && val.endsWith(']')) {
      const inner = val.slice(1, -1).trim()
      meta[key] = inner ? inner.split(',').map(s => unquote(s.trim())).filter(v => v !== '') : []
      continue
    }
    if (val === 'true') { meta[key] = true; continue }
    if (val === 'false') { meta[key] = false; continue }
    if (/^-?\d+$/.test(val)) { meta[key] = Number(val); continue }
    meta[key] = unquote(val)
  }
  return meta
}

export function unquote(s) {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"')
  }
  return s
}

/** 只在必要时加引号——裸写更好读，diff 也更干净 */
export function quoteIfNeeded(s) {
  if (s === '') return '""'
  if (/^[\s\[{]|[:\#"'\n]|\s$/.test(s)) return '"' + s.replace(/"/g, '\\"') + '"'
  return s
}

export function serializeFrontMatter(meta) {
  const keys = [...new Set([...KEY_ORDER.filter(k => k in meta), ...Object.keys(meta)])]
  const lines = ['---']
  for (const k of keys) {
    const v = meta[k]
    if (v === undefined || v === null) continue
    if (Array.isArray(v)) {
      lines.push(`${k}: [${v.map(x => quoteIfNeeded(String(x))).join(', ')}]`)
    } else if (typeof v === 'boolean' || typeof v === 'number') {
      lines.push(`${k}: ${v}`)
    } else {
      lines.push(`${k}: ${quoteIfNeeded(String(v))}`)
    }
  }
  lines.push('---')
  return lines.join('\n') + '\n'
}
