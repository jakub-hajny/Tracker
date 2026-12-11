import { cacheCapacity, FrameCache, type VideoSource } from './types'

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?(cb: (now: number, meta: { mediaTime: number }) => void): number
}

function once(el: EventTarget, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    el.addEventListener(event, () => resolve(), { once: true })
    el.addEventListener('error', () => reject(new Error('Video could not be loaded')), { once: true })
  })
}

/** Median spacing of the first few presented frames, by playing the video muted. */
async function measureFps(video: FrameCallbackVideo): Promise<number> {
  if (!video.requestVideoFrameCallback) return 30
  const times: number[] = []
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, 1500)
    const tick = (_: number, meta: { mediaTime: number }) => {
      times.push(meta.mediaTime)
      if (times.length >= 12) {
        clearTimeout(timeout)
        resolve()
      } else video.requestVideoFrameCallback!(tick)
    }
    video.requestVideoFrameCallback!(tick)
    video.play().catch(() => resolve())
  })
  video.pause()
  const deltas = times
    .slice(1)
    .map((t, i) => t - times[i])
    .filter((d) => d > 0)
    .sort((a, b) => a - b)
  const median = deltas[Math.floor(deltas.length / 2)]
  // Snap to common rates; frame-skipping during playback makes raw deltas noisy.
  const raw = median ? 1 / median : 30
  const common = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120, 240]
  return common.reduce((best, r) => (Math.abs(r - raw) < Math.abs(best - raw) ? r : best), common[0])
}

/**
 * Fallback for files WebCodecs can't handle (e.g. WebM). Seeks an HTMLVideoElement to
 * frame midpoints, which is accurate for constant-frame-rate video.
 */
export async function openElement(file: File): Promise<VideoSource> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video') as FrameCallbackVideo
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  try {
    await once(video, 'loadeddata')
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }

  const fps = await measureFps(video)
  const frameCount = Math.max(1, Math.round(video.duration * fps))
  const width = video.videoWidth
  const height = video.videoHeight
  const cache = new FrameCache(cacheCapacity(width, height, 96))
  let queue: Promise<unknown> = Promise.resolve()
  let latest = -1

  async function seekTo(frame: number): Promise<ImageBitmap | null> {
    if (frame !== latest) return null
    const hit = cache.get(frame)
    if (hit) return hit
    const seeked = once(video, 'seeked')
    video.currentTime = Math.min(video.duration, (frame + 0.5) / fps)
    await seeked
    const bmp = await createImageBitmap(video)
    cache.set(frame, bmp, frame)
    return bmp
  }

  return {
    info: {
      name: file.name,
      size: file.size,
      width,
      height,
      frameCount,
      frameTimes: Array.from({ length: frameCount }, (_, i) => i / fps),
      fps,
      codec: 'unknown',
      backend: 'element',
    },
    getFrame(frame) {
      frame = Math.max(0, Math.min(frameCount - 1, Math.round(frame)))
      latest = frame
      const hit = cache.get(frame)
      if (hit) return Promise.resolve(hit)
      const result = queue.then(() => seekTo(frame))
      queue = result.catch(() => null)
      return result
    },
    close() {
      latest = -1
      cache.clear()
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    },
  }
}
