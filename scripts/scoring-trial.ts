import { readFileSync } from "node:fs";
import { trialReport } from "../src/lib/trial-report";
const [file, labels] = process.argv.slice(2);
if (!file) throw new Error("Usage: bun scripts/scoring-trial.ts observations.json [labels.json]");
const load = (name: string): unknown => JSON.parse(readFileSync(name, "utf8"));
console.log(JSON.stringify(trialReport(load(file), labels ? load(labels) : []), null, 2));
