import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RequitalLogo from "@/components/brand/RequitalLogo";
import AuthCard from "@/components/auth/AuthCard";
import { ADMIN_MANIFEST } from "./manifest";
import { metadata } from "./layout";

vi.mock("next/font/local", () => ({ default: () => ({ variable: "font", className: "font" }) }));

// Requital brand (2026-12): tokens, logo, icons. Storefront theme tokens are
// deliberately out of scope here (storefront/lib/theme-tokens-unchanged.test.ts).

const CSS = readFileSync(join(__dirname, "globals.css"), "utf8");

function token(name: string): string {
  const m = CSS.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`token --${name} not found`);
  return m[1].toLowerCase();
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

describe("brand colour tokens", () => {
  it("uses the Requital teal and ink", () => {
    expect(token("color-accent")).toBe("#008080");
    expect(token("color-accent-hover")).toBe("#006b6b");
    expect(token("color-brand-ink")).toBe("#0a1618");
    expect(token("color-text-primary")).toBe("#0a1618");
    expect(token("color-platform-accent")).toBe("#00d2b4");
    expect(token("color-platform-bg")).toBe("#0a1618");
  });

  it("meets WCAG AA for text on and next to the primary colour", () => {
    expect(contrast("#ffffff", token("color-accent"))).toBeGreaterThanOrEqual(4.5); // button label
    expect(contrast("#ffffff", token("color-accent-hover"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("color-accent-text"), "#ffffff")).toBeGreaterThanOrEqual(4.5); // links
    expect(contrast(token("color-accent-text"), token("color-accent-tint"))).toBeGreaterThanOrEqual(4.5); // chips
    expect(contrast(token("color-accent"), token("color-page"))).toBeGreaterThanOrEqual(3); // icons, focus ring
    expect(contrast(token("color-platform-accent"), token("color-platform-surface"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token("color-platform-bg"), token("color-platform-accent"))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the semantic colours", () => {
    expect(token("color-success")).toBe("#1c9a6c");
    expect(token("color-warning-text")).toBe("#8a5a00");
    expect(token("color-danger-text")).toBe("#b3261e");
  });
});

describe("RequitalLogo", () => {
  it("has an accessible name and uses the logo colour variables", () => {
    const { container } = render(<RequitalLogo variant="wordmark-r" />);
    expect(screen.getByRole("img", { name: "Requital" })).toBeInTheDocument();
    const fills = [...container.querySelectorAll("path,circle,ellipse")].map((n) => n.getAttribute("fill"));
    expect(new Set(fills)).toEqual(new Set(["var(--brand-logo-ink)", "var(--brand-logo-accent)"]));
  });

  it("is decorative with an empty title", () => {
    const { container } = render(<RequitalLogo variant="icon" title="" />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("is on every sign-in screen", () => {
    render(
      <AuthCard heading="Welcome back">
        <p>form</p>
      </AuthCard>,
    );
    const logos = screen.getAllByRole("img", { name: "Requital" });
    expect(logos).toHaveLength(1);
    expect(logos[0].getAttribute("data-requital-logo")).toBe("wordmark-r");
  });

  it("draws REQUITAL with the R mark as its first letter, the R only once", () => {
    const { container } = render(<RequitalLogo />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("data-requital-logo")).toBe("wordmark-r");
    const ds = [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d") ?? "");
    expect(ds.some((d) => d.startsWith("M656.56,345.38"))).toBe(true); // the mark's R
    expect(ds.some((d) => d.startsWith("M270.35,708.92"))).toBe(false); // the wordmark's own R
    expect(svg.querySelectorAll("circle")).toHaveLength(2); // the mark's two dots
    expect(ds).toHaveLength(1 + 7); // R mark + E Q U I T A L
  });

  it("no screen shows the R icon next to the word (no stacked or horizontal lockup)", () => {
    const files = execSync("git ls-files 'app/**/*.tsx' 'components/**/*.tsx'", { cwd: join(__dirname, ".."), encoding: "utf8" })
      .split("\n")
      .filter((f) => f && !f.endsWith(".test.tsx"));
    const offenders = files.filter((f) => /<RequitalLogo[^>]*variant="(horizontal|stacked|wordmark)"/.test(readFileSync(join(__dirname, "..", f), "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("admin icons and metadata", () => {
  it("ships the icon files Next serves", () => {
    for (const f of ["favicon.ico", "icon.svg", "apple-icon.png", "opengraph-image.png", "opengraph-image.alt.txt"]) {
      expect(existsSync(join(__dirname, f)), f).toBe(true);
    }
    for (const icon of ADMIN_MANIFEST.icons ?? []) {
      expect(existsSync(join(__dirname, "..", "public", icon.src)), icon.src).toBe(true);
    }
    for (const f of ["email-wordmark-r-dark@2x.png", "email-wordmark-r-light@2x.png", "wordmark-r-light.svg", "wordmark-r-dark.svg"]) {
      expect(existsSync(join(__dirname, "..", "public", "brand", f)), f).toBe(true);
    }
    // Kept so emails already delivered keep their image.
    expect(existsSync(join(__dirname, "..", "public", "brand", "email-logo-dark@2x.png"))).toBe(true);
  });

  it("names Requital in the manifest and link previews", () => {
    expect(ADMIN_MANIFEST.name).toBe("Requital Admin");
    expect(ADMIN_MANIFEST.theme_color).toBe("#008080");
    expect(metadata.metadataBase?.toString()).toBe("https://admin.requital.io/");
    expect(metadata.openGraph).toMatchObject({ siteName: "Requital" });
  });
});
