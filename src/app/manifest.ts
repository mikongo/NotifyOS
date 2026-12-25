import type { MetadataRoute } from "next";

/** Lets phones and computers install Notify OS with its own icon and window. Nothing is stored for offline use. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", name: "Notify OS", short_name: "Notify OS", description: "Notify Labs internal business operating system",
    start_url: "/", scope: "/", display: "standalone", background_color: "#132d30", theme_color: "#132d30",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
