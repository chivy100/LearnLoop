import { useEffect, useState } from 'react';
import { Sparkles, Tags } from 'lucide-react';
import { marketApi } from '../api/market.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import AiModeBadge from '../components/ui/ai-mode-badge.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import DataTable from '../components/ui/data-table.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import Input from '../components/ui/input.jsx';
import ListControls from '../components/ui/list-controls.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import RevealPanel from '../components/ui/reveal-panel.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import Tabs from '../components/ui/tabs.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { KpiStrip } from '../components/ui/data-viz.jsx';
import { SkeletonKpiStrip, SkeletonTable } from '../components/ui/skeleton.jsx';
import { t } from '../i18n/locale.js';
import {
  CONFIDENCE_TIER_LABELS, IT_DOMAIN_LABELS, SUGGESTED_ACTION_LABELS, SUGGESTION_EXPLANATIONS,
} from '../components/ui/code-labels.js';
import ChangeDialog from '../features/taxonomy/ChangeDialog.jsx';
import ProposalCard from '../features/taxonomy/ProposalCard.jsx';
import { CHANGE_LABELS, OPEN_TRACKS, TIER_LABELS, TRACK_LABELS, existingTermMessage, matchesSearch } from '../features/taxonomy/proposal-model.js';
import Toast from '../components/ui/toast.jsx';

const EMPTY_DRAFT = Object.freeze({ proposalKind: 'new_skill', proposedTerm: '', code: '', category: '', domainTrack: '', targetSkillId: '', targetRoleId: '', importanceTier: '', weightPct: '' });
const NEW_KINDS = Object.freeze(['new_skill', 'new_role', 'alias_to_skill', 'add_requirement']);
const SENT = t('Đã gửi đề xuất. Thay đổi áp dụng sau khi một Quản trị viên nền tảng khác phê duyệt.');

/** Only the fields the chosen kind takes; the server refuses any other. */
function proposalPayload(draft) {
  const { proposalKind, proposedTerm, code, category, domainTrack, targetSkillId, targetRoleId, importanceTier, weightPct } = draft;
  if (proposalKind === 'alias_to_skill') return { proposalKind, proposedTerm, targetSkillId };
  if (proposalKind === 'add_requirement') return { proposalKind, targetRoleId, targetSkillId, importanceTier, weightPct: Number(weightPct) };
  const base = { proposalKind, proposedTerm, ...(code.trim() ? { code: code.trim() } : {}) };
  if (proposalKind === 'new_skill') return { ...base, ...(category.trim() ? { category: category.trim() } : {}) };
  return { ...base, ...(domainTrack ? { domainTrack } : {}) };
}

