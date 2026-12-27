import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyItRole,
  computeDedupFingerprint,
  fetchJsonWithRetry,
  inferCareerLevel,
  normalizeSalary,
  parseSourceTimestamp,
  stripHtmlToSummary,
} from '../../src/modules/market/providers/provider-contract.js';
import { normalizeRemotiveJobs } from '../../src/modules/market/providers/remotive.adapter.js';
import { normalizeArbeitnowJobs } from '../../src/modules/market/providers/arbeitnow.adapter.js';
import { createJobicyAdapter, normalizeJobicyJobs } from '../../src/modules/market/providers/jobicy.adapter.js';
import { normalizeEscoOccupations } from '../../src/modules/market/providers/esco.adapter.js';
import { normalizeWorldBankIndicators } from '../../src/modules/market/providers/worldbank.adapter.js';
import {
  persistMarketSyncToDb,
  runMarketProviderSync,
  summarizeCrossSourceDuplicates,
} from '../../src/modules/market/providers/market-sync.service.js';
import { createMarketSyncRepository } from '../../src/modules/market/providers/market-sync.repository.js';
import { WORLDBANK_SOURCE } from '../../src/modules/market/providers/worldbank.adapter.js';

test('[PURE UNIT] provider-contract strips HTML, preserves sourcePublishedAt vs collectedAt, and never fabricates missing salary', () => {
  assert.equal(stripHtmlToSummary('<p>Hello <strong>World</strong> &amp; Dev</p>'), 'Hello World & Dev');
  assert.equal(parseSourceTimestamp('2026-12-18T17:17:18'), '2026-12-18T17:17:18.000Z');
  assert.equal(parseSourceTimestamp(1798012835), new Date(1798012835 * 1000).toISOString());
  assert.equal(parseSourceTimestamp('not-a-date'), null);
  assert.deepEqual(normalizeSalary({ min: null, max: null, currency: 'USD' }), {
    salaryMin: null,
    salaryMax: null,
    currencyCode: null,
  });
  assert.deepEqual(normalizeSalary({ min: 150000, max: 120000, currency: 'usd' }), {
    salaryMin: 120000,
    salaryMax: 150000,
    currencyCode: 'USD',
  });
  assert.equal(inferCareerLevel('Senior React Developer'), 'senior');
  assert.equal(inferCareerLevel('Backend Intern'), 'intern');
  assert.equal(classifyItRole('IT-Forensiker / Analysten', ['IT Security']).domainTrack, 'cybersecurity_conditional');
  assert.equal(classifyItRole('Head of Sales', ['Marketing']).isItRole, false);
  assert.equal(classifyItRole('Regional Vice President, Sales – Enterprise AI', ['AI']).isItRole, false);
  assert.equal(classifyItRole('Freelance Copywriter', ['Data', 'Software']).isItRole, false);
  assert.equal(classifyItRole('Relationship Specialist', ['Data Science']).isItRole, false);
  assert.equal(classifyItRole('Senior React Full-stack Developer', ['Cloud']).domainTrack, 'software_engineering');
  assert.equal(stripHtmlToSummary('Complex&hellip; A &#8211; B &#x41;'), 'Complex… A – B A');
  assert.equal(stripHtmlToSummary('One&amp;nbsp;two &amp;amp; three'), 'One two & three');
});

test('[PURE UNIT] fetchJsonWithRetry rejects non-HTTPS and retries bounded 429/5xx respecting Retry-After', async () => {
  await assert.rejects(() => fetchJsonWithRetry('http://example.com/api'), /must use HTTPS/);

  let calls = 0;
  const sleeps = [];
  const res = await fetchJsonWithRetry('https://example.com/jobs.json', {
    maxRetries: 2,
    sleep: async (ms) => { sleeps.push(ms); },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('rate limited', { status: 429, headers: { 'retry-after': '1' } });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1000]);
  assert.deepEqual(res.payload, { ok: true });
});

