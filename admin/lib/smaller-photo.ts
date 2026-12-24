// A phone photo is several megabytes; on a weak signal that is the difference
// between a few seconds and giving up. Anything that goes wrong here sends the
// photo as it was taken.
export async function smallerPhoto(file: File): Promise<File> {
  return smaller(file, 1600, "image/jpeg", "delivery.jpg");
}

// Larger, because a customer zooms into it. A see-through picture stays one.
export async function smallerProductPhoto(file: File): Promise<File> {
  if (/gif|svg/.test(file.type)) return file;
  return smaller(file, 2000, /png|webp/.test(file.type) ? file.type : "image/jpeg", file.name);
}

async function smaller(file: File, longest: number, type: string, name: string): Promise<File> {
  if (typeof createImageBitmap !== "function" || file.size < 600_000) return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, longest / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.82));
    return blob && blob.size < file.size ? new File([blob], name, { type: blob.type }) : file;
  } catch {
    return file;
  }
}
