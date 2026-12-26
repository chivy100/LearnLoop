import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import Tabs from '../components/ui/tabs.jsx';
import { useEffect, useState } from 'react';
import { Sparkles, Tags } from 'lucide-react';
import { marketApi } from '../api/market.js';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import AiModeBadge from '../components/ui/ai-mode-badge.jsx';
import Button from '../components/ui/button.jsx';
import { Card } from '../components/ui/card.jsx';
import DataTable from '../components/ui/data-table.jsx';
import Dialog from '../components/ui/dialog.jsx';
import EmptyState from '../components/ui/empty-state.jsx';
import Input from '../components/ui/input.jsx';
import PageHeader from '../components/ui/page-header.jsx';
import StatusNotice from '../components/ui/status-notice.jsx';
import { KpiStrip } from '../components/ui/data-viz.jsx';
import { SkeletonTable } from '../components/ui/skeleton.jsx';
import { useAuth } from '../auth/AuthProvider.jsx';
import { t } from '../i18n/locale.js';
import {
  CONFIDENCE_TIER_LABELS, IT_DOMAIN_LABELS, PROPOSAL_KIND_LABELS, PROPOSAL_ORIGIN_LABELS, SUGGESTED_ACTION_LABELS, SUGGESTION_EXPLANATIONS,
} from '../components/ui/code-labels.js';

const TRACK_LABELS = {
  software_engineering: t('Kỹ thuật phần mềm'),
  ai_data: t('AI & Dữ liệu'),
  cloud_infrastructure: t('Đám mây & Hạ tầng'),
  qa_conditional: t('Kiểm thử chất lượng'),
  cybersecurity_conditional: t('An ninh mạng'),
};

