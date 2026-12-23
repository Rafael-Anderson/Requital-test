const LONGEST = 1600;

// A phone photo is several megabytes; on a weak signal that is the difference
// between a few seconds and giving up. Anything that goes wrong here sends the
// photo as it was taken.
export async function smallerPhoto(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function" || file.size < 600_000) return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? new File([blob], "delivery.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}
