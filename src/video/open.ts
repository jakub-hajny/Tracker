import { openElement } from './element'
import type { VideoSource } from './types'
import { openWebCodecs } from './webcodecs'

export async function openVideo(file: File): Promise<VideoSource> {
  const wc = await openWebCodecs(file).catch((e) => {
    console.warn('WebCodecs path failed, falling back to <video>', e)
    return null
  })
  return wc ?? openElement(file)
}
