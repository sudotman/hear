import { defineConfig } from "vite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { allowedCoverUrl } from "./cover-policy.js";
import { standardCatalogSource } from "./standard-catalog-policy.js";
import { onRequestGet as handleArticleRequest } from "./functions/article.js";
import { onRequestGet as handleRecoveryRequest } from "./functions/recover.js";
import { onRequestGet as handleLibraryRequest } from "./functions/library.js";

// Vite plugin to ensure WebKit compatibility: phonemizer's bundled
// espeak-ng data loader uses `for await (const x of readableStream)`
// which throws `TypeError: undefined is not a function` on WebKit
// where ReadableStream is not asyncIterable. Replace at bundle time
// with a getReader loop (also polyfilled at runtime in kitten-runtime).
function webkitReadableStreamPatch() {
  const patchLoader = (code, id) => {
    if (!code.includes("for await")) return null;
    const pattern = /for await\s*\(\s*const\s+([A-Za-z_$][\w$]*)\s+of\s+([A-Za-z_$][\w$]*)\s*\)\s*([A-Za-z_$][\w$]*)\.push\(\1\)/g;
    const patched = code.replace(
      pattern,
      (_match, chunk, stream, chunks) =>
        `{const _r=${stream}.getReader();try{for(;;){const{done:${chunk},value:_v}=await _r.read();if(${chunk})break;${chunks}.push(_v)}}finally{_r.releaseLock()}}`,
    );
    return patched === code ? null : patched;
  };

  return {
    name: "webkit-readable-stream-patch",
    transform(code, id) {
      const patched = patchLoader(code, id);
      return patched === null ? null : { code: patched, map: null };
    },
    renderChunk(code, chunk) {
      const patched = patchLoader(code, chunk.fileName);
      return patched === null ? null : { code: patched, map: null };
    },
  };
}

function localCoverProxy() {
  return {
    name: "hear-local-cover-proxy",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const requestUrl = new URL(request.url || "/", "http://localhost");
        if (requestUrl.pathname !== "/cover") {
          next();
          return;
        }
        const source = allowedCoverUrl(requestUrl.searchParams.get("url"));
        if (!source) {
          response.statusCode = 400;
          response.end("Cover URL not allowed");
          return;
        }
        try {
          const upstream = await fetch(source, {
            headers: { Accept: "image/avif,image/webp,image/svg+xml,image/*,*/*;q=0.8" },
          });
          const type = upstream.headers.get("content-type") || "";
          if (!upstream.ok || !allowedCoverUrl(upstream.url) || !type.toLowerCase().startsWith("image/")) {
            response.statusCode = 502;
            response.end("Cover unavailable");
            return;
          }
          const bytes = Buffer.from(await upstream.arrayBuffer());
          response.statusCode = 200;
          response.setHeader("Cache-Control", "public, max-age=86400");
          response.setHeader("Content-Type", type);
          response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          response.setHeader("X-Content-Type-Options", "nosniff");
          response.end(bytes);
        } catch {
          response.statusCode = 502;
          response.end("Cover unavailable");
        }
      });
    },
  };
}

function localCatalogProxy() {
  return {
    name: "hear-local-catalog-proxy",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const requestUrl = new URL(request.url || "/", "http://localhost");
        if (requestUrl.pathname !== "/catalog") {
          next();
          return;
        }
        const source = standardCatalogSource({
          topic: requestUrl.searchParams.get("topic"),
          page: requestUrl.searchParams.get("page"),
          limit: requestUrl.searchParams.get("limit"),
        });
        if (!source) {
          response.statusCode = 400;
          response.end("Catalog request not allowed");
          return;
        }
        try {
          const upstream = await fetch(source, { headers: { Accept: "application/xhtml+xml" } });
          const type = upstream.headers.get("content-type") || "";
          if (!upstream.ok || !type.toLocaleLowerCase().includes("html")) {
            response.statusCode = 502;
            response.end("Catalog unavailable");
            return;
          }
          response.statusCode = 200;
          response.setHeader("Cache-Control", "public, max-age=900");
          response.setHeader("Content-Type", type);
          response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          response.end(Buffer.from(await upstream.arrayBuffer()));
        } catch {
          response.statusCode = 502;
          response.end("Catalog unavailable");
        }
      });
    },
  };
}

const SHORTCUT_NAMES = { "send-to-hear": "Send to Hear", "copy-for-hear": "Copy for Hear" };

function localArticleProxy() {
  return {
    name: "hear-local-article-proxy",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const requestUrl = new URL(request.url || "/", "http://localhost");
        if (requestUrl.pathname !== "/article") {
          next();
          return;
        }
        const result = await handleArticleRequest({ request: new Request(requestUrl.href) });
        response.statusCode = result.status;
        result.headers.forEach((value, name) => response.setHeader(name, value));
        response.end(Buffer.from(await result.arrayBuffer()));
      });
    },
  };
}

