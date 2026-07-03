# Baseline Target Finder (`detect-baseline`)

`detect-baseline` is a CLI tool designed to analyze JavaScript and TypeScript codebases (local files, directories, GitHub repositories, or remote NPM package binaries) to detect web platform features and evaluate their [Web Platform Baseline](https://web.dev/baseline) support status.

It leverages a hybrid detection approach combining TypeScript AST walking, TypeChecker API symbol resolution, and syntax predicate analysis to accurately identify web APIs and syntax features while avoiding false positives.

---

## Features

- **Multi-Source Code Loading**: Modular loaders for:
  - Local files and directories (scans JS/TS files recursively).
  - Executable entry points of NPM modules (fetches `package.json` and scans files listed in `bin`).
  - Remote public GitHub repositories and single file blobs.
  - Direct HTTP/HTTPS files.
- **FileOutput Option**: Save report results to a Markdown file with `-o <path>` or `--output <path>`.
- **NPM Executable (`bin`) Scanning**: Target NPM modules directly via `npm:<package-name>` or `--bin <path-or-package>` to analyze only executable binaries.
- **Hybrid AST & Type Checker Analysis**: Parses JS/TS syntax constructs, global identifier accesses, static member access, and typed standard library member calls.
- **Source Deminification**: Prettifies sources into a `deminified_sources/` output folder for precise line and column location reporting.
- **Baseline Status Reporting**: Outputs a Markdown table containing Feature ID, Name, Baseline Status (`high`, `low`, or `false`/not baseline), Baseline Low Date, and Occurrences.

---

## Architecture (`/src/loaders/`)

Code fetching from different target sources is modularized under `src/loaders/`:

- `types.ts`: Core interfaces (`SourceFileItem`, `LoaderOptions`, `SourceLoader`).
- `http.ts`: HTTP/HTTPS fetch helper with transparent redirect support.
- `local.ts`: Local filesystem scanner for single files, directories, and local package `bin` entry points.
- `github.ts`: GitHub repo tree and blob source loader.
- `npm.ts`: NPM registry / unpkg module loader that parses `package.json` and fetches `bin` executable binaries.
- `index.ts`: Unified router (`loadSource`) for target specifications.

---

## Installation

Clone the repository and install dependencies:

```bash
git clone https://github.com/your-org/baseline-target-finder.git
cd baseline-target-finder
npm install
```

Build the TypeScript source to ESM distribution files:

```bash
npm run build
```

---

## Usage

### Writing Report to an Output File (`-o` / `--output`)

To save the Markdown report directly to a file (recommended for easy reading in Markdown viewers or VS Code):

```bash
# Save report to a file
npx detect-baseline -o report.md https://github.com/lodash/lodash/blob/main/lodash.js

# Or using --output
npx detect-baseline --output report.md npm:prettier
```

### Running via CLI (Default Stdout Output)

```bash
# Output report to stdout
npx detect-baseline path/to/file.js
```

### Scanning NPM Package Executables (`bin`)

You can audit the executable binary scripts of an NPM module:

```bash
# Audit an NPM package's bin executables and save to file
npx detect-baseline -o prettier-report.md npm:prettier

# Audit specific package version
npx detect-baseline npm:@babel/cli@latest

# Use the --bin flag on a local package or NPM package
npx detect-baseline --bin .
```

### Analyzing GitHub Repositories

Pass any public GitHub URL (repository main page, branch, or file URL):

```bash
# Save report for an entire GitHub repository
npx detect-baseline -o react-report.md https://github.com/facebook/react

# Save report for a single file on GitHub
npx detect-baseline -o lodash-report.md https://github.com/lodash/lodash/blob/main/lodash.js
```

---

## CLI Options

| Flag | Description |
| :--- | :--- |
| `-o, --output <file>` | Save the Markdown report to the specified file path instead of printing to stdout |
| `-b, --bin` | Restrict scan to executable binary entry points (e.g. package.json `bin`) |

---

## NPM Scripts

- `npm run build` - Compiles the TypeScript source code (`src/**/*`) to `./dist`.
- `npm start -- <target>` - Builds and runs the CLI with the specified target.

---

## Output Format

The tool generates a Markdown summary of all detected Web Platform features:

| Feature ID | Feature Name | Baseline Status | Baseline Low Date | Baseline Year | Occurrences (Line:Col [Type]) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `nullish-coalescing` | Nullish coalescing | high | 2020-09-16 | 2020 | L73:7 [Syntax: `BinaryExpression`] |
| `optional-chaining` | Optional chaining | high | 2020-01-15 | 2020 | L28:5 [Syntax: `PropertyAccessExpression`] |
