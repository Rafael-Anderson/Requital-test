// Reading a barcode through the phone's camera (the phone app only). The reader is loaded
// the first time somebody opens the camera, never with a page.
import type { ReadResult } from "zxing-wasm/reader";

type Read = (image: ImageData) => Promise<string | null>;
let reader: Promise<Read> | null = null;

export const barcodeReader = () =>
  (reader ??= (async () => {
    const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
    // Our own copy: the package would otherwise fetch it from somebody else's server.
    const wasm = new URL("zxing-wasm/reader/zxing_reader.wasm", import.meta.url).href;
    await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm : prefix + path) }, fireImmediately: true });
    const options = { formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF", "QRCode"], maxNumberOfSymbols: 1, tryHarder: true } as Parameters<typeof readBarcodes>[1];
    return async (image: ImageData) => {
      const found: ReadResult | undefined = (await readBarcodes(image, options)).find((r) => r.isValid);
      return found?.text.trim() || null;
    };
  })().catch((err) => {
    reader = null;
    throw err;
  }));

/** The same product, whether its code was saved with or without a leading zero. */
export const sameCode = (a: string, b: string) => a === b || (/^\d+$/.test(a + b) && a.replace(/^0+/, "") === b.replace(/^0+/, ""));
