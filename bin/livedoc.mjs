#!/usr/bin/env node
/**
 * livedoc —— 活文档维护器
 *
 * 一个对象 = 一份文档。每轮**就地更新**「当前状态」，文末「变更历史」只追加。
 * 解决"报告被写成一堆 xxx-20261127-1148.md / xxx-fix.md / xxx-v2.md"的问题。
 */

import { main } from '../lib/cli.mjs'

main().then(code => process.exit(code)).catch(e => {
  process.stderr.write(`livedoc: ${e && e.stack ? e.stack : e}\n`)
  process.exit(1)
})
