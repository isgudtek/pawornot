const JPEG_PREFIX = 'data:image/jpeg;base64,'

export type CompressedImage = {
  dataUrl: string
  originalBytes: number
  compressedBytes: number
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Unsupported image format'))
    img.src = src
  })
}

/** Downscales a canvas/video/image source and returns a compact JPEG data URI. */
export function compressDrawable(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  originalBytes: number,
  maxEdge = 2048,
  quality = 0.82,
): CompressedImage {
  const longest = Math.max(sourceWidth, sourceHeight)
  const scale = longest > maxEdge ? maxEdge / longest : 1
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.drawImage(source, 0, 0, width, height)
  const dataUrl = canvas.toDataURL('image/jpeg', quality)
  if (!dataUrl.startsWith(JPEG_PREFIX))
    throw new Error('Could not encode the image')
  const compressedBytes = Math.floor(
    ((dataUrl.length - JPEG_PREFIX.length) * 3) / 4,
  )
  return {dataUrl, originalBytes, compressedBytes}
}

/** Downscales and re-encodes a phone photo so it can bypass Reddit's 20MB picker cap. */
export async function compressImage(
  file: File,
  maxEdge = 2048,
  quality = 0.82,
): Promise<CompressedImage> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImage(objectUrl)
    return compressDrawable(
      img,
      img.naturalWidth,
      img.naturalHeight,
      file.size,
      maxEdge,
      quality,
    )
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
