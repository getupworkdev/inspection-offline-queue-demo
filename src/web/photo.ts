const MAX_EDGE = 1600;

async function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode photo'))), 'image/jpeg', quality));
  return new Uint8Array(await blob.arrayBuffer());
}

function thumbOf(source: CanvasImageSource, w: number, h: number) {
  const c = document.createElement('canvas');
  const scale = 96 / Math.max(w, h);
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.6);
}

/** Compress a camera photo: longest edge 1600 px, JPEG quality 0.8. The fingerprint is taken from these bytes. */
export async function compress(file: File) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * scale);
  c.height = Math.round(bitmap.height * scale);
  c.getContext('2d')!.drawImage(bitmap, 0, 0, c.width, c.height);
  return { bytes: await toJpeg(c, 0.8), thumb: thumbOf(c, c.width, c.height) };
}

/** A generated stand-in photo, so the walk can be tried without a camera. */
export async function testPhoto(unit: string, n: number) {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  const g = c.getContext('2d')!;
  const hue = (n * 47) % 360;
  g.fillStyle = `hsl(${hue} 30% 78%)`;
  g.fillRect(0, 0, 800, 600);
  g.fillStyle = `hsl(${hue} 35% 62%)`;
  g.fillRect(0, 380, 800, 220);
  g.strokeStyle = `hsl(${hue} 30% 40%)`;
  g.lineWidth = 6;
  g.strokeRect(520, 120, 180, 200);
  g.fillStyle = '#1f2937';
  g.font = '600 44px system-ui, sans-serif';
  g.fillText(unit, 40, 80);
  g.font = '28px system-ui, sans-serif';
  g.fillText(`Photo ${n} · ${new Date().toLocaleTimeString()}`, 40, 126);
  return { bytes: await toJpeg(c, 0.8), thumb: thumbOf(c, 800, 600) };
}
