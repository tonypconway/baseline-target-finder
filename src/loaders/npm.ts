import { fetchUrl } from "./http.js";
import { SourceFileItem, LoaderOptions } from "./types.js";

/**
 * Extracts normalized npm package specifier from various input formats.
 * e.g. "npm:prettier", "npm:@babel/cli@latest", "https://www.npmjs.com/package/prettier" -> "prettier" or "@babel/cli@latest"
 */
export function parseNpmSpecifier(target: string): string {
  let clean = target.trim();
  if (clean.startsWith("npm:")) {
    clean = clean.slice(4);
  } else if (clean.includes("npmjs.com/package/")) {
    const parts = clean.split("npmjs.com/package/");
    clean = parts[1].replace(/\/+$/, "");
  }
  return clean;
}

export async function loadNpmSource(
  target: string,
  _options?: LoaderOptions,
): Promise<SourceFileItem[]> {
  const packageSpec = parseNpmSpecifier(target);
  if (!packageSpec) {
    throw new Error(`Invalid NPM module specification: ${target}`);
  }

  console.warn(`Fetching npm module metadata for '${packageSpec}' from unpkg...`);
  const pkgJsonUrl = `https://unpkg.com/${packageSpec}/package.json`;
  
  let pkgJsonContent: string;
  try {
    pkgJsonContent = await fetchUrl(pkgJsonUrl);
  } catch (err: any) {
    throw new Error(`Failed to fetch package.json for npm module '${packageSpec}': ${err.message}`);
  }

  let pkgJson: Record<string, any>;
  try {
    pkgJson = JSON.parse(pkgJsonContent);
  } catch (err: any) {
    throw new Error(`Failed to parse package.json for '${packageSpec}': ${err.message}`);
  }

  const packageName = pkgJson.name || packageSpec;
  const packageVersion = pkgJson.version || "latest";
  const binField = pkgJson.bin;

  const binRelativePaths: { name: string; relPath: string }[] = [];

  if (typeof binField === "string") {
    binRelativePaths.push({ name: packageName, relPath: binField });
  } else if (typeof binField === "object" && binField !== null) {
    for (const [binName, binPath] of Object.entries(binField)) {
      if (typeof binPath === "string") {
        binRelativePaths.push({ name: binName, relPath: binPath });
      }
    }
  }

  if (binRelativePaths.length === 0) {
    console.warn(`[NPM Loader] Package '${packageName}' has no "bin" executable field defined in package.json.`);
    if (pkgJson.main && typeof pkgJson.main === "string") {
      console.warn(`[NPM Loader] Falling back to "main" entry point: ${pkgJson.main}`);
      binRelativePaths.push({ name: packageName, relPath: pkgJson.main });
    } else {
      throw new Error(`Package '${packageName}' does not specify an executable "bin" section or "main" entry point.`);
    }
  }

  console.warn(`[NPM Loader] Found ${binRelativePaths.length} executable binary entry point(s) for ${packageName}@${packageVersion}.`);

  const results: SourceFileItem[] = [];

  for (const { name: binName, relPath } of binRelativePaths) {
    const cleanRelPath = relPath.replace(/^\.\//, "");
    const binFileUrl = `https://unpkg.com/${packageName}@${packageVersion}/${cleanRelPath}`;
    console.warn(`Fetching binary file for '${binName}': ${binFileUrl}`);

    try {
      const content = await fetchUrl(binFileUrl);
      results.push({
        path: `npm://${packageName}@${packageVersion}/${cleanRelPath}`,
        content,
      });
    } catch (err: any) {
      console.warn(`Failed to fetch binary file ${binFileUrl}: ${err.message}`);
    }
  }

  if (results.length === 0) {
    throw new Error(`Failed to load any binary files for npm module '${packageSpec}'.`);
  }

  return results;
}
