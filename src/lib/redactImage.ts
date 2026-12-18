import { processFileForImageUpload } from '@/lib/heicUtils';

// positions are fractions of the picture's width and height from its top left, so they fit at any size
export type Box = { x: number; y: number; w: number; h: number };
// size is how thick the line is, as a fraction of the picture's width
export type Stroke = { size: number; points: { x: number; y: number }[] };
export type Cover = { id: string } & (({ kind: 'box' } & Box) | ({ kind: 'brush' } & Stroke));

export type Picture = { url: string; image: HTMLImageElement; width: number; height: number; type: 'image/png' | 'image/jpeg' };

let covers = 0;
export const newCoverId = () => `cover-${++covers}`;

export async function openPicture(file: File): Promise<Picture> {
  const ready = await processFileForImageUpload(file);
  const url = URL.createObjectURL(ready);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // photos stay jpg, everything else saves as png so text stays sharp
    return { url, image, width: image.naturalWidth, height: image.naturalHeight, type: ready.type === 'image/jpeg' ? 'image/jpeg' : 'image/png' };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

// whole pixels, rounded outwards so no edge of a letter is left showing
export function boxPixels(box: Box, width: number, height: number) {
  const x = Math.max(0, Math.floor(box.x * width));
  const y = Math.max(0, Math.floor(box.y * height));
  return { x, y, w: Math.min(width, Math.ceil((box.x + box.w) * width)) - x, h: Math.min(height, Math.ceil((box.y + box.h) * height)) - y };
}

// screenshot.png -> screenshot. a pasted picture is always called image.png, so give it a better name
export const pictureName = (fileName: string) => (/^image\.\w+$/i.test(fileName) ? 'screenshot' : fileName.replace(/\.[^.]+$/, '') || 'picture');

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // a canvas too big for the device stays empty without an error, so draw a dot and look for it
  context.fillRect(0, 0, 1, 1);
  try {
    if (context.getImageData(0, 0, 1, 1).data[3] !== 255) return null;
  } catch {
    return null;
  }
  context.clearRect(0, 0, 1, 1);
  return { canvas, context };
}

// a new picture with the black burned in. it's drawn from scratch, so the location and other hidden details of the
// original don't come along
export async function coverPicture(picture: Picture, marks: Cover[], type: Picture['type'] = picture.type): Promise<Blob> {
  const { width, height } = picture;
  const fit = Math.min(1, Math.sqrt(16_000_000 / (width * height)), 8192 / Math.max(width, height));
  const made = makeCanvas(width, height) ?? makeCanvas(Math.max(1, Math.floor(width * fit)), Math.max(1, Math.floor(height * fit)));
  if (!made) throw new Error('Could not make a canvas');
  const { canvas, context } = made;
  context.drawImage(picture.image, 0, 0, canvas.width, canvas.height);
  context.fillStyle = context.strokeStyle = '#000';
  context.lineCap = context.lineJoin = 'round';
  for (const mark of marks) {
    if (mark.kind === 'box') {
      const { x, y, w, h } = boxPixels(mark, canvas.width, canvas.height);
      context.fillRect(x, y, w, h);
      continue;
    }
    const at = mark.points.map((p) => [p.x * canvas.width, p.y * canvas.height] as const);
    const thick = mark.size * canvas.width + 1;
    // a canvas skips lines with no length, so a single tap needs its own dot
    context.beginPath();
    context.arc(at[0][0], at[0][1], thick / 2, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = thick;
    context.beginPath();
    at.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y)));
    context.stroke();
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error('Could not save the picture');
  return blob;
}
