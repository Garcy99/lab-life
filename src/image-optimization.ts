const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const API_LIMIT = 8 * 1024 * 1024;
const INPUT_LIMIT = 32 * 1024 * 1024;
export const MAX_IMAGE_EDGE = 2560;

export function fitImage(width: number, height: number, maxEdge = MAX_IMAGE_EDGE): [number, number] {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw Error('Invalid image dimensions.');
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}
async function decode(file: File): Promise<{width:number;height:number;source:CanvasImageSource;close:()=>void}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close()};
    } catch { /* Older browsers can decode through an HTML image instead. */ }
  }
  const url = URL.createObjectURL(file), image = new Image();
  try {
    image.src = url; await image.decode();
    return {width: image.naturalWidth, height: image.naturalHeight, source: image, close: () => URL.revokeObjectURL(url)};
  } catch { URL.revokeObjectURL(url); throw Error('This image could not be decoded.'); }
}
export async function optimizeImage(file: File): Promise<File> {
  if (!TYPES.has(file.type)) throw Error('Choose a PNG, JPEG or WebP image.');
  if (!file.size || file.size > INPUT_LIMIT) throw Error('Choose an image smaller than 32 MB.');
  const image = await decode(file);
  try {
    const [width,height] = fitImage(image.width, image.height);
    // Keep already compact images, including pixel-perfect transparent logos.
    if (width === image.width && height === image.height && file.size <= 250 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {if (file.size <= API_LIMIT) return file; throw Error('Image optimization is unavailable in this browser.');}
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image.source, 0, 0, width, height);
    const encode = (quality: number) => new Promise<Blob|null>(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    let encoded = await encode(.91);
    if (encoded?.type !== 'image/webp') {if (file.size <= API_LIMIT) return file; throw Error('This browser cannot optimize large images.');}
    // High quality for text and QR codes; only reduce further if needed to
    // fit a very large/complex image under the existing API upload limit.
    if (encoded.size > API_LIMIT) encoded = await encode(.85);
    if (!encoded || encoded.type !== 'image/webp' || encoded.size > API_LIMIT) {
      if (file.size <= API_LIMIT) return file;
      throw Error('The image is still too large. Choose a smaller image.');
    }
    if (width === image.width && height === image.height && file.size <= encoded.size && file.size <= API_LIMIT) return file;
    return new File([encoded], file.name.replace(/\.[^.]+$/, '')+'.webp', {type:'image/webp',lastModified:file.lastModified});
  } finally { image.close(); }
}
