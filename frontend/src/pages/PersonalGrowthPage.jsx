import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.jsx';
import { employerOnly } from './dashboard-model.js';
import { growthApi } from '../api/growth.js';
import { getCanonicalRoles, getCanonicalSkills } from '../api/taxonomy.js';
import PageHeader from '../components/ui/page-header.jsx';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import ConfirmDeleteDialog from '../components/ConfirmDeleteDialog.jsx';
import { t } from '../i18n/locale.js';
import ProfileSection from '../features/growth/ProfileSection.jsx';
import GoalsSection from '../features/growth/GoalsSection.jsx';
import SkillsSection from '../features/growth/SkillsSection.jsx';
import GapAnalysisSection from '../features/growth/GapAnalysisSection.jsx';
import RoadmapSection from '../features/growth/RoadmapSection.jsx';
import JournalSection from '../features/growth/JournalSection.jsx';
import SkillChecksSection from '../features/growth/SkillChecksSection.jsx';
import { savedWarnings, VERIFICATION_LABELS, makeAttemptKey, GOAL_STATUS_LABELS, SKILL_LEVEL_LABELS } from '../features/growth/growth-shared.js';
import Toast from '../components/ui/toast.jsx';

const sections = [
  ['profile', t('Hồ sơ')],
  ['goals', t('Mục tiêu nghề nghiệp')],
  ['skills', t('Kỹ năng & minh chứng')],
  ['gap-analysis', t('Phân tích khoảng trống')],
  ['roadmap', t('Lộ trình học')],
  ['journals', t('Nhật ký riêng tư')],
  ['skill-checks', t('Tự đánh giá kỹ năng')],
];

const IMPORTANCE_LABELS = Object.freeze({ core_required: t('Cốt lõi'), nice_to_have: t('Khuyến nghị') });
const CONFIDENCE_LABELS = Object.freeze({ high: t('Cao'), medium: t('Trung bình'), low: t('Thấp'), none: t('Chưa có') });
const GAP_STATUS_LABELS = Object.freeze({ missing: t('Chưa có trong hồ sơ'), partially_met: t('Tự khai báo, chưa có minh chứng') });
const EMPTY = { profile: null, goals: [], skills: [], roadmaps: [], journals: [], gap: null };

function routeSection(pathname) {
  const segment = pathname.split('/').filter(Boolean)[1];
  return sections.some(([key]) => key === segment) ? segment : 'profile';
}

