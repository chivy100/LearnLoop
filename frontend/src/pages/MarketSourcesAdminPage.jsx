import ListControls from '../components/ui/list-controls.jsx';
import { useListQuery } from '../components/ui/use-list-query.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import RevealPanel from '../components/ui/reveal-panel.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import {
  allowedMarketSourceTransitions,
  emptyMarketSourceForm,
  MARKET_SOURCE_CRITERIA,
  marketSourcesApi,
  validateMarketSourceForm,
} from '../api/market-sources.js';
import { t } from '../i18n/locale.js';
import { publisherName, SOURCE_KIND_LABELS } from '../components/ui/code-labels.js';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import PageHeader from '../components/ui/page-header.jsx';
import Toast from '../components/ui/toast.jsx';
import LoadingState from '../components/ui/loading-state.jsx';

const STATUS_LABELS = Object.freeze({
  candidate: t('Ứng viên'),
  verified_active: t('Đã xác minh (hoạt động)'),
  hidden: t('Đang ẩn'),
  archived: t('Đã lưu trữ'),
  rejected: t('Đã từ chối'),
});

function toForm(source) {
  const defaults = emptyMarketSourceForm();
  if (!source) return defaults;
  const byCriterion = new Map((source.rubric || []).map((item) => [item.criterion, item]));
  return {
    name: source.name || '',
    sourceKind: source.sourceKind || 'real',
    publisherOwner: source.publisherOwner || '',
    referenceUrl: source.referenceUrl || '',
    evidenceReferenceUrl: source.evidenceReferenceUrl || '',
    geographyScope: source.geographyScope || 'vn_onsite_hybrid',
    legalBasis: source.legalBasis || '',
    tosAndDataRightsNotes: source.tosAndDataRightsNotes || '',
    rubric: defaults.rubric.map((item) => ({ ...item, ...byCriterion.get(item.criterion) })),
  };
}

function Field({ label, name, value, onChange, error, type = 'text', required = true, ...props }) {
  const errorId = `${name}-error`;
  return (
    <label className="field">
      <span>{label}</span>
      <Input
        name={name}
        type={type}
        value={value}
        onChange={onChange}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        {...props}
      />
      {error && <small className="field-error" id={errorId}>{error}</small>}
    </label>
  );
}

function updateRubricItem(current, index, patch) {
  return current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row);
}

