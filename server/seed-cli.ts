import { printReport } from "./data/report.ts"
import { seedAll } from "./data/samples.ts"

await seedAll()
printReport()
