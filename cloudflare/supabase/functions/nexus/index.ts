// nexus: one deployment routing to the agent modules by path.
//   /functions/v1/nexus/expense-agent   collect, classify, ingest uploads
//   /functions/v1/nexus/tax-agent       VAT and income tax drafts
//   /functions/v1/nexus/forecast        live tax, payments, investing and BV forecast
//   /functions/v1/nexus/review-decide   human decisions on review items
//   /functions/v1/nexus/integrations    Google, Wise, Moneybird and Notion connections (+ every consent callback)
//   /functions/v1/nexus/accounts        Accounts screen: balances, freshness, needs, bank/eToro/Wise sync
//   /functions/v1/nexus/moneybird       the books: receipts prove cost lines, sales invoices pair with invoices
//   /functions/v1/nexus/notion          the Notion Money database: bank lines out, classification back
//   /functions/v1/nexus/admin           service-only maintenance (scheduler secret)
//   /functions/v1/nexus/dtrack-ingest   Relay pushes confirmed time into DTrack (device token)
//   /functions/v1/nexus/recruiter       recruiter agent (LangGraph) and role monitor
//   /functions/v1/nexus/linkedin        LinkedIn exports and screenshots into the li_ tables
//   /functions/v1/nexus/model-batch     results from the owner's scheduled Claude batch (no API key)
// Each module authenticates its own callers.
import { handler as expenseAgent } from "../expense-agent/index.ts";
import { handler as taxAgent } from "../tax-agent/index.ts";
import { handler as forecast } from "../forecast/index.ts";
import { handler as reviewDecide } from "../review-decide/index.ts";
import { handler as integrations } from "../integrations/index.ts";
import { handler as accounts } from "../accounts/index.ts";
import { handler as admin } from "../admin/index.ts";
import { handler as dtrackIngest } from "../dtrack-ingest/index.ts";
import { handler as recruiter } from "../recruiter/index.ts";
import { handler as linkedin } from "../linkedin/index.ts";
import { handler as models } from "../models/index.ts";
import { handler as moneybird } from "../moneybird/index.ts";
import { handler as notion } from "../notion/index.ts";
import { handler as modelBatch } from "../model-batch/index.ts";
import { json, preflight } from "../_shared/cors.ts";

const routes: Record<string, (req: Request) => Promise<Response>> = {
  "expense-agent": expenseAgent,
  "tax-agent": taxAgent,
  "forecast": forecast,
  "review-decide": reviewDecide,
  "integrations": integrations,
  "accounts": accounts,
  "admin": admin,
  "dtrack-ingest": dtrackIngest,
  "recruiter": recruiter,
  "linkedin": linkedin,
  "models": models,
  "moneybird": moneybird,
  "notion": notion,
  "model-batch": modelBatch,
};

Deno.serve((req) => {
  const pf = preflight(req);
  if (pf) return pf;
  const parts = new URL(req.url).pathname.split("/").filter(Boolean);
  const route = parts[parts.indexOf("nexus") + 1] ?? "";
  const h = routes[route];
  return h ? h(req) : json({ error: `unknown route '${route}'`, routes: Object.keys(routes) }, 404);
});
