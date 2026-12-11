import { createFile, DataStream, Endianness, MP4BoxBuffer, type Movie, type Sample } from 'mp4box'
import { cacheCapacity, FrameCache, type VideoSource } from './types'

const MAX_IN_FLIGHT = 24

interface Demuxed {
  codec: string
  codedWidth: number
  codedHeight: number
  description?: Uint8Array
  /** Samples in decode order. */
  samples: Sample[]
  rotation: number
}

/** ISO-BMFF (MP4/MOV) files open with one of these top-level boxes. */
function looksLikeMp4(buffer: ArrayBuffer): boolean {
  const type = new TextDecoder().decode(new Uint8Array(buffer, 4, 4))
  return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(type)
}

function demux(buffer: ArrayBuffer): Demuxed | null {
  if (buffer.byteLength < 8 || !looksLikeMp4(buffer)) return null
  const file = createFile()
  let info: Movie | null = null
  file.onReady = (i) => (info = i)
  file.onError = () => {}
  try {
    file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(buffer, 0))
    file.flush()
  } catch {
    return null
  }
  const movie = info as Movie | null
  const track = movie?.videoTracks[0]
  if (!movie || !track || movie.isFragmented) return null
  const trak = file.getTrackById(track.id)
  if (!trak?.samples?.length) return null

  const entry = trak.mdia.minf.stbl.stsd.entries[0] as {
    avcC?: { write(s: DataStream): void }
    hvcC?: { write(s: DataStream): void }
    vpcC?: { write(s: DataStream): void }
    av1C?: { write(s: DataStream): void }
  }
  const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C
  let description: Uint8Array | undefined
  if (box) {
    const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN)
    box.write(stream as never)
    description = new Uint8Array(stream.buffer as ArrayBuffer, 8) // strip the box header
  }

  const m = track.matrix
  const rotation = (Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI) + 360) % 360

  return {
    codec: track.codec,
    codedWidth: track.video?.width ?? track.track_width,
    codedHeight: track.video?.height ?? track.track_height,
    description,
    samples: trak.samples,
    rotation,
  }
}

/**
 * Frame-accurate MP4 source built on mp4box + WebCodecs.
 * Returns null when the browser or file isn't supported, so the caller can fall back.
 */
