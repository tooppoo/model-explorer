// Writes schemas/*.schema.json from the authoritative schemas in src/shared/contract.ts.
import { writeFileSync } from "node:fs";
import { schemas } from "../src/shared/contract.ts";

for (const schema of schemas) {
  const doc = { $schema: "https://json-schema.org/draft/2020-12/schema", ...schema };
  writeFileSync(`schemas/${schema.$id}`, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`wrote schemas/${schema.$id}`);
}
