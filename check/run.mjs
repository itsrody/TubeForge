#!/usr/bin/env node
/**
 * The repo's one testing interface.
 *
 * Gates run in dependency order and stop at the first failure:
 *
 *   1. syntax  - parse-only V8 check of every src module
 *   2. flaws   - ESLint + isolated import smoke
 *   3. census  - executable policy: lifecycle, timers, sinks, CSS surface
 *   4. bundle  - real build + metadata/artifact contract
 *   5. browser - real Firefox, real dist bundle, behavior and teardown
 *
 * Usage:
 *   node check/run.mjs              # all gates
 *   node check/run.mjs browser      # browser (implies bundle)
 *   node check/run.mjs syntax flaws # explicit combination
 */
import { banner, row, verdict, fatal } from "./lib/report.mjs";
import { ensureFirefoxDriver } from "./lib/driver.mjs";

const GATES = [
  ["syntax", "./stages/syntax.mjs"],
  ["flaws", "./stages/flaws.mjs"],
  ["census", "./stages/census.mjs"],
  ["bundle", "./stages/bundle.mjs"],
  ["browser", "./stages/browser.mjs"]
];

function usage() {
  console.error(`Usage: node check/run.mjs [${GATES.map(([name]) => name).join("|")}|all ...]`);
}

const args = process.argv.slice(2);
const requested = [];
for (const arg of args.length > 0 ? args : ["all"]) {
  if (arg === "all") {
    requested.push(...GATES.map(([name]) => name));
    continue;
  }
  if (!GATES.some(([name]) => name === arg)) {
    console.error(`Unknown gate: ${arg}`);
    usage();
    process.exit(1);
  }
  requested.push(arg);
}

const order = (name) => GATES.findIndex(([gate]) => gate === name);
const steps = [...new Set(requested)].sort((a, b) => order(a) - order(b));
if (steps.includes("browser") && !steps.includes("bundle")) steps.unshift("bundle");

const runStart = Date.now();
for (const name of steps) {
  banner(`gate ${name}`);
  try {
    if (name === "browser") ensureFirefoxDriver();
    const { run } = await import(`./stages/${name}.mjs`);
    const { rows, ok } = await run();
    row(rows);
    if (!ok) {
      fatal(name, new Error("gate failed"));
      process.exit(1);
    }
    console.log();
  } catch (err) {
    fatal(name, err);
    process.exit(1);
  }
}

if (!verdict(steps.join(" + "), { failed: 0, skipped: 0 }, Date.now() - runStart)) {
  process.exit(1);
}