export default function TaxonomyPage() {
  const [activeTab, setActiveTab] = useState('catalog');
  const [catalog, setCatalog] = useState(null);
  const [pending, setPending] = useState([]);
  const [decided, setDecided] = useState([]);
  const [queue, setQueue] = useState('pending');
  const list = useListQuery('createdAt');
  const [search, setSearch] = useState('');
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [changeRequest, setChangeRequest] = useState(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  // The form another tab sends the person to; a new object each time, so pressing twice reveals it again.
  const [revealed, setRevealed] = useState(null);
  const [aiTermsInput, setAiTermsInput] = useState('');
  const [aiResult, setAiResult] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);

  async function load() {
    setError(null);
    try {
      const [nextCatalog, nextPending, nextDecided] = await Promise.all([
        marketApi.taxonomyAdmin(),
        marketApi.taxonomyProposals({ view: 'pending', params: list.params }),
        marketApi.taxonomyProposals({ view: 'decided' }),
      ]);
      setCatalog(nextCatalog);
      setPending(nextPending);
      setDecided(nextDecided);
    } catch (next) {
      setError(next);
    }
  }

  useEffect(() => { void load(); }, [list.params]);

  /** Runs one write, reports it and reads the page again, also after a refusal so it shows the current state. */
  async function act(run, message) {
    if (busy) return false;
    setBusy(true); setActionError(null); setNotice('');
    try {
      await run();
      setNotice(message);
      await load();
      return true;
    } catch (next) {
      setActionError(next);
      return false;
    } finally { setBusy(false); }
  }

  async function sendDraft(event) {
    event.preventDefault();
    if (await act(() => marketApi.createTaxonomyProposal(proposalPayload(draft)), SENT)) {
      setDraft({ ...EMPTY_DRAFT, proposalKind: draft.proposalKind });
      setRevealed(null);
    }
  }

  async function sendChange(payload) {
    if (await act(() => marketApi.createTaxonomyProposal(payload), SENT)) setChangeRequest(null);
  }

  const review = (item, decision) => act(
    () => marketApi.reviewTaxonomyProposal(item.id, decision),
    decision.decision === 'approve' ? t('Đã phê duyệt đề xuất.') : t('Đã từ chối đề xuất.'),
  );
  const withdraw = (item) => act(() => marketApi.withdrawTaxonomyProposal(item.id), t('Đã rút đề xuất.'));
  const openChange = (proposalKind, item, label, target) => { setActionError(null); setChangeRequest({ proposalKind, item, label, target }); };

  async function requestAiSuggestions(event) {
    event.preventDefault();
    if (aiBusy) return;
    const terms = [...new Set(aiTermsInput.split(/[,\n]+/u).map((entry) => entry.trim()).filter(Boolean))];
    if (!terms.length) { setAiResult(null); setNotice(t('Hãy nhập ít nhất một thuật ngữ để lấy gợi ý.')); return; }
    setAiBusy(true); setActionError(null); setNotice('');
    try {
      const result = await marketApi.suggestTaxonomyProposals(terms);
      setAiResult(result);
      setNotice(t('Gợi ý luôn cần người quản trị rà soát trước khi tạo đề xuất.'));
    } catch (next) { setActionError(next); } finally { setAiBusy(false); }
  }

  function applySuggestionToProposalForm(suggestion) {
    // An alternative name attaches to a skill only: for a career role the reviewer picks the skill.
    if (suggestion.suggestedAction === 'MAP_ALIAS') {
      const targetSkillId = suggestion.targetKind === 'SKILL' ? String(suggestion.targetCanonicalId) : '';
      setDraft({ ...EMPTY_DRAFT, proposalKind: 'alias_to_skill', proposedTerm: suggestion.rawTerm, targetSkillId });
    } else if (suggestion.suggestedAction === 'NEW_CANONICAL_IT') {
      const proposalKind = suggestion.targetKind === 'ROLE' ? 'new_role' : 'new_skill';
      setDraft({ ...EMPTY_DRAFT, proposalKind, proposedTerm: suggestion.proposedName || suggestion.rawTerm });
    } else return;
    setRevealed({ id: suggestion.rawTerm });
    setActiveTab('propose');
    setNotice(t('Đã chuyển gợi ý vào biểu mẫu đề xuất. Vui lòng rà soát và gửi thủ công.'));
  }

  function describeSuggestion(item) {
    if (item.suggestedAction !== 'MAP_ALIAS' || item.targetCanonicalId == null) {
      return SUGGESTION_EXPLANATIONS[item.suggestedAction] || item.rationale;
    }
    const sameId = (entry) => String(entry.id) === String(item.targetCanonicalId);
    if (item.targetKind === 'SKILL') {
      const skill = catalog.skills.find(sameId)?.name ?? t('Kỹ năng');
      return isExistingName(item)
        ? t('Đã có trong danh mục: kỹ năng “{skill}”.', { skill })
        : t('Từ này là tên gọi khác của kỹ năng “{skill}”.', { skill });
    }
    const role = catalog.roles.find(sameId)?.name ?? t('Vai trò');
    return isExistingName(item)
      ? t('Đã có trong danh mục: vai trò “{role}”.', { role })
      : t('Từ này gần với vai trò nghề “{role}”. Tên gọi thay thế chỉ gắn vào kỹ năng, nên người duyệt cần tự chọn kỹ năng đích.', { role });
  }

  // Nothing to propose when the term is already a name of the suggested entry.
  function isExistingName(item) {
    if (item.suggestedAction !== 'MAP_ALIAS') return false;
    const id = String(item.targetCanonicalId);
    const pool = item.targetKind === 'SKILL' ? catalog.skills : catalog.roles;
    const names = [pool.find((entry) => String(entry.id) === id)?.name];
    if (item.targetKind === 'SKILL') {
      names.push(...(catalog.aliases ?? []).filter((alias) => String(alias.canonicalSkillId) === id).map((alias) => alias.alias));
    }
    return names.some((name) => name?.toLowerCase() === item.rawTerm.toLowerCase());
  }

  const actionMessage = existingTermMessage(actionError);
  const activeRoles = (catalog?.roles ?? []).filter((item) => item.status === 'active');
  const activeSkills = (catalog?.skills ?? []).filter((item) => item.status === 'active');
  const roleName = (id) => catalog?.roles.find((entry) => entry.id === id)?.name ?? t('Vai trò');
  const skillName = (id) => catalog?.skills.find((entry) => entry.id === id)?.name ?? t('Kỹ năng');

  const statusColumn = (replacedKey, nameOf) => ({
    key: 'status',
    label: t('Trạng thái'),
    render: (item) => (item.status === 'active' ? t('Đang dùng')
      : item[replacedKey] ? t('Ngừng dùng, thay bằng {name}', { name: nameOf(item[replacedKey]) }) : t('Ngừng dùng')),
  });
  const entryActions = (family, targetKey) => ({
    key: 'actions',
    label: t('Đề xuất thay đổi'),
    render: (item) => (item.status === 'active' ? (
      <div className="flex gap-1.5">
        <Button variant="quiet" type="button" disabled={busy} onClick={() => openChange(`edit_${family}`, item, item.name, { [targetKey]: item.id })}>{t('Sửa')}</Button>
        <Button variant="quiet" type="button" disabled={busy} onClick={() => openChange(`retire_${family}`, item, item.name, { [targetKey]: item.id })}>{t('Ngừng dùng')}</Button>
      </div>
    ) : <Button variant="quiet" type="button" disabled={busy} onClick={() => openChange(`restore_${family}`, item, item.name, { [targetKey]: item.id })}>{t('Bật lại')}</Button>),
  });
  const code = { key: 'code', label: t('Mã'), cellClassName: 'font-mono text-xs text-text-secondary' };
  const roleColumns = [
    { key: 'name', label: t('Tên vai trò'), rowHeader: true }, code,
    { key: 'domainTrack', label: t('Nhóm ngành'), render: (item) => TRACK_LABELS[item.domainTrack] || item.domainTrack },
    statusColumn('replacedByRoleId', roleName), entryActions('role', 'targetRoleId'),
  ];
  const skillColumns = [
    { key: 'name', label: t('Tên kỹ năng'), rowHeader: true }, code,
    { key: 'category', label: t('Danh mục'), render: (item) => item.category || t('CNTT tổng quát') },
    statusColumn('replacedBySkillId', skillName), entryActions('skill', 'targetSkillId'),
  ];
  const aliasColumns = [
    { key: 'alias', label: t('Tên gọi thay thế'), rowHeader: true },
    { key: 'target', label: t('Kỹ năng chuẩn'), render: (item) => skillName(item.canonicalSkillId) },
    { key: 'actions', label: t('Đề xuất thay đổi'), render: (item) => <Button variant="quiet" type="button" disabled={busy} onClick={() => openChange('remove_alias', {}, item.alias, { aliasId: item.id })}>{t('Xóa')}</Button> },
  ];
  const reqColumns = [
    { key: 'role', label: t('Vai trò'), rowHeader: true, render: (item) => roleName(item.canonicalRoleId) },
    { key: 'skill', label: t('Kỹ năng'), render: (item) => skillName(item.canonicalSkillId) },
    { key: 'tier', label: t('Mức độ'), render: (item) => TIER_LABELS[item.importanceTier] ?? item.importanceTier },
    { key: 'weightPct', label: t('Trọng số (%)'), numeric: true, render: (item) => `${item.weightPct}%` },
    { key: 'actions', label: t('Đề xuất thay đổi'), render: (item) => <Button variant="quiet" type="button" disabled={busy} onClick={() => openChange('remove_requirement', {}, `${roleName(item.canonicalRoleId)} – ${skillName(item.canonicalSkillId)}`, { targetRoleId: item.canonicalRoleId, targetSkillId: item.canonicalSkillId })}>{t('Xóa')}</Button> },
  ];
  const tables = catalog && [
    ['roles', t('Vai trò chuẩn'), roleColumns, catalog.roles.filter((item) => matchesSearch(search, item.name, item.code))],
    ['skills', t('Kỹ năng chuẩn'), skillColumns, catalog.skills.filter((item) => matchesSearch(search, item.name, item.code, item.category))],
    ['aliases', t('Tên gọi thay thế'), aliasColumns, catalog.aliases.filter((item) => matchesSearch(search, item.alias, skillName(item.canonicalSkillId)))],
    ['requirements', t('Yêu cầu vai trò – kỹ năng'), reqColumns, catalog.requirements.filter((item) => matchesSearch(search, roleName(item.canonicalRoleId), skillName(item.canonicalSkillId)))],
  ];
  const set = (field) => (event) => setDraft({ ...draft, [field]: event.target.value });
  const skillSelect = (
    <label className="field"><span>{t('Kỹ năng chuẩn')}</span><select id="tax-proposal-skill" name="targetSkillId" required value={draft.targetSkillId} onChange={set('targetSkillId')}><option value="">{t('Chọn kỹ năng')}</option>{activeSkills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
  );
  const draftForm = catalog && (
    <Card className="market-source-editor">
      <h2>{t('Đề xuất mục mới')}</h2>
      <p className="fine-print">{t('Sửa, ngừng dùng, bật lại hoặc xóa: bấm nút ở dòng tương ứng trong thẻ Danh mục.')}</p>
      <form className="market-source-form" onSubmit={sendDraft}>
        <label className="field"><span>{t('Loại đề xuất')}</span><select id="tax-proposal-kind" name="proposalKind" value={draft.proposalKind} onChange={(event) => { setActionError(null); setDraft({ ...EMPTY_DRAFT, proposalKind: event.target.value }); }}>{NEW_KINDS.map((kind) => <option key={kind} value={kind}>{CHANGE_LABELS[kind]}</option>)}</select></label>
        {draft.proposalKind === 'add_requirement' ? (
          <>
            <label className="field"><span>{t('Vai trò')}</span><select id="tax-req-role" name="targetRoleId" required value={draft.targetRoleId} onChange={set('targetRoleId')}><option value="">{t('Chọn vai trò')}</option>{activeRoles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            {skillSelect}
            <label className="field"><span>{t('Mức độ')}</span><select id="tax-req-tier" name="importanceTier" required value={draft.importanceTier} onChange={set('importanceTier')}><option value="">{t('Chọn mức độ')}</option>{Object.entries(TIER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="field"><span>{t('Trọng số (%)')}</span><Input id="tax-req-weight" name="weightPct" required type="number" min="0" max="100" step="0.01" value={draft.weightPct} onChange={set('weightPct')} /></label>
          </>
        ) : (
          <>
            {draft.proposalKind === 'alias_to_skill' && skillSelect}
            <label className="field"><span>{draft.proposalKind === 'alias_to_skill' ? t('Tên gọi thay thế') : t('Tên hiển thị')}</span><Input id="tax-proposal-term" name="proposedTerm" required maxLength={150} value={draft.proposedTerm} onChange={set('proposedTerm')} /></label>
          </>
        )}
        {(draft.proposalKind === 'new_skill' || draft.proposalKind === 'new_role') && (
          <label className="field">
            <span>{t('Mã (tùy chọn)')}</span>
            <Input id="tax-proposal-code" name="code" maxLength={80} pattern="[a-z0-9]+([._\\-][a-z0-9]+)*" value={draft.code} onChange={set('code')} />
            <small>{t('Chữ thường không dấu, số và dấu . _ - ; ví dụ: machine-learning. Để trống thì mã được tạo từ tên.')}</small>
          </label>
        )}
        {draft.proposalKind === 'new_skill' && <label className="field"><span>{t('Danh mục')}</span><Input id="tax-proposal-category" name="category" maxLength={80} value={draft.category} onChange={set('category')} /></label>}
        {draft.proposalKind === 'new_role' && (
          <label className="field"><span>{t('Nhóm ngành IT')}</span><select id="tax-proposal-track" name="domainTrack" value={draft.domainTrack} onChange={set('domainTrack')}><option value="">{t('Để người duyệt chọn')}</option>{OPEN_TRACKS.map((value) => <option key={value} value={value}>{TRACK_LABELS[value]}</option>)}</select></label>
        )}
        {actionMessage && <p className="alert alert-error" role="alert">{actionMessage}</p>}
        <Button type="submit" disabled={busy}>{t('Gửi đề xuất')}</Button>
      </form>
    </Card>
  );
  const shown = queue === 'pending' ? pending : decided;

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Quản trị danh mục chuẩn')}
        title={t('Vai trò & kỹ năng IT')}
        description={t('Mọi thay đổi danh mục do một Quản trị viên nền tảng đề xuất và một người khác phê duyệt.')}
      />

      <CanonicalErrorAlert error={error} onRetry={load} />
      {actionError && !actionMessage && <CanonicalErrorAlert error={actionError} />}
      {/* The form and the dialog show this sentence beside their own button. */}
      {actionMessage && activeTab !== 'propose' && !changeRequest && <p className="alert alert-error" role="alert">{actionMessage}</p>}
      {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}

      {!catalog && !error && <SkeletonKpiStrip count={4} />}
      {catalog && (
        <KpiStrip
          items={[
            { key: 'roles', label: t('Vai trò chuẩn'), value: activeRoles.length, icon: Tags },
            { key: 'skills', label: t('Kỹ năng chuẩn'), value: activeSkills.length, icon: Tags, tone: 'success' },
            { key: 'aliases', label: t('Tên gọi thay thế'), value: catalog.aliases.length, icon: Tags },
            { key: 'pending', label: t('Đề xuất chờ duyệt'), value: pending.pagination?.total ?? pending.length, icon: Sparkles, tone: pending.length > 0 ? 'warning' : 'success' },
          ]}
        />
      )}

      <Tabs
        label={t('Phân mục quản trị kỹ năng')}
        value={activeTab}
        onChange={(next) => { setActionError(null); setActiveTab(next); }}
        items={[['catalog', t('Danh mục hiện có')], ['proposals', t('Đề xuất ({length})', { length: pending.pagination?.total ?? pending.length })], ['propose', t('Thêm mục mới')], ['assist', t('Gợi ý thông minh')]]}
      />

      {!catalog ? (
        <SkeletonTable rows={5} cols={4} />
      ) : activeTab === 'catalog' ? (
        <div className="grid gap-6">
          <label className="field max-w-md"><span>{t('Tìm trong danh mục')}</span><Input type="search" name="catalogSearch" maxLength={150} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          {tables.map(([key, title, columns, rows]) => (
            <section key={key}>
              <h2 className="text-xl font-semibold text-teal-900 mb-3">{title}</h2>
              <DataTable caption={title} columns={columns} rows={rows} getRowKey={(item) => item.id ?? `${item.canonicalRoleId}-${item.canonicalSkillId}`} emptyMessage={search.trim() ? t('Không có mục nào khớp.') : t('Chưa có mục nào.')} />
            </section>
          ))}
        </div>
      ) : activeTab === 'proposals' ? (
        <Card className="market-source-list">
          <Tabs label={t('Chọn danh sách đề xuất')} value={queue} onChange={setQueue} items={[['pending', t('Đang chờ')], ['decided', t('Lịch sử')]]} />
          {queue === 'pending' && <ListControls list={list} label={t('Tìm đề xuất từ vựng')} filters={[['kind', t('Loại đề xuất'), CHANGE_LABELS]]} sorts={[['createdAt', t('Thời điểm tạo')], ['term', t('Thuật ngữ')]]} pagination={pending.pagination} />}
          {shown.length === 0 ? (
            <EmptyState compact title={queue === 'pending' ? t('Không có đề xuất nào đang chờ') : t('Chưa có đề xuất nào được quyết định')} />
          ) : (
            <ul className="grid gap-3 mt-4 list-none p-0">
              {shown.map((item) => <ProposalCard key={item.id} item={item} busy={busy} onReview={review} onWithdraw={withdraw} />)}
            </ul>
          )}
        </Card>
      ) : activeTab === 'propose' ? (
        revealed ? <RevealPanel key={revealed.id}>{draftForm}</RevealPanel> : draftForm
      ) : (
        <Card className="market-source-editor">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>{t('Hỗ trợ phân loại thuật ngữ')}</h2>
            {aiResult && (
              <AiModeBadge
                aiMeta={aiResult.aiMeta ?? (aiResult.adapterMode ? { mode: aiResult.adapterMode, fallbackReason: aiResult.fallbackReason } : (aiResult.status === 'MANUAL_REVIEW_REQUIRED' ? { mode: 'fallback_deterministic', fallbackReason: aiResult.reason } : null))}
                showDetail
              />
            )}
          </div>
          <p className="fine-print">{t('Bắt buộc có người rà soát trước khi đưa vào danh mục chính thức.')}</p>
          <form className="market-source-form" onSubmit={requestAiSuggestions}>
            <label className="field">
              <span>{t('Thuật ngữ thô (phân cách bằng dấu phẩy hoặc xuống dòng)')}</span>
              <textarea id="tax-ai-terms" name="aiTermsInput" required rows={3} maxLength={1000} placeholder={t('Ví dụ: JS, MLOps Engineer')} value={aiTermsInput} onChange={(e) => setAiTermsInput(e.target.value)} />
            </label>
            <Button type="submit" disabled={aiBusy || busy}>{aiBusy ? t('Đang kiểm tra…') : t('Lấy gợi ý')}</Button>
          </form>
          {aiResult?.status === 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW' && (
            aiResult.suggestions?.length ? (
              <div className="grid gap-3 mt-5">
                {aiResult.suggestions.map((item) => (
                  <div className="rounded-xl border border-hairline p-4 grid gap-2" key={item.rawTerm}>
                    <p className="text-sm"><strong>{item.rawTerm}</strong><span className="ll-gap" />{SUGGESTED_ACTION_LABELS[item.suggestedAction] || item.suggestedAction}<span className="ll-gap" />{IT_DOMAIN_LABELS[item.itDomain] || item.itDomain}<span className="ll-gap" />{CONFIDENCE_TIER_LABELS[item.confidenceTier] || item.confidenceTier}</p>
                    <p className="fine-print mt-0">{describeSuggestion(item)}</p>
                    {item.suggestedAction !== 'OUT_OF_IT_SCOPE' && !isExistingName(item) && (
                      <div><Button type="button" variant="secondary" disabled={busy} onClick={() => applySuggestionToProposalForm(item)}>{t('Chuyển vào biểu mẫu đề xuất')}</Button></div>
                    )}
                  </div>
                ))}
              </div>
            ) : <p className="empty-state mt-4">{t('Không có gợi ý nào trả về.')}</p>
          )}
          {aiResult?.status === 'MANUAL_REVIEW_REQUIRED' && (
            <StatusNotice variant="warning" className="mt-4">
              {t('Cần rà soát thủ công cho: {value}. Hãy sử dụng mục Đề xuất.', { value: (aiResult.terms || []).join(', ') })}
            </StatusNotice>
          )}
        </Card>
      )}

      {changeRequest && catalog && (
        <ChangeDialog
          request={changeRequest}
          catalog={catalog}
          busy={busy}
          error={actionMessage}
          onSend={(payload) => { void sendChange(payload); }}
          onClose={() => { setActionError(null); setChangeRequest(null); }}
        />
      )}
    </div>
  );
}
