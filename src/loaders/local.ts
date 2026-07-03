import fs from "node:fs";
import path from "node:path";
import { SourceFileItem, LoaderOptions } from "./types.js";

const VALID_EXTENSIONS = new Set([
  ".js",
  ".ts",
  ".jsx",
  ".tsx",
  ".mjs",
  ".cjs",
]);

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "deminified_sources",
]);

function scanDirectory(dirPath: string): string[] {
  const filePaths: string[] = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) {
        filePaths.push(...scanDirectory(fullPath));
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (VALID_EXTENSIONS.has(ext)) {
        filePaths.push(fullPath);
      }
    }
  }

  return filePaths;
}

export async function loadLocalSource(
  targetPath: string,
  options?: LoaderOptions,
): Promise<SourceFileItem[]> {
  const resolvedPath = path.resolve(process.cwd(), targetPath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Local target does not exist: ${targetPath}`);
  }

  const stat = fs.statSync(resolvedPath);

  if (options?.binOnly) {
    let pkgJsonPath = resolvedPath;
    if (stat.isDirectory()) {
      pkgJsonPath = path.join(resolvedPath, "package.json");
    }

    if (!fs.existsSync(pkgJsonPath)) {
      throw new Error(`package.json not found for executable scan at: ${pkgJsonPath}`);
    }

    const pkgContent = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
    const binField = pkgContent.bin;

    if (!binField) {
      throw new Error(`No "bin" field found in package.json at ${pkgJsonPath}`);
    }

    const baseDir = path.dirname(pkgJsonPath);
    const binRelativePaths: string[] = [];

    if (typeof binField === "string") {
      binRelativePaths.push(binField);
    } else if (typeof binField === "object" && binField !== null) {
      for (const entryPath of Object.values(binField)) {
        if (typeof entryPath === "string") {
          binRelativePaths.push(entryPath);
        }
      }
    }

    const results: SourceFileItem[] = [];
    for (const relPath of binRelativePaths) {
      const binAbsolutePath = path.resolve(baseDir, relPath);
      if (fs.existsSync(binAbsolutePath)) {
        const content = fs.readFileSync(binAbsolutePath, "utf8");
        results.push({ path: binAbsolutePath, content });
      } else {
        console.warn(`Executable binary file not found: ${binAbsolutePath}`);
      }
    }
    return results;
  }

  if (stat.isDirectory()) {
    const filePaths = scanDirectory(resolvedPath);
    return filePaths.map((filePath) => ({
      path: filePath,
      content: fs.readFileSync(filePath, "utf8"),
    }));
  }

  const content = fs.readFileSync(resolvedPath, "utf8");
  return [{ path: resolvedPath, content }];
}
