import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../public/", import.meta.url);

test("direct and relay mobile pages preload exactly the versioned ESM graph", async () => {
  const html = await readFile(new URL("mobile.html", root), "utf8");
  const preloads = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(preloads).size, preloads.length);
  const main = html.match(/type="module" src="([^"]+)"/)[1];
  const graph = new Set([main]);
  for (const spec of graph) {
    const [, name, version] = /^\.\/([\w.-]+\.js)\?v=(\w+)$/.exec(spec) ?? [];
    assert.ok(name && version, "Keep module paths relative and versioned for relay clients");
    const text = (await readFile(new URL(name, root), "utf8")).replaceAll("\r\n", "\n");
    if (/^[0-9a-f]{12}$/.test(version)) {
      assert.equal(createHash("sha256").update(text).digest("hex").slice(0, 12), version, "Update version for " + name);
    }
    for (const match of text.matchAll(/^import .+? from "([^"]+)"/gm)) graph.add(match[1]);
  }
  assert.deepEqual(new Set(preloads), graph);
  assert.equal(new Set([...graph].map(url => url.split("?")[0])).size, graph.size);
  assert.ok(html.indexOf('rel="modulepreload"') < html.indexOf("</head>"));
});
