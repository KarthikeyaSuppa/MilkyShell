/**
 * Resizes and encodes dropped or pasted image files as compact JPEG/PNG data URLs
 * so Sticky Notes persist cleanly inside SQLite without bloating memory.
 */
export async function readImageFileAsDataUrl(file: File, maxDim = 960): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed reading image file"));
    reader.readAsDataURL(file);
  });

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      try {
        resolve(canvas.toDataURL("image/webp", 0.84));
      } catch {
        resolve(canvas.toDataURL("image/png"));
      }
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

export async function extractImagesFromClipboardOrFiles(
  files: FileList | File[] | null | undefined
): Promise<string[]> {
  if (!files || files.length === 0) return [];
  const imgs: string[] = [];
  for (const f of Array.from(files)) {
    if (!f.type.startsWith("image/")) continue;
    try {
      const encoded = await readImageFileAsDataUrl(f);
      if (encoded) imgs.push(encoded);
    } catch {
      // skip invalid image
    }
  }
  return imgs;
}
