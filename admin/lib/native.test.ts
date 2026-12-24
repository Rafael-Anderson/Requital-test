import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { androidLinks, appleLinks } from "./app-links";
import { inTheApp, notInTheApp } from "./native-test";
import { appVersion, isApp, linkPath, onPhone, rememberPlace, shareFile, stowSession, takePlace, withSession } from "./native";
import { saveFile } from "./save-file";

afterEach(() => {
  notInTheApp();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe("in a browser", () => {
  it("is not the app, even when a page says it has a phone behind it", () => {
    expect(isApp()).toBe(false);
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    expect(isApp()).toBe(false);
  });

  it("runs a renewal as it is and listens to nothing", async () => {
    await expect(withSession(async () => "answer")).resolves.toBe("answer");
    expect(() => onPhone("backButton", vi.fn())()).not.toThrow();
  });

  it("downloads a file as before", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("sales.csv");
    });
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    await saveFile(new Blob(["a"]), "sales.csv");
    expect(click).toHaveBeenCalledOnce();
  });
});

describe("in the phone app", () => {
  let phone: ReturnType<typeof inTheApp>;
  beforeEach(() => {
    phone = inTheApp();
  });

  it("knows itself and its version", () => {
    expect(isApp()).toBe(true);
    expect(appVersion()).toBe("1.0.0");
  });

  it("puts the token out only for the renewal, and never locks it away in the middle of one", async () => {
    await withSession(async () => {
      phone.calls.push("renewal");
      await stowSession(); // another answer arrives meanwhile
    });
    expect(phone.calls).toEqual(["RequitalShell.arm", "renewal", "RequitalShell.stow"]);
    await stowSession();
    expect(phone.calls.at(-1)).toBe("RequitalShell.stow");
    expect(phone.calls).toHaveLength(4);
  });

  it("locks the token away when the renewal fails too", async () => {
    await expect(withSession(() => Promise.reject(new Error("no answer")))).rejects.toThrow("no answer");
    expect(phone.calls).toEqual(["RequitalShell.arm", "RequitalShell.stow"]);
  });

  it("hands a file to the share sheet, and closing the sheet is not a failure", async () => {
    phone.answer("Filesystem.writeFile", { uri: "file:///cache/a.csv" });
    phone.fail("Share.share");
    await expect(shareFile(new Blob(["a"]), "../a.csv")).resolves.toBeUndefined();
    expect(phone.options("Filesystem.writeFile")).toMatchObject({ path: "..-a.csv", data: "YQ==", directory: "CACHE" });
    expect(phone.options("Share.share")).toMatchObject({ files: ["file:///cache/a.csv"] });
  });
});

describe("links", () => {
  const admin = "https://admin.requital.io";
  it.each([
    ["https://admin.requital.io/orders/12?tab=notes", "/orders/12?tab=notes"],
    ["requital://orders/12", "/orders/12"],
    ["requital:///deliveries/orders/7", "/deliveries/orders/7"],
    ["https://evil.example/orders/12", null],
    ["https://admin.requital.io.evil.example/", null],
    ["not a link", null],
  ])("%s", (link, path) => expect(linkPath(link, admin)).toBe(path));

  it("does the same as the copy in the app's own start screen", () => {
    const body = (file: string) =>
      /function linkPath\([^)]*\)[^{]*\{([\s\S]*?)\n\}/
        .exec(readFileSync(join(process.cwd(), file), "utf8"))![1]
        .replace(/let url: URL;/, "let url;")
        .replace(/\s+/g, " ");
    expect(body("lib/native.ts")).toBe(body("../mobile/www/start.js"));
  });

  it("remembers a page once, and only one of ours", () => {
    rememberPlace("/orders/12");
    expect(takePlace()).toBe("/orders/12");
    expect(takePlace()).toBeNull();
    rememberPlace("//evil.example");
    expect(takePlace()).toBeNull();
  });

  it("claims links only once the store accounts exist", () => {
    expect(androidLinks([])).toBeNull();
    expect(appleLinks("")).toBeNull();
    expect(androidLinks(["AB:CD"])![0].target.sha256_cert_fingerprints).toEqual(["AB:CD"]);
    const parts = appleLinks("TEAM123456")!.applinks.details[0].components;
    expect(parts.at(-1)).toEqual({ "/": "*" });
    expect(parts).toContainEqual({ "/": "/driver/*", exclude: true });
  });
});
