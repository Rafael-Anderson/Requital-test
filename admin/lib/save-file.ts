import { isApp, shareFile } from "./native";

// Hands a file to the person: a download in a browser, the share sheet in the phone app.
export function saveFile(blob: Blob, filename: string): Promise<void> {
  if (isApp()) return shareFile(blob, filename);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return Promise.resolve();
}
