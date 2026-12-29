import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import CanonicalErrorAlert from '../components/CanonicalErrorAlert.jsx';
import Button from '../components/ui/button.jsx';
import Input from '../components/ui/input.jsx';
import { Card } from '../components/ui/card.jsx';
import { marketSourcesApi } from '../api/market-sources.js';
import {
  buildInitialColumnMapping,
  collectImportRowIssues,
  extractImportErrorDetails,
  formatFreshnessState,
  generateImportIdempotencyKey,
  isConfirmableBatch,
  MARKET_IMPORT_FIELDS,
  MARKET_IMPORT_LIMITS,
  MARKET_IMPORT_SKIP,
  MARKET_IMPORT_STEPS,
  importFieldLabel,
  marketImportBatchesApi,
  validateColumnMappingClient,
  validateImportFileClient,
} from '../api/market-import-batches.js';
import { formatFileSize } from '../api/market-import-model.js';
import { intlLocale, t } from '../i18n/locale.js';
import PageHeader from '../components/ui/page-header.jsx';
import { cleanSyntheticTitle } from '../components/ui/display-hygiene.js';
import LoadingState from '../components/ui/loading-state.jsx';

const BATCH_STATUS_LABELS = Object.freeze({
  created: t('Đã tạo (chờ chọn trường cho các cột)'),
  validated: t('Đã kiểm tra (đã nạp tạm)'),
  committed: t('Đã ghi nhận'),
  cancelled: t('Đã hủy'),
});

const ROW_STATUS_LABELS = Object.freeze({
  new_eligible: t('Hợp lệ mới'),
  duplicate_existing: t('Trùng dữ liệu hiện có'),
  duplicate_in_file: t('Trùng trong tệp'),
  duplicate_conflict: t('Trùng xung đột'),
  invalid: t('Không hợp lệ'),
});

const SOURCE_KINDS = Object.freeze([
  ['real', t('Dữ liệu thực tế')],
  ['synthetic', t('Dữ liệu minh họa')],
]);
const SOURCE_KIND_LABELS = Object.freeze(Object.fromEntries(SOURCE_KINDS));

function computeActiveStep({ batch, inspected, staged }) {
  if (!batch || !inspected) return 1;
  if (!staged) return 2;
  if (batch.status === 'committed' || batch.status === 'cancelled') return 5;
  return 5;
}

