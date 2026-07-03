export interface SourceFileItem {
  path: string;
  content: string;
}

export interface LoaderOptions {
  /**
   * If true, restricts loading to executable binary entry points (e.g. package.json "bin").
   */
  binOnly?: boolean;
}

export type SourceLoader = (
  target: string,
  options?: LoaderOptions,
) => Promise<SourceFileItem[]>;
