import { cloudflareJson } from '../instances/cloudflare.mjs';

// ADR-017 requires a Worker which no longer reads owner_gallery_limit to go
// live before migration 021. A rolling update cannot establish that for an
// older database. Check both the actual schema and Wrangler's ledger.
const schemaSql = `SELECT COUNT(*) AS tables,
  COUNT(CASE WHEN name = 'site_settings' AND instr(lower(sql), 'owner_gallery_limit') = 0 THEN 1 END) AS compatible,
  COUNT(CASE WHEN name = 'd1_migrations' THEN 1 END) AS ledger
  FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`;
const historySql = "SELECT COUNT(*) AS applied FROM d1_migrations WHERE name = '021_remove_gallery_limit.sql'";

async function readRow(query, sql) {
  const result = await query(sql);
  const statement = result?.[0];
  if (!Array.isArray(result) || result.length !== 1 || statement?.success !== true || statement.meta?.changes
    || !Array.isArray(statement.results) || statement.results.length !== 1 || !statement.results[0]) {
    throw new Error('Unverified D1 schema. Inspect the migration history before retrying.');
  }
  return statement.results[0];
}

export async function checkMigrationSafety(query, { allowEmpty }) {
  const schema = await readRow(query, schemaSql);
  if (allowEmpty && schema.tables === 0 && schema.compatible === 0 && schema.ledger === 0) return;
  if (!Number.isSafeInteger(schema.tables) || schema.tables < 2 || schema.compatible !== 1 || schema.ledger !== 1
    || (await readRow(query, historySql)).applied !== 1) {
    throw new Error('D1 migration 021 is missing or inconsistent. Stop and review the staged upgrade in docs/upgrading.md.');
  }
}

export async function checkInstanceUpgrade(auth, plan) {
  // Newly provisioned resources and verified pending local creations have
  // no previous Worker. They can complete the full migration sequence.
  if (!plan.workerExists) return;
  const path = 'accounts/' + auth.accountId + '/d1/database/' + plan.databaseId + '/query';
  await checkMigrationSafety(async (sql) => (await cloudflareJson(auth, path, 'D1 schema inspection',
    { method: 'POST', body: { sql } })).result, { allowEmpty: false });
}

export async function checkShowcaseUpgrade(target, configPath, runWrangler) {
  // Use the same Wrangler authentication, configuration and DB binding as
  // the migration command, including the isolated preview environment.
  await checkMigrationSafety((sql) => runWrangler(['d1', 'execute', 'DB', '--remote', '--config', configPath,
    ...target.migrationArgs, '--command', sql, '--json']), { allowEmpty: true });
}
