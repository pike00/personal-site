import { describe, expect, it } from "vitest";
import { resolveUmamiConfig } from "../scripts/umami-config.mjs";

// Infra-confirmed non-secret config is used only as a deterministic test input.
// The resolver never treats it as a runtime default or makes a network request.
const documentedUrl = "https://umami-collect.khanpikehome.com/";
const documentedWebsiteId = "09d5f270-c990-4eaf-806c-6348c4693a44";

describe("resolveUmamiConfig", () => {
  it("disables Umami when both optional inputs are absent", () => {
    expect(resolveUmamiConfig(undefined, undefined)).toBeNull();
  });

  it("resolves the supplied origin and website UUID without a network request", () => {
    expect(resolveUmamiConfig(documentedUrl, documentedWebsiteId)).toEqual({
      origin: "https://umami-collect.khanpikehome.com",
      scriptUrl: "https://umami-collect.khanpikehome.com/script.js",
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
      resolveUmamiConfig("https://umami-collect.khanpikehome.com/api/send", documentedWebsiteId),
    ).toThrow("PUBLIC_UMAMI_URL must be an HTTPS origin only");
  });
});
