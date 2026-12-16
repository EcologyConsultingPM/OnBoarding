#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { buildTrainingImportPlan, trainingImportSql } from "../lib/trainingWorkbookImport.mjs";
import { REGISTER_UUID } from "../lib/internalTrainingRegister.js";

function option(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  assert(index + 1 < args.length && !args[index + 1].startsWith("--"), `${name} requires a value.`);
  return args[index + 1];
}
async function main(args = process.argv.slice(2)) {
  assert(!args.includes("--apply"), "This utility generates reviewed SQL only. Live application uses the controlled database migration workflow.");
  const source = option(args, "--source");
  assert(source, "Usage: node scripts/import_training_register.mjs --source <private.xlsx> --actor-uuid <eligible-admin-uuid> [--plan-out <private.json>] [--sql-out <private.sql>]");
  const buffer = await readFile(resolve(source));
  const plan = buildTrainingImportPlan(buffer, { sourceName: basename(source), actorId: option(args, "--actor-uuid") });
  const planOut = option(args, "--plan-out");
  const sqlOut = option(args, "--sql-out");
  if (planOut) {
    const path = resolve(planOut);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
  }
  if (sqlOut) {
    const path = resolve(sqlOut);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, trainingImportSql(plan), { mode: 0o600 });
  }
  console.log(JSON.stringify({ status: "validated", sourceName: plan.sourceName, sourceSha256: plan.sourceSha256, summary: plan.summary, liveWrites: 0 }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
