/** Photos in inquiry messages. Limits mirror migration 0017. */
export const MESSAGE_IMAGE_BUCKET = "message-images";
export const MAX_MESSAGE_IMAGES = 5;
/** Before shrinking; what actually uploads is far smaller. */
export const MAX_PICKED_IMAGE_BYTES = 20 * 1024 * 1024;

const MAX_SIDE = 1600;

/** Always under the inquiry's id — the storage policies check that folder. */
export function messageImagePath(inquiryId: string, imageId: string): string {
  return `${inquiryId}/${imageId}.jpg`;
}

export function messageImageUrl(inquiryId: string, imageId: string): string {
  return `/api/message-images/${inquiryId}/${imageId}`;
}

/**
 * Browser only. Shrinks a photo and re-encodes it as JPEG, which also drops
 * the hidden location data phones put in photos. Throws if the browser can't
 * read the file.
 */
export async function toMessageJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas context");
    // JPEG has no transparency; without this a clear PNG turns black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Encoding failed"))),
        "image/jpeg",
        0.85,
      ),
    );
  } finally {
    bitmap.close();
  }
}
