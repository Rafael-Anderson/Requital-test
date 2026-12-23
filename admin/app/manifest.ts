import type { MetadataRoute } from "next";

// Web app manifest for the admin (admin.requital.io). Icons are built from the
// brand sources by tools/brand/build-assets.js into public/brand.
export const ADMIN_MANIFEST: MetadataRoute.Manifest = {
  // One app for everyone, whoever is signed in. The id keeps it the same installed
  // app if the start page ever changes.
  id: "/",
  name: "Requital Admin",
  short_name: "Requital",
  description: "Shop manager for florists and gift shops",
  start_url: "/",
  display: "standalone",
  background_color: "#0a1618",
  theme_color: "#008080",
  icons: [
    { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/brand/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
    { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};

export default function manifest(): MetadataRoute.Manifest {
  return ADMIN_MANIFEST;
}
