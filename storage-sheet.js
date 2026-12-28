// Storage & privacy: what Hear keeps in this browser, and the buttons that
// clear it. Loaded when the sheet is opened.
import { formatBytes } from "./format.js";
import { clearAllModelCaches, deleteCacheEntry, getModelCacheEntries } from "./model-cache.js";
import { clearTtsCache, deleteTtsDatabase, getTtsCacheStats } from "./tts-cache.js";

const STORAGE_PREFIX = "hearwiki:";

export function createStorageSheet(app) {
  const { elements } = app;

  async function refreshStorageLabel() {
    if (!elements.storageUsageLabel) return;
    try {
      const estimatePromise = navigator.storage?.estimate
        ? navigator.storage.estimate().catch(() => null)
        : Promise.resolve(null);
      const [stats, estimate] = await Promise.all([
        getTtsCacheStats().catch(() => null),
        estimatePromise,
      ]);
      const audio = stats
        ? `${formatBytes(stats.bytes)} across ${stats.count.toLocaleString()} passage${stats.count === 1 ? "" : "s"}`
        : "Size unavailable";
      const browser = estimate?.usage !== undefined && estimate?.quota !== undefined
        ? ` Hear is using ${formatBytes(estimate.usage)} of ${formatBytes(estimate.quota)} available to this site.`
        : "";
      elements.storageUsageLabel.textContent = `${audio}. Passages you have heard replay instantly; the oldest are removed after 256 MB.${browser}`;
      if (elements.storageNote) elements.storageNote.textContent = "Articles, books, and generated audio stay in this browser. No text or audio is ever sent to a speech service.";
    } catch {}
    await refreshModelCacheUI().catch(() => {});
  }

  async function refreshModelCacheUI() {
    const list = elements.modelCacheList;
    const totalEl = elements.modelCacheTotal;
    const clearBtn = elements.clearModelCache;
    if (!list) return;
    if (typeof caches === "undefined") {
      list.replaceChildren(Object.assign(document.createElement("p"), { className: "cache-empty", textContent: "This browser does not expose saved model files." }));
      if (totalEl) totalEl.textContent = "—";
      if (clearBtn) clearBtn.disabled = true;
      return;
    }
    list.replaceChildren(Object.assign(document.createElement("p"), { className: "cache-empty", textContent: "Checking…" }));
    try {
      const { available, entries, totalFormatted } = await getModelCacheEntries();
      if (!available) {
        list.replaceChildren(Object.assign(document.createElement("p"), { className: "cache-empty", textContent: "This browser does not expose saved model files." }));
        if (totalEl) totalEl.textContent = "—";
        return;
      }
      if (totalEl) totalEl.textContent = entries.length ? `${totalFormatted} · ${entries.length} file${entries.length === 1 ? "" : "s"}` : "None saved";
      if (clearBtn) clearBtn.disabled = entries.length === 0;
      if (!entries.length) {
        list.replaceChildren(Object.assign(document.createElement("p"), { className: "cache-empty", textContent: "No voice models saved yet. Choose Kitten or Kokoro and press play to download one." }));
        return;
      }
      list.replaceChildren();
      const frag = document.createDocumentFragment();
      for (const entry of entries) {
        const row = document.createElement("div");
        row.className = "cache-row";
        const meta = document.createElement("div");
        meta.className = "cache-meta";
        const name = document.createElement("strong");
        name.textContent = entry.label;
        const url = document.createElement("small");
        url.textContent = `${entry.formattedSize} · ${entry.shortUrl}`;
        url.title = entry.url;
        meta.append(name, url);
        const del = document.createElement("button");
        del.type = "button";
        del.className = "text-link text-link-danger";
        del.textContent = "Remove";
        del.setAttribute("aria-label", `Delete ${entry.label}`);
        del.addEventListener("click", async () => {
          del.disabled = true;
          const prev = del.textContent;
          del.textContent = "…";
          try {
            await deleteCacheEntry(entry.cacheName, entry.url);
            clearModelConsentRecords();
            // Reset worker so next play re-fetches cleanly
            await app.resetNeuralWorker(new Error("Model cache entry deleted")).catch(() => {});
            app.showToast(`${entry.label} removed`);
            await refreshModelCacheUI();
            await app.refreshSavedModels();
          } catch (err) {
            app.showToast(err.message || "Could not delete");
            del.disabled = false;
            del.textContent = prev;
          }
        });
        row.append(meta, del);
        frag.append(row);
      }
      list.append(frag);
    } catch (err) {
      list.replaceChildren(Object.assign(document.createElement("p"), { className: "cache-empty", textContent: err.message || "Could not read saved models." }));
    }
  }

  function clearModelConsentRecords() {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(`${STORAGE_PREFIX}model-consent:`)) localStorage.removeItem(key);
    }
  }

  async function handleClearModelCache() {
    const btn = elements.clearModelCache;
    if (btn) btn.disabled = true;
    if (!confirm("Remove all saved voice models? The next natural-voice play will download the model again.")) {
      if (btn) btn.disabled = false;
      return;
    }
    try {
      await clearAllModelCaches();
      clearModelConsentRecords();
      await app.resetNeuralWorker(new Error("Model caches cleared")).catch(() => {});
      app.showToast("Saved voice models removed");
      await refreshModelCacheUI();
      await app.refreshSavedModels();
    } catch (err) {
      app.showToast(err.message || "Could not clear saved models");
    } finally {
      if (btn) {
        // re-enable via refresh
        refreshModelCacheUI().catch(() => { btn.disabled = false; });
      }
    }
  }

  async function handleClearAudioCache() {
    const btn = elements.clearAudioCache;
    if (btn) btn.disabled = true;
    try {
      await clearTtsCache();
      app.neuralPlayer.dropGeneratedAudio();
      await refreshStorageLabel();
      app.showToast("Generated audio cleared");
    } catch (error) {
      app.showToast(error.message || "Could not clear generated audio");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function handleClearAllData() {
    if (!confirm("Clear all Hear data? This removes your library, progress, voice choices, models, and generated audio, then reloads.")) return;
    const btn = elements.clearAllData;
    if (btn) btn.disabled = true;
    try {
      await clearTtsCache().catch(() => {});
      await deleteTtsDatabase().catch(() => {});
      // Clear model caches as well
      await clearAllModelCaches().catch(() => {});
      // Saved works, and links or files still waiting in the share inbox
      try {
        indexedDB.deleteDatabase("hear-work-cache");
        indexedDB.deleteDatabase("hear-inbox");
      } catch {}
      app.neuralPlayer.stop();
      await app.resetNeuralWorker(new Error("Storage cleared")).catch(() => {});
      // Leaving the page would otherwise write the open work's progress back.
      app.forgetOpenWork();
      // Wipe hearwiki:* localStorage keys
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith(STORAGE_PREFIX)) localStorage.removeItem(key);
      }
      // Also remove webgpu probe keys
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key && key.includes("webgpu-probe")) localStorage.removeItem(key);
      }
      app.showToast("All Hear data cleared — reloading");
      setTimeout(() => location.reload(), 600);
    } catch (error) {
      app.showToast(error.message || "Could not clear all data");
      if (btn) btn.disabled = false;
    }
  }

  elements.clearAudioCache.addEventListener("click", handleClearAudioCache);
  elements.clearAllData.addEventListener("click", handleClearAllData);
  elements.refreshModelCache.addEventListener("click", refreshModelCacheUI);
  elements.clearModelCache.addEventListener("click", handleClearModelCache);

  return { refresh: refreshStorageLabel };
}
