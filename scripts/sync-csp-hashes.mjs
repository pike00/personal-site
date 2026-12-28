#!/usr/bin/env node
/**
 * Single-source the Content-Security-Policy across the Cloudflare Pages build
 * output and its source header, plus the alternative self-hosted Caddy build:
 *   - dist/_headers    (the actual Cloudflare Pages deploy artifact)
 *   - public/_headers (source copied into the next build)
 *   - Caddyfile        (alternative self-hosted build)
 *
 * The policy combines one structured directive definition, validated Umami
 * origins found in Astro's built tracker tags, and hashes of every inline
 * script Astro emitted. The postbuild sync keeps the deployed Pages artifact,
 * source header, and Caddyfile aligned.
 *
 * Astro inline script hashes can change on version bumps. This postbuild step
 * reads the generated HTML so Vite-loaded .env values and CSP use the same
 * Umami script origin before Wrangler uploads dist/.
 *
 * Exits non-zero if no inline scripts are found (unexpected for an Astro build)
 * or if either target file is missing a CSP directive to rewrite.
 */

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveUmamiConfig } from "./umami-config.mjs";

const DIST_DIR = "dist";

// Out-of-document origins, single-sourced so analytics changes stay in sync
// across both target files. Reference these in CSP_DIRECTIVES below.
const SHARED_ORIGINS = {
  matomo: "https://matomo.khanpikehome.com", // Matomo analytics (script + API)
  turnstile: "https://challenges.cloudflare.com", // Turnstile (contact form): api.js + iframe + siteverify
  // Algolia DocSearch (⌘K palette): search-API + crawler-fed index endpoints.
  // connect-src only — the DocSearch JS is bundled from npm, not a CDN.
  algolia: "https://*.algolia.net https://*.algolianet.com https://*.algolia.io",
};
// Umami is discovered from the built HTML below, after Astro/Vite has resolved
// any supported .env values into the script tag.

// Build the full policy from the validated Umami origins found in the built HTML.
function getCspDirectives(umamiOrigins) {
  const trackerOrigins = [
    ...new Set([SHARED_ORIGINS.matomo, ...umamiOrigins]),
  ];
  return [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "__HASHES__", ...trackerOrigins, SHARED_ORIGINS.turnstile]],
    ["connect-src", ["'self'", ...trackerOrigins, SHARED_ORIGINS.turnstile, SHARED_ORIGINS.algolia]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:"]],
    ["font-src", ["'self'"]],
    ["frame-src", ["'self'", SHARED_ORIGINS.turnstile]],
    ["frame-ancestors", ["'self'"]],
  ];
}

// Update the Pages artifact as well as its source for the next build.
const TARGETS = [
  {
    path: "dist/_headers",
    pattern: /(Content-Security-Policy:)[^\n]*/,
    replace: (policy) => `$1 ${policy}`,
  },
  {
    path: "public/_headers",
    pattern: /(Content-Security-Policy:)[^\n]*/,
    replace: (policy) => `$1 ${policy}`,
  },
  {
    path: "Caddyfile",
    pattern: /(Content-Security-Policy )"[^"]*"/,
    replace: (policy) => `$1"${policy}"`,
  },
];

function buildPolicy(sortedHashes, umamiOrigins) {
  return getCspDirectives(umamiOrigins).map(([directive, sources]) => {
    const expanded = sources.flatMap((s) =>
      s === "__HASHES__" ? sortedHashes : [s]
    );
    return `${directive} ${expanded.join(" ")}`;
  }).join("; ");
}

function walkHtml(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkHtml(full));
    } else if (entry.endsWith(".html")) {
      out.push(full);
    }
  }
  return out;
}

function extractUmamiOrigins(html) {
  const origins = new Set();
  const scriptTags = /<script\b([^>]*)>/gi;

  for (const match of html.matchAll(scriptTags)) {
    const attributes = match[1];
    const websiteId = attributes.match(/\bdata-website-id\s*=\s*["']([^"']+)["']/i)?.[1];
    if (websiteId === undefined) continue;

    const src = attributes.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!src) {
      throw new Error("Umami script tag is missing its src attribute.");
    }

    let scriptUrl;
    try {
      scriptUrl = new URL(src);
    } catch {
      throw new Error("Umami script src must be an absolute HTTPS URL.");
    }

    const umami = resolveUmamiConfig(scriptUrl.origin, websiteId);
    if (scriptUrl.href !== umami.scriptUrl) {
      throw new Error("Umami script src must be the root-origin /script.js endpoint.");
    }
    origins.add(umami.origin);
  }

  return origins;
}

function extractInlineScripts(html) {
  const scripts = [];
  // Match <script ...>body</script>, only if no `src=` attribute.
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    const attrs = match[1];
    const body = match[2];
    if (/\bsrc\s*=/i.test(attrs)) continue; // external script, no hash needed
    // Non-JS data blocks (e.g. JSON-LD) are not executed and aren't governed by
    // script-src, so they must not be hashed — doing so bloats the policy with a
    // per-page hash for every <script type="application/ld+json"> block.
    if (/\btype\s*=\s*["']application\/(ld\+json|json)["']/i.test(attrs)) continue;
    if (body.trim() === "") continue;
    scripts.push(body);
  }
  return scripts;
}

function sha256Base64(s) {
  return createHash("sha256").update(s, "utf8").digest("base64");
}

const htmlFiles = walkHtml(DIST_DIR);
if (htmlFiles.length === 0) {
  console.error(`error: no .html files found under ${DIST_DIR}/ — did the build run?`);
  process.exit(1);
}

const hashes = new Set();
const umamiOrigins = new Set();
for (const file of htmlFiles) {
  const html = readFileSync(file, "utf8");
  for (const origin of extractUmamiOrigins(html)) umamiOrigins.add(origin);
  for (const body of extractInlineScripts(html)) {
    hashes.add(`'sha256-${sha256Base64(body)}'`);
  }
}

if (hashes.size === 0) {
  console.error(
    "error: no inline scripts found in dist/. Astro normally emits at least one — " +
      "if this is expected, remove the CSP enforcement; otherwise check the build."
  );
  process.exit(1);
}

const sortedHashes = [...hashes].sort();
const policy = buildPolicy(sortedHashes, [...umamiOrigins]);

let changed = false;
for (const target of TARGETS) {
  const content = readFileSync(target.path, "utf8");
  if (!target.pattern.test(content)) {
    console.error(
      `error: no Content-Security-Policy directive to rewrite in ${target.path}`
    );
    process.exit(1);
  }
  const updated = content.replace(target.pattern, target.replace(policy));
  if (updated === content) {
    console.log(`✓ CSP already in sync in ${target.path}`);
  } else {
    writeFileSync(target.path, updated);
    console.log(`✓ synced CSP into ${target.path}`);
    changed = true;
  }
}

console.log(`  ${sortedHashes.length} inline-script hash(es):`);
for (const h of sortedHashes) console.log(`    ${h}`);
if (changed) {
  console.log("  (both _headers and Caddyfile are generated from one source)");
}
