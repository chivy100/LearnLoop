import { createDefaultProviderRegistry, persistMarketSyncToDb, runMarketProviderSync } from '../modules/market/providers/market-sync.service.js';
import { reserveProviderFetches, withMarketSyncLock } from '../modules/market/providers/sync-limits.js';
import { createAuditWriter } from '../modules/trust-governance/audit-writer.js';
import { createDbGateway } from '../db/gateway.js';
import { parseEnv } from '../config/env.js';

function parseArgs(argv) {
  const args = { dryRun: true, apply: false, status: false, providers: null, limit: null };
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

function selectProviders(registry, ids) {
  if (!ids?.length) return registry;
  const wanted = new Set(ids.map((id) => id.toLowerCase()));
  return registry.filter((adapter) => wanted.has(adapter.id.toLowerCase()));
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
  const envLimit = Number(process.env.MARKET_SYNC_MAX_RECORDS_PER_SOURCE);
  const effectiveLimit = Number.isInteger(args.limit)
    ? args.limit
    : (Number.isInteger(envLimit) && envLimit >= 1 && envLimit <= 100 ? envLimit : 25);

  const fetchFrom = (providers) => runMarketProviderSync({ providers, limit: effectiveLimit, timeoutMs, maxRetries });
  const selected = selectProviders(registry, args.providers);

  let syncResult;
  let dbCounters = null;
  let deferred = [];
  if (!args.apply) {
    syncResult = await fetchFrom(selected);
  } else {
    // Settings are checked before any publisher is asked, so a wrong setup costs no request.
    const config = parseEnv(process.env);
    if (config.APP_ENV === 'test') {
      throw new Error('data:sync --apply is forbidden in APP_ENV=test');
    }
    if (!config.MARKET_SYNC_ENABLED) {
      throw new Error('MARKET_SYNC_ENABLED=false; enable it before running data:sync --apply');
    }
    const dbGateway = createDbGateway({ config });
    try {
      await withMarketSyncLock({ dbGateway }, async () => {
        const reserved = await reserveProviderFetches({ dbGateway, auditWriter: createAuditWriter(), providers: selected });
        deferred = reserved.deferred;
        syncResult = await fetchFrom(reserved.allowed);
        if (reserved.allowed.length > 0) dbCounters = await persistMarketSyncToDb({ dbGateway, syncResult });
      });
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
    providersDeferred: deferred,
    sampleIndicators: syncResult.indicatorRecords.slice(0, 3),
    sampleTaxonomy: syncResult.taxonomyRecords.slice(0, 3),
  };

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  const waiting = dbCounters?.skippedUnverifiedSources ?? [];
  if (waiting.length > 0) {
    process.stderr.write([
      '',
      'No data was stored from these sources because they are not active yet:',
      ...waiting.map((source) => `  - ${source.sourceKey} (${source.status})`),
      'To use them: a Platform Admin fills in the nine criteria on the Market sources page,',
      'a second Platform Admin activates the source, then run this command again.',
      '',
    ].join('\n'));
  }
  if (deferred.length > 0) {
    process.stderr.write([
      '',
      'Not asked this time, because the publisher limits how often it may be read:',
      ...deferred.map((item) => `  - ${item.sourceKey}: ${item.limit} times in 24 hours; try again after ${item.nextAllowedAt}`),
      '',
    ].join('\n'));
  }
  if (syncResult.providersSucceeded === 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  process.stderr.write(`[MARKET DATA SYNC ERROR] ${err?.code || 'SYNC_FAILED'}: ${err?.message || 'Unknown error'}\n`);
  process.exitCode = 1;
});