export default function PersonalGrowthPage() {
  const location = useLocation();
  const { activeOrganizationPublicId, orgContexts } = useAuth();
  const noGapAnalysis = employerOnly(orgContexts);
  const section = routeSection(location.pathname);
  const [state, setState] = useState(EMPTY);
  const goalList = useListQuery('updatedAt', 'desc');
  const skillList = useListQuery('name');
  const roadmapList = useListQuery('updatedAt', 'desc');
  const journalList = useListQuery('createdAt', 'desc');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({});
  const [consents, setConsents] = useState({});
  const [roadmapItems, setRoadmapItems] = useState({});
  const [editingJournalId, setEditingJournalId] = useState(null);
  const [editingGoalId, setEditingGoalId] = useState(null);
  const [editingEvidenceId, setEditingEvidenceId] = useState(null);
  const [evidenceEditForm, setEvidenceEditForm] = useState({});
  const [canonicalRoles, setCanonicalRoles] = useState([]);
  const [taxonomyError, setTaxonomyError] = useState(false);
  const [canonicalSkills, setCanonicalSkills] = useState([]);
  const rolesLoadedRef = useRef(false);
  const skillsLoadedRef = useRef(false);
  const goalsLoadedRef = useRef(false);
  const [goalOptions, setGoalOptions] = useState([]);
  const [selectedSkillId, setSelectedSkillId] = useState('');
  const selectedSkillIdRef = useRef('');
  selectedSkillIdRef.current = selectedSkillId;
  const [checkData, setCheckData] = useState(null);
  const [checkAnswers, setCheckAnswers] = useState({});
  const [attemptResult, setAttemptResult] = useState(null);
  const resultRef = useRef(null);
  const [attemptKey, setAttemptKey] = useState(makeAttemptKey);
  const [checkBusy, setCheckBusy] = useState(false);
  const [expandedSkillId, setExpandedSkillId] = useState('');
  const expandedSkillIdRef = useRef('');
  expandedSkillIdRef.current = expandedSkillId;
  const [evidencesBySkill, setEvidencesBySkill] = useState({});
  const [skillsPagination, setSkillsPagination] = useState(null);
  const [selectedRoadmapId, setSelectedRoadmapId] = useState('');
  const selectedRoadmapIdRef = useRef('');
  selectedRoadmapIdRef.current = selectedRoadmapId;
  const [roadmapsPagination, setRoadmapsPagination] = useState(null);

  const loadEvidencesForSkill = useCallback(async (skillId) => {
    if (!skillId) return;
    const { items } = await growthApi.listSkillEvidences(skillId);
    setEvidencesBySkill((current) => ({ ...current, [skillId]: items || [] }));
  }, []);

  const loadItemsForRoadmap = useCallback(async (roadmapId) => {
    if (!roadmapId) return;
    const { items } = await growthApi.listRoadmapItems(roadmapId);
    setRoadmapItems((current) => ({ ...current, [roadmapId]: items || [] }));
  }, []);

  const loadMoreSkills = useCallback(async () => {
    if (!skillsPagination?.hasNext || !skillsPagination?.nextCursor || busy) return;
    setBusy(true); setError(null);
    try {
      const { items, pagination } = await growthApi.listSkills({ cursor: skillsPagination.nextCursor });
      setState((s) => ({ ...s, skills: [...s.skills, ...(items || [])] }));
      setSkillsPagination(pagination);
    } catch (requestError) { setError(requestError); }
    finally { setBusy(false); }
  }, [skillsPagination, busy]);

  const loadMoreRoadmaps = useCallback(async () => {
    if (!roadmapsPagination?.hasNext || !roadmapsPagination?.nextCursor || busy) return;
    setBusy(true); setError(null);
    try {
      const { items, pagination } = await growthApi.listRoadmaps({ cursor: roadmapsPagination.nextCursor });
      setState((s) => ({ ...s, roadmaps: [...s.roadmaps, ...(items || [])] }));
      setRoadmapsPagination(pagination);
    } catch (requestError) { setError(requestError); }
    finally { setBusy(false); }
  }, [roadmapsPagination, busy]);

  const loadSkillCheck = useCallback(async (skillId) => {
    if (!skillId) { setCheckData(null); return; }
    setCheckBusy(true); setError(null);
    try {
      const data = await growthApi.getSkillCheck(skillId);
      setCheckData(data);
    } catch (requestError) {
      setCheckData(null);
      setError(requestError);
    } finally {
      setCheckBusy(false);
    }
  }, []);

  const load = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      if (section === 'profile') {
        const data = await growthApi.getProfile();
        setState((s) => ({ ...s, profile: data }));
        setForm((current) => ({
          ...current,
          headline: data?.headline ?? '',
          bio: data?.bio ?? '',
          headlineVisibility: data?.headlineVisibility ?? 'private',
          bioVisibility: data?.bioVisibility ?? 'private',
        }));
      }
      if (section === 'goals') {
        const data = await growthApi.listGoals({ params: goalList.params });
        setState((s) => ({ ...s, goals: data || [] }));
        // The approved lists change rarely, so they are read once per visit and not after every save.
        if (!rolesLoadedRef.current) {
          try { setCanonicalRoles(await getCanonicalRoles()); rolesLoadedRef.current = true; setTaxonomyError(false); }
          catch { setCanonicalRoles([]); setTaxonomyError(true); }
        }
      }
      if (section === 'skills') {
        const { items, pagination } = await growthApi.listSkills({ params: skillList.params });
        const list = items || [];
        setState((s) => ({ ...s, skills: list }));
        setSkillsPagination(pagination);
        if (!skillsLoadedRef.current) {
          try { setCanonicalSkills(await getCanonicalSkills()); skillsLoadedRef.current = true; setTaxonomyError(false); }
          catch { setCanonicalSkills([]); setTaxonomyError(true); }
        }
        const currentExpanded = expandedSkillIdRef.current;
        const nextSkillId = list.some((skill) => skill.id === currentExpanded) ? currentExpanded : '';
        setExpandedSkillId(nextSkillId);
        if (nextSkillId) await loadEvidencesForSkill(nextSkillId);
      }
      if (section === 'gap-analysis' && !noGapAnalysis) {
        const data = await growthApi.getGapAnalysis();
        setState((s) => ({ ...s, gap: data }));
      }
      if (section === 'roadmap') {
        const { items, pagination } = await growthApi.listRoadmaps({ params: roadmapList.params });
        const list = items || [];
        setState((s) => ({ ...s, roadmaps: list }));
        setRoadmapsPagination(pagination);
        // Goals only fill the optional picker, so the roadmap list still shows if they cannot be read.
        if (!goalsLoadedRef.current) {
          try { setGoalOptions(await growthApi.listGoals() || []); goalsLoadedRef.current = true; } catch { setGoalOptions([]); }
        }
        const currentRoadmap = selectedRoadmapIdRef.current;
        const nextRoadmapId = list.some((roadmap) => roadmap.id === currentRoadmap) ? currentRoadmap : (list[0]?.id ?? '');
        setSelectedRoadmapId(nextRoadmapId);
        if (nextRoadmapId) await loadItemsForRoadmap(nextRoadmapId);
      }
      if (section === 'journals') {
        const data = await growthApi.listJournals({ params: journalList.params });
        setState((s) => ({ ...s, journals: data || [] }));
      }
      if (section === 'skill-checks') {
        const { items } = await growthApi.listSkills();
        const data = (items || []).filter((skill) => !skill.archivedAt);
        setState((s) => ({ ...s, skills: data }));
        const querySkillId = new URLSearchParams(location.search).get('skillId');
        const currentSelected = selectedSkillIdRef.current;
        const nextSkillId = data.some((skill) => skill.id === querySkillId)
          ? querySkillId
          : (data.some((skill) => skill.id === currentSelected) ? currentSelected : (data[0]?.id ?? ''));
        setSelectedSkillId(nextSkillId);
        if (nextSkillId) await loadSkillCheck(nextSkillId);
        else setCheckData(null);
      }
    } catch (requestError) { setError(requestError); }
    finally { setBusy(false); }
  }, [section, location.search, loadSkillCheck, loadEvidencesForSkill, loadItemsForRoadmap, goalList.params, skillList.params, roadmapList.params, journalList.params, noGapAnalysis]);

  // Sections share one draft object, so a draft must not follow the person into another section.
  useEffect(() => {
    goalsLoadedRef.current = false;
    setNotice('');
    setForm({});
    setTaxonomyError(false);
    setEditingGoalId(null);
    setEditingJournalId(null);
    setEditingEvidenceId(null);
  }, [section]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (attemptResult) resultRef.current?.focus();
  }, [attemptResult]);

  async function submitSkillCheck(event) {
    event.preventDefault();
    if (checkBusy || !checkData?.check || !selectedSkillId) return;
    setCheckBusy(true); setError(null); setNotice('');
    try {
      const answers = checkData.check.questions.map((question) => ({
        questionId: question.id,
        optionId: checkAnswers[question.id] ?? '',
      }));
      const data = await growthApi.submitSkillCheckAttempt(
        checkData.check.code,
        { userSkillId: selectedSkillId, answers },
        { idempotencyKey: attemptKey },
      );
      setAttemptResult(data);
      if (data?.userSkill?.id && data?.userSkill?.verificationStatus) {
        setState((s) => ({
          ...s,
          skills: s.skills.map((skill) => (skill.id === data.userSkill.id
            ? { ...skill, verificationStatus: data.userSkill.verificationStatus }
            : skill)),
        }));
      }
      setNotice(data?.replayed ? t('Đã tải lại kết quả lượt làm bài trước đó.') : t('Đã nộp bài Tự đánh giá kỹ năng.'));
      await loadSkillCheck(selectedSkillId);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setCheckBusy(false);
    }
  }

  async function afterDelete() {
    setDeleteTarget(null);
    setEditingGoalId(null);
    setEditingEvidenceId(null);
    setError(null);
    setNotice(t('Đã xóa.'));
    await load();
  }

  function clearFields(...names) {
    setForm((current) => Object.fromEntries(Object.entries(current).filter(([name]) => !names.includes(name))));
  }

  /** `done` clears only the form that was saved: other half-written forms on the page stay as they are. */
  async function submit(event, action, done = null, reload = load) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null); setNotice('');
    try {
      const warning = savedWarnings(await action());
      setNotice(warning ? `${t('Đã lưu thay đổi.')} ${warning}` : t('Đã lưu thay đổi.'));
      done?.();
      await reload();
    } catch (requestError) { setError(requestError); }
    finally { setBusy(false); }
  }

  async function refreshConsents(journalId) {
    try {
      const rows = await growthApi.listJournalConsents(journalId);
      setConsents((current) => ({ ...current, [journalId]: rows }));
    } catch (requestError) { setError(requestError); }
  }

  function field(name, label, type = 'text', required = false, limits = {}) {
    const fieldName = `personal_growth_${name}`;
    return (
      <label className="field" key={name}>
        <span>{label}</span>
        {type === 'textarea' ? (
          <textarea
            {...limits}
            name={fieldName}
            value={form[name] ?? ''}
            required={required}
            onChange={(e) => setForm({ ...form, [name]: e.target.value })}
          />
        ) : (
          <input
            {...limits}
            name={fieldName}
            type={type}
            value={form[name] ?? ''}
            required={required}
            onChange={(e) => setForm({ ...form, [name]: e.target.value })}
          />
        )}
      </label>
    );
  }

  const skillDistribution = useMemo(() => {
    const counts = { verified: 0, assessed: 0, self_reported: 0 };
    for (const skill of state.skills.filter((item) => !item.archivedAt)) {
      if (skill.verificationStatus === 'verified') counts.verified += 1;
      else if (skill.verificationStatus === 'assessed') counts.assessed += 1;
      else counts.self_reported += 1;
    }
    return [
      { key: 'verified', label: t('Đã duyệt minh chứng'), value: counts.verified, tone: 'success' },
      { key: 'assessed', label: t('Đã tự đánh giá kỹ năng'), value: counts.assessed, tone: 'info' },
      { key: 'self_reported', label: t('Tự khai báo'), value: counts.self_reported, tone: 'neutral' },
    ];
  }, [state.skills]);

  // Coming from the gap analysis, the milestone name is already filled in.
  const plannedTitle = location.state?.itemTitle;
  useEffect(() => {
    if (plannedTitle) setForm((current) => ({ ...current, itemTitle: String(plannedTitle).slice(0, 200) }));
  }, [location.key, plannedTitle]);

  const gapChartItems = useMemo(() => (state.gap?.items || []).map((item) => {
    const isMet = item.status === 'met' || item.evidenceState === 'verified';
    return {
      key: item.canonicalSkillId,
      label: item.name,
      value: Number(item.weightPct) || 0,
      displayValue: `${item.weightPct}%, ${IMPORTANCE_LABELS[item.importance] || item.importance}`,
      tone: isMet ? 'success' : item.status === 'missing' ? 'danger' : item.status === 'partially_met' ? 'warning' : null,
      sublabel: t('{value}. Độ tin cậy: {value2}{value3}', { value: GAP_STATUS_LABELS[item.status] ?? t('Trạng thái minh chứng: {value}', { value: VERIFICATION_LABELS[item.evidenceState] || item.evidenceState }), value2: CONFIDENCE_LABELS[item.confidence] || item.confidence, value3: '' }),
    };
  }), [state.gap]);

  return (
    <div className="growth-workspace ll-enter">
      <PageHeader
        eyebrow={t('Phát triển cá nhân')}
        title={t('Hồ sơ & kỹ năng')}
        description={t('Quản lý mục tiêu nghề nghiệp, theo dõi kỹ năng, lưu minh chứng thực tế và tiến bộ theo lộ trình cá nhân.')}
        helpTo="/help"
      />

      <nav aria-label={t('Điều hướng phát triển cá nhân')} className="ll-pill-tabs">
        {sections.filter(([key]) => !(noGapAnalysis && key === 'gap-analysis')).map(([key, label]) => (
          <Link
            key={key}
            className={`ll-pill-tab ${section === key ? 'is-active' : ''}`}
            aria-current={section === key ? 'page' : undefined}
            to={`/growth/${key}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      <CanonicalErrorAlert error={error} onRetry={() => { void load(); }} />
      <ConfirmDeleteDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} onDeleted={afterDelete} />
      {notice && <Toast onDismiss={() => setNotice('')}>{notice}</Toast>}

      {section === 'profile' && (
        <ProfileSection
          busy={busy}
          field={field}
          form={form}
          setForm={setForm}
          state={state}
          submit={submit}
        />
      )}

      {section === 'goals' && <ListControls list={goalList} label={t('Tìm trong mục tiêu')} filters={[['status', t('Trạng thái'), GOAL_STATUS_LABELS]]} sorts={[['updatedAt', t('Lần cập nhật')], ['targetDate', t('Ngày mục tiêu')], ['role', t('Vai trò')]]} pagination={state.goals.pagination} />}
      {section === 'goals' && (
        <GoalsSection
          askDelete={setDeleteTarget}
          searching={Boolean(goalList.q)}
          busy={busy}
          canonicalRoles={canonicalRoles}
          rolesLoading={!rolesLoadedRef.current && !taxonomyError}
          clearFields={clearFields}
          editingGoalId={editingGoalId}
          field={field}
          form={form}
          setEditingGoalId={setEditingGoalId}
          setForm={setForm}
          state={state}
          submit={submit}
          taxonomyError={taxonomyError}
        />
      )}

      {section === 'skills' && <ListControls list={skillList} label={t('Tìm trong kỹ năng')} filters={[['proficiencyLevel', t('Trình độ'), SKILL_LEVEL_LABELS], ['verificationStatus', t('Xác minh'), VERIFICATION_LABELS]]} sorts={[['name', t('Tên')], ['level', t('Trình độ')], ['createdAt', t('Thời điểm tạo')]]} pagination={skillsPagination} />}
      {section === 'skills' && (
        <SkillsSection
          askDelete={setDeleteTarget}
          searching={Boolean(skillList.q)}
          activeOrganizationPublicId={activeOrganizationPublicId}
          busy={busy}
          canonicalSkills={canonicalSkills}
          clearFields={clearFields}
          taxonomyError={taxonomyError}
          editingEvidenceId={editingEvidenceId}
          evidenceEditForm={evidenceEditForm}
          error={error}
          evidencesBySkill={evidencesBySkill}
          expandedSkillId={expandedSkillId}
          field={field}
          form={form}
          loadEvidencesForSkill={loadEvidencesForSkill}
          loadMoreSkills={loadMoreSkills}
          setEditingEvidenceId={setEditingEvidenceId}
          setError={setError}
          setEvidenceEditForm={setEvidenceEditForm}
          setExpandedSkillId={setExpandedSkillId}
          setForm={setForm}
          skillDistribution={skillDistribution}
          skillsPagination={skillsPagination}
          state={state}
          submit={submit}
        />
      )}

      {section === 'gap-analysis' && noGapAnalysis && (
        <p className="text-sm text-ink">{t('Tài khoản đối tác tuyển dụng không dùng phân tích khoảng trống kỹ năng.')}</p>
      )}

      {section === 'gap-analysis' && !noGapAnalysis && (
        <GapAnalysisSection
          busy={busy}
          gapChartItems={gapChartItems}
          state={state}
        />
      )}

      {section === 'roadmap' && <ListControls list={roadmapList} label={t('Tìm trong lộ trình')} sorts={[['updatedAt', t('Lần cập nhật')], ['createdAt', t('Thời điểm tạo')], ['title', t('Tiêu đề')]]} pagination={roadmapsPagination} />}
      {section === 'roadmap' && (
        <RoadmapSection
          askDelete={setDeleteTarget}
          searching={Boolean(roadmapList.q)}
          busy={busy}
          clearFields={clearFields}
          field={field}
          form={form}
          goalOptions={goalOptions}
          loadItemsForRoadmap={loadItemsForRoadmap}
          loadMoreRoadmaps={loadMoreRoadmaps}
          roadmapItems={roadmapItems}
          roadmapsPagination={roadmapsPagination}
          selectedRoadmapId={selectedRoadmapId}
          setError={setError}
          setForm={setForm}
          setSelectedRoadmapId={setSelectedRoadmapId}
          state={state}
          submit={submit}
        />
      )}

      {section === 'journals' && <ListControls list={journalList} label={t('Tìm trong nhật ký')} sorts={[['createdAt', t('Thời điểm tạo')], ['updatedAt', t('Lần cập nhật')], ['title', t('Tiêu đề')]]} pagination={state.journals.pagination} />}
      {section === 'journals' && (
        <JournalSection
          activeOrganizationPublicId={activeOrganizationPublicId}
          searching={Boolean(journalList.q)}
          busy={busy}
          clearFields={clearFields}
          consents={consents}
          editingJournalId={editingJournalId}
          field={field}
          form={form}
          onJournalDeleted={async (journalId) => {
            if (editingJournalId === journalId) setEditingJournalId(null);
            setError(null);
            setNotice(t('Đã xóa bài viết.'));
            await load();
          }}
          refreshConsents={refreshConsents}
          setEditingJournalId={setEditingJournalId}
          setForm={setForm}
          state={state}
          submit={submit}
        />
      )}

      {section === 'skill-checks' && (
        <SkillChecksSection
          attemptResult={attemptResult}
          busy={busy}
          checkAnswers={checkAnswers}
          checkBusy={checkBusy}
          checkData={checkData}
          loadSkillCheck={loadSkillCheck}
          resultRef={resultRef}
          selectedSkillId={selectedSkillId}
          setAttemptKey={setAttemptKey}
          setAttemptResult={setAttemptResult}
          setCheckAnswers={setCheckAnswers}
          setCheckData={setCheckData}
          setSelectedSkillId={setSelectedSkillId}
          state={state}
          submitSkillCheck={submitSkillCheck}
        />
      )}
    </div>
  );
}
