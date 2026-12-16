// Feeds the startup map. Usage: npm run luxor:directory -- "Palo Alto" [limit]
//
// Fetches the yc-oss company list here (so the sandbox egress list can name
// exactly those company domains), picks the companies for the city, then
// runs luxor/directory.mjs in one sandbox. The sandbox posts page text to
// APP_URL/api/ingest/startups, so this needs a deployed app and Supabase.

import { config, enrichAvailable, supabaseConfigured } from "../lib/config";
import { getStore } from "../lib/db";
import { runDirectoryJob, type DirectoryCompany } from "../lib/luxor";

const YC_LIST = "https://yc-oss.github.io/api/companies/all.json";

type YcCompany = {
  name?: string;
  website?: string;
  one_liner?: string;
  batch?: string;
  isHiring?: boolean;
  all_locations?: string;
  status?: string;
};

async function main() {
  const city = process.argv[2]?.trim();
  const limit = Number(process.argv[3] ?? 25);
  if (!city) throw new Error('Usage: npm run luxor:directory -- "Palo Alto" [limit]');
  if (!enrichAvailable()) throw new Error("Needs LUXOR_AUTH_TOKEN, INGEST_TOKEN and a public https APP_URL");
  if (!supabaseConfigured()) throw new Error("Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the run is recorded there)");

  console.log(`fetching ${YC_LIST} ...`);
  const response = await fetch(YC_LIST, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`yc list ${response.status}`);
  const all = (await response.json()) as YcCompany[];
  const needle = city.toLowerCase();
  const companies: DirectoryCompany[] = all
    .filter((company) => company.website && company.name && company.status !== "Inactive")
    .filter((company) => (company.all_locations ?? "").toLowerCase().includes(needle))
    .sort((a, b) => Number(Boolean(b.isHiring)) - Number(Boolean(a.isHiring)))
    .slice(0, limit)
    .map((company) => ({
      name: company.name!,
      url: company.website!,
      yc_batch: company.batch ?? null,
      one_liner: company.one_liner ?? null,
      hiring: company.isHiring ?? null,
    }));
  if (companies.length === 0) throw new Error(`no active YC companies list "${city}" as a location`);
  console.log(`${companies.length} companies in ${city}; posting to ${config.appUrl}/api/ingest/startups`);

  const run = await runDirectoryJob(getStore(), city, companies);
  console.log(`run ${run.id}: ${run.status}${run.error ? ` (${run.error})` : ""} in ${run.duration_ms} ms`);
  if (run.status !== "done") process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