test('[PURE UNIT] all 5 verified adapters normalize payloads with explicit provenance and zero fake defaults', () => {
  const collectedAt = '2026-12-23T08:00:00.000Z';

  const remotive = normalizeRemotiveJobs({
    jobs: [{
      id: 2091138,
      title: 'Senior React Full-stack Developer',
      company_name: 'Lemon.io',
      candidate_required_location: 'APAC, Europe',
      publication_date: '2026-12-18T17:17:18',
      salary: '',
      url: 'https://remotive.com/remote-jobs/software-development/2091138',
      tags: ['React', 'AWS'],
      description: '<p>Build web apps</p>',
    }],
  }, { collectedAt });
  assert.equal(remotive.length, 1);
  assert.equal(remotive[0].sourceKey, 'remotive-remote-jobs');
  assert.equal(remotive[0].freshnessStatus, 'known');
  assert.notEqual(remotive[0].sourcePublishedAt, collectedAt);
  assert.equal(remotive[0].geographyScope, 'vn_eligible_remote');
  assert.equal(remotive[0].salaryMin, null);

  const arbeitnow = normalizeArbeitnowJobs({
    data: [
      { slug: 'non-tech-1', title: 'HR Manager', company_name: 'Corp', location: 'Berlin', remote: false, created_at: 1798012835, tags: ['HR'] },
      { slug: 'sec-1', title: 'IT Security Analyst', company_name: 'LeySelect', location: 'Frankfurt', remote: false, created_at: 1798012835, url: 'https://www.arbeitnow.com/jobs/sec-1', tags: ['IT Security'] },
    ],
  }, { collectedAt });
  assert.equal(arbeitnow.length, 1);
  assert.equal(arbeitnow[0].externalRecordId, 'sec-1');
  assert.equal(arbeitnow[0].geographyScope, 'international_labeled');

  const jobicy = normalizeJobicyJobs({
    lastUpdate: '2026-12-23T05:50:45+00:00',
    jobs: [{
      id: 170778,
      jobTitle: 'Senior Backend Engineer',
      companyName: 'Lemon.io',
      jobGeo: 'Anywhere',
      jobLevel: 'Senior',
      pubDate: '2026-12-23T05:50:45+00:00',
      salaryMin: 100000,
      salaryMax: 140000,
      salaryCurrency: 'USD',
      url: 'https://jobicy.com/jobs/170778',
      jobIndustry: ['Software'],
    }],
  }, { collectedAt });
  assert.equal(jobicy.length, 1);
  assert.equal(jobicy[0].salaryMin, 100000);
  assert.equal(jobicy[0].salaryMax, 140000);
  assert.equal(jobicy[0].currencyCode, 'USD');

  const esco = normalizeEscoOccupations({
    _embedded: {
      results: [{ uri: 'http://data.europa.eu/esco/occupation/f2b15a0e', title: 'software developer', className: 'Occupation' }],
    },
  }, { collectedAt });
  assert.equal(esco.length, 1);
  assert.equal(esco[0].sourceKey, 'eu-esco-taxonomy');

  const wb = normalizeWorldBankIndicators([
    { lastupdated: '2026-12-16' },
    [{ indicator: { id: 'SL.UEM.TOTL.ZS', value: 'Unemployment' }, country: { id: 'VN', value: 'Viet Nam' }, date: '2025', value: 1.523 }],
  ], { collectedAt });
  assert.equal(wb.lastUpdated, '2026-12-16T00:00:00.000Z');
  assert.equal(wb.indicators[0].value, 1.523);
});

