import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { root } from "./worktree.mjs";

// No filesystem path comes from a request. Only measurement driver modules and
// content-addressed product bytes are reachable from the loopback origin.
export async function startServer() {
  const routes = new Map();
  for (const path of [
    "runtime/driver",
    "measure/wall",
    "measure/stats",
    "spec/v2/fixtures",
    "spec/v3/fixtures",
    "spec/v3/design",
    ...["shared", "uplot", "chartjs", "echarts", "axylo", "axylo-compat", "null", "svg-floor"].map(
      (s) => "adapters/" + s,
    ),
  ]) {
    routes.set("/" + path + ".mjs", [
      "text/javascript",
      await readFile(join(root, "bench/ref", path + ".mjs")),
    ]);
  }
  routes.set("/blank", ["text/html", "<!doctype html><title>Cold import</title>"]);
  routes.set("/", [
    "text/html",
    `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#36475d;font:12px system-ui}
main{display:grid;align-content:start;justify-content:start}section{position:relative;min-width:0;min-height:0;overflow:hidden;background:white}
</style><main></main><script type=module>import * as driver from '/runtime/driver.mjs';window.ref=driver</script>`,
  ]);
  const server = createServer((req, res) => {
    const item = routes.get(req.url);
    res.writeHead(item ? 200 : 404, {
      "Content-Type": item?.[0] ?? "text/plain",
      "Cache-Control": "no-store",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(item?.[1] ?? "Not found");
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  return {
    url: "http://127.0.0.1:" + server.address().port,
    register(b) {
      const js = "/" + b.jsHash + ".mjs",
        css = "/" + b.cssHash + ".css";
      routes.set(js, ["text/javascript", b.js]);
      routes.set(css, ["text/css", b.css]);
      return { js, css };
    },
    close: () =>
      new Promise((ok, fail) => {
        server.close((e) => (e ? fail(e) : ok()));
        server.closeAllConnections();
      }),
  };
}
