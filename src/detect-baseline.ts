#!/usr/bin/env node

import fs from "fs";
import path from "path";
import process from "node:process";
import ts from "typescript";
import prettier from "prettier";
import { features } from "web-features";
import { loadSource, SourceFileItem } from "./loaders/index.js";

// --- TYPES & INTERFACES ---
type SyntaxPredicate = (node: ts.Node) => boolean;

interface SyntaxPredicateItem {
  predicate: SyntaxPredicate;
  feature_id: string;
}

interface DetectionMaps {
  globals: Map<string, string>;
  members: Map<string, Map<string, string>>;
  syntax_predicates: SyntaxPredicateItem[];
}

interface Detection {
  line: number;
  col: number;
  matchType: string;
  matchedText: string;
  snippet: string;
}

interface FeatureStatus {
  baseline?: string | boolean;
  baseline_low_date?: string;
}

interface DiscouragedInfo {
  reason?: string;
  alternatives?: string[];
}

interface FeatureEntry {
  name?: string;
  status?: FeatureStatus;
  compat_features?: string[];
  discouraged?: DiscouragedInfo;
}

interface AnalysisResult {
  id: string;
  name: string;
  baseline: string;
  baseline_low_date: string;
  baseline_year: string;
  isDiscouraged: boolean;
  discouragedReason?: string;
  discouragedAlternatives?: string[];
  occurrences: Detection[];
}

// --- HELPER FOR ASYNC MODIFIER CHECK ---
function hasAsyncModifier(node: ts.Node): boolean {
  if (ts.canHaveModifiers(node)) {
    const modifiers = ts.getModifiers(node);
    return modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
  }
  return false;
}

// --- SYNTAX PREDICATES ---
const SYNTAX_PREDICATES: Record<string, SyntaxPredicate> = {
  nullish_coalescing: (node) =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken,
  nullish_coalescing_assignment: (node) =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken,
  logical_or_assignment: (node) =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken,
  logical_and_assignment: (node) =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  optional_chaining: (node) =>
    (ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node)) &&
    node.questionDotToken !== undefined,
  spread: (node) => ts.isSpreadElement(node) || ts.isSpreadAssignment(node),
  destructuring: (node) =>
    ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node),
  arrow_functions: (node) => ts.isArrowFunction(node),
  try_catch_optional_binding: (node) =>
    ts.isCatchClause(node) && node.variableDeclaration === undefined,
  async_iteration: (node) =>
    ts.isForOfStatement(node) && node.awaitModifier !== undefined,
  for_await: (node) =>
    ts.isForOfStatement(node) && node.awaitModifier !== undefined,
  private_class_fields: (node) => ts.isPrivateIdentifier(node),
  async_generator_function: (node) =>
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isMethodDeclaration(node)) &&
    node.asteriskToken !== undefined &&
    hasAsyncModifier(node),
  generator_function: (node) =>
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isMethodDeclaration(node)) &&
    node.asteriskToken !== undefined &&
    !hasAsyncModifier(node),
  async_function: (node) =>
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)) &&
    hasAsyncModifier(node) &&
    (node as ts.FunctionDeclaration | ts.FunctionExpression | ts.MethodDeclaration).asteriskToken === undefined,
  classes: (node) => ts.isClassDeclaration(node) || ts.isClassExpression(node),
  class: (node) => ts.isClassDeclaration(node) || ts.isClassExpression(node),
  let_const: (node) =>
    ts.isVariableDeclarationList(node) &&
    ((node.flags & ts.NodeFlags.Let) !== 0 ||
      (node.flags & ts.NodeFlags.Const) !== 0),
  template_literals: (node) =>
    ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node),
};

// --- BUILD DETECTION MAPS ---
function build_detection_maps(): DetectionMaps {
  const globals = new Map<string, string>();
  const members = new Map<string, Map<string, string>>();
  const syntax_predicates: SyntaxPredicateItem[] = [];

  const add_member = (type: string, member: string, feature_id: string) => {
    let by_member = members.get(type);
    if (!by_member) {
      by_member = new Map<string, string>();
      members.set(type, by_member);
    }
    if (!by_member.has(member)) by_member.set(member, feature_id);
  };

  const featureEntries = features as Record<string, FeatureEntry>;
  for (const [feature_id, feature] of Object.entries(featureEntries)) {
    if (!feature.compat_features) continue;
    for (const pathStr of feature.compat_features) {
      const parts = pathStr.split(".");

      if (parts[0] === "api" && parts.length === 2) {
        globals.set(parts[1], feature_id);
        continue;
      }

      if (parts[0] === "api" && parts.length === 3) {
        add_member(parts[1], parts[2], feature_id);
        continue;
      }

      if (
        parts[0] === "javascript" &&
        parts[1] === "builtins" &&
        parts.length === 3
      ) {
        globals.set(parts[2], feature_id);
        continue;
      }

      if (
        parts[0] === "javascript" &&
        parts[1] === "builtins" &&
        parts.length === 4
      ) {
        add_member(parts[2], parts[3], feature_id);
        continue;
      }

      if (
        parts[0] === "javascript" &&
        (parts[1] === "operators" ||
          parts[1] === "statements" ||
          parts[1] === "functions" ||
          parts[1] === "classes")
      ) {
        const key = parts[parts.length - 1];
        if (Object.prototype.hasOwnProperty.call(SYNTAX_PREDICATES, key)) {
          syntax_predicates.push({
            predicate: SYNTAX_PREDICATES[key],
            feature_id,
          });
        }
      }
    }
  }

  return { globals, members, syntax_predicates };
}