test('[PURE UNIT] cross-source deduplication preserves provenance and partial provider failure never mixes synthetic data', async () => {
  const fp = computeDedupFingerprint({ companyName: 'Acme Corp', title: 'Backend Engineer', locationLabel: 'Remote' });
  const dedup = summarizeCrossSourceDuplicates([
    { sourceKey: 'remotive-remote-jobs', dedupFingerprint: fp },
    { sourceKey: 'jobicy-remote-jobs', dedupFingerprint: fp },
  ]);
  assert.equal(dedup.duplicateGroups, 1);
  assert.equal(dedup.crossSourceOverlapCount, 2);

  const mockProviders = [
    {
      id: 'good',
      category: 'job_postings',
      source: { sourceKey: 'good-src', refreshCadence: 'daily', attributionText: 'Good Source' },
      async fetch() {
        return {
          httpStatus: 200,
          durationMs: 12,
          attempts: 1,
          rawCount: 1,
          collectedAt: '2026-12-23T08:00:00.000Z',
          records: [{
            sourceKey: 'good-src',
            externalRecordId: '1',
            domainTrack: 'software_engineering',
            careerLevel: 'senior',
            freshnessStatus: 'known',
            skillsRaw: ['JavaScript'],
            dedupFingerprint: fp,
          }],
        };
      },
    },
    {
      id: 'failing',
      category: 'job_postings',
      source: { sourceKey: 'bad-src', refreshCadence: 'daily', attributionText: 'Bad Source' },
      async fetch() {
        const err = new Error('Simulated 429');
        err.code = 'PROVIDER_RATE_LIMITED';
        err.httpStatus = 429;
        throw err;
      },
    },
  ];

  const sync = await runMarketProviderSync({ providers: mockProviders });
  assert.equal(sync.dataMode, 'real');
  assert.equal(sync.syntheticMixed, false);
  assert.equal(sync.providersSucceeded, 1);
  assert.equal(sync.providersFailed, 1);
  assert.equal(sync.totals.jobRecords, 1);
  assert.equal(sync.providerResults[1].status, 'TEMPORARILY_UNAVAILABLE');
});

// Titles and categories taken from live Remotive, Arbeitnow and Jobicy responses (2026-12-24).
test('[PURE UNIT] IT scope follows the source category first and explicit IT titles otherwise', () => {
  const inScope = [
    ['Senior DevOps Engineer (f/m/d)', ['Ground Systems']],
    ['Computer Radar Software Engineer for Drone Systems (m/w/d)', ['Engineering']],
    ['Senior Agent Platform Engineer (f/m/d)', ['AI & Data Transformation']],
    ['Principal Cyber Strategy & Architecture Consultant (m/w/d)', ['IT Security']],
    ['Manager Data & Analytics (f/m/d)', ['Ground Systems']],
    ['AI Scientist', ['Data Science &amp; Analytics']],
    ['Cyber Security Intern (contract)', ['Cybersecurity']],
    ['Tier III Service Desk Engineer', ['Information Technology']],
    ['Full-Stack Developer', ['Software Development']],
    ['Tech Lead Full-Stack Rails Engineer', []],
    ['Engineering Manager, Reddit Perspectives', ['Software Engineering']],
    ['Principal Architect', ['Software Development']],
    ['Working Student – Data Engineering & MLOps (m/f/d)', ['Engineering']],
    ['Backup & Recovery Engineer', ['Infrastructure & DevOps']],
    ['Application Security Specialist', ['All Departments']],
  ];
  const outOfScope = [
    ['Health and Safety Engineer (m/f/d)', ['Operations']],
    ['Senior Flight Dynamics Engineer (All Genders)', ['Flight Science']],
    ['Senior Radar Signal Processing Engineer (All Genders)', ['C-UAS']],
    ['Senior Fixed Assets & Lease Accountant (m/f/d)', ['Finance']],
    ['Relentlessly Curious Payments Operations Specialist', ['Finance']],
    ['Freelance Writer', ['Writing']],
    ['Customer Service Representative', ['Customer Service']],
    ['Senior SEO & GEO Manager (w/m/d)', ['Marketing']],
    ['Computational Biologist', ['Data Science & Analytics']],
    ['Regional Vice President, Sales – Enterprise AI', ['Sales']],
    ['Associate General Counsel, Tech Transactions', ['Legal & Compliance']],
    ['Staff Product Manager, Billing, Identity & Marketplace', ['Product & Operations']],
    ['Product Designer (f/m/d)', ['Ground Systems']],
    ['Werkstudent Social Media & Content Creation', ['People']],
  ];
  for (const [title, categories] of inScope) assert.equal(classifyItRole(title, categories).isItRole, true, title);
  for (const [title, categories] of outOfScope) assert.equal(classifyItRole(title, categories).isItRole, false, title);
});

