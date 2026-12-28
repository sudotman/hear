// When a page can't be read: public archives and open-access repositories that
// hold a copy, offered as a choice. Loaded only when that happens.
import { normalizePublicArticleUrl } from "./article-policy.js";
import { fetchWithTimeout } from "./fetch-utils.js";

export async function fetchRecoveryAlternatives(sourceUrl, { doi = "", includeArchive = false, signal } = {}) {
  const endpoint = new URL("/recover", location.origin);
  endpoint.searchParams.set("url", sourceUrl);
  if (doi) endpoint.searchParams.set("doi", doi);
  if (includeArchive) endpoint.searchParams.set("archive", "1");
  const response = await fetchWithTimeout(endpoint, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) return [];
  const payload = await response.json();
  return Array.isArray(payload.alternatives) ? payload.alternatives.filter((alternative) => (
    alternative
    && normalizePublicArticleUrl(alternative.url)
    && typeof alternative.provider === "string"
    && typeof alternative.label === "string"
  )) : [];
}

export function showRecoveryOptions(alternatives, originalSourceUrl, { sheet, description, options, openArticle }) {
  description.textContent = alternatives.some((alternative) => alternative.kind === "archive")
    ? "The original page could not be prepared. Choose an archived snapshot or authorized open copy instead."
    : "The original page could not be prepared. Choose an authorized open copy instead.";
  options.replaceChildren();

  alternatives.forEach((alternative) => {
    const button = document.createElement("button");
    button.className = "recovery-option";
    button.type = "button";

    const provider = document.createElement("span");
    provider.className = "recovery-provider";
    provider.textContent = alternative.provider;
    const copy = document.createElement("span");
    copy.className = "recovery-option-copy";
    const label = document.createElement("strong");
    label.textContent = alternative.label;
    const detail = document.createElement("small");
    detail.textContent = alternative.detail || "Publicly available copy";
    const arrow = document.createElement("span");
    arrow.className = "recovery-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "↗";
    copy.append(label, detail);
    button.append(provider, copy, arrow);
    button.addEventListener("click", () => {
      sheet.close();
      openArticle(alternative.url, {
        originalSourceUrl,
        provenanceLabel: alternative.provider,
      });
    });
    options.append(button);
  });

  if (!sheet.open) sheet.showModal();
  requestAnimationFrame(() => options.querySelector("button")?.focus({ preventScroll: true }));
}
