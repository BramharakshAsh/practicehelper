// DEPRECATED: Recurring task generation has moved to the canonical Vercel Cron route:
//   src/app/api/cron/recurring-tasks/route.ts -> src/services/recurring-task-engine.ts
// Do not schedule this Edge Function, to avoid duplicate execution.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

serve(() =>
  new Response(
    JSON.stringify({
      error: "Deprecated. Use Vercel Cron endpoint /api/cron/recurring-tasks instead.",
    }),
    { status: 410, headers: { "Content-Type": "application/json" } }
  )
);