test('[PURE UNIT] short feed fields are entity-decoded and rejected postings are reported', async () => {
  const jobs = [
    { id: 1, jobTitle: 'Backend Developer &amp; DevOps&hellip;', companyName: 'Smith &amp; Co', jobGeo: 'APAC &#8211; Remote', jobIndustry: ['Software Engineering'], url: 'https://jobicy.com/jobs/1' },
    { id: 2, jobTitle: 'Account Executive', companyName: 'Corp', jobIndustry: ['Sales'], url: 'https://jobicy.com/jobs/2' },
  ];
  const adapter = createJobicyAdapter({ fetchImpl: async () => new Response(JSON.stringify({ jobs }), { status: 200 }) });
  const result = await adapter.fetch({ limit: 5 });
  assert.deepEqual([result.records[0].title, result.records[0].companyName, result.records[0].locationLabel], ['Backend Developer & DevOps…', 'Smith & Co', 'APAC – Remote']);
  assert.deepEqual(result.rejectedExternalIds, ['2']);
  assert.equal(result.snapshotComplete, false);
  // feed-level lastUpdate must not overwrite per-job sourceUpdatedAt.
  assert.equal(result.records[0].sourceUpdatedAt, null);
  assert.equal(WORLDBANK_SOURCE.geographyScope, null);
});

