import { cloudflare } from "@cloudflare/vite-plugin";
import { hash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

function offlineShell(): Plugin {
  return {
    name: "offline-shell",
    apply: "build",
    enforce: "post",
    generateBundle: {
      // Vite rewrites dynamic import preloads during generateBundle, changing the shell hashes.
      order: "post",
      handler(_, bundle) {
        if (this.environment.name !== "client") return;
        const integrity = (data: string | Uint8Array) => "sha256-" + hash("sha256", data, "base64");
        const files: Record<string, string> = {};
        for (const [name, asset] of Object.entries(bundle)) {
          if (name === "index.html" || name.startsWith("assets/")) {
            files[name === "index.html" ? "/" : "/" + name] = integrity(
              asset.type === "chunk" ? asset.code : asset.source,
            );
          }
        }
        for (const name of readdirSync("web/public")) {
          if (!/\.(png|svg|webmanifest)$/.test(name)) continue;
          files["/" + name] = integrity(readFileSync("web/public/" + name));
        }
        const manifest = JSON.stringify(files);
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: `const files = ${manifest}
const cacheName = "lazy-read-shell-${hash("sha256", manifest)}"
` + readFileSync("web/service-worker.js", "utf8"),
        });
      },
    },
  };
}

export default defineConfig({
  publicDir: "web/public",
  plugins: [cloudflare(), offlineShell()],
});
