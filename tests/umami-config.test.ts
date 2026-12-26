import { describe, expect, it } from "vitest";
import { resolveUmamiConfig } from "../scripts/umami-config.mjs";

// This documented pair is used only as a deterministic, non-network test input.
// The resolver does not treat it as a default or verify it against a live site.
const documentedUrl = "https://umami.khanpikehome.com/";
const documentedWebsiteId = "e195e031-845c-4950-a08b-bd4a44038ab3";

describe("resolveUmamiConfig", () => {
  it("disables Umami when both optional inputs are absent", () => {
    expect(resolveUmamiConfig(undefined, undefined)).toBeNull();
  });

  it("resolves the supplied origin and website UUID without a network request", () => {
    expect(resolveUmamiConfig(documentedUrl, documentedWebsiteId)).toEqual({
      origin: "https://umami.khanpikehome.com",
      scriptUrl: "https://umami.khanpikehome.com/script.js",
      websiteId: documentedWebsiteId,
    });
  });

  it.each([
    [documentedUrl, undefined],
    [undefined, documentedWebsiteId],
  ])("rejects partial configuration (%s, %s)", (url, websiteId) => {
    expect(() => resolveUmamiConfig(url, websiteId)).toThrow(
      "Set both PUBLIC_UMAMI_URL and PUBLIC_UMAMI_WEBSITE_ID, or leave both unset.",
    );
  });

  it("rejects a collector URL that includes an API path", () => {
    expect(() =>
      resolveUmamiConfig("https://umami.khanpikehome.com/api/send", documentedWebsiteId),
    ).toThrow("PUBLIC_UMAMI_URL must be an HTTPS origin only");
  });
});
