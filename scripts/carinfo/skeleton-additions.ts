// "Coming soon" generations: inserts the generations and engines from knowledge answers (scripts/carinfo/knowledge.ts)
// as status skeleton, so the guide lists them with "full report coming soon" until a report is loaded. Insert-only,
// unlike carinfo.load_skeleton(), which replaces a model's skeleton rows: a generation that already exists (same slug,
// same code in overlapping years (Discovery 3 and 4 share L319), or two years of overlap) is skipped, and existing rows are never updated or deleted.
// Generations that ended before 2000 are left out. Fetches the live generations read-only; writes local SQL for
// Matija to run.
//
//   node scripts/carinfo/skeleton-additions.ts <out.sql> [--skip model/slug,...] <modelIds...>

import { readFile, writeFile } from "node:fs/promises";
import { MAKES } from "../../src/data/makes.ts";
import { KnowledgeAnswer, engineSlug } from "../../src/lib/carinfo.ts";
import { correctedEngineCode } from "./engine-codes.ts";
import { SKELETON_DIR } from "./skeleton-prompt.ts";
import { sqlString as q } from "./sql.ts";

const REST = "https://wblmhgmotllxffpwsmhb.supabase.co/rest/v1";
const KEY = "sb_publishable_f3QEE0kxL0E7HqB2CWMRTg_-Dc-aOb4";
const NOW = new Date().getFullYear();

interface Live { model_id: string; slug: string; code: string | null; year_from: number; year_to: number | null }

/** Years two generations share; a facelift or a model year of overlap at the changeover is not a clash. */
const overlap = (a: { year_from: number; year_to: number | null }, b: { year_from: number; year_to: number | null }) =>
  Math.min(a.year_to ?? NOW, b.year_to ?? NOW) - Math.max(a.year_from, b.year_from);

async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--skip");
  // Generations the knowledge answer wrongly files under the model (the 4C Spider is not an Alfa Spider).
  const skip = new Set(i === -1 ? [] : args.splice(i, 2)[1].split(","));
  const [out, ...ids] = args;
  if (!out || !ids.length) throw new Error("usage: skeleton-additions.ts data-raw/carinfo/sql/<file.sql> <modelIds...>");
  if (!/^data-raw\/carinfo\/sql\/[^/]+\.sql$/.test(out)) throw new Error("Ad hoc SQL belongs in data-raw/carinfo/sql/");
  const models = new Map(MAKES.flatMap((make) => make.models.map((m) => [m.id, { make: make.id, name: m.name }] as const)));
  const res = await fetch(`${REST}/generations?select=model_id,slug,code,year_from,year_to&model_id=in.(${ids.join(",")})`, {
    headers: { apikey: KEY, "Accept-Profile": "carinfo" },
  });
  if (!res.ok) throw new Error(`live generations: ${res.status}`);
  const live = (await res.json()) as Live[];

  const modelRows: string[] = [];
  const blocks: string[] = [];
  const log: string[] = [];
  for (const id of ids) {
    const model = models.get(id);
    if (!model) throw new Error(`${id} is not in src/data/makes.ts`);
    modelRows.push(`(${q(id)}, ${q(model.make)}, ${q(model.name)})`);
    const a = KnowledgeAnswer.parse(JSON.parse(await readFile(`${SKELETON_DIR}/knowledge/${id}.json`, "utf8")));
    const existing = live.filter((g) => g.model_id === id);
    for (const g of a.generations) {
      const clash = existing.find((e) => e.slug === g.slug || (e.code && g.code && e.code.toLowerCase() === g.code.toLowerCase() && overlap(e, g) >= 1) || overlap(e, g) >= 2);
      const label = `${id}/${g.slug} ${g.name} ${g.year_from}–${g.year_to ?? ""}`;
      if (clash) { log.push(`skip ${label} (exists as ${clash.slug})`); continue; }
      if (skip.has(`${id}/${g.slug}`)) { log.push(`skip ${label} (--skip)`); continue; }
      if ((g.year_to ?? NOW) < 2000) { log.push(`skip ${label} (ended before 2000)`); continue; }
      const slugs = new Set<string>();
      const engines = a.engines.filter((e) => e.generation === g.slug).map((e) => {
        let slug = engineSlug(e.name, e.kw);
        for (let n = 2; slugs.has(slug); n++) slug = `${engineSlug(e.name, e.kw)}-${n}`;
        slugs.add(slug);
        const code = correctedEngineCode({ model: id, generation: g.slug, name: e.name, code: e.engine_code, fuel: e.fuel, kw: e.kw, ccm: e.ccm });
        return { slug, name: e.name, engine_code: code, fuel: e.fuel, kw: e.kw, ccm: e.ccm, year_from: e.year_from, year_to: e.year_to };
      });
      if (!engines.length) { log.push(`skip ${label} (no engines)`); continue; }
      log.push(`add  ${label}, ${engines.length} engines`);
      blocks.push(`  if not exists (select 1 from carinfo.generations where model_id = ${q(id)} and slug = ${q(g.slug)}) then
    insert into carinfo.generations (model_id, slug, name, code, year_from, year_to, registrations, status)
    values (${q(id)}, ${q(g.slug)}, ${q(g.name)}, ${q(g.code)}, ${g.year_from}, ${g.year_to ?? "null"}, 0, 'skeleton')
    returning id into gid;
    insert into carinfo.engines (generation_id, slug, name, engine_code, fuel, kw, ccm, year_from, year_to, registrations)
    select gid, e.slug, e.name, e.engine_code, e.fuel::carinfo.fuel, e.kw, e.ccm, e.year_from, e.year_to, 0
    from jsonb_to_recordset(${q(JSON.stringify(engines))}::jsonb)
      as e(slug text, name text, engine_code text, fuel text, kw smallint, ccm smallint, year_from smallint, year_to smallint);
    added := added + 1;
  end if;`);
    }
  }

  const sql = `-- "Coming soon" skeleton generations (scripts/carinfo/skeleton-additions.ts). Prepared locally; Matija runs it.
-- Insert-only: new models are added, existing generations are skipped, nothing is updated or deleted.
-- Generations and engines come from model knowledge (no EEA data): registrations = 0 means unknown.
${log.map((l) => `--   ${l}`).join("\n")}
begin;
insert into carinfo.models (id, make_id, name) values
${modelRows.join(",\n")}
on conflict (id) do nothing;
do $skeleton$
declare
  gid uuid;
  added int := 0;
begin
${blocks.join("\n")}
  raise notice '% generations added', added;
end;
$skeleton$;
commit;
`;
  await writeFile(out, sql);
  console.log(`${log.join("\n")}\n${blocks.length} generations → ${out}; no database writes performed.`);
}

await main();
