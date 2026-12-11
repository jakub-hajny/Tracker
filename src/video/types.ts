export interface VideoInfo {
  name: string
  size: number
  /** Display dimensions (after applying any rotation metadata). */
  width: number
  height: number
  frameCount: number
  /** Presentation time of each frame in seconds, frame 0 at 0. */
  frameTimes: number[]
  /** Average frame rate. */
  fps: number
  codec: string
  backend: 'webcodecs' | 'element'
}

export interface VideoSource {
  info: VideoInfo
  /**
   * Resolves with the bitmap for `frame`, or null if a newer request superseded it
   * before it was ready. The bitmap is owned by the source's cache — don't close it.
   */
  getFrame(frame: number): Promise<ImageBitmap | null>
  close(): void
}

/** Small LRU of decoded frames, closing bitmaps it evicts. */
export class FrameCache {
  private map = new Map<number, ImageBitmap>()
  private capacity: number

  constructor(capacity: number) {
    this.capacity = capacity
  }

  get(frame: number): ImageBitmap | undefined {
    const bmp = this.map.get(frame)
    if (bmp) {
      this.map.delete(frame)
      this.map.set(frame, bmp)
    }
    return bmp
  }

  has(frame: number): boolean {
    return this.map.has(frame)
  }

  set(frame: number, bmp: ImageBitmap, protect: number) {
    this.map.get(frame)?.close()
    this.map.delete(frame)
    this.map.set(frame, bmp)
    for (const key of this.map.keys()) {
      if (this.map.size <= this.capacity) break
      if (key === protect) continue
      this.map.get(key)!.close()
      this.map.delete(key)
    }
  }

  clear() {
    for (const bmp of this.map.values()) bmp.close()
    this.map.clear()
  }
}

/** Fits roughly `budgetMB` of RGBA frames, at least a handful. */
export function cacheCapacity(width: number, height: number, budgetMB = 192): number {
  return Math.max(6, Math.floor((budgetMB * 1024 * 1024) / (width * height * 4)))
}
