/**
 * 文本编码探测与解码。
 *
 * 为什么需要这个文件：
 * `File.text()` 按规范永远用 UTF-8 解码。但中文版 Excel / WPS
 * 「另存为 CSV」默认写的是系统 ANSI 编码（简体中文 Windows = CP936 / GBK），
 * GBK 字节流不是合法 UTF-8，解码器遇到非法字节就替换成 U+FFFD（），
 * 于是导入的名单全变成乱码。读名单必须自己看字节，不能直接用 file.text()。
 *
 * 判定顺序：
 *   1. BOM —— 最确定的信号，有就直接用，不做任何猜测
 *   2. 无 BOM → 用 fatal 模式试严格 UTF-8
 *   3. 严格 UTF-8 失败 → 判定 GB18030（GBK 的超集，能覆盖 GBK/GB2312 全部码位）
 *
 * 第 2 步为什么不担心「GBK 碰巧是合法 UTF-8」：
 * GBK 双字节序列要成为合法 UTF-8，首字节必须落在 0xC2-0xF4（GBK 首字节范围
 * 0x81-0xFE，约 40% 命中），且尾字节必须落在 0x80-0xBF（GBK 尾字节范围
 * 0x40-0xFE，约 33% 命中），单个汉字只有 ~13% 概率「看起来合法」。
 * 一份名单几十个汉字，全部蒙混过关的概率是 0.13^N，实际不可能发生。
 * 而纯 ASCII 的 GBK 文件本来就等同于 UTF-8，也不存在误判。
 */

/** 实际使用的解码方式 */
export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030'

export const ENCODING_LABELS: Record<TextEncoding, string> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
  gb18030: 'GBK / GB18030',
}

export interface DecodedText {
  text: string
  /** 实际采用的编码 */
  encoding: TextEncoding
  /** true 表示无 BOM、靠字节特征推断出来的 */
  guessed: boolean
  /** 解码后残留的替换字符（U+FFFD）数量，> 0 说明文本本身已经坏了 */
  broken: number
}

/** 命中了明显不是纯文本的格式时抛出，便于上层给出可操作的提示 */
export class BinaryFileError extends Error {
  readonly format: string
  constructor(format: string) {
    super(`不是纯文本文件：${format}`)
    this.name = 'BinaryFileError'
    this.format = format
  }
}

const SIG_UTF8_BOM = [0xef, 0xbb, 0xbf]
const SIG_UTF16LE_BOM = [0xff, 0xfe]
const SIG_UTF16BE_BOM = [0xfe, 0xff]

/**
 * 常见二进制格式的文件头。用户把 .xlsx 改名成 .csv，
 * 或者直接用「导出 Excel」的文件来导入，都会落到这里。
 */
const BINARY_SIGNATURES: readonly { sig: readonly number[]; format: string }[] = [
  { sig: [0x50, 0x4b, 0x03, 0x04], format: 'xlsx 或压缩包' },
  { sig: [0x50, 0x4b, 0x05, 0x06], format: 'xlsx 或压缩包' },
  { sig: [0x50, 0x4b, 0x07, 0x08], format: 'xlsx 或压缩包' },
  { sig: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], format: 'xls（Excel 97-2003）' },
  { sig: [0x25, 0x50, 0x44, 0x46, 0x2d], format: 'PDF' },
]

function startsWith(bytes: Uint8Array, sig: readonly number[]): boolean {
  if (bytes.length < sig.length) return false
  for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false
  return true
}

function countBroken(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0xfffd) n++
  return n
}

function decodeWith(bytes: Uint8Array, encoding: TextEncoding, fatal = false): string {
  return new TextDecoder(encoding, { fatal }).decode(bytes)
}

function pack(text: string, encoding: TextEncoding, guessed: boolean): DecodedText {
  return { text, encoding, guessed, broken: countBroken(text) }
}

/** 探测并解码一段文本字节。 */
export function decodeTextBuffer(buffer: ArrayBuffer): DecodedText {
  const bytes = new Uint8Array(buffer)
  if (bytes.length === 0) return pack('', 'utf-8', false)

  // 0. 先拦掉明显不是文本的格式，否则后面只会解出一坨垃圾
  for (const { sig, format } of BINARY_SIGNATURES) {
    if (startsWith(bytes, sig)) throw new BinaryFileError(format)
  }

  // 1. BOM 优先级最高，命中就不再猜
  if (startsWith(bytes, SIG_UTF8_BOM)) {
    return pack(decodeWith(bytes.subarray(3), 'utf-8'), 'utf-8', false)
  }
  if (startsWith(bytes, SIG_UTF16LE_BOM)) {
    return pack(decodeWith(bytes.subarray(2), 'utf-16le'), 'utf-16le', false)
  }
  if (startsWith(bytes, SIG_UTF16BE_BOM)) {
    return pack(decodeWith(bytes.subarray(2), 'utf-16be'), 'utf-16be', false)
  }

  // 2. 无 BOM：严格 UTF-8 试探。fatal 模式遇到非法字节会抛错，
  //    这正是我们要的判据——抛错就说明不是 UTF-8。
  try {
    return pack(decodeWith(bytes, 'utf-8', true), 'utf-8', true)
  } catch {
    /* 不是合法 UTF-8，继续 */
  }

  // 3. 落到 GB18030。它是 GBK 的超集，能覆盖 GB2312/GBK 的全部码位，
  //    几乎不会失败；万一环境不支持该编码，退回宽松 UTF-8 兜底。
  try {
    return pack(decodeWith(bytes, 'gb18030'), 'gb18030', true)
  } catch {
    return pack(decodeWith(bytes, 'utf-8'), 'utf-8', true)
  }
}

/** 读取本地文件为文本，自动处理编码与二进制格式。 */
export async function readTextFile(file: File): Promise<DecodedText> {
  return decodeTextBuffer(await file.arrayBuffer())
}
