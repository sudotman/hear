import { parseEpubFiles } from "./library.js";

const EPUB_WORKER_TIMEOUT_MS = 90_000;

// One worker unpacks every book of the session. Safari can refuse to start
// the same worker script a second time under cross-origin isolation (its
// cached copy may have lost the header that allows it), and saving several
// books at once needs only one anyway.
let worker = null;
let nextId = 0;
const jobs = new Map();

function stopWorker(error) {
  worker?.terminate();
  worker = null;
  const waiting = [...jobs.values()];
  jobs.clear();
  waiting.forEach((job) => job.fail(error));
}

function epubWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./epub-worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => jobs.get(data.id)?.receive(data));
  worker.addEventListener("error", (event) => stopWorker(new Error(event.message || "The EPUB reader stopped unexpectedly.")));
  return worker;
}

export function parseEpubInWorker(arrayBuffer, options = {}, { signal, onStatus = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    const finish = (callback, value) => {
      if (!jobs.delete(id)) return;
      clearTimeout(timer);
      signal?.removeEventListener("abort", handleAbort);
      callback(value);
    };
    const handleAbort = () => {
      const error = signal.reason instanceof Error ? signal.reason : new Error("EPUB import cancelled.");
      if (error.name === "Error") error.name = "AbortError";
      finish(reject, error);
    };
    const timer = setTimeout(() => {
      const error = new Error("That EPUB took too long to unpack.");
      error.name = "TimeoutError";
      finish(reject, error);
      // It is still busy with this book, so whatever is behind it is stuck too.
      stopWorker(error);
    }, EPUB_WORKER_TIMEOUT_MS);

    jobs.set(id, {
      fail: (error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", handleAbort);
        reject(error);
      },
      receive: (data) => {
        if (data.type === "status") onStatus(data.message);
        else if (data.type === "error") finish(reject, new Error(data.message));
        else if (data.type === "files") {
          onStatus("Reading chapters and navigation");
          try {
            finish(resolve, parseEpubFiles(data.files, options));
          } catch (error) {
            finish(reject, error);
          }
        }
      },
    });
    if (signal?.aborted) {
      handleAbort();
      return;
    }
    signal?.addEventListener("abort", handleAbort, { once: true });
    epubWorker().postMessage({ id, buffer: arrayBuffer }, [arrayBuffer]);
  });
}
