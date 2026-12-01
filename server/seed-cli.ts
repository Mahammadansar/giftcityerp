// npm run db:seed                 reloads every sample company
// npm run db:seed -- pearl        reloads only the companies named, leaving the others alone
import { FIRST_TENANT } from "./data/migrate.ts"
import { printReport } from "./data/report.ts"
import { restoreSample, SAMPLES } from "./data/samples.ts"

const known = SAMPLES.map((sample) => sample.id)
const asked = process.argv.slice(2)
const unknown = asked.filter((id) => !known.includes(id))
if (unknown.length) {
  console.error(`No sample company called ${unknown.join(", ")}. Choose from: ${known.join(", ")}.`)
  process.exit(1)
}

const chosen = asked.length ? asked : known
for (const id of chosen) {
  if (!(await restoreSample(id))) console.warn(`${id} is no longer a sample company, so it was left alone.`)
}
// The sample order can only be checked straight after its company is reloaded.
printReport(chosen.includes(FIRST_TENANT.id))
