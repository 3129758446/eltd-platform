import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const readDoc = (file) => readFileSync(new URL("../docs/" + file, import.meta.url), "utf8");
const contract = JSON.parse(readDoc("ELTD-OPENAPI.json"));
const { schemas } = contract.components;

function resolveReference(reference) {
  assert.match(reference, /^#\//, "Expected a local OpenAPI reference");
  return reference.slice(2).split("/").reduce((node, segment) => {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    assert(node && Object.hasOwn(node, key), "Missing reference target " + reference);
    return node[key];
  }, contract);
}

function verifyReferences(value) {
  if (value === null || typeof value !== "object") return;
  if (Object.hasOwn(value, "$ref")) resolveReference(value.$ref);
  for (const child of Object.values(value)) verifyReferences(child);
}

test("OpenAPI operations expose unique IDs, path parameters, and response contracts", () => {
  assert.match(contract.openapi, /^3\.1\./);
  verifyReferences(contract);
  const operationIds = new Set();
  for (const [route, operations] of Object.entries(contract.paths)) {
    const pathFields = [...route.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const operation of Object.values(operations)) {
      assert(operation.operationId && !operationIds.has(operation.operationId), route);
      operationIds.add(operation.operationId);
      const params = (operation.parameters ?? []).filter((param) => param.in === "path");
      assert(params.every((param) => param.required), route);
      assert.deepEqual(params.map((param) => param.name).sort(), pathFields, route);
      assert(Object.keys(operation.responses).some((code) => /^2\d\d$/.test(code)), route);
    }
  }
});

test("TDD core operations are present in OpenAPI", () => {
  const design = readDoc("ELTD-TDDv0.3.md");
  const start = design.indexOf("### 6.2 ");
  const end = design.indexOf("### 6.3 ");
  assert(start >= 0 && end > start);
  const coreRoutes = [...design.slice(start, end).matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) (\/\S+) \|/gm)];
  assert(coreRoutes.length > 0);
  for (const [, method, route] of coreRoutes) {
    const openApiPath = "/api/v1" + route.replace(/:(\w+)/g, "{$1}");
    assert(contract.paths[openApiPath]?.[method.toLowerCase()], method + " " + route);
  }
});

test("plan creation stays minimal and freezing still requires a selection preview", () => {
  assert.deepEqual(schemas.PlanCreate.required.sort(), ["mode", "name"]);
  for (const type of ["QuickPlanDraft", "PhasedPlanDraft"]) {
    const { startAt, dueAt } = schemas[type].properties;
    assert(startAt.anyOf.some(({ type }) => type === "null"));
    assert(dueAt.anyOf.some(({ type }) => type === "null"));
  }
  assert(schemas.PlanFreeze.required.includes("previewId"));
  assert(schemas.ErrorReason.enum.includes("PUBLISH_DEADLINE_EXCEEDED"));
});
