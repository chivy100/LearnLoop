import { createDefaultProviderRegistry, persistMarketSyncToDb, runMarketProviderSync } from '../modules/market/providers/market-sync.service.js';
import { createDbGateway } from '../db/gateway.js';
import { parseEnv } from '../config/env.js';

function parseArgs(argv) {
  const args = { dryRun: true, apply: false, status: false, providers: null, limit: 25 };
  for (const token of argv) {
    if (token === '--status') args.status = true;
    else if (token === '--apply') { args.apply = true; args.dryRun = false; }
    else if (token === '--dry-run') { args.dryRun = true; args.apply = false; }
    else if (token.startsWith('--providers=')) {
      args.providers = token.slice('--providers='.length).split(',').map((s) => s.trim()).filter(Boolean);
    } else if (token.startsWith('--limit=')) {
      const n = Number(token.slice('--limit='.length));
      if (Number.isInteger(n) && n >= 1 && n <= 100) args.limit = n;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const registry = createDefaultProviderRegistry();

  if (args.status) {
    const statusReport = {
      dataSyncMode: 'real_verified_providers',
      providers: registry.map((adapter) => ({
        id: adapter.id,
        category: adapter.category,
        sourceKey: adapter.source.sourceKey,
        name: adapter.source.name,
        publisherOwner: adapter.source.publisherOwner,
        referenceUrl: adapter.source.referenceUrl,
        evidenceReferenceUrl: adapter.source.evidenceReferenceUrl,
        refreshCadence: adapter.source.refreshCadence,
        geographyScope: adapter.source.geographyScope,
        authRequired: false,
      })),
      usage: {
        dryRun: 'npm run data:sync -- --dry-run',
        applyToDb: 'npm run data:sync -- --apply --limit=25',
        selectProviders: 'npm run data:sync -- --dry-run --providers=remotive,jobicy,esco,worldbank',
      },
    };
    process.stdout.write(`${JSON.stringify(statusReport, null, 2)}\n`);
    return;
  }

  const timeoutMs = Number(process.env.MARKET_SYNC_TIMEOUT_MS || 12_000);
  const maxRetries = Number(process.env.MARKET_SYNC_MAX_RETRIES || 2);
  const effectiveLimit = Number.isInteger(args.limit) ? args.limit : Number(process.env.MARKET_SYNC_MAX_RECORDS_PER_SOURCE || 25);

  const syncResult = await runMarketProviderSync({
    providers: registry,
    selectedIds: args.providers,
    limit: effectiveLimit,
    timeoutMs,
    maxRetries,
  });

  let dbCounters = null;
  if (args.apply) {
    const config = parseEnv(process.env);
    if (config.APP_ENV === 'test') {
      throw new Error('data:sync --apply is forbidden in APP_ENV=test');
    }
    if (!config.MARKET_SYNC_ENABLED) {
      throw new Error('MARKET_SYNC_ENABLED=false; enable it before running data:sync --apply');
    }
    const dbGateway = createDbGateway({ config });
    try {
      dbCounters = await persistMarketSyncToDb({ dbGateway, syncResult });
    } finally {
      await dbGateway.close();
    }
  }

  const output = {
    mode: args.apply ? 'apply' : 'dry_run',
    startedAt: syncResult.startedAt,
    completedAt: syncResult.completedAt,
    dataMode: syncResult.dataMode,
    syntheticMixed: syncResult.syntheticMixed,
    providersSucceeded: syncResult.providersSucceeded,
    providersFailed: syncResult.providersFailed,
    totals: syncResult.totals,
    dedupSummary: syncResult.dedupSummary,
    topSkills: syncResult.topSkills,
    providerResults: syncResult.providerResults,
    dbCounters,
    sampleIndicators: syncResult.indicatorRecords.slice(0, 3),
    sampleTaxonomy: syncResult.taxonomyRecords.slice(0, 3),
  };

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (syncResult.providersSucceeded === 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`[MARKET DATA SYNC ERROR] ${err?.code || 'SYNC_FAILED'}: ${err?.message || 'Unknown error'}\n`);
  process.exitCode = 1;
});
