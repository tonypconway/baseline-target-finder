import fs from "node:fs";
import path from "node:path";
import { SourceFileItem, LoaderOptions, SourceLoader } from "./types.js";
import { loadLocalSource } from "./local.js";
import { loadGithubSource } from "./github.js";
import { loadNpmSource } from "./npm.js";
import { fetchUrl } from "./http.js";

export * from "./types.js";
export { loadLocalSource } from "./local.js";
export { loadGithubSource } from "./github.js";
export { loadNpmSource } from "./npm.js";
export { fetchUrl } from "./http.js";

/**
 * Unified loader that routes target specification to the appropriate loader strategy:
 * - NPM packages (`npm:package`, `https://www.npmjs.com/package/...`, or package name when --bin is specified)
 * - GitHub repositories/files (`https://github.com/...`)
 * - Direct HTTP/HTTPS files
 * - Local files and directories
 */
export async function loadSource(
  target: string,
  options: LoaderOptions = {},
): Promise<SourceFileItem[]> {
  const cleanTarget = target.trim();

  // 1. Explicit NPM module specifier or npmjs URL
  if (
    cleanTarget.startsWith("npm:") ||
    cleanTarget.includes("npmjs.com/package/")
  ) {
    return loadNpmSource(cleanTarget, options);
  }

  // 2. GitHub repository or file URL
  if (cleanTarget.includes("github.com")) {
    return loadGithubSource(cleanTarget, options);
  }

  // 3. Direct HTTP/HTTPS file
  if (cleanTarget.startsWith("http://") || cleanTarget.startsWith("https://")) {
    const content = await fetchUrl(cleanTarget);
    return [{ path: cleanTarget, content }];
  }

  // 4. Local filesystem target (file or directory)
  const resolvedLocal = path.resolve(process.cwd(), cleanTarget);
  if (fs.existsSync(resolvedLocal)) {
    return loadLocalSource(cleanTarget, options);
  }

  // 5. If not a local file and binOnly is specified or looks like npm package name
  if (options.binOnly || !cleanTarget.includes("/")) {
    try {
      return await loadNpmSource(cleanTarget, options);
    } catch {
      // Fall through to local source error if npm resolution fails
    }
  }

  return loadLocalSource(cleanTarget, options);
}
