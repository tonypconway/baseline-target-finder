import https from "node:https";
import http from "node:http";

/**
 * Fetches textual content from a URL via HTTP/HTTPS, automatically following redirects.
 */
export function fetchUrl(url: string, headers: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith("https") ? https : http;
    const requestHeaders = {
      "User-Agent": "baseline-target-finder",
      ...headers,
    };

    protocol
      .get(url, { headers: requestHeaders }, (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          const redirectUrl = new URL(res.headers.location, url).toString();
          return fetchUrl(redirectUrl, headers).then(resolve).catch(reject);
        }

        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          return reject(
            new Error(`Failed to fetch ${url}: HTTP status ${res.statusCode}`),
          );
        }

        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => resolve(data));
      })
      .on("error", reject);
  });
}