export default function TaxonomyPage() {
  const { platformRoles = [] } = useAuth();
  const isAdmin = platformRoles.includes('platform_admin');
  const [activeTab, setActiveTab] = useState('catalog');
  const [catalog, setCatalog] = useState(null);
  const [proposals, setProposals] = useState([]);
  const list = useListQuery('createdAt');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);

  const [aliasSkillId, setAliasSkillId] = useState('');
  const [alias, setAlias] = useState('');
  const [requirement, setRequirement] = useState({ canonicalRoleId: '', canonicalSkillId: '', importanceTier: 'core_required', weightPct: '1' });
  const [proposal, setProposal] = useState({ proposalKind: 'new_skill', proposedTerm: '', targetSkillId: '' });
  const [proposalTracks, setProposalTracks] = useState({});
  const [role, setRole] = useState({ code: '', name: '', domainTrack: 'software_engineering' });
  const [skill, setSkill] = useState({ code: '', name: '', category: '' });
  const [aiTermsInput, setAiTermsInput] = useState('');
  const [aiResult, setAiResult] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);

  async function load() {
    setError(null);
    try {
      const [nextCatalog, nextProposals] = await Promise.all([marketApi.taxonomy(), marketApi.pendingTaxonomyProposals({ params: list.params })]);
      setCatalog(nextCatalog);
      setProposals(nextProposals);
    } catch (next) {
      setError(next);
    }
  }

  useEffect(() => { if (isAdmin) void load(); }, [isAdmin, list.params]);

  async function submit(event, kind) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null); setNotice('');
    try {
      if (kind === 'role') {
        if (role.id) await marketApi.updateRole(role.id, { name: role.name, domainTrack: role.domainTrack });
        else await marketApi.createRole(role);
      } else if (kind === 'skill') {
        if (skill.id) await marketApi.updateSkill(skill.id, { name: skill.name, category: skill.category || null });
        else await marketApi.createSkill(skill);
      } else if (kind === 'alias') {
        await marketApi.addAlias({ canonicalSkillId: aliasSkillId, alias });
      } else if (kind === 'requirement') {
        await marketApi.addRequirement({ ...requirement, weightPct: Number(requirement.weightPct) });
      } else {
        // Only an alias points at an existing skill; the API rejects the field on the other kinds.
        const { targetSkillId, ...term } = proposal;
        await marketApi.createTaxonomyProposal(term.proposalKind === 'alias_to_skill' ? { ...term, targetSkillId } : term);
      }
      setNotice(
        kind === 'alias' ? t('Đã tạo tên gọi thay thế.')
          : kind === 'requirement' ? t('Đã thêm yêu cầu vai trò – kỹ năng.')
            : kind === 'proposal' ? t('Đã đưa đề xuất vào hàng đợi duyệt thủ công.')
              : t('Đã lưu danh mục kỹ năng.'),
      );
      setRole({ code: '', name: '', domainTrack: 'software_engineering' });
      setSkill({ code: '', name: '', category: '' });
      setAlias('');
      setProposal({ proposalKind: 'new_skill', proposedTerm: '', targetSkillId: '' });
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function review(proposalId, decision) {
    const item = proposals.find((entry) => entry.id === proposalId);
    if (!item || busy) return;
    setBusy(true); setError(null);
    try {
      const input = { decision };
      if (item.proposalKind === 'new_role') input.domainTrack = proposalTracks[item.id] || '';
      await marketApi.reviewTaxonomyProposal(proposalId, input);
      setNotice(decision === 'approve' ? t('Đã phê duyệt đề xuất.') : t('Đã từ chối đề xuất.'));
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function executeConfirm() {
    if (!confirmAction || busy) return;
    const action = confirmAction;
    setConfirmAction(null);
    setBusy(true); setError(null);
    try {
      if (action.kind === 'deprecate_role') {
        await marketApi.deprecateTerm('role', action.item.id);
        setNotice(t('Đã ngừng dùng vai trò {name}; các tham chiếu lịch sử vẫn được giữ lại.', { name: action.item.name }));
      } else if (action.kind === 'deprecate_skill') {
        await marketApi.deprecateTerm('skill', action.item.id);
        setNotice(t('Đã ngừng dùng kỹ năng {name}; các tham chiếu lịch sử vẫn được giữ lại.', { name: action.item.name }));
      } else if (action.kind === 'delete_alias') {
        await marketApi.deleteAlias(action.item.id);
        setNotice(t('Đã xóa tên gọi thay thế.'));
      } else if (action.kind === 'delete_req') {
        await marketApi.deleteRequirement({ canonicalRoleId: action.item.canonicalRoleId, canonicalSkillId: action.item.canonicalSkillId });
        setNotice(t('Đã xóa yêu cầu vai trò – kỹ năng.'));
      }
      await load();
    } catch (next) { setError(next); } finally { setBusy(false); }
  }

  async function requestAiSuggestions(event) {
    event.preventDefault();
    if (aiBusy) return;
    const terms = [...new Set(aiTermsInput.split(/[,\n]+/u).map((entry) => entry.trim()).filter(Boolean))];
    if (!terms.length) { setAiResult(null); setNotice(t('Hãy nhập ít nhất một thuật ngữ để lấy gợi ý.')); return; }
    setAiBusy(true); setError(null); setNotice('');
    try {
      const result = await marketApi.suggestTaxonomyProposals(terms);
      setAiResult(result);
      setNotice(t('Gợi ý luôn cần người quản trị rà soát trước khi tạo đề xuất.'));
    } catch (next) { setError(next); } finally { setAiBusy(false); }
  }

  function applySuggestionToProposalForm(suggestion) {
    // An alternative name attaches to a skill only: for a career role the reviewer picks the skill.
    if (suggestion.suggestedAction === 'MAP_ALIAS') {
      const targetSkillId = suggestion.targetKind === 'SKILL' ? String(suggestion.targetCanonicalId) : '';
      setProposal({ proposalKind: 'alias_to_skill', proposedTerm: suggestion.rawTerm, targetSkillId });
    } else if (suggestion.suggestedAction === 'NEW_CANONICAL_IT') {
      const proposalKind = suggestion.targetKind === 'ROLE' ? 'new_role' : 'new_skill';
      setProposal({ proposalKind, proposedTerm: suggestion.proposedName || suggestion.rawTerm, targetSkillId: '' });
    } else return;
    setActiveTab('proposals');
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

  if (!isAdmin) {
    return (
      <Card className="state-card">
        <h1>{t('Yêu cầu quyền Quản trị nền tảng')}</h1>
        <p className="muted-copy mt-2">{t('Màn hình này chỉ dành cho Quản trị viên nền tảng.')}</p>
      </Card>
    );
  }

  const roleColumns = [
    { key: 'name', label: t('Tên vai trò'), rowHeader: true },
    { key: 'code', label: t('Mã'), cellClassName: 'font-mono text-xs text-text-secondary' },
    { key: 'domainTrack', label: t('Nhóm ngành'), render: (item) => TRACK_LABELS[item.domainTrack] || item.domainTrack },
    {
      key: 'actions',
      label: t('Thao tác'),
      render: (item) => (
        <div className="flex gap-1.5">
          <Button variant="quiet" type="button" disabled={busy} onClick={() => { setRole({ id: item.id, code: item.code, name: item.name, domainTrack: item.domainTrack }); setActiveTab('manage'); }}>{t('Sửa')}</Button>
          <Button variant="quiet" type="button" disabled={busy} onClick={() => setConfirmAction({ kind: 'deprecate_role', item, title: t('Ngừng dùng vai trò "{name}"?', { name: item.name }), desc: t('Các tham chiếu lịch sử vẫn được bảo toàn.') })}>{t('Ngừng dùng')}</Button>
        </div>
      ),
    },
  ];

  const skillColumns = [
    { key: 'name', label: t('Tên kỹ năng'), rowHeader: true },
    { key: 'code', label: t('Mã'), cellClassName: 'font-mono text-xs text-text-secondary' },
    { key: 'category', label: t('Danh mục'), render: (item) => item.category || t('CNTT tổng quát') },
    {
      key: 'actions',
      label: t('Thao tác'),
      render: (item) => (
        <div className="flex gap-1.5">
          <Button variant="quiet" type="button" disabled={busy} onClick={() => { setSkill({ id: item.id, code: item.code, name: item.name, category: item.category }); setActiveTab('manage'); }}>{t('Sửa')}</Button>
          <Button variant="quiet" type="button" disabled={busy} onClick={() => setConfirmAction({ kind: 'deprecate_skill', item, title: t('Ngừng dùng kỹ năng "{name}"?', { name: item.name }), desc: t('Các tham chiếu lịch sử vẫn được bảo toàn.') })}>{t('Ngừng dùng')}</Button>
        </div>
      ),
    },
  ];

  const aliasColumns = [
    { key: 'alias', label: t('Tên gọi thay thế'), rowHeader: true },
    { key: 'target', label: t('Kỹ năng chuẩn'), render: (item) => catalog?.skills.find((s) => s.id === item.canonicalSkillId)?.name || t('Kỹ năng đã ngừng dùng') },
    {
      key: 'actions',
      label: t('Thao tác'),
      render: (item) => (
        <Button variant="quiet" type="button" disabled={busy} onClick={() => setConfirmAction({ kind: 'delete_alias', item, title: t('Xóa tên gọi "{alias}"?', { alias: item.alias }), desc: t('Hành động này sẽ gỡ liên kết ánh xạ khỏi kỹ năng chuẩn.') })}>{t('Xóa')}</Button>
      ),
    },
  ];

  const reqColumns = [
    { key: 'role', label: t('Vai trò'), rowHeader: true, render: (item) => catalog?.roles.find((r) => r.id === item.canonicalRoleId)?.name || t('Vai trò') },
    { key: 'skill', label: t('Kỹ năng'), render: (item) => catalog?.skills.find((s) => s.id === item.canonicalSkillId)?.name || t('Kỹ năng') },
    { key: 'tier', label: t('Mức độ'), render: (item) => item.importanceTier === 'core_required' ? t('Cốt lõi') : t('Khuyến nghị') },
    { key: 'weightPct', label: t('Trọng số (%)'), numeric: true, render: (item) => `${item.weightPct}%` },
    {
      key: 'actions',
      label: t('Thao tác'),
      render: (item) => (
        <Button variant="quiet" type="button" disabled={busy} onClick={() => setConfirmAction({ kind: 'delete_req', item, title: t('Xóa yêu cầu vai trò – kỹ năng?'), desc: t('Liên kết này sẽ được gỡ khỏi danh mục chuẩn.') })}>{t('Xóa')}</Button>
      ),
    },
  ];

  return (
    <div className="market-source-page ll-enter">
      <PageHeader
        eyebrow={t('Quản trị danh mục chuẩn')}
        title={t('Vai trò & kỹ năng IT')}
        description={t('Quản lý danh mục vai trò, kỹ năng, tên gọi thay thế và duyệt đề xuất thuật ngữ mới.')}
      />

      <CanonicalErrorAlert error={error} onRetry={load} />
      {notice && <StatusNotice variant="success" onDismiss={() => setNotice('')}>{notice}</StatusNotice>}

      {catalog && (
        <KpiStrip
          items={[
            { key: 'roles', label: t('Vai trò chuẩn'), value: catalog.roles.length, icon: Tags },
            { key: 'skills', label: t('Kỹ năng chuẩn'), value: catalog.skills.length, icon: Tags, tone: 'success' },
            { key: 'aliases', label: t('Tên gọi thay thế'), value: catalog.aliases.length, icon: Tags },
            { key: 'pending', label: t('Đề xuất chờ duyệt'), value: proposals.length, icon: Sparkles, tone: proposals.length > 0 ? 'warning' : 'success' },
          ]}
        />
      )}

      <Tabs
        label={t('Phân mục quản trị kỹ năng')}
        value={activeTab}
        onChange={setActiveTab}
        items={[['catalog', t('Danh mục hiện có')], ['proposals', t('Đề xuất ({length})', { length: proposals.length })], ['manage', t('Thêm & chỉnh sửa')], ['assist', t('Gợi ý thông minh')]]}
      />

      {!catalog ? (
        <SkeletonTable rows={5} cols={4} />
      ) : activeTab === 'catalog' ? (
        <div className="grid gap-6">
          <section><h2 className="text-lg font-semibold text-teal-900 mb-3">{t('Vai trò chuẩn')}</h2><DataTable caption={t('Vai trò chuẩn')} columns={roleColumns} rows={catalog.roles} emptyMessage={t('Chưa có vai trò nào.')} /></section>
          <section><h2 className="text-lg font-semibold text-teal-900 mb-3">{t('Kỹ năng chuẩn')}</h2><DataTable caption={t('Kỹ năng chuẩn')} columns={skillColumns} rows={catalog.skills} emptyMessage={t('Chưa có kỹ năng nào.')} /></section>
          <section><h2 className="text-lg font-semibold text-teal-900 mb-3">{t('Tên gọi thay thế')}</h2><DataTable caption={t('Tên gọi thay thế')} columns={aliasColumns} rows={catalog.aliases} emptyMessage={t('Chưa có tên gọi thay thế nào.')} /></section>
          <section><h2 className="text-lg font-semibold text-teal-900 mb-3">{t('Yêu cầu vai trò – kỹ năng')}</h2><DataTable caption={t('Yêu cầu vai trò – kỹ năng')} columns={reqColumns} rows={catalog.requirements} getRowKey={(item) => `${item.canonicalRoleId}-${item.canonicalSkillId}`} emptyMessage={t('Chưa có yêu cầu nào.')} /></section>
        </div>
      ) : activeTab === 'proposals' ? (
        <div className="grid gap-5">
          <Card className="market-source-list">
            <h2 className="mt-0">{t('Đề xuất đang chờ duyệt')}</h2>
            <ListControls list={list} label={t('Tìm đề xuất từ vựng')} filters={[['kind', t('Loại đề xuất'), { new_skill: t('Kỹ năng mới'), new_role: t('Vai trò mới'), alias_to_skill: t('Tên gọi thay thế') }]]} sorts={[['createdAt', t('Thời điểm tạo')], ['term', t('Thuật ngữ')]]} pagination={proposals.pagination} />
            {proposals.length === 0 ? (
              <EmptyState compact title={t('Không có đề xuất nào đang chờ')} description={t('Các thuật ngữ mới gửi lên sẽ hiển thị tại đây để duyệt thủ công.')} />
            ) : (
              <div className="grid gap-3 mt-4">
                {proposals.map((item) => (
                  <div key={item.id} className="rounded-xl border border-hairline p-4 grid gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-ink">{item.proposedTerm}</strong>
                        <p className="text-xs text-muted mt-0.5">{PROPOSAL_KIND_LABELS[item.proposalKind] || item.proposalKind} · {PROPOSAL_ORIGIN_LABELS[item.originType] || item.originType}</p>
                      </div>
                      <span className="status-pill status-validated">{t('Chờ duyệt')}</span>
                    </div>
                    {item.proposalKind === 'new_role' && (
                      <label className="field max-w-xs">
                        <span>{t('Nhóm ngành IT')}</span>
                        <select id={`proposal-track-${item.id}`} name={`proposalTrack_${item.id}`} value={proposalTracks[item.id] || ''} onChange={(e) => setProposalTracks({ ...proposalTracks, [item.id]: e.target.value })}>
                          <option value="">{t('Chọn nhóm trước khi duyệt')}</option>
                          <option value="software_engineering">{t('Kỹ thuật phần mềm')}</option>
                          <option value="ai_data">{t('AI & Dữ liệu')}</option>
                          <option value="cloud_infrastructure">{t('Đám mây & Hạ tầng')}</option>
                        </select>
                      </label>
                    )}
                    <div className="button-row">
                      <Button type="button" disabled={busy || (item.proposalKind === 'new_role' && !proposalTracks[item.id])} onClick={() => review(item.id, 'approve')}>{t('Phê duyệt')}</Button>
                      <Button type="button" variant="danger" disabled={busy} onClick={() => review(item.id, 'reject')}>{t('Từ chối')}</Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="market-source-editor">
            <h2>{t('Gửi đề xuất mới')}</h2>
            <form className="market-source-form-grid mt-4" onSubmit={(e) => submit(e, 'proposal')}>
              <label className="field">{t('Loại đề xuất')}<select id="tax-proposal-kind" name="proposalKind" value={proposal.proposalKind} onChange={(e) => setProposal({ ...proposal, proposalKind: e.target.value, targetSkillId: '' })}><option value="new_skill">{t('Kỹ năng mới')}</option><option value="new_role">{t('Vai trò mới')}</option><option value="alias_to_skill">{t('Tên gọi thay thế')}</option></select></label>
              {proposal.proposalKind === 'alias_to_skill' && (
                <label className="field">{t('Kỹ năng chuẩn')}<select id="tax-proposal-skill" name="targetSkillId" required value={proposal.targetSkillId} onChange={(e) => setProposal({ ...proposal, targetSkillId: e.target.value })}><option value="">{t('Chọn kỹ năng')}</option>{catalog.skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              )}
              <label className="field">{t('Thuật ngữ đề xuất')}<Input id="tax-proposal-term" name="proposedTerm" required maxLength={150} value={proposal.proposedTerm} onChange={(e) => setProposal({ ...proposal, proposedTerm: e.target.value })} /></label>
              <div className="flex items-end"><Button type="submit" disabled={busy || (proposal.proposalKind === 'alias_to_skill' && !proposal.targetSkillId)}>{t('Gửi duyệt')}</Button></div>
            </form>
          </Card>
        </div>
      ) : activeTab === 'manage' ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card className="market-source-editor">
            <h2>{role.id ? t('Chỉnh sửa vai trò') : t('Thêm vai trò')}</h2>
            <form className="market-source-form" onSubmit={(e) => submit(e, 'role')}>
              <label className="field">{t('Mã')}<Input id="tax-role-code" name="roleCode" required maxLength={80} disabled={Boolean(role.id)} value={role.code} onChange={(e) => setRole({ ...role, code: e.target.value })} /></label>
              <label className="field">{t('Tên hiển thị')}<Input id="tax-role-name" name="roleName" required maxLength={150} value={role.name} onChange={(e) => setRole({ ...role, name: e.target.value })} /></label>
              <label className="field">{t('Nhóm ngành IT')}<select id="tax-role-track" name="roleDomainTrack" value={role.domainTrack} onChange={(e) => setRole({ ...role, domainTrack: e.target.value })}><option value="software_engineering">{t('Kỹ thuật phần mềm')}</option><option value="ai_data">{t('AI & Dữ liệu')}</option><option value="cloud_infrastructure">{t('Đám mây & Hạ tầng')}</option></select></label>
              <div className="button-row">
                <Button type="submit" disabled={busy}>{role.id ? t('Lưu vai trò') : t('Tạo vai trò')}</Button>
                {role.id && <Button type="button" variant="quiet" onClick={() => setRole({ code: '', name: '', domainTrack: 'software_engineering' })}>{t('Hủy sửa')}</Button>}
              </div>
            </form>
          </Card>

          <Card className="market-source-editor">
            <h2>{skill.id ? t('Chỉnh sửa kỹ năng') : t('Thêm kỹ năng')}</h2>
            <form className="market-source-form" onSubmit={(e) => submit(e, 'skill')}>
              <label className="field">{t('Mã')}<Input id="tax-skill-code" name="skillCode" required maxLength={80} disabled={Boolean(skill.id)} value={skill.code} onChange={(e) => setSkill({ ...skill, code: e.target.value })} /></label>
              <label className="field">{t('Tên hiển thị')}<Input id="tax-skill-name" name="skillName" required maxLength={150} value={skill.name} onChange={(e) => setSkill({ ...skill, name: e.target.value })} /></label>
              <label className="field">{t('Danh mục')}<Input id="tax-skill-category" name="skillCategory" maxLength={80} value={skill.category || ''} onChange={(e) => setSkill({ ...skill, category: e.target.value })} /></label>
              <div className="button-row">
                <Button type="submit" disabled={busy}>{skill.id ? t('Lưu kỹ năng') : t('Tạo kỹ năng')}</Button>
                {skill.id && <Button type="button" variant="quiet" onClick={() => setSkill({ code: '', name: '', category: '' })}>{t('Hủy sửa')}</Button>}
              </div>
            </form>
          </Card>

          <Card className="market-source-editor">
            <h2>{t('Thêm tên gọi thay thế')}</h2>
            <form className="market-source-form" onSubmit={(e) => submit(e, 'alias')}>
              <label className="field">{t('Kỹ năng chuẩn')}<select id="tax-alias-skill" name="aliasSkillId" required value={aliasSkillId} onChange={(e) => setAliasSkillId(e.target.value)}><option value="">{t('Chọn kỹ năng')}</option>{catalog.skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label className="field">{t('Tên gọi thay thế')}<Input id="tax-alias-name" name="alias" required maxLength={150} value={alias} onChange={(e) => setAlias(e.target.value)} /></label>
              <Button type="submit" disabled={busy || !aliasSkillId}>{t('Thêm tên gọi')}</Button>
            </form>
          </Card>

          <Card className="market-source-editor">
            <h2>{t('Gắn yêu cầu kỹ năng theo vai trò')}</h2>
            <form className="market-source-form" onSubmit={(e) => submit(e, 'requirement')}>
              <label className="field">{t('Vai trò')}<select id="tax-req-role" name="requirementRoleId" required value={requirement.canonicalRoleId} onChange={(e) => setRequirement({ ...requirement, canonicalRoleId: e.target.value })}><option value="">{t('Chọn vai trò')}</option>{catalog.roles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <label className="field">{t('Kỹ năng')}<select id="tax-req-skill" name="requirementSkillId" required value={requirement.canonicalSkillId} onChange={(e) => setRequirement({ ...requirement, canonicalSkillId: e.target.value })}><option value="">{t('Chọn kỹ năng')}</option>{catalog.skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              <div className="market-source-form-grid">
                <label className="field">{t('Mức độ')}<select id="tax-req-tier" name="requirementImportanceTier" value={requirement.importanceTier} onChange={(e) => setRequirement({ ...requirement, importanceTier: e.target.value })}><option value="core_required">{t('Cốt lõi')}</option><option value="nice_to_have">{t('Khuyến nghị')}</option></select></label>
                <label className="field">{t('Trọng số (%)')}<Input id="tax-req-weight" name="requirementWeightPct" required type="number" min="0" max="100" step="0.01" value={requirement.weightPct} onChange={(e) => setRequirement({ ...requirement, weightPct: e.target.value })} /></label>
              </div>
              <Button type="submit" disabled={busy || !requirement.canonicalRoleId || !requirement.canonicalSkillId}>{t('Thêm yêu cầu')}</Button>
            </form>
          </Card>
        </div>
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
              {t('Thuật ngữ thô (phân cách bằng dấu phẩy hoặc xuống dòng)')}
              <Input id="tax-ai-terms" name="aiTermsInput" required maxLength={1000} placeholder={t('Ví dụ: JS, MLOps Engineer')} value={aiTermsInput} onChange={(e) => setAiTermsInput(e.target.value)} />
            </label>
            <Button type="submit" disabled={aiBusy || busy}>{aiBusy ? t('Đang kiểm tra…') : t('Lấy gợi ý')}</Button>
          </form>
          {aiResult?.status === 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW' && (
            aiResult.suggestions?.length ? (
              <div className="grid gap-3 mt-5">
                {aiResult.suggestions.map((item) => (
                  <div className="rounded-xl border border-hairline p-4 grid gap-2" key={item.rawTerm}>
                    <p className="text-sm"><strong>{item.rawTerm}</strong> · {SUGGESTED_ACTION_LABELS[item.suggestedAction] || item.suggestedAction} · {IT_DOMAIN_LABELS[item.itDomain] || item.itDomain} · {CONFIDENCE_TIER_LABELS[item.confidenceTier] || item.confidenceTier}</p>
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

      <Dialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || t('Xác nhận thao tác')}
        description={confirmAction?.desc || ''}
        onClose={() => setConfirmAction(null)}
        footer={
          <div className="button-row">
            <Button type="button" variant="secondary" onClick={() => setConfirmAction(null)}>{t('Hủy')}</Button>
            <Button type="button" variant="danger" disabled={busy} onClick={() => { void executeConfirm(); }}>{t('Xác nhận')}</Button>
          </div>
        }
      >
        <p className="text-sm text-text-secondary">{t('Vui lòng kiểm tra kỹ trước khi tiếp tục.')}</p>
      </Dialog>
    </div>
  );
}