function SourceEditor({ source, onSaved, onCancel }) {
  const [form, setForm] = useState(() => toForm(source));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const editing = Boolean(source);
  const readOnly = source && ['archived', 'rejected', 'verified_active'].includes(source.status);

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || readOnly) return;
    const nextErrors = validateMarketSourceForm(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setBusy(true);
    setError(null);
    try {
      const result = editing
        ? await marketSourcesApi.update(source.id, form)
        : await marketSourcesApi.create(form);
      onSaved(result, editing ? t('Đã lưu thông tin nguồn dữ liệu.') : t('Đã tạo nguồn dữ liệu ở trạng thái Ứng viên.'));
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="content-card market-source-editor" aria-labelledby="source-editor-title">
      <h2 id="source-editor-title" tabIndex={editing ? -1 : undefined}>{editing ? t('Rà soát {name}', { name: source.name }) : t('Đăng ký nguồn dữ liệu')}</h2>
      {source && <p className="fine-print">{t('Trạng thái:')}{' '}<strong>{STATUS_LABELS[source.status] || source.status}</strong>{t('. Không thể chỉnh sửa thông tin nguồn khi đang hoạt động, lưu trữ hoặc đã từ chối.')}</p>}
      <CanonicalErrorAlert error={error} />
      {readOnly ? (
        <p role="status">{t('Vui lòng ẩn nguồn đang hoạt động trước khi chỉnh sửa thông tin nguồn gốc. Nguồn ở trạng thái kết thúc không thể sửa.')}</p>
      ) : (
        <form className="market-source-form" onSubmit={submit} noValidate>
          {Object.keys(errors).length > 0 && <p className="alert alert-error" role="alert">{t('Vui lòng kiểm tra lại các trường được đánh dấu.')}</p>}
          <div className="market-source-form-grid">
            <Field label={t('Tên nguồn')} name="name" value={form.name} error={errors.name} onChange={(event) => setField('name', event.target.value)} maxLength={200} />
            <label className="field"><span>{t('Loại nguồn')}</span><select required name="market_sources_admin_f1" aria-invalid={Boolean(errors.sourceKind)} aria-describedby={errors.sourceKind ? 'sourceKind-error' : undefined} value={form.sourceKind} onChange={(event) => setField('sourceKind', event.target.value)}><option value="">{t('Chọn loại nguồn')}</option><option value="real">{SOURCE_KIND_LABELS.real}</option><option value="synthetic">{SOURCE_KIND_LABELS.synthetic}</option></select>{errors.sourceKind && <small className="field-error" id="sourceKind-error">{errors.sourceKind}</small>}</label>
            <Field label={t('Đơn vị phát hành / chủ sở hữu')} name="publisherOwner" value={form.publisherOwner} error={errors.publisherOwner} onChange={(event) => setField('publisherOwner', event.target.value)} maxLength={200} />
            <Field label={t('URL tham chiếu')} name="referenceUrl" type="url" value={form.referenceUrl} error={errors.referenceUrl} onChange={(event) => setField('referenceUrl', event.target.value)} maxLength={2048} />
            <Field label={t('URL minh chứng')} name="evidenceReferenceUrl" type="url" value={form.evidenceReferenceUrl} error={errors.evidenceReferenceUrl} onChange={(event) => setField('evidenceReferenceUrl', event.target.value)} maxLength={2048} />
            <label className="field"><span>{t('Phạm vi địa lý')}</span><select required name="market_sources_admin_f2" aria-invalid={Boolean(errors.geographyScope)} aria-describedby={errors.geographyScope ? 'geographyScope-error' : undefined} value={form.geographyScope} onChange={(event) => setField('geographyScope', event.target.value)}><option value="">{t('Chọn phạm vi')}</option><option value="vn_onsite_hybrid">{t('Việt Nam (onsite/hybrid)')}</option><option value="vn_eligible_remote">{t('Remote phù hợp Việt Nam')}</option><option value="international_labeled">{t('Quốc tế (có gắn nhãn)')}</option></select>{errors.geographyScope && <small className="field-error" id="geographyScope-error">{errors.geographyScope}</small>}</label>
            <Field label={t('Cơ sở pháp lý')} name="legalBasis" value={form.legalBasis} error={errors.legalBasis} onChange={(event) => setField('legalBasis', event.target.value)} maxLength={500} />
          </div>
          <label className="field"><span>{t('Ghi chú điều khoản sử dụng và quyền dữ liệu')}</span><textarea required name="market_sources_admin_f3" value={form.tosAndDataRightsNotes} onChange={(event) => setField('tosAndDataRightsNotes', event.target.value)} aria-invalid={Boolean(errors.tosAndDataRightsNotes)} aria-describedby={errors.tosAndDataRightsNotes ? 'tosAndDataRightsNotes-error' : undefined} rows={4} />{errors.tosAndDataRightsNotes && <small className="field-error" id="tosAndDataRightsNotes-error">{errors.tosAndDataRightsNotes}</small>}</label>
          <fieldset className="market-rubric">
            <legend>{t('Thẩm định nguồn — 9 tiêu chí bắt buộc')}</legend>
            {form.rubric.map((item, index) => {
              const [, label] = MARKET_SOURCE_CRITERIA[index];
              const resultId = `rubric-${index}-result`;
              const noteId = `rubric-${index}-notes`;
              const noteError = errors[`rubric.${index}.notes`];
              return (
                <div className="market-rubric-row" key={item.criterion}>
                  <label className="field" htmlFor={resultId}><span>{label}</span><select id={resultId} name={resultId} value={item.result} onChange={(event) => { setForm((current) => ({ ...current, rubric: updateRubricItem(current.rubric, index, { result: event.target.value }) })); setErrors((current) => { const next = { ...current }; delete next[`rubric.${index}.notes`]; return next; }); }}><option value="">{t('Chọn kết quả')}</option><option value="pass">{t('Đạt')}</option><option value="fail">{t('Không đạt')}</option></select></label>
                  <label className="field" htmlFor={noteId}><span>{t('Ghi chú (bắt buộc khi Không đạt)')}</span><Input id={noteId} name={noteId} value={item.notes} maxLength={2000} aria-invalid={Boolean(noteError)} aria-describedby={noteError ? `${noteId}-error` : undefined} onChange={(event) => { setForm((current) => ({ ...current, rubric: updateRubricItem(current.rubric, index, { notes: event.target.value }) })); setErrors((current) => { const next = { ...current }; delete next[`rubric.${index}.notes`]; return next; }); }} />{noteError && <small className="field-error" id={`${noteId}-error`}>{noteError}</small>}</label>
                </div>
              );
            })}
          </fieldset>
          <div className="button-row"><Button type="submit" disabled={busy}>{busy ? t('Đang lưu…') : editing ? t('Lưu thông tin') : t('Tạo nguồn ứng viên')}</Button><Button variant="secondary" type="button" onClick={onCancel} disabled={busy}>{t('Hủy')}</Button></div>
        </form>
      )}
    </Card>
  );
}

