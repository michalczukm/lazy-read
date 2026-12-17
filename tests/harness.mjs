import { readdir, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import cloudflare from "../cloudflare.config.ts";

const { entrypoint, env, assets, ...worker } = cloudflare({ mode: "test" }).worker;
const password = "browser-fixture";
const { outputFiles } = await build({
  entryPoints: [entrypoint],
  format: "esm",
  loader: { ".css": "text" },
  bundle: true,
  write: false,
  external: ["node:*", "cloudflare:*"],
});

async function start(outbound = () => new Response(null, { status: 503 }), browser = false, afterMigration = {}) {
  function options(offset = 0, { failMediaDeletes = false, failOAuthKV = false } = {}) {
    const clock = offset ? `{ const now = Date.now; Date.now = () => now() + ${offset} }\n` : "";
    const contents = clock + outputFiles[0].text;
    return {
      host: "127.0.0.1",
      cf: false,
      logRequests: false,
      workers: [
        {
          config: {
            ...worker,
            env: {
              ...env,
              DB: { type: "d1", id: env.DB.name },
              OAUTH_KV: { type: "kv", id: "lazy-read-oauth" },
              OWNER_PASSWORD: { type: "text", value: password },
            },
            manifest: {
              mainModule: failMediaDeletes || failOAuthKV ? "outage.mjs" : "index.mjs",
              modules: {
                "index.mjs": { type: "esm", contents },
                "outage.mjs": {
                  type: "esm",
                  contents: `import app from "./index.mjs";
                    export default { fetch(request, env, ctx) {
                      if (${failMediaDeletes}) env.MEDIA.delete = async () => { throw new Error("R2 unavailable") };
                      if (${failOAuthKV}) {
                        const unavailable = async () => { throw new Error("KV unavailable") };
                        env.OAUTH_KV.list = env.OAUTH_KV.delete = unavailable;
                      }
                      return app.fetch(request, env, ctx);
                    } };`,
                },
              },
            },
            assets: browser
              ? {
                  ...assets,
                  directory: ".cloudflare/output/v1/workers/default/assets",
                  hasUserWorker: true,
                }
              : undefined,
          },
          dev: { outboundService: { type: "fetcher", handler: outbound } },
        },
      ],
    };
  }

  const mf = new Miniflare(options());
  try {
    const db = await mf.getD1Database("DB");
    for (const file of (await readdir("migrations")).sort()) {
      if (!file.endsWith(".sql")) continue;
      const sql = await readFile(`migrations/${file}`, "utf8");
      const statements = sql.split(";").filter((part) => part.trim());
      await db.batch(statements.map((statement) => db.prepare(statement)));
      if (afterMigration[file]) await db.prepare(afterMigration[file]).run();
    }
    return {
      url: (await mf.ready).origin,
      password,
      request: (path, init) => mf.dispatchFetch(new URL(path, "https://reader.test"), init),
      advance: (ms, failures) => mf.setOptions(options(ms, failures)),
      media: async () => (await (await mf.getR2Bucket("MEDIA")).list()).objects.map(({ key }) => key),
      failSaves: () =>
        db
          .prepare(
            "CREATE TRIGGER blocked BEFORE INSERT ON articles BEGIN SELECT RAISE(FAIL, 'test'); END",
          )
          .run(),
      close: () => mf.dispose(),
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

export async function setup(t, outbound, afterMigration) {
  const app = await start(outbound, false, afterMigration);
  t.after(app.close);
  return app;
}

export function serve(outbound) {
  return start(outbound, true);
}

if (import.meta.main) {
  const app = await serve();
  console.log(app.url);
}
