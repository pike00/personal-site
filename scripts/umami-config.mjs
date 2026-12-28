const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Resolve optional public build-time Umami settings.
 * Format validation cannot verify that the UUID exists in the live Umami site.
 *
 * @param {string | undefined} url
 * @param {string | undefined} websiteId
 * @returns {{ origin: string, scriptUrl: string, websiteId: string } | null}
 */
export function resolveUmamiConfig(url, websiteId) {
  const configuredUrl = typeof url === "string" ? url.trim() : "";
  const configuredWebsiteId = typeof websiteId === "string" ? websiteId.trim() : "";

  if (!configuredUrl && !configuredWebsiteId) return null;

  if (!configuredUrl || !configuredWebsiteId) {
    throw new Error(
      "Set both PUBLIC_UMAMI_URL and PUBLIC_UMAMI_WEBSITE_ID, or leave both unset.",
    );
  }

  let collectorUrl;
  try {
    collectorUrl = new URL(configuredUrl);
  } catch {
    throw new Error("PUBLIC_UMAMI_URL must be a valid HTTPS collector origin.");
  }

  if (
    collectorUrl.protocol !== "https:" ||
    !collectorUrl.hostname ||
    collectorUrl.username ||
    collectorUrl.password ||
    collectorUrl.pathname !== "/" ||
    collectorUrl.search ||
    collectorUrl.hash
  ) {
    throw new Error(
      "PUBLIC_UMAMI_URL must be an HTTPS origin only, without credentials, a path, query, or fragment.",
    );
  }

  if (!UUID_PATTERN.test(configuredWebsiteId)) {
    throw new Error("PUBLIC_UMAMI_WEBSITE_ID must be a UUID from the configured Umami site.");
  }

  return {
    origin: collectorUrl.origin,
    scriptUrl: `${collectorUrl.origin}/script.js`,
    websiteId: configuredWebsiteId,
  };
}
