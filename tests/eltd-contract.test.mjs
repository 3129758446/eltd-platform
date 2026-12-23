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

test("learner homepage and frozen plan details describe due notices and expected task totals", () => {
  assert(schemas.PlanDetail.required.includes("expectedTaskCount"));
  assert.deepEqual(schemas.PlanDetail.properties.expectedTaskCount, { type: ["integer", "null"], minimum: 0 });
  for (const field of ["nextTask", "serverNow", "nextBoundaryAt"]) {
    assert(schemas.LearnerPlanPage.required.includes(field));
  }
  assert(schemas.LearnerPlanPage.properties.nextTask.anyOf.some(({ type }) => type === "null"));
  assert(schemas.LearnerNextTask.required.includes("dueSoon"));
});

test("result exports share analytics filters and describe replay, retry, and protected files", () => {
  const { paths } = contract;
  const root = "/api/v1/jobs/result-export";
  const memberFilters = paths["/api/v1/analytics/training/members"].get.parameters;
  for (const name of ["planId", "deptId", "metric"]) {
    assert.deepEqual(schemas.ResultExportFilter.properties[name], memberFilters.find((param) => param.name === name).schema);
  }
  const { get, post } = paths[root];
  assert(post.parameters.some(({ name, required }) => name === "Idempotency-Key" && required));
  for (const code of [200, 202]) {
    assert.equal(post.responses[code].content["application/json"].schema.properties.data.$ref, "#/components/schemas/JobAccepted");
  }
  assert(get.responses[200]);
  assert(paths[root + "/{id}/retry"].post.responses[409]);
  for (const operation of [get, post, paths[root + "/{id}"].get, paths[root + "/{id}/retry"].post]) {
    assert.equal(operation.responses[422].$ref, "#/components/responses/Http422");
  }
  assert(schemas.ResultExportDetail.properties.resultFileId.type.includes("null"));
  assert(schemas.ErrorReason.enum.includes("QUEUE_UNAVAILABLE"));
});

test("employee imports document template, replay, retry, and protected failure reports", () => {
  const { paths } = contract;
  const root = "/api/v1/jobs/employee-import";
  assert(paths[root + "/template"].get.responses[200].content["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
  assert.deepEqual(schemas.EmployeeImport.required, ["fileId"]);
  assert(paths[root].post.responses[200] && paths[root].post.responses[202]);
  assert(paths[root + "/{id}/retry"].post.responses[409]);
  assert(schemas.EmployeeImportDetail.properties.errorFileId.type.includes("null"));
  assert(schemas.ErrorReason.enum.includes("IMPORT_INVALID_WORKBOOK"));
});
