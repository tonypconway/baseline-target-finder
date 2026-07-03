import { fetchUrl } from "./http.js";
import { SourceFileItem, LoaderOptions } from "./types.js";

interface GithubTreeItem {
  path: string;
  type: string;
}

interface GithubTreeResponse {
  tree: GithubTreeItem[];
}

export async function loadGithubSource(
  targetUrl: string,
  _options?: LoaderOptions,
): Promise<SourceFileItem[]> {
  let url = targetUrl;

  if (url.includes("/blob/")) {
    url = url
      .replace("github.com", "raw.githubusercontent.com")
      .replace("/blob/", "/");
    const content = await fetchUrl(url);
    return [{ path: targetUrl, content }];
  }

  const match = url.match(/github\.com\/([^\/]+)\/([^\/]+)/);
  if (!match) {
    throw new Error(`Invalid GitHub URL format: ${targetUrl}`);
  }

  const owner = match[1];
  const repo = match[2];
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`;
  console.warn(`Fetching repository tree from ${apiUrl}...`);

  const treeData = JSON.parse(await fetchUrl(apiUrl)) as GithubTreeResponse;
  const jsTsFiles = treeData.tree.filter(
    (f) =>
      f.type === "blob" &&
      (f.path.endsWith(".js") ||
        f.path.endsWith(".ts") ||
        f.path.endsWith(".jsx") ||
        f.path.endsWith(".tsx") ||
        f.path.endsWith(".mjs") ||
        f.path.endsWith(".cjs")),
  );

  console.warn(`Found ${jsTsFiles.length} JS/TS files. Fetching content...`);
  const results: SourceFileItem[] = [];
  for (const file of jsTsFiles) {
    const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${file.path}`;
    try {
      const content = await fetchUrl(rawUrl);
      results.push({ path: `${targetUrl}/${file.path}`, content });
    } catch (err: any) {
      console.warn(`Skipping ${file.path}: ${err.message}`);
    }
  }

  return results;
}