// --- AST WALKER ---
function detect_features_in_ast(
  sourceFile: ts.SourceFile,
  typeChecker: ts.TypeChecker | null,
  maps: DetectionMaps,
  detectedMap: Map<string, Detection[]>,
  fileGlobalsSet: Set<string>,
) {
  const { globals, members, syntax_predicates } = maps;

  function addDetection(feature_id: string, node: ts.Node, matchType: string, matchedText: string) {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    const line = pos.line + 1;
    const col = pos.character + 1;
    const snippet = node.getText().slice(0, 50).replace(/\r?\n/g, " ");

    if (!detectedMap.has(feature_id)) {
      detectedMap.set(feature_id, []);
    }
    detectedMap
      .get(feature_id)!
      .push({ line, col, matchType, matchedText, snippet });
  }

  function visit(node: ts.Node) {
    // 1. Syntax Predicates
    for (const { predicate, feature_id } of syntax_predicates) {
      if (predicate(node)) {
        addDetection(feature_id, node, "Syntax", ts.SyntaxKind[node.kind]);
      }
    }

    // 2. Globals (Identifiers)
    if (ts.isIdentifier(node)) {
      const name = node.text;
      if (globals.has(name)) {
        const parent = node.parent;
        const isProp =
          ts.isPropertyAccessExpression(parent) && parent.name === node;
        const isVarDecl =
          ts.isVariableDeclaration(parent) && parent.name === node;
        const isFuncDecl =
          ts.isFunctionDeclaration(parent) && parent.name === node;
        const isParam = ts.isParameter(parent) && parent.name === node;
        const isClassDecl =
          ts.isClassDeclaration(parent) && parent.name === node;
        const isMethodDecl =
          ts.isMethodDeclaration(parent) && parent.name === node;
        const isPropDecl =
          ts.isPropertyDeclaration(parent) && parent.name === node;

        if (
          !isProp &&
          !isVarDecl &&
          !isFuncDecl &&
          !isParam &&
          !isClassDecl &&
          !isMethodDecl &&
          !isPropDecl
        ) {
          fileGlobalsSet.add(name);
          addDetection(globals.get(name)!, node, "Global API", name);
        }
      }
      if(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) {
        fileGlobalsSet.add(node.text);
      }
    }

    // 3. Member Access (PropertyAccessExpression)
    if (ts.isPropertyAccessExpression(node)) {
      const propName = node.name.text;
      let resolvedTypeName: string | null = null;

      if (typeChecker) {
        try {
          const type = typeChecker.getTypeAtLocation(node.expression);
          if (type) {
            if (type.symbol) {
              resolvedTypeName = type.symbol.name;
            } else if (type.aliasSymbol) {
              resolvedTypeName = type.aliasSymbol.name;
            }

            if (
              resolvedTypeName === "Array" ||
              resolvedTypeName === "Map" ||
              resolvedTypeName === "Set" ||
              resolvedTypeName === "String" ||
              resolvedTypeName === "Object"
            ) {
              if (
                members.has(resolvedTypeName) &&
                members.get(resolvedTypeName)!.has(propName)
              ) {
                addDetection(
                  members.get(resolvedTypeName)!.get(propName)!,
                  node,
                  `Typed Member (${resolvedTypeName})`,
                  `${resolvedTypeName}.${propName}`,
                );
              }
              ts.forEachChild(node, visit);
              return;
            }
          }
        } catch {
          // Fallback if typechecker fails
        }
      }

      if (ts.isIdentifier(node.expression)) {
        const typeName = node.expression.text;
        if (members.has(typeName) && members.get(typeName)!.has(propName)) {
          addDetection(
            members.get(typeName)!.get(propName)!,
            node,
            "Static Member",
            `${typeName}.${propName}`,
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
}

// --- MAIN EXECUTION ---
async function main() {
  const rawArgs = process.argv.slice(2);
  let binOnly = false;
  let outputFile: string | null = null;
  const positionalArgs: string[] = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === "--bin" || arg === "-b") {
      binOnly = true;
    } else if (arg === "-o" || arg === "--output" || arg === "--out") {
      outputFile = rawArgs[++i] || null;
    } else if (arg.startsWith("--output=") || arg.startsWith("--out=")) {
      outputFile = arg.split("=")[1] || null;
    } else {
      positionalArgs.push(arg);
    }
  }

  if (positionalArgs.length === 0) {
    console.error("Usage: detect-baseline [-o <output-file>] [--bin] <path-or-github-url-or-npm-specifier>");
    console.error("\nOptions:");
    console.error("  -o, --output <file>  Save the Markdown report to a file instead of printing to stdout");
    console.error("  -b, --bin            Restrict scan to executable binary entry points (e.g. package.json bin)");
    console.error("\nExamples:");
    console.error("  detect-baseline -o report.md ./src/index.ts");
    console.error("  detect-baseline --output report.md npm:prettier");
    console.error("  detect-baseline --bin prettier");
    console.error("  detect-baseline https://github.com/facebook/react");
    process.exit(1);
  }

  const target = positionalArgs[0];
  console.warn(`Analyzing target: ${target}${binOnly ? " (executable bin mode)" : ""}`);

  const files: SourceFileItem[] = await loadSource(target, { binOnly });
  const maps = build_detection_maps();
  const detectedFeaturesMap = new Map<string, Detection[]>();
  const fileGlobalsSet = new Set<string>();

  const outDir = path.join(process.cwd(), "deminified_sources");
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const tsFiles: Record<string, string> = {};
  for (const file of files) {
    let formattedContent = file.content;
    try {
      formattedContent = await prettier.format(file.content, {
        parser: file.path.endsWith(".ts") ? "typescript" : "babel",
      });
    } catch (err: any) {
      console.warn(
        `Prettier formatting failed for ${file.path}, using original content. Error: ${err.message}`,
      );
    }

    const safeFilename =
      file.path.replace(/[^a-zA-Z0-9]/g, "_") +
      (file.path.endsWith(".ts") ? ".ts" : ".js");
    const savedPath = path.join(outDir, safeFilename);
    fs.writeFileSync(savedPath, formattedContent, "utf8");
    console.warn(`Saved deminified source to: ${savedPath}`);

    tsFiles[savedPath] = formattedContent;
  }

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.CommonJS,
    allowJs: true,
  };
  const host = ts.createCompilerHost(compilerOptions);
  const originalGetSourceFile = host.getSourceFile;
  host.getSourceFile = (
    fileName: string,
    languageVersion: ts.ScriptTarget,
    onError?: (message: string) => void,
    shouldCreateNewSourceFile?: boolean,
  ) => {
    if (tsFiles[fileName]) {
      return ts.createSourceFile(
        fileName,
        tsFiles[fileName],
        languageVersion,
        true,
      );
    }
    return originalGetSourceFile.call(
      host,
      fileName,
      languageVersion,
      onError,
      shouldCreateNewSourceFile,
    );
  };

  const program = ts.createProgram(Object.keys(tsFiles), compilerOptions, host);
  const typeChecker = program.getTypeChecker();

  for (const sourceFile of program.getSourceFiles()) {
    if (tsFiles[sourceFile.fileName]) {
      detect_features_in_ast(
        sourceFile,
        typeChecker,
        maps,
        detectedFeaturesMap,
        fileGlobalsSet,
      );
    }
  }

  const results: AnalysisResult[] = [];
  const featureEntries = features as Record<string, FeatureEntry>;

  for (const [feature_id, occurrences] of detectedFeaturesMap.entries()) {
    const feature = featureEntries[feature_id];
    if (!feature) continue;

    const baselineStatus = feature.status?.baseline;
    const baselineLowDate = feature.status?.baseline_low_date || "";
    let baselineYear = "";

    if (baselineLowDate) {
      baselineYear = baselineLowDate.split("-")[0];
    }

    const isDiscouraged = Boolean(feature.discouraged);
    const discouragedReason = feature.discouraged?.reason;
    const discouragedAlternatives = feature.discouraged?.alternatives;

    results.push({
      id: feature_id,
      name: feature.name || feature_id,
      baseline: String(baselineStatus ?? "limited/none"),
      baseline_low_date: baselineLowDate || "9999-99-99",
      baseline_year: baselineYear || "N/A",
      isDiscouraged,
      discouragedReason,
      discouragedAlternatives,
      occurrences,
    });
  }

  results.sort((a, b) =>
    a.baseline_low_date.localeCompare(b.baseline_low_date),
  );

  const deprecatedResults: AnalysisResult[] = [];
  const baselineAuditResults: AnalysisResult[] = [];
  const preBaselineResults: AnalysisResult[] = [];

  for (const r of results) {
    if (r.isDiscouraged) {
      deprecatedResults.push(r);
    } else if (r.baseline_low_date === "2015-07-29") {
      preBaselineResults.push(r);
    } else {
      baselineAuditResults.push(r);
    }
  }

  let reportText = "";
  reportText += "# Web Platform Baseline Detection Results\n\n";
  reportText += `**Target Audited:** ${target}${binOnly ? " (Executable Binaries)" : ""}\n`;
  reportText += `**Total Features Detected:** ${results.length} (${deprecatedResults.length} deprecated, ${baselineAuditResults.length} baseline/modern, ${preBaselineResults.length} ubiquitous pre-baseline)\n`;
  reportText += `**Deminified Sources Directory:** ${outDir}\n\n`;

  // 1. Deprecated Features Section
  if (deprecatedResults.length > 0) {
    reportText += "## ⚠️ Deprecated & Discouraged Features\n\n";
    reportText += "> **Warning:** The following features are formally discouraged or deprecated in web standards.\n\n";
    reportText += "| Feature ID | Feature Name | Baseline Status | Reason & Alternatives | Occurrences (Line:Col [Type]) |\n";
    reportText += "| :--- | :--- | :--- | :--- | :--- |\n";
    for (const r of deprecatedResults) {
      const occSummary = r.occurrences
        .map((o) => `L${o.line}:${o.col} [${o.matchType}: \`${o.matchedText}\`]`)
        .join("<br>");
      let reasonText = r.discouragedReason || "Formally discouraged feature";
      if (r.discouragedAlternatives && r.discouragedAlternatives.length > 0) {
        reasonText += `<br>**Alternatives:** ${r.discouragedAlternatives.map((a) => `\`${a}\``).join(", ")}`;
      }
      reportText += `| \`${r.id}\` | ${r.name} | ⚠️ **DEPRECATED** (${r.baseline}) | ${reasonText} | ${occSummary} |\n`;
    }
    reportText += "\n---\n\n";
  }

  // 2. Baseline & Modern Features Section
  reportText += "## 🌐 Web Platform Baseline Audit\n\n";
  if (baselineAuditResults.length === 0) {
    reportText += "*No post-2015 baseline or non-baseline features detected.*\n\n";
  } else {
    reportText += "| Feature ID | Feature Name | Baseline Status | Baseline Low Date | Baseline Year | Occurrences (Line:Col [Type]) |\n";
    reportText += "| :--- | :--- | :--- | :--- | :--- | :--- |\n";
    for (const r of baselineAuditResults) {
      const displayDate =
        r.baseline_low_date === "9999-99-99"
          ? "Not Baseline"
          : r.baseline_low_date;
      const occSummary = r.occurrences
        .map((o) => `L${o.line}:${o.col} [${o.matchType}: \`${o.matchedText}\`]`)
        .join("<br>");
      reportText += `| \`${r.id}\` | ${r.name} | ${r.baseline} | ${displayDate} | ${r.baseline_year} | ${occSummary} |\n`;
    }
    reportText += "\n";
  }

  // 3. Ubiquitous Pre-Baseline Features (2015-07-29) Summary Section
  if (preBaselineResults.length > 0) {
    reportText += "## 📦 Ubiquitous Pre-Baseline Features (2015-07-29)\n\n";
    reportText += `The following **${preBaselineResults.length}** features predate the Baseline standard (2015-07-29) and represent fundamental web/JS platform APIs. Detailed line-by-line occurrences are omitted for conciseness:\n\n`;
    reportText += "| Feature ID | Feature Name | Total Occurrences |\n";
    reportText += "| :--- | :--- | :--- |\n";
    for (const r of preBaselineResults) {
      reportText += `| \`${r.id}\` | ${r.name} | ${r.occurrences.length} |\n`;
    }
    reportText += "\n";
  }

  if (outputFile) {
    const resolvedOutPath = path.resolve(process.cwd(), outputFile);
    const parentDir = path.dirname(resolvedOutPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }
    fs.writeFileSync(resolvedOutPath, reportText, "utf8");
    console.log(`\nReport successfully written to: ${resolvedOutPath}`);
  } else {
    console.log("\n" + reportText);
  }
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
