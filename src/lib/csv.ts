import type { Person, WinRecord } from '../store/types'
import { shortId } from './random'

/**
 * 逐行解析：支持半角逗号 / 全角逗号 / Tab 分隔，支持双引号包裹字段。
 * 与原版行为保持一致，额外容忍全角逗号。
 */
export function parseLine(line: string): string[] {
  const fields: string[] = []
  let part = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        part += '"'
        i++
      } else {
        quoted = !quoted
      }
    } else if (!quoted && (c === ',' || c === '，' || c === '\t')) {
      fields.push(part.trim())
      part = ''
    } else {
      part += c
    }
  }
  fields.push(part.trim())
  return fields
}

export type ImportResult = { people: Person[]; added: number; skipped: number }

/* ------------------------------------------------------------------ */
/* 表头识别                                                             */
/* ------------------------------------------------------------------ */

type Column = 'name' | 'dept' | 'id'

/**
 * 表头别名。Excel 导出的名单表头五花八门，这里只收高频写法。
 * 被识别到以后整行跳过，同时用它决定后面各列的顺序。
 */
const HEADER_ALIASES: Record<string, Column> = {
  姓名: 'name', 名字: 'name', 员工姓名: 'name', 人员姓名: 'name', 员工: 'name', 名称: 'name',
  name: 'name', username: 'name',
  部门: 'dept', 所属部门: 'dept', 科室: 'dept', 单位: 'dept', 部门名称: 'dept',
  dept: 'dept', department: 'dept',
  工号: 'id', 员工工号: 'id', 员工编号: 'id', 编号: 'id', 序号: 'id', 账号: 'id',
  id: 'id', no: 'id', code: 'id',
}

/** 表头单元格归一化：去空白、去下划线、统一小写 */
const normalizeHeader = (cell: string) => cell.trim().toLowerCase().replace(/[\s_\-/]+/g, '')

type ColumnMap = { name: number; dept: number; id: number }

/**
 * 尝试把一行当表头解析。
 * 要求至少命中 2 个已知列名、且必须包含姓名列——否则可能只是某个员工
 * 恰好叫「说明」「部门」之类的词，误判成表头会直接吞掉一个真人。
 */
function detectHeader(fields: readonly string[]): ColumnMap | null {
  const found: Partial<Record<Column, number>> = {}
  let hits = 0
  for (let i = 0; i < fields.length; i++) {
    const col = HEADER_ALIASES[normalizeHeader(fields[i] ?? '')]
    if (!col || found[col] !== undefined) continue
    found[col] = i
    hits++
  }
  if (hits < 2 || found.name === undefined) return null
  return { name: found.name, dept: found.dept ?? -1, id: found.id ?? -1 }
}

/**
 * 解析名单文本。
 *
 * 列的取法分两种：
 * - 首行被识别为表头 → 按表头给出的列序取值，顺序任意（Excel 里工号在前很常见）
 * - 没识别到表头 → 退回固定顺序「姓名,部门,工号」，部门与工号可省略
 *
 * 工号为空时自动生成，工号重复时跳过。
 */
export function parsePeople(raw: string, existing: readonly Person[]): ImportResult {
  const taken = new Set(existing.map((p) => p.id))
  const people: Person[] = []
  let skipped = 0
  let header: ColumnMap | null = null
  let headerChecked = false

  for (const line of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    const fields = parseLine(line)

    // 只在第一个非空行判断表头，避免把中间某行数据误当表头
    if (!headerChecked) {
      headerChecked = true
      const detected = detectHeader(fields)
      if (detected) {
        header = detected
        continue
      }
    }

    const rawName = header ? fields[header.name] : fields[0]
    const rawDept = header && header.dept >= 0 ? fields[header.dept] : fields[1]
    const rawId = header && header.id >= 0 ? fields[header.id] : fields[2]

    const name = rawName?.trim()
    if (!name) continue
    // 单列名单的表头兜底：只有「姓名」一列时上面的规则命中不了
    if (HEADER_ALIASES[normalizeHeader(name)] === 'name') continue

    let id = (rawId ?? '').trim()
    if (!id) id = shortId()
    if (taken.has(id)) {
      skipped++
      continue
    }
    taken.add(id)
    people.push({
      id: id.slice(0, 60),
      name: name.slice(0, 30),
      dept: (rawDept ?? '').trim().slice(0, 40),
    })
  }

  return { people, added: people.length, skipped }
}

/** 生成演示名单：300 人，20 个姓氏 × 15 个名字，轮转分配 5 个部门 */
export function demoPeople(count = 300): Person[] {
  const surnames = [...'陈林王李张刘黄吴周徐孙胡朱高何郭马罗梁宋']
  const given = [
    '子涵', '嘉怡', '宇轩', '雨桐', '浩然', '思远', '欣悦', '一诺', '明哲', '梓萱',
    '晨曦', '俊杰', '诗涵', '志远', '佳宁',
  ]
  const depts = ['市场部', '研发部', '行政部', '运营部', '销售部']
  return Array.from({ length: count }, (_, i) => ({
    id: String(i + 1).padStart(4, '0'),
    name: surnames[i % 20] + given[Math.floor(i / 20) % given.length],
    dept: depts[i % depts.length],
  }))
}

const csvCell = (value: unknown) =>
  '"' + String(value ?? '').replace(/^[=+@-]/, "'$&").replace(/"/g, '""') + '"'

export function recordsToCsv(records: readonly WinRecord[]): string {
  const rows: (string | number)[][] = [
    ['姓名', '部门', '工号', '奖项', '奖品', '轮次', '中奖时间'],
    ...records.map((r) => [
      r.person.name,
      r.person.dept,
      r.person.id,
      r.prizeName,
      r.gift,
      r.round,
      new Date(r.time).toLocaleString('zh-CN'),
    ]),
  ]
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
}

export function downloadCsv(records: readonly WinRecord[], filename = '年会中奖名单.csv') {
  const blob = new Blob([recordsToCsv(records)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
