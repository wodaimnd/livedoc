/**
 * io.mjs —— 文件读写与时间
 *
 * 三条纪律（都是踩过坑才写下来的）：
 *   1. 原子写：先写同目录 .tmp 再 rename。中途失败不会留下半个文件。
 *   2. 读不抛：readIfExists 只区分"有"和"没有"，调用方自己决定缺了算什么。
 *   3. 不吞编码：UTF-8 无 BOM 写，读时容忍 BOM 存在（Windows 记事本会加）。
 */

import fs from 'node:fs'
import path from 'node:path'

/** 读文件；不存在或读失败都返回 null，不抛 */
export function readIfExists(p) {
  try { return fs.readFileSync(p, 'utf8') } catch { return null }
}

/**
 * 原子写：同目录建 tmp → 写 → rename。
 * 跨盘 rename 会失败，所以 tmp 必须和目标是同一个目录。
 */
export function writeAtomic(p, text) {
  const dir = path.dirname(p)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(p)}.${process.pid}.tmp`)
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, p)
  } catch (e) {
    // 留下 .tmp 会污染目录，且下次 check 会把它当成活文档候选
    try { fs.unlinkSync(tmp) } catch { /* 清不掉就算了，别盖住原始错误 */ }
    throw e
  }
}

/** 带时区偏移的 ISO 时间：2026-12-03T13:06:10+08:00 */
export function nowIso(d = new Date()) {
  const pad = n => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const hh = pad(Math.floor(Math.abs(off) / 60))
  const mm = pad(Math.abs(off) % 60)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
         `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${hh}:${mm}`
}

/** 列目录里的 .md 文件名；目录不存在返回空数组 */
export function listMarkdown(dir) {
  try {
    return fs.readdirSync(dir).filter(n => n.endsWith('.md')).sort()
  } catch { return [] }
}

export function exists(p) {
  try { fs.accessSync(p); return true } catch { return false }
}
