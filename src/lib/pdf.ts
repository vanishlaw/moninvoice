import { PDFDocument } from 'pdf-lib';
import type { CameraPage } from './db';

const LONG_EDGE = 2000;
const JPEG_QUALITY = 0.85;
const A4 = { short: 595.28, long: 841.89 };

/** Shrinks a photo to a JPEG of at most 2000 px, upright as it was taken. */
export async function toPage(photo: Blob | ImageBitmap): Promise<CameraPage> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    );
    if (!jpeg) throw new Error('Could not encode the photo');
    return { jpeg, width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

/** One A4 page per photo, turned to match the photo and centred. */
export async function toPdf(pages: CameraPage[]): Promise<Blob> {
  const pdf = await PDFDocument.create();
  for (const { jpeg } of pages) {
    const image = await pdf.embedJpg(await jpeg.arrayBuffer());
    const landscape = image.width > image.height;
    const width = landscape ? A4.long : A4.short;
    const height = landscape ? A4.short : A4.long;
    const size = image.scaleToFit(width, height);
    pdf.addPage([width, height]).drawImage(image, {
      x: (width - size.width) / 2,
      y: (height - size.height) / 2,
      width: size.width,
      height: size.height,
    });
  }
  const bytes = await pdf.save();
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}