export default function MarketSourcesAdminPage() {
  const [items, setItems] = useState([]);
  const list = useListQuery('createdAt', 'desc');
  const listParamsRef = useRef(list.params);
  listParamsRef.current = list.params;
  const [sourcesPagination, setSourcesPagination] = useState(null);
  const [status, setStatus] = useState('');
  const [cursors, setCursors] = useState([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [nextAfter, setNextAfter] = useState(null);
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busySourceId, setBusySourceId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const detailRequestId = useRef(0);
  const listRequestId = useRef(0);
  const listQueryRef = useRef(null);
  listQueryRef.current = { cursor: cursors[pageIndex] || null, filter: status };

  const loadPage = useCallback(async ({ signal, cursor, filter } = {}) => {
    const requestId = listRequestId.current + 1;
    listRequestId.current = requestId;
    const query = listQueryRef.current || { cursor: null, filter: '' };
    const activeCursor = cursor === undefined ? query.cursor : cursor;
    const activeFilter = filter === undefined ? query.filter : filter;
    setLoading(true);
    setError(null);
    let canceled = false;
    try {
      const result = await marketSourcesApi.list({ status: activeFilter || undefined, after: activeCursor || undefined, limit: 20, signal, params: listParamsRef.current });
      if (listRequestId.current === requestId) {
        setItems(result.items);
        setNextAfter(result.nextAfter);
        setSourcesPagination(result.pagination);
      }
    } catch (requestError) {
      canceled = requestError?.code === 'ERR_CANCELED';
      if (!canceled && listRequestId.current === requestId) setError(requestError);
    } finally {
      if (!canceled && listRequestId.current === requestId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadPage({ signal: controller.signal });
    return () => {
      controller.abort();
      listRequestId.current += 1;
    };
  }, [loadPage, list.params]);

  async function chooseSource(sourceId) {
    const requestId = detailRequestId.current + 1;
    detailRequestId.current = requestId;
    setCreating(false);
    setSelected(null);
    setError(null);
    setDetailLoading(true);
    try {
      const source = await marketSourcesApi.get(sourceId);
      if (detailRequestId.current === requestId) setSelected(source);
    } catch (requestError) {
      if (detailRequestId.current === requestId) setError(requestError);
    } finally {
      if (detailRequestId.current === requestId) setDetailLoading(false);
    }
  }

  async function transition(source, nextStatus) {
    if (busySourceId) return;
    setBusySourceId(source.id);
    setError(null);
    setNotice('');
    try {
      const updated = await marketSourcesApi.transition(source.id, nextStatus);
      setSelected(updated);
      setNotice(t('Đã chuyển trạng thái nguồn sang {value}.', { value: STATUS_LABELS[updated.status] || updated.status }));
      await loadPage();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusySourceId(null);
    }
  }

  function moveNextPage() {
    if (!nextAfter) return;
    setCursors((current) => [...current.slice(0, pageIndex + 1), nextAfter]);
    setPageIndex((current) => current + 1);
  }

  function changeStatusFilter(value) {
    detailRequestId.current += 1;
    setDetailLoading(false);
    setStatus(value);
    list.change({});
    setCursors([null]);
    setPageIndex(0);
    setSelected(null);
    setCreating(false);
  }

  // What an action did is told where the person is looking: in the open panel, otherwise above the list.
  const panelOpen = creating || Boolean(selected);
  const feedback = (
    <>
      <CanonicalErrorAlert error={error} onRetry={() => { void loadPage(); }} />
      {notice && <Toast>{notice}</Toast>}
    </>
  );

  return (
    <div className="market-source-page">
      <PageHeader eyebrow={t('Vận hành nền tảng')} title={t('Nguồn dữ liệu thị trường IT')} description={t('Rà soát nguồn gốc dữ liệu và 9 tiêu chí thẩm định bắt buộc. Các URL chỉ được lưu để rà soát, không được tự động truy xuất từ màn hình này.')} actions={<Button type="button" onClick={() => { detailRequestId.current += 1; setDetailLoading(false); setSelected(null); setCreating(true); setNotice(''); }}>{t('Đăng ký nguồn')}</Button>} />
      {!panelOpen && feedback}
      {detailLoading && <LoadingState>{t('Đang tải chi tiết nguồn…')}</LoadingState>}
      <Card className="market-source-list" aria-labelledby="source-list-title">
        <div className="market-source-list-heading"><h2 id="source-list-title">{t('Danh sách nguồn dữ liệu')}</h2><label className="field"><span>{t('Lọc theo trạng thái')}</span><select name="market_sources_admin_f4" value={status} onChange={(event) => changeStatusFilter(event.target.value)}><option value="">{t('Tất cả trạng thái')}</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
        <ListControls list={list} label={t('Tìm nguồn dữ liệu')} sorts={[['createdAt', t('Thời điểm tạo')], ['name', t('Tên')], ['status', t('Trạng thái')]]} pagination={sourcesPagination} />
        {loading ? <LoadingState>{t('Đang tải nguồn dữ liệu…')}</LoadingState> : items.length === 0 ? <p className="empty-state" role="status">{t('Không có nguồn dữ liệu nào phù hợp.')}</p> : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Bảng, cuộn ngang được')}><table><caption className="sr-only">{t('Danh sách nguồn dữ liệu thị trường IT và trạng thái thẩm định')}</caption><thead><tr><th scope="col">{t('Tên nguồn')}</th><th scope="col">{t('Đơn vị phát hành')}</th><th scope="col">{t('Loại')}</th><th scope="col">{t('Trạng thái')}</th><th scope="col">{t('Thao tác')}</th></tr></thead><tbody>{items.map((source) => <tr key={source.id}><th scope="row">{cleanSyntheticTitle(source.name)}</th><td>{publisherName(source.publisherOwner) || t('Chưa ghi nhận')}</td><td>{SOURCE_KIND_LABELS[source.sourceKind] || source.sourceKind}</td><td><span className={`status-pill status-${source.status}`}>{STATUS_LABELS[source.status] || source.status}</span></td><td><Button variant="secondary" type="button" disabled={detailLoading || Boolean(busySourceId)} onClick={() => chooseSource(source.id)}>{t('Rà soát')}</Button></td></tr>)}</tbody></table></div>
        )}
        {(pageIndex > 0 || nextAfter) && <div className="button-row market-pagination"><Button variant="secondary" type="button" disabled={pageIndex === 0 || loading} onClick={() => setPageIndex((current) => Math.max(0, current - 1))}>{t('Trang trước')}</Button><span aria-live="polite">{t('Trang')}{' '}{pageIndex + 1}</span><Button variant="secondary" type="button" disabled={!nextAfter || loading} onClick={moveNextPage}>{t('Trang sau')}</Button></div>}
      </Card>
      {creating && <RevealPanel key="new" className="grid gap-5">{feedback}<SourceEditor onCancel={() => { detailRequestId.current += 1; setDetailLoading(false); setCreating(false); }} onSaved={(source, message) => { detailRequestId.current += 1; setDetailLoading(false); setCreating(false); setSelected(source); setNotice(message); void loadPage(); }} /></RevealPanel>}
      {selected && <RevealPanel key={selected.id} className="grid gap-5">{feedback}<SourceEditor key={selected.id} source={selected} onCancel={() => { detailRequestId.current += 1; setSelected(null); }} onSaved={(source, message) => { detailRequestId.current += 1; setSelected(source); setNotice(message); void loadPage(); }} /><Card className="content-card market-source-actions" aria-labelledby="source-actions-title"><h2 id="source-actions-title">{t('Thao tác trạng thái')}</h2><p>{t('Chỉ từ chối được khi tiêu chí điều khoản và pháp lý được đánh dấu Không đạt.')}</p>{selected.needsAnotherAdminToActivate && ['candidate', 'hidden'].includes(selected.status) && <p className="notice" role="status">{t('Bạn là người tạo hoặc sửa phiếu gần nhất, nên một Quản trị nền tảng khác phải kích hoạt nguồn này.')}</p>}<div className="button-row">{allowedMarketSourceTransitions(selected).map((nextStatus) => <Button key={nextStatus} variant={['archived', 'rejected'].includes(nextStatus) ? 'danger' : 'secondary'} type="button" disabled={busySourceId === selected.id} onClick={() => transition(selected, nextStatus)}>{busySourceId === selected.id ? t('Đang cập nhật…') : t('Chuyển sang {value}', { value: STATUS_LABELS[nextStatus] })}</Button>)}</div>{allowedMarketSourceTransitions(selected).length === 0 && <p role="status">{t('Nguồn này không còn chuyển trạng thái nào khả dụng.')}</p>}</Card></RevealPanel>}
    </div>
  );
}