function localRecoveryProxy() {
  return {
    name: "hear-local-recovery-proxy",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const requestUrl = new URL(request.url || "/", "http://localhost");
        if (requestUrl.pathname !== "/recover") {
          next();
          return;
        }
        const result = await handleRecoveryRequest({ request: new Request(requestUrl.href) });
        response.statusCode = result.status;
        result.headers.forEach((value, name) => response.setHeader(name, value));
        response.end(Buffer.from(await result.arrayBuffer()));
      });
    },
  };
}

function localLibraryProxy() {
  return {
    name: "hear-local-library-proxy",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const requestUrl = new URL(request.url || "/", "http://localhost");
        if (requestUrl.pathname !== "/library") {
          next();
          return;
        }
        const result = await handleLibraryRequest({ request: new Request(requestUrl.href) });
        response.statusCode = result.status;
        result.headers.forEach((value, name) => response.setHeader(name, value));
        response.end(Buffer.from(await result.arrayBuffer()));
      });
    },
  };
}

// Writes this build's file list into dist/sw.js so the service worker can
// precache the app shell for offline use. The neural runtime (ONNX Runtime
// WASM, espeak-ng, transformers.js) is left out of the precache: it is cached
// the first time a natural voice is chosen, so system-voice listeners never
// download it.
const NEURAL_RUNTIME_ASSET = /(?:tts-worker|kitten-runtime|kitten2-runtime|misaki|kokoro|phonemizer|model-fetch|ort-wasm|transformers|onnx)/i;

function hearServiceWorkerManifest() {
  let outDir = "dist";
  return {
    name: "hear-service-worker-manifest",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const walk = (directory) => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (
        entry.isDirectory() ? walk(join(directory, entry.name)) : [join(directory, entry.name)]
      ));
      const files = walk(outDir)
        .map((file) => relative(outDir, file).split(sep).join("/"))
        .filter((file) => !/^(?:webgpu-test|tts-lab)\//.test(file) && !/^assets\/(?:webgpu-?test|tts-?lab)/i.test(file))
        .filter((file) => !["sw.js", "_headers", "_routes.json"].includes(file) && !/\.(?:map|shortcut)$/.test(file))
        .sort();
      const hash = createHash("sha256");
      for (const file of files) hash.update(file).update(readFileSync(join(outDir, file)));
      const asUrl = (file) => (file === "index.html" ? "./" : `./${file}`);
      const build = {
        version: hash.digest("hex").slice(0, 12),
        core: files.filter((file) => !NEURAL_RUNTIME_ASSET.test(file)).map(asUrl),
        all: files.map(asUrl),
      };
      const workerPath = join(outDir, "sw.js");
      const source = readFileSync(workerPath, "utf8");
      const marker = "const HEAR_BUILD = null;";
      if (!source.includes(marker)) throw new Error("dist/sw.js is missing its HEAR_BUILD marker.");
      writeFileSync(workerPath, source.replace(marker, `const HEAR_BUILD = ${JSON.stringify(build)};`));
    },
  };
}

function shortcutDownloadHeaders() {
  // The dev and preview servers send .shortcut files with no Content-Type, so
  // iOS Safari saves them as "Send to Hear.shortcut.html", which Shortcuts
  // won't import. Match what public/_headers gives the deployed files.
  const setHeaders = (request, response, next) => {
    const name = SHORTCUT_NAMES[/\/([a-z-]+)\.shortcut(?:\?|$)/.exec(request.url || "")?.[1]];
    if (name) {
      // The static server writes its own (empty) Content-Type with writeHead,
      // so set ours last.
      const writeHead = response.writeHead;
      response.writeHead = function (status, ...rest) {
        const headers = rest.find((value) => value && typeof value === "object");
        if (headers) for (const name of Object.keys(headers)) {
          if (/^content-(?:type|disposition)$/i.test(name)) delete headers[name];
        }
        this.setHeader("Content-Type", "application/octet-stream");
        this.setHeader("Content-Disposition", `attachment; filename="${name}.shortcut"`);
        return writeHead.call(this, status, ...rest);
      };
    }
    next();
  };
  return {
    name: "hear-shortcut-download-headers",
    configureServer(server) {
      server.middlewares.use(setHeaders);
    },
    configurePreviewServer(server) {
      server.middlewares.use(setHeaders);
    },
  };
}

export default defineConfig({
  plugins: [
    webkitReadableStreamPatch(),
    localCoverProxy(),
    localCatalogProxy(),
    localArticleProxy(),
    localRecoveryProxy(),
    localLibraryProxy(),
    hearServiceWorkerManifest(),
    shortcutDownloadHeaders(),
  ],
  base: "./",
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  },
  worker: {
    format: "es",
    plugins: () => [webkitReadableStreamPatch()],
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        webgpuTest: resolve(import.meta.dirname, "webgpu-test/index.html"),
        ttsLab: resolve(import.meta.dirname, "tts-lab/index.html"),
      },
    },
  },
});
