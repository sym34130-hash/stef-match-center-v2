import fs from "node:fs";
import path from "node:path";
import { LocalAdmin } from "./local-admin.mjs";

// Offline CLI: all inputs/outputs are local files. No app API or network.
const [directory, command, ...args] = process.argv.slice(2);
if (!directory || !command || !path.isAbsolute(directory))
  throw new Error("Usage: node local-admin-cli.mjs ABSOLUTE_LOCAL_DIR list|create|revise|preview|export|import ...");
const admin = new LocalAdmin(directory);
let result;
if (command === "list") result = admin.list().map(({ configurationId, revision, agencyCode, effectiveFrom,
  effectiveTo, approval }) => ({ configurationId, revision, agencyCode, effectiveFrom, effectiveTo,
  status: approval.status }));
else if (command === "create") result = admin.save(JSON.parse(fs.readFileSync(args[0], "utf8")));
else if (command === "revise") result = admin.revise(args[0], Number(args[1]),
  JSON.parse(fs.readFileSync(args[2], "utf8")), args[3]);
else if (command === "transition") result = admin.transition(args[0], Number(args[1]), args[2], args[3], args[4]);
else if (command === "preview") result = admin.preview(admin.get(args[0], Number(args[1])), fs.readFileSync(args[2]));
else if (command === "compare") result = admin.compare(admin.get(args[0], Number(args[1])),
  fs.readFileSync(args[2]), JSON.parse(fs.readFileSync(args[3], "utf8")));
else if (command === "export") result = admin.export(args[0], Number(args[1]), args[2]);
else if (command === "import") result = admin.import(args[0]);
else throw new Error("Commande locale inconnue");
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