export default function MarketImportsAdminPage() {

  const [sources, setSources] = useState([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [fileInputKey, setFileInputKey] = useState(0);

  const [idempotencyKey, setIdempotencyKey] = useState(() => generateImportIdempotencyKey());
  const [batch, setBatch] = useState(null);
  const [inspected, setInspected] = useState(null);
  const [mapping, setMapping] = useState({});
  const [mappingError, setMappingError] = useState('');
  const [staged, setStaged] = useState(null);

  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState(null);
  const [sourcesFailed, setSourcesFailed] = useState(false);
  const [errorDetails, setErrorDetails] = useState([]);
  const [notice, setNotice] = useState('');

  const loadVerifiedSources = useCallback(async ({ signal } = {}) => {
    setSourcesLoading(true);
    setSourcesFailed(false);
    setError(null);
    try {
      const result = await marketSourcesApi.list({ status: 'verified_active', limit: 100, signal });
      setSources(result.items || []);
      // Never pick a source for the admin: real and demo data must not be mixed up by accident.
      setSourceId((current) => ((result.items || []).some((item) => item.id === current) ? current : ''));
    } catch (requestError) {
      if (requestError?.code !== 'ERR_CANCELED') {
        setError(requestError);
        setSourcesFailed(true);
      }
    } finally {
      setSourcesLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadVerifiedSources({ signal: controller.signal });
    return () => controller.abort();
  }, [loadVerifiedSources]);

  function resetBatchFlow() {
    setSourceId('');
    setSourceError('');
    setIdempotencyKey(generateImportIdempotencyKey());
    setBatch(null);
    setInspected(null);
    setMapping({});
    setMappingError('');
    setStaged(null);
    setFile(null);
    setFileError('');
    setFileInputKey((current) => current + 1);
    setError(null);
    setErrorDetails([]);
    setNotice('');
  }

  function handleFileChange(event) {
    const selected = event.target.files?.[0] || null;
    setFile(selected);
    setFileError(selected ? (validateImportFileClient(selected) || '') : '');
    setError(null);
    setErrorDetails([]);
    if (batch?.status === 'created' && !staged && selected && selected.name !== batch.originalFilename) {
      setBatch(null);
      setIdempotencyKey(generateImportIdempotencyKey());
      setInspected(null);
      setMapping({});
      setMappingError('');
    } else if (inspected && !staged) {
      setInspected(null);
      setMapping({});
      setMappingError('');
    }
  }

  const selectedSource = sources.find((item) => item.id === sourceId) ?? null;

  async function handleInspect(event) {
    event.preventDefault();
    if (busyAction) return;
    const validationMessage = validateImportFileClient(file) || '';
    setSourceError(selectedSource ? '' : t('Hãy chọn nguồn để nhập dữ liệu.'));
    setFileError(validationMessage);
    if (!selectedSource || validationMessage) return;
    setError(null);
    setErrorDetails([]);
    setNotice('');
    setBusyAction('inspect');
    let createdNow = null;
    try {
      let currentBatch = batch;
      if (!currentBatch) {
        const created = await marketImportBatchesApi.createBatch({
          sourceId,
          originalFilename: file.name,
          idempotencyKey,
        });
        currentBatch = {
          id: created.id,
          status: created.status,
          sourceId,
          sourceName: cleanSyntheticTitle(selectedSource.name),
          sourceKind: selectedSource.sourceKind,
          originalFilename: file.name,
          idempotencyKey,
        };
        createdNow = currentBatch;
        setBatch(currentBatch);
      }
      const preview = await marketImportBatchesApi.previewBatch({
        batchId: currentBatch.id,
        file,
        mapping: null,
        idempotencyKey: currentBatch.idempotencyKey,
      });
      setInspected(preview);
      setMapping(buildInitialColumnMapping(preview.headers));
      setMappingError('');
      setStaged(null);
      setNotice(t('Đã đọc tệp {file}: có {totalRows} dòng dữ liệu. Hãy chọn trường đích cho mọi cột rồi bấm kiểm tra.', { file: currentBatch.originalFilename, totalRows: preview.totalRows }));
    } catch (requestError) {
      setError(requestError);
      setErrorDetails(extractImportErrorDetails(requestError));
      // A file that cannot be read leaves no batch behind; fix it and choose it again.
      if (createdNow) await discardBatch(createdNow);
    } finally {
      setBusyAction('');
    }
  }

  async function discardBatch(unread) {
    try {
      await marketImportBatchesApi.cancelBatch({ batchId: unread.id, idempotencyKey: generateImportIdempotencyKey() });
    } catch {
      // The batch holds no rows; if it cannot be cancelled now it can still be left unconfirmed.
    }
    setBatch(null);
    setIdempotencyKey(generateImportIdempotencyKey());
    setFile(null);
    setFileInputKey((current) => current + 1);
  }

  async function handleStagePreview(event) {
    event.preventDefault();
    if (busyAction || !batch || !inspected || !file) return;
    const check = validateColumnMappingClient(inspected.headers, mapping);
    if (!check.valid) {
      setMappingError(check.error);
      return;
    }
    setMappingError('');
    setError(null);
    setErrorDetails([]);
    setNotice('');
    setBusyAction('stage');
    try {
      const result = await marketImportBatchesApi.previewBatch({
        batchId: batch.id,
        file,
        mapping,
        idempotencyKey: batch.idempotencyKey,
      });
      setStaged(result);
      setBatch((current) => (current ? { ...current, status: result.status } : current));
      setNotice(
        result.replayed
          ? t('Đã tải lại bản xem trước của tệp {file}. Chưa có tin nào được ghi.', { file: batch.originalFilename })
          : t('Đã nạp tạm tệp {file} để rà soát. Chưa có tin nào được ghi.', { file: batch.originalFilename }),
      );
    } catch (requestError) {
      setError(requestError);
      setErrorDetails(extractImportErrorDetails(requestError));
    } finally {
      setBusyAction('');
    }
  }

  async function handleConfirm() {
    if (busyAction || !batch || !staged) return;
    setError(null);
    setErrorDetails([]);
    setNotice('');
    setBusyAction('confirm');
    try {
      const result = await marketImportBatchesApi.confirmBatch({
        batchId: batch.id,
        sourceKind: batch.sourceKind,
        idempotencyKey: batch.idempotencyKey,
      });
      setBatch((current) => (current ? { ...current, status: result.status } : current));
      setStaged((current) => (current ? { ...current, status: result.status } : current));
      setNotice(
        result.replayed
          ? t('Tệp {file} đã được xác nhận trước đó, không ghi thêm tin nào.', { file: batch.originalFilename })
          : t('Đã nhập tệp {file}: thêm {added} tin, bỏ qua {skipped} tin đã có từ trước.', { file: batch.originalFilename, added: result.committedRowCount ?? 0, skipped: result.duplicateRowCount ?? 0 }),
      );
    } catch (requestError) {
      setError(requestError);
      setErrorDetails(extractImportErrorDetails(requestError));
    } finally {
      setBusyAction('');
    }
  }

  async function handleCancel() {
    if (busyAction || !batch) return;
    setError(null);
    setErrorDetails([]);
    setNotice('');
    setBusyAction('cancel');
    try {
      const result = await marketImportBatchesApi.cancelBatch({
        batchId: batch.id,
        idempotencyKey: batch.idempotencyKey,
      });
      setBatch((current) => (current ? { ...current, status: result.status } : current));
      setStaged((current) => (current ? { ...current, status: result.status } : current));
      setNotice(
        result.replayed
          ? t('Lần nhập tệp {file} đã được hủy trước đó.', { file: batch.originalFilename })
          : t('Đã hủy lần nhập tệp {file}. Không có tin tuyển dụng nào được ghi vào hệ thống.', { file: batch.originalFilename }),
      );
    } catch (requestError) {
      setError(requestError);
      setErrorDetails(extractImportErrorDetails(requestError));
    } finally {
      setBusyAction('');
    }
  }

  const activeStep = computeActiveStep({ batch, inspected, staged });
  const rowIssues = staged ? collectImportRowIssues(staged.previewRows) : [];
  const showTaxonomy = (staged?.previewRows ?? []).some((row) => row.taxonomy?.role || row.taxonomy?.skills?.length || row.warnings?.length);
  const hasUnmatchedNames = (staged?.previewRows ?? []).some((row) => row.warnings?.length);
  const confirmable = isConfirmableBatch(staged);
  const isTerminal = batch?.status === 'committed' || batch?.status === 'cancelled';

  return (
    <div className="market-source-page market-import-page">
      <PageHeader
        eyebrow={t('Vận hành nền tảng')}
        title={t('Nhập CSV thị trường IT')}
        description={t('Chọn tệp, chọn trường cho từng cột, kiểm tra lỗi rồi xác nhận nhập tin tuyển dụng IT. Không dữ liệu nào được ghi trước khi bấm Xác nhận.')}
        actions={(batch || error) && (
          <Button variant="secondary" type="button" onClick={resetBatchFlow} disabled={Boolean(busyAction)}>
            {t('Bắt đầu lô nhập mới')}
          </Button>
        )}
      />

      <nav aria-label={t('Các bước nhập dữ liệu')}>
        <ol className="import-stepper">
          {MARKET_IMPORT_STEPS.map((step) => {
            const done = step.number < activeStep || isTerminal;
            const current = step.number === activeStep && !isTerminal;
            return (
              <li
                key={step.key}
                className={`import-step${current ? ' is-current' : ''}${done ? ' is-done' : ''}`}
                aria-current={current ? 'step' : undefined}
              >
                <span className="import-step-index" aria-hidden="true">{step.number}</span>
                <span>{step.label}</span>
              </li>
            );
          })}
        </ol>
      </nav>

      <CanonicalErrorAlert error={error} onRetry={sourcesFailed ? () => { void loadVerifiedSources(); } : null} />
      {errorDetails.length > 0 && (
        <Card className="market-source-editor market-source-list" aria-labelledby="server-error-details-title">
          <h2 id="server-error-details-title">{t('Các ô cần sửa')}</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Bảng, cuộn ngang được')}>
            <table>
              <caption className="sr-only">{t('Chi tiết lỗi kiểm tra trả về từ máy chủ')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('Dòng')}</th>
                  <th scope="col">{t('Trường')}</th>
                  <th scope="col">{t('Thông báo')}</th>
                </tr>
              </thead>
              <tbody>
                {errorDetails.map((item) => (
                  <tr key={item.key}>
                    <td>{item.rowNumber ?? '—'}</td>
                    <td>{importFieldLabel(item.field)}</td>
                    <td>{item.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {notice && <p className="notice fixed bottom-4 right-4 z-40 max-w-md shadow-lg" role="status">{notice}</p>}

      {batch && (
        <Card className="market-source-editor import-meta-card" aria-label={t('Tóm tắt lô nhập hiện tại')}>
          <dl className="profile-list">
            <div><dt>{t('Trạng thái')}</dt><dd><span className={`status-pill status-${batch.status}`}>{BATCH_STATUS_LABELS[batch.status] || batch.status}</span></dd></div>
            <div><dt>{t('Nguồn')}</dt><dd>{batch.sourceName}</dd></div>
            <div><dt>{t('Loại dữ liệu')}</dt><dd>{SOURCE_KIND_LABELS[batch.sourceKind]}</dd></div>
            <div><dt>{t('Tên tệp')}</dt><dd>{batch.originalFilename}</dd></div>
          </dl>
        </Card>
      )}

      {/* Step 1: Select source & file */}
      <Card className="market-source-editor" aria-labelledby="import-step1-title">
        <h2 id="import-step1-title">{t('1. Chọn nguồn đã xác minh và tệp CSV')}</h2>
        <p className="fine-print">
          {t('Tệp CSV tối đa {size} và {dataRows} dòng dữ liệu, lưu ở dạng CSV UTF-8.', { size: formatFileSize(MARKET_IMPORT_LIMITS.csvBytes), dataRows: MARKET_IMPORT_LIMITS.dataRows.toLocaleString(intlLocale()) })}
        </p>
        {sourcesLoading ? (
          <LoadingState>{t('Đang tải danh sách nguồn hoạt động…')}</LoadingState>
        ) : sources.length === 0 ? (
          <div className="empty-state" role="status">
            <p>{t('Chưa có nguồn dữ liệu thị trường nào được xác minh và kích hoạt. Hãy thẩm định nguồn trước.')}</p>
            <p><Link to="/platform-admin/market/sources">{t('Mở quản lý Nguồn dữ liệu IT')}</Link></p>
          </div>
        ) : (
          <form className="market-source-form" onSubmit={handleInspect} noValidate>
            <div className="market-source-form-grid">
              <label className="field">
                <span>{t('Nguồn đã xác minh')}</span>
                <select required
                  name="sourceId"
                  value={sourceId}
                  onChange={(event) => { setSourceId(event.target.value); setSourceError(''); }}
                  disabled={Boolean(batch) || Boolean(busyAction)}
                  aria-invalid={Boolean(sourceError)}
                  aria-describedby={sourceError ? 'csv-source-error' : undefined}
                >
                  <option value="">{t('Chọn nguồn…')}</option>
                  {SOURCE_KINDS.map(([kind, label]) => {
                    const items = sources.filter((item) => item.sourceKind === kind);
                    return items.length > 0 && (
                      <optgroup key={kind} label={label}>
                        {items.map((item) => (
                          <option key={item.id} value={item.id}>{cleanSyntheticTitle(item.name)} ({label})</option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
                {sourceError && <small className="field-error" id="csv-source-error" role="alert">{sourceError}</small>}
                {selectedSource && (
                  <small>
                    {selectedSource.sourceKind === 'real'
                      ? t('Nguồn đang hoạt động. Tin nhập vào sẽ hiện khi xem dữ liệu thực tế.')
                      : t('Nguồn đang hoạt động. Tin nhập vào sẽ hiện khi xem dữ liệu minh họa.')}
                  </small>
                )}
              </label>
              <label className="field">
                <span>{t('Tệp CSV (.csv, UTF-8)')}</span>
                <span className="ll-file">
                  <Input required
                    key={fileInputKey}
                    name="csvFile"
                    type="file"
                    accept=".csv,text/csv"
                    aria-invalid={Boolean(fileError)}
                    aria-describedby={fileError ? 'csv-file-error' : undefined}
                    onChange={handleFileChange}
                    disabled={Boolean(staged) || isTerminal || Boolean(busyAction)}
                  />
                  <span className="ll-file-face" aria-hidden="true"><b>{t('Chọn tệp')}</b><span>{file ? file.name : t('Chưa chọn tệp')}</span></span>
                </span>
                {file && (
                  <small>
                    {t('Đã chọn: {name} ({size})', { name: file.name, size: formatFileSize(file.size) })}
                  </small>
                )}
                {fileError && <small className="field-error" id="csv-file-error" role="alert">{fileError}</small>}
              </label>
            </div>
            <div className="button-row">
              <Button type="submit" disabled={Boolean(staged) || isTerminal || Boolean(busyAction) || !sources.length}>
                {busyAction === 'inspect' ? t('Đang kiểm tra tiêu đề…') : t('Tạo lô & kiểm tra tiêu đề')}
              </Button>
              {batch && !staged && !isTerminal && (
                <Button variant="danger" type="button" onClick={handleCancel} disabled={Boolean(busyAction)}>
                  {busyAction === 'cancel' ? t('Đang hủy…') : t('Hủy lô')}
                </Button>
              )}
            </div>
          </form>
        )}
      </Card>

      {/* Step 2: Map columns */}
      {inspected && (
        <Card className="market-source-editor market-source-list" aria-labelledby="import-step2-title">
          <h2 id="import-step2-title">{t('2. Ánh xạ cột CSV')}</h2>
          <p className="muted-copy">
            {t('Ánh xạ từng tiêu đề cột sang đúng một trường chuẩn. Các tên gọi quen thuộc (')}<code>ingested_at</code>, <code>posted_at</code>, <code>provenance_url</code>{t(') được chọn sẵn tự động.')}
          </p>
          <p className="muted-copy">
            {t('Vai trò và kỹ năng được đối chiếu với danh mục đã duyệt. Tên chưa có trong danh mục sẽ được báo ở bước rà soát, không tự thêm vào danh mục. Cột nào không cần nhập, hãy chọn "Bỏ qua cột này".')}
          </p>
          {mappingError && <p className="alert alert-error" role="alert">{mappingError}</p>}
          <form className="market-source-form" onSubmit={handleStagePreview} noValidate>
            <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Bảng, cuộn ngang được')}>
              <table className="import-mapping-table">
                <caption className="sr-only">{t('Ánh xạ mỗi tiêu đề cột CSV sang trường chuẩn')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('Tiêu đề CSV')}</th>
                    <th scope="col">{t('Giá trị mẫu (dòng 1)')}</th>
                    <th scope="col" className="ll-required">{t('Trường đích chuẩn')}</th>
                  </tr>
                </thead>
                <tbody>
                  {inspected.headers.map((header, index) => (
                    <tr key={header}>
                      <th scope="row"><code>{header}</code></th>
                      <td>{inspected.sampleRows?.[0]?.[index] ?? '—'}</td>
                      <td>
                        <label className="sr-only" htmlFor={`map-col-${index}`}>{t('Trường đích cho {header}', { header })}</label>
                        <select
                          required
                          id={`map-col-${index}`}
                          name={`map-col-${index}`}
                          value={mapping[header] ?? ''}
                          disabled={Boolean(staged) || isTerminal || Boolean(busyAction)}
                          onChange={(event) => {
                            const nextValue = event.target.value;
                            setMapping((current) => ({ ...current, [header]: nextValue }));
                            setMappingError('');
                          }}
                        >
                          <option value="">{t('Chọn trường đích…')}</option>
                          <option value={MARKET_IMPORT_SKIP}>{t('Bỏ qua cột này')}</option>
                          {MARKET_IMPORT_FIELDS.map((field) => (
                            <option key={field.value} value={field.value}>
                              {field.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="button-row">
              <Button type="submit" disabled={Boolean(staged) || isTerminal || Boolean(busyAction)}>
                {busyAction === 'stage' ? t('Đang kiểm tra & nạp tạm…') : t('Kiểm tra & nạp tạm xem trước')}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Step 3: Preview & Timestamps */}
      {staged && (
        <Card className="market-source-list" aria-labelledby="import-step3-title">
          <div className="market-source-list-heading">
            <h2 id="import-step3-title">{t('3. Tóm tắt kiểm tra & mốc thời gian')}</h2>
            <span className={`status-pill status-${staged.status}`}>
              {BATCH_STATUS_LABELS[staged.status] || staged.status}
            </span>
          </div>
          <p className="muted-copy">
            {t('Thời gian thu thập và thời gian nguồn đăng được ghi riêng. Tin không có ngày đăng được đánh dấu là chưa rõ độ mới, hệ thống không tự đoán ngày.')}
          </p>
          <dl className="import-counts">
            <div><dt>{t('Hợp lệ mới')}</dt><dd>{staged.counts?.newEligible ?? 0}</dd></div>
            <div><dt>{t('Trùng dữ liệu hiện có')}</dt><dd>{staged.counts?.duplicateExisting ?? 0}</dd></div>
            <div><dt>{t('Trùng trong tệp')}</dt><dd>{staged.counts?.duplicateInFile ?? 0}</dd></div>
            <div><dt>{t('Trùng xung đột')}</dt><dd>{staged.counts?.duplicateConflict ?? 0}</dd></div>
            <div><dt>{t('Không hợp lệ')}</dt><dd>{staged.counts?.invalid ?? 0}</dd></div>
          </dl>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Bảng, cuộn ngang được')}>
            <table>
              <caption className="sr-only">{t('Các dòng dữ liệu xem trước đã nạp tạm')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('Dòng')}</th>
                  <th scope="col">{t('Trạng thái')}</th>
                  <th scope="col">{t('Tiêu đề')}</th>
                  {showTaxonomy && <th scope="col">{t('Vai trò')}</th>}
                  {showTaxonomy && <th scope="col">{t('Kỹ năng')}</th>}
                  <th scope="col">{t('URL nguồn')}</th>
                  <th scope="col">{t('Thu thập lúc')}</th>
                  <th scope="col">{t('Nguồn đăng lúc')}</th>
                  <th scope="col">{t('Ngày đăng')}</th>
                </tr>
              </thead>
              <tbody>
                {(staged.previewRows || []).slice(0, 50).map((row, index) => {
                  const rowStatus = row.status ?? row.previewStatus ?? 'unknown';
                  const mapped = row.mapped || {};
                  const publishedInvalid = Array.isArray(row.errors)
                    && row.errors.some((err) => err?.field === 'source_published_at');
                  const freshness = publishedInvalid
                    ? { status: 'unknown', label: t('Chưa rõ') }
                    : formatFreshnessState(mapped.source_published_at);
                  return (
                    <tr key={row.rowNumber ?? index}>
                      <td>{row.rowNumber ?? index + 1}</td>
                      <td><span className={`status-pill status-${rowStatus}`}>{ROW_STATUS_LABELS[rowStatus] || rowStatus}</span></td>
                      <td>{mapped.title || '—'}</td>
                      {showTaxonomy && (
                        <td>
                          {row.taxonomy?.role?.name || '—'}
                          {mapped.role && mapped.role !== row.taxonomy?.role?.name && <small className="block text-muted">{t('Trong tệp: {value}', { value: mapped.role })}</small>}
                        </td>
                      )}
                      {showTaxonomy && <td>{(row.taxonomy?.skills ?? []).map((skill) => skill.name).join(', ') || '—'}</td>}
                      <td className="import-url-cell">{row.canonicalUrl || mapped.external_ref || '—'}</td>
                      <td>{mapped.collected_at || t('Lấy lúc bấm xác nhận')}</td>
                      <td>{freshness.status === 'known' ? freshness.label : '—'}</td>
                      <td><span className={`status-pill status-freshness-${freshness.status}`}>{freshness.status === 'known' ? t('Đã rõ') : t('Chưa rõ')}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(staged.previewRows || []).length > 50 && (
            <p className="fine-print">{t('Hiển thị 50 dòng đầu tiên trên tổng số {length} dòng đã nạp tạm.', { length: staged.previewRows.length })}</p>
          )}
        </Card>
      )}

      {/* Step 4: Row-level errors UI/JSON only */}
      {staged && (
        <Card className="market-source-list" aria-labelledby="import-step4-title">
          <h2 id="import-step4-title">{t('4. Báo cáo lỗi & trùng lặp theo dòng')}</h2>
          <p className="fine-print">
            {t('Hiển thị chi tiết lỗi và trùng lặp trực tiếp trên giao diện để rà soát trước khi xác nhận.')}
          </p>
          {hasUnmatchedNames && (
            <p className="import-warning" role="note">
              {t('Có vai trò hoặc kỹ năng chưa nằm trong danh mục. Muốn gắn chúng vào tin, hãy hủy lô này, đề xuất thêm tên vào danh mục, chờ người khác duyệt rồi nhập lại tệp.')}
            </p>
          )}
          {rowIssues.length === 0 ? (
            <p className="empty-state" role="status">{t('Không có lỗi hoặc cảnh báo trùng lặp nào cho lô này.')}</p>
          ) : (
            <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Bảng, cuộn ngang được')}>
              <table>
                <caption className="sr-only">{t('Chi tiết lỗi và cảnh báo trùng lặp theo từng dòng')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('Dòng')}</th>
                    <th scope="col">{t('Trạng thái')}</th>
                    <th scope="col">{t('Trường')}</th>
                    <th scope="col">{t('Thông báo')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rowIssues.map((issue, index) => (
                    <tr key={`${issue.rowNumber}-${issue.field}-${issue.code}-${index}`}>
                      <td>{issue.rowNumber}</td>
                      <td><span className={`status-pill status-${issue.status}`}>{ROW_STATUS_LABELS[issue.status] || issue.status}</span></td>
                      <td>{importFieldLabel(issue.field)}</td>
                      <td>{issue.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Step 5: Confirm or Cancel */}
      {staged && (
        <Card className="market-source-actions" aria-labelledby="import-step5-title">
          <h2 id="import-step5-title">{t('5. Xác nhận nhập')}</h2>
          <p className="muted-copy">
            {t('Xác nhận sẽ ghi toàn bộ dòng hợp lệ trong một lần; nếu có lỗi thì không dòng nào được ghi. Chỉ tạo mới. URL đã tồn tại từ cùng nguồn không bao giờ bị ghi đè. Hủy sẽ đóng lô nhập mà không ghi dữ liệu nào.')}
          </p>
          {!isTerminal && (
            <p className={batch.sourceKind === 'real' ? 'import-warning' : 'notice'} role="note">
              {batch.sourceKind === 'real'
                ? t('Bạn sắp ghi vào nguồn dữ liệu thực tế: {name}. Người dùng sẽ thấy các tin này là tin thật.', { name: batch.sourceName })
                : t('Bạn sắp ghi vào nguồn dữ liệu minh họa: {name}. Các tin này chỉ hiện khi xem dữ liệu minh họa.', { name: batch.sourceName })}
            </p>
          )}
          {!isTerminal && !confirmable && (
            <p className="import-warning" role="status">
              {(staged.counts?.duplicateExisting ?? 0) + (staged.counts?.duplicateInFile ?? 0) + (staged.counts?.duplicateConflict ?? 0) > 0
                ? t('Không có tin mới để nhập. Hãy hủy lô này.')
                : t('Lô này không có dòng nào có thể xác nhận (toàn bộ dòng không hợp lệ). Vui lòng hủy lô và tải lên tệp CSV đã sửa.')}
            </p>
          )}
          <div className="button-row">
            <Button
              type="button"
              disabled={isTerminal || !confirmable || Boolean(busyAction)}
              onClick={handleConfirm}
            >
              {busyAction === 'confirm' ? t('Đang xác nhận…') : t('Xác nhận nhập')}
            </Button>
            <Button
              variant="danger"
              type="button"
              disabled={isTerminal || Boolean(busyAction)}
              onClick={handleCancel}
            >
              {busyAction === 'cancel' ? t('Đang hủy…') : t('Hủy lô')}
            </Button>
            {batch?.status === 'committed' && (
              <Link className="button button-secondary" to={batch.sourceKind === 'synthetic' ? '/market/jobs?datasetType=synthetic' : '/market/jobs'}>{t('Xem việc làm IT')}</Link>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