export async function openWebCodecs(file: File): Promise<VideoSource | null> {
  if (typeof VideoDecoder === 'undefined') return null
  const buffer = await file.arrayBuffer()
  const dm = demux(buffer)
  if (!dm) return null

  const config: VideoDecoderConfig = {
    codec: dm.codec,
    codedWidth: dm.codedWidth,
    codedHeight: dm.codedHeight,
    description: dm.description,
    optimizeForLatency: true,
  }
  const support = await VideoDecoder.isConfigSupported(config).catch(() => null)
  if (!support?.supported) return null

  const { samples, rotation } = dm
  const n = samples.length
  // Frame index = presentation order; samples are stored in decode order.
  const sampleOfFrame = samples.map((_, i) => i).sort((a, b) => samples[a].cts - samples[b].cts)
  const frameOfSample = new Array<number>(n)
  sampleOfFrame.forEach((s, f) => (frameOfSample[s] = f))
  const timestampUs = samples.map((s) => Math.round((s.cts * 1e6) / s.timescale))
  const frameOfTimestamp = new Map<number, number>()
  timestampUs.forEach((ts, s) => frameOfTimestamp.set(ts, frameOfSample[s]))
  const keyBefore = new Array<number>(n)
  for (let i = 0, k = 0; i < n; i++) keyBefore[i] = samples[i].is_sync ? (k = i) : k
  // Open-GOP streams (e.g. iPhone HEVC) have "leading" frames: decoded after a keyframe but shown
  // before it. They reference the previous group, so a decoder that starts at that keyframe drops
  // them or outputs garbage. Start such frames one keyframe earlier.
  const isLeading = (s: number) => s > 0 && samples[s].cts < samples[keyBefore[s]].cts
  const startKey = (s: number) => (isLeading(s) ? keyBefore[keyBefore[s] - 1] : keyBefore[s])

  const ts = samples[0].timescale
  const cts0 = samples[sampleOfFrame[0]].cts
  const frameTimes = sampleOfFrame.map((s) => (samples[s].cts - cts0) / ts)
  const duration = frameTimes[n - 1] + samples[sampleOfFrame[n - 1]].duration / ts
  const swap = rotation === 90 || rotation === 270
  const width = swap ? dm.codedHeight : dm.codedWidth
  const height = swap ? dm.codedWidth : dm.codedHeight

  const capacity = cacheCapacity(width, height)
  const cache = new FrameCache(capacity)
  // Keep decoded neighbours of the target, mostly ahead of it for forward stepping.
  const behind = Math.min(12, Math.floor(capacity * 0.3))
  const ahead = Math.min(24, Math.floor(capacity * 0.6))
  /** Frames sent to the decoder and not output yet. */
  const pending = new Set<number>()
  /** Frames output and being turned into bitmaps. */
  const converting = new Set<number>()
  const inFlightCount = () => pending.size + converting.size
  const waiters = new Map<number, ((b: ImageBitmap | null) => void)[]>()
  let decoder: VideoDecoder | null = null
  let nextDecode = 0
  let needsKey = true
  /** Keyframe the decoder last started from; its leading frames can't be trusted. */
  let startedAt = -1
  let target: number | null = null
  let running = false
  let closed = false
  let poke: () => void = () => {}

  const progress = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, 25)
      function done() {
        clearTimeout(timer)
        resolve()
      }
      poke = done
    })

  function settle(frame: number, bmp: ImageBitmap | null) {
    for (const resolve of waiters.get(frame) ?? []) resolve(bmp)
    waiters.delete(frame)
  }

  async function toBitmap(frame: VideoFrame): Promise<ImageBitmap> {
    if (!rotation) return createImageBitmap(frame)
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')!
    ctx.translate(width / 2, height / 2)
    ctx.rotate((rotation * Math.PI) / 180)
    ctx.drawImage(frame, -frame.displayWidth / 2, -frame.displayHeight / 2)
    return canvas.transferToImageBitmap()
  }

  function onOutput(vf: VideoFrame) {
    const f = frameOfTimestamp.get(vf.timestamp)
    if (f !== undefined) pending.delete(f)
    const t = target
    const s = f === undefined ? -1 : sampleOfFrame[f]
    const broken = s >= 0 && isLeading(s) && keyBefore[s] === startedAt
    const keep = f !== undefined && !broken && t !== null && f >= t - behind && f <= t + ahead
    if (f === undefined || !keep || closed) {
      vf.close()
      poke()
      return
    }
    converting.add(f)
    toBitmap(vf)
      .then((bmp) => {
        if (closed) return bmp.close()
        cache.set(f, bmp, target ?? f)
        settle(f, bmp)
      })
      .catch(() => {})
      .finally(() => {
        vf.close()
        converting.delete(f)
        poke()
      })
  }

  function resetDecoder(fromSample: number) {
    if (!decoder || decoder.state === 'closed') {
      decoder = new VideoDecoder({
        output: onOutput,
        error: () => {
          decoder = null
          poke()
        },
      })
    } else {
      decoder.reset()
    }
    decoder.configure(config)
    pending.clear()
    startedAt = fromSample
    nextDecode = fromSample
    needsKey = false
  }

  async function run() {
    if (running) return
    running = true
    let failures = 0
    while (target !== null && !closed) {
      const p = target
      const cached = cache.get(p)
      if (cached) {
        settle(p, cached)
        if (target === p) target = null
        continue
      }
      const d = sampleOfFrame[p]
      const k = startKey(d)
      const usable = !isLeading(d) || keyBefore[d] !== startedAt
      const positioned =
        decoder && !needsKey && usable && (pending.has(p) || converting.has(p) || (nextDecode >= k && nextDecode <= d))
      if (!positioned) {
        if (++failures > 3) {
          console.warn(`Could not decode frame ${p}`)
          settle(p, null)
          if (target === p) target = null
          continue
        }
        resetDecoder(k)
      }

      let idle = 0
      while (target === p && !cache.has(p) && decoder && !closed) {
        const dec = decoder as VideoDecoder
        if (!needsKey && nextDecode < n && dec.decodeQueueSize < 4 && inFlightCount() < MAX_IN_FLIGHT) {
          const s = samples[nextDecode]
          dec.decode(
            new EncodedVideoChunk({
              type: s.is_sync ? 'key' : 'delta',
              timestamp: timestampUs[nextDecode],
              duration: Math.round((s.duration * 1e6) / s.timescale),
              data: new Uint8Array(buffer, s.offset, s.size),
            }),
          )
          pending.add(frameOfSample[nextDecode])
          nextDecode++
          idle = 0
          continue
        }
        // Out of input, or the decoder is holding frames back: flush to drain them.
        if ((nextDecode >= n || idle > 8) && inFlightCount() > 0 && !needsKey) {
          needsKey = true
          await dec.flush().catch(() => {})
          // Everything decodable has been output; whatever is left the decoder dropped.
          pending.clear()
          continue
        }
        if (needsKey && inFlightCount() === 0) break
        await progress()
        idle++
      }
      if (cache.has(p)) failures = 0
    }
    running = false
  }

  return {
    info: {
      name: file.name,
      size: file.size,
      width,
      height,
      frameCount: n,
      frameTimes,
      fps: n > 1 ? (n - 1) / frameTimes[n - 1] : n / duration,
      codec: dm.codec,
      backend: 'webcodecs',
    },
    getFrame(frame) {
      frame = Math.max(0, Math.min(n - 1, Math.round(frame)))
      const cached = cache.get(frame)
      if (cached) return Promise.resolve(cached)
      for (const f of waiters.keys()) if (f !== frame) settle(f, null)
      target = frame
      const promise = new Promise<ImageBitmap | null>((resolve) => {
        waiters.set(frame, [...(waiters.get(frame) ?? []), resolve])
      })
      void run()
      return promise
    },
    close() {
      closed = true
      for (const f of [...waiters.keys()]) settle(f, null)
      if (decoder && decoder.state !== 'closed') decoder.close()
      cache.clear()
    },
  }
}
