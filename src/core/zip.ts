/** Reads entries from a zip archive (e.g. a Tracker .trz) using the platform's deflate support. */

export interface ZipEntry {
  name: string
  size: number
  read(): Promise<Uint8Array>
}

export class ZipError extends Error {}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export function readZip(buffer: ArrayBuffer): ZipEntry[] {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  // The end-of-central-directory record sits in the last 64 KiB + 22 bytes.
  let eocd = -1
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipError('Not a zip archive.')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  if (p === 0xffffffff) throw new ZipError('ZIP64 archives are not supported.')

  const utf8 = new TextDecoder()
  const latin1 = new TextDecoder('latin1')
  const entries: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new ZipError('Damaged zip directory.')
    const flags = view.getUint16(p + 8, true)
    const method = view.getUint16(p + 10, true)
    const compressed = view.getUint32(p + 20, true)
    const size = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const rawName = bytes.subarray(p + 46, p + 46 + nameLen)
    const name = (flags & 0x800 ? utf8 : latin1).decode(rawName)
    p += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue

    entries.push({
      name,
      size,
      async read() {
        if (view.getUint32(local, true) !== 0x04034b50) throw new ZipError(`Damaged entry ${name}.`)
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
        const data = bytes.subarray(start, start + compressed)
        if (method === 0) return data.slice()
        if (method === 8) return inflateRaw(data)
        throw new ZipError(`${name} uses an unsupported compression method.`)
      },
    })
  }
  return entries
}
