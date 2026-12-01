import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { main, validatorFor } from "./ajv.mjs";

const ANNOTATION = "x-blueprint-reference";

// Static walk over the schema JSON, as described in the spec
// ("How a consumer finds the source fields"). Returns sorted, de-duplicated
// "<path>=<annotation>" strings.
export function findSourceFields(schema) {
  const found = new Set();
  const defs = schema.$defs ?? {};

  function walk(node, path, visited) {
    if (!node || typeof node !== "object") return;
    if (node[ANNOTATION] !== undefined) {
      found.add(`${path}=${node[ANNOTATION]}`);
      return;
    }
    if (node.$ref !== undefined) {
      const match = /^#\/\$defs\/(.+)$/.exec(node.$ref);
      const target = match && !visited.has(match[1]) ? defs[match[1]] : undefined;
      if (target?.[ANNOTATION] !== undefined) {
        found.add(`${path}=${target[ANNOTATION]}`);
        return;
      }
      if (target) walk(target, path, new Set([...visited, match[1]]));
    }
    for (const key of ["oneOf", "anyOf", "allOf"]) {
      for (const branch of node[key] ?? []) walk(branch, path, visited);
    }
    for (const [name, child] of Object.entries(node.properties ?? {})) {
      walk(child, path ? `${path}.${name}` : name, visited);
    }
    if (node.items && typeof node.items === "object") {
      walk(node.items, `${path}[]`, visited);
    }
  }

  walk({ properties: schema.properties }, "", new Set());
  return [...found].sort();
}

test("the walk finds every source field", () => {
  assert.deepEqual(findSourceFields(main), [
    "files[].$import=resource", "files[].source=resource",
    "install.source=resource",
    "itemSets[].$import=resource", "itemSets[].source=resource",
    "items[].$import=resource", "items[].media[].url=resource", "items[].source=resource",
    "modules[].$import=resource", "modules[].source=addon",
    "resourceTemplates[].$import=resource", "resourceTemplates[].source=resource",
    "settings[].$import=resource",
    "sites[].$import=resource",
    "themes[].$import=resource", "themes[].source=addon",
    "users[].$import=resource",
    "vocabularies[].$import=resource", "vocabularies[].source=resource",
  ]);
});

test("the walk follows keywords next to a $ref", () => {
  const schema = {
    properties: { a: { $ref: "#/$defs/base", properties: { y: { $ref: "#/$defs/src" } } } },
    $defs: { base: { type: "object" }, src: { "x-blueprint-reference": "resource" } },
  };
  assert.deepEqual(findSourceFields(schema), ["a.y=resource"]);
});

test("the walk finds an annotation on the node itself", () => {
  const schema = {
    properties: { a: { "x-blueprint-reference": "resource", $ref: "#/$defs/s" } },
    $defs: { s: { type: "string" } },
  };
  assert.deepEqual(findSourceFields(schema), ["a=resource"]);
});

test("invalid source fixtures fail at a source field", () => {
  const dir = fileURLToPath(new URL("../fixtures/invalid/", import.meta.url));
  const files = readdirSync(dir).filter((f) => /^source-.*\.json$/.test(f));
  assert.ok(files.length >= 6, `expected at least 6 source-*.json fixtures, found ${files.length}`);
  const validate = validatorFor();
  for (const file of files) {
    const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
    assert.equal(validate(data), false, `${file} should be invalid`);
    const paths = validate.errors.map((e) => e.instancePath);
    assert.ok(
      paths.some((p) => /\/(source|url|\$import)$/.test(p)),
      `${file}: no error at a source field, got ${paths.join(", ")}`,
    );
  }
});

test("the annotation appears only on the two source types", () => {
  const annotated = Object.entries(main.$defs)
    .filter(([, d]) => "x-blueprint-reference" in d)
    .map(([k, d]) => `${k}=${d["x-blueprint-reference"]}`)
    .sort();
  assert.deepEqual(annotated, ["datasource.file=resource", "omeka.addonSource=addon"]);
});