test('persistMarketSyncToDb handles updates without forced reactivation, reconciles skills safely, and deactivates absent jobs only on complete snapshots', async () => {
  const state = {
    sources: new Map(),
    roles: new Map(),
    jobs: new Map(), // key: `${sourceId}:${extId}`
    skills: new Map(), // key: `${jobId}` -> Set<skillId>
    reports: new Map(),
    reportSources: new Map(),
    deactivated: [],
    absentReconciled: [],
    nextId: 1,
  };
  const fakeRepo = {
    withTransaction: (fn) => fn({}),
    async findActivePlatformAdminId() { return 1; },
    async findDataSourceRecordByKey(_tx, key) { return state.sources.has(key) ? { id: state.sources.get(key), status: state.statuses?.get(key) ?? 'verified_active' } : null; },
    async updateDataSourceNameIfMatches() {},
    async insertDataSource(_tx, { sourceKey }) { const id = state.nextId++; state.sources.set(sourceKey, id); return id; },
    async findCanonicalRoleByCodeOrName(_tx, { code }) { return state.roles.get(code) ?? null; },
    async insertCanonicalRole(_tx, { code }) { const id = state.nextId++; state.roles.set(code, id); return id; },
    async listActiveSkillTerms() { return [{ id: 10, term: 'Node.js', name: 'Node.js' }, { id: 11, term: 'React', name: 'React' }]; },
    async findJobPostingId(_tx, { dataSourceId, externalRecordId }) { return state.jobs.get(`${dataSourceId}:${externalRecordId}`)?.id ?? null; },
    async insertJobPosting(_tx, { dataSourceId, job }) {
      const id = state.nextId++;
      state.jobs.set(`${dataSourceId}:${job.externalRecordId}`, { id, dataSourceId, externalRecordId: job.externalRecordId, isActive: 1, title: job.title });
      state.skills.set(id, new Set());
    },
    async updateJobPosting(_tx, { id, job }) {
      const entry = [...state.jobs.values()].find((j) => j.id === id);
      if (entry) {
        entry.title = job.title;
        if (job.isActive === false || job.explicitStatus === 'inactive' || job.explicitStatus === 'expired') {
          entry.isActive = 0;
        }
      }
    },
    async deleteStaleJobPostingSkills(_tx, { jobPostingId, keepSkillIds }) {
      const keep = new Set(keepSkillIds);
      const set = state.skills.get(jobPostingId);
      if (!set) return 0;
      let removed = 0;
      for (const id of [...set]) {
        if (!keep.has(id)) { set.delete(id); removed += 1; }
      }
      return removed;
    },
    async insertJobPostingSkillIgnore(_tx, { dataSourceId, externalRecordId, skillId }) {
      const entry = state.jobs.get(`${dataSourceId}:${externalRecordId}`);
      if (entry) state.skills.get(entry.id)?.add(skillId);
    },
    async deactivateJobPosting(_tx, { dataSourceId, externalRecordId }) {
      state.deactivated.push({ dataSourceId, externalRecordId });
      const entry = state.jobs.get(`${dataSourceId}:${externalRecordId}`);
      if (entry && entry.isActive === 1) { entry.isActive = 0; return 1; }
      return 0;
    },
    async deactivateAbsentProviderJobs(_tx, { dataSourceId, keepExternalIds }) {
      state.absentReconciled.push({ dataSourceId, keepExternalIds });
      const keep = new Set(keepExternalIds);
      let count = 0;
      for (const entry of state.jobs.values()) {
        if (entry.dataSourceId === dataSourceId && entry.isActive === 1 && !keep.has(entry.externalRecordId)) {
          entry.isActive = 0;
          count += 1;
        }
      }
      return count;
    },
    async findMarketReportByPublicId(_tx, publicId) { return state.reports.get(publicId) ?? null; },
    async updateMarketReport() {},
    async insertMarketReport(_tx, { publicId }) { const id = state.nextId++; state.reports.set(publicId, id); return id; },
    async findMarketReportSource(_tx, { reportId, dataSourceId }) { return state.reportSources.get(`${reportId}:${dataSourceId}`) ?? null; },
    async updateMarketReportSourceCount() {},
    async insertMarketReportSource(_tx, { reportId, dataSourceId, count }) { state.reportSources.set(`${reportId}:${dataSourceId}`, count); },
  };

  // First sync: partial provider (snapshotComplete: false) inserts job-1 (Node.js) and job-2 (React).
  // Pre-seed partial-src as verified_active (a newly found source starts as 'candidate').
  state.sources.set('partial-src', 1);
  const first = await persistMarketSyncToDb({
    repository: fakeRepo,
    syncResult: {
      dataMode: 'real',
      startedAt: '2026-12-26T00:00:00.000Z',
      completedAt: '2026-12-26T00:01:00.000Z',
      providerResults: [{
        provider: 'partial',
        category: 'job_postings',
        sourceKey: 'partial-src',
        ok: true,
        snapshotComplete: false,
        snapshotCompletenessReason: 'PARTIAL_FIRST_PAGE_ONLY',
        rejectedExternalIds: ['bad-9'],
        refreshCadence: 'daily',
        attributionText: 'Partial',
      }],
      totals: { jobRecords: 2, freshnessUnknownCount: 0 },
      trackCounts: {}, levelCounts: {}, dedupSummary: {}, indicatorRecords: [], taxonomyRecords: [],
      jobRecords: [
        { sourceKey: 'partial-src', externalRecordId: 'job-1', title: 'Node Dev', roleCode: 'be', roleName: 'BE', domainTrack: 'software_engineering', careerLevel: 'mid', geographyScope: 'vn_eligible_remote', freshnessStatus: 'known', matchText: 'Node.js', skillsRaw: ['Node.js'], collectedAt: '2026-12-26T00:00:00.000Z' },
        { sourceKey: 'partial-src', externalRecordId: 'job-2', title: 'React Dev', roleCode: 'fe', roleName: 'FE', domainTrack: 'software_engineering', careerLevel: 'mid', geographyScope: 'vn_eligible_remote', freshnessStatus: 'known', matchText: 'React', skillsRaw: ['React'], collectedAt: '2026-12-26T00:00:00.000Z' },
      ],
    },
  });
  assert.equal(first.jobsInserted, 2);
  assert.equal(first.staleDeactivationSkippedProviders.length, 1);
  assert.equal(state.absentReconciled.length, 0);

  // Manually deactivate job-2 to simulate manual moderation/removal.
  const srcId = state.sources.get('partial-src');
  const job1 = state.jobs.get(`${srcId}:job-1`);
  const job2 = state.jobs.get(`${srcId}:job-2`);
  job2.isActive = 0;

  // Second sync: job-1 changes skill to React (Node.js pruned); job-2 updated must stay inactive (no forced is_active=1).
  // Third job-3 has NO skill payload (absent) -> existing skills untouched.
  const second = await persistMarketSyncToDb({
    repository: fakeRepo,
    syncResult: {
      dataMode: 'real',
      startedAt: '2026-12-26T01:00:00.000Z',
      completedAt: '2026-12-26T01:01:00.000Z',
      providerResults: [{
        provider: 'partial',
        category: 'job_postings',
        sourceKey: 'partial-src',
        ok: true,
        snapshotComplete: false,
        snapshotCompletenessReason: 'PARTIAL_FIRST_PAGE_ONLY',
        rejectedExternalIds: [],
        refreshCadence: 'daily',
        attributionText: 'Partial',
      }],
      totals: { jobRecords: 2, freshnessUnknownCount: 0 },
      trackCounts: {}, levelCounts: {}, dedupSummary: {}, indicatorRecords: [], taxonomyRecords: [],
      jobRecords: [
        { sourceKey: 'partial-src', externalRecordId: 'job-1', title: 'React Dev Updated', roleCode: 'fe', roleName: 'FE', domainTrack: 'software_engineering', careerLevel: 'mid', geographyScope: 'vn_eligible_remote', freshnessStatus: 'known', matchText: 'React', skillsRaw: ['React'], collectedAt: '2026-12-26T01:00:00.000Z' },
        { sourceKey: 'partial-src', externalRecordId: 'job-2', title: 'React Dev Inactive', roleCode: 'fe', roleName: 'FE', domainTrack: 'software_engineering', careerLevel: 'mid', geographyScope: 'vn_eligible_remote', freshnessStatus: 'known', collectedAt: '2026-12-26T01:00:00.000Z' },
      ],
    },
  });
  assert.equal(second.jobsUpdated, 2);
  assert.deepEqual([...state.skills.get(job1.id)], [11], 'stale Node.js skill must be pruned');
  assert.equal(job2.isActive, 0, 'updateJobPosting must not reactivate manually deactivated job');

  // Third sync: failed provider never reconciles; complete snapshot deactivates absent jobs strictly within its source.
  const third = await persistMarketSyncToDb({
    repository: fakeRepo,
    syncResult: {
      dataMode: 'real',
      startedAt: '2026-12-26T02:00:00.000Z',
      completedAt: '2026-12-26T02:01:00.000Z',
      providerResults: [{
        provider: 'partial',
        category: 'job_postings',
        sourceKey: 'partial-src',
        ok: true,
        snapshotComplete: true,
        seenExternalIds: ['job-2'],
        rejectedExternalIds: [],
        refreshCadence: 'daily',
        attributionText: 'Complete',
      }],
      totals: { jobRecords: 0, freshnessUnknownCount: 0 },
      trackCounts: {}, levelCounts: {}, dedupSummary: {}, indicatorRecords: [], taxonomyRecords: [],
      jobRecords: [],
    },
  });
  assert.equal(third.jobsDeactivated, 1);
  assert.equal(job1.isActive, 0);
  assert.equal(state.absentReconciled.length, 1);

  // Verify SQL repository updateJobPosting never hardcodes is_active = 1.
  const sqls = [];
  const realRepo = createMarketSyncRepository({
    dbGateway: {
      withTransaction: (fn) => fn({
        execute: async (sql, params) => { sqls.push({ sql, params }); return [{ affectedRows: 1 }]; },
      }),
    },
  });
  await realRepo.withTransaction(async (tx) => {
    await realRepo.updateJobPosting(tx, { id: 1, job: { title: 'T' }, roleId: null, collectedAtUtc: null, sourcePublishedAtUtc: null, sourceUpdatedAtUtc: null });
    await realRepo.deactivateAbsentProviderJobs(tx, { dataSourceId: 7, keepExternalIds: ['a', 'b'] });
  });
  assert.doesNotMatch(sqls[0].sql, /is_active\s*=\s*1/iu);
  assert.match(sqls[1].sql, /data_source_id = \? AND external_record_id IS NOT NULL AND is_active = 1/iu);
});
