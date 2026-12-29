import { useState } from 'react';
import { SkeletonCardList } from '../../components/ui/skeleton.jsx';
import { Card } from '../../components/ui/card.jsx';
import { t } from '../../i18n/locale.js';
import { Link } from 'react-router-dom';
import { Compass, Target } from 'lucide-react';
import { HorizontalBarChart } from '../../components/ui/data-viz.jsx';
import EmptyState from '../../components/ui/empty-state.jsx';

// Shown apart from the curated requirements above, which it does not change. Real postings come first;
// demo postings stand in when there is no real one, and are always labelled.
function MarketDemandCard({ market }) {
  const [chosen, setChosen] = useState(null);
  if (!market) return null;
  const dataset = chosen ?? (market.real.sampleSize > 0 ? 'real' : 'demo');
  const { sampleSize, skills } = market[dataset];
  return (
    <Card className="content-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>{t('Nhà tuyển dụng đang nhắc đến gì')}</h3>
        <label className="text-sm text-muted">
          {t('Loại dữ liệu')}{' '}
          <select className="ml-1 rounded-md border border-hairline bg-canvas px-2 py-1 text-ink" value={dataset} onChange={(event) => setChosen(event.target.value)}>
            <option value="real">{t('Dữ liệu thực tế')}</option>
            <option value="demo">{t('Dữ liệu minh họa')}</option>
          </select>
        </label>
      </div>
      {skills.length === 0 ? (
        <p className="muted-copy text-sm mt-1">{t('Chưa có đủ tin tuyển dụng cho vai trò này để thống kê kỹ năng.')}</p>
      ) : (
        <>
          <p className="muted-copy text-sm mt-1">
            {t('Đếm từ tin tuyển dụng đang hiển thị cho vai trò mục tiêu. Số tin trong mẫu:')} {sampleSize}.{' '}
            {dataset === 'real'
              ? t('Phần lớn là tin quốc tế; dùng để tham khảo, không phải yêu cầu chuẩn.')
              : t('Đây là tin minh họa để trải nghiệm, không phản ánh thị trường thật.')}
            {sampleSize < 10 && <> <strong>{t('Mẫu còn rất nhỏ, chưa đủ để kết luận.')}</strong></>}
          </p>
          <ul className="mt-3 grid gap-2">
            {skills.map((skill) => (
              <li key={skill.canonicalSkillId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">{skill.name}</span>
                <span className="text-sm text-muted">
                  {skill.postings}/{sampleSize} {t('tin')} ({skill.sharePct}%)<span className="ll-gap" />{skill.inProfile ? t('Đã có trong hồ sơ') : t('Chưa có trong hồ sơ')}
                </span>
              </li>
            ))}
          </ul>
          <Link className="ll-inline-action-link mt-3" to="/growth/skills">{t('Thêm kỹ năng vào hồ sơ')}</Link>
        </>
      )}
    </Card>
  );
}

export default function GapAnalysisSection({
  busy,
  gapChartItems,
  state,
}) {
  return (
    <div className="grid gap-5">
      {busy && !state.gap ? (
        <SkeletonCardList count={2} />
      ) : state.gap?.goal ? (
        <>
          <Card className="content-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="eyebrow">{t('Mục tiêu chính')}</p>
                <h2>{state.gap.goal.roleName}</h2>
                <p className="muted-copy text-sm mt-1">{t('Đối chiếu yêu cầu kỹ năng của vai trò với hồ sơ của bạn: kỹ năng còn thiếu hoặc tự khai mà chưa có minh chứng được chỉ ra. Khung chuẩn chưa quy định mức thành thạo nên không so sánh mức độ.')}</p>
              </div>
              <Link className="ll-inline-action-link" to="/growth/roadmap">
                <Compass size={14} aria-hidden="true" />
                <span>{t('Mở lộ trình học')}</span>
              </Link>
            </div>
          </Card>
          <HorizontalBarChart
            title={t('Trọng số kỹ năng yêu cầu theo mục tiêu')}
            description={t('Độ dài thanh là trọng số của kỹ năng trong vai trò mục tiêu. Màu đỏ: chưa có trong hồ sơ. Màu vàng: tự khai, chưa có minh chứng. Màu xanh lá: đã duyệt minh chứng. Màu còn lại: đã có minh chứng hoặc đã tự đánh giá.')}
            items={gapChartItems}
            maxValue={100}
            sourceNote={t('Đối chiếu theo quy tắc cố định giữa kỹ năng bạn đã khai báo và khung kỹ năng chuẩn. Khung chuẩn chưa quy định mức thành thạo, nên không kỹ năng nào được kết luận là đã đạt. Không dùng AI và không đọc nhật ký.')}
            emptyMessage={t('Chưa có dữ liệu trọng số kỹ năng cho mục tiêu này.')}
          />
          {(state.gap.items || []).some((item) => item.status === 'missing') && (
            <Card className="content-card">
              <h2 className="mt-0">{t('Đưa kỹ năng còn thiếu vào lộ trình')}</h2>
              <p className="muted-copy text-sm">{t('Chọn một kỹ năng, tên mốc học tập sẽ được điền sẵn ở trang Lộ trình.')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {state.gap.items.filter((item) => item.status === 'missing').map((item) => (
                  <Link key={item.canonicalSkillId} className="ll-pill-tab" to="/growth/roadmap" state={{ itemTitle: t('Học {name}', { name: item.name }) }}>{item.name}</Link>
                ))}
              </div>
            </Card>
          )}
          <MarketDemandCard market={state.gap.market} />
        </>
      ) : (
        <Card className="content-card">
          <EmptyState
            icon={Target}
            title={t('Chưa có mục tiêu nghề nghiệp chính')}
            description={t('Hãy thêm một mục tiêu nghề nghiệp và đánh dấu là mục tiêu chính để xem phân tích khoảng trống kỹ năng.')}
            action={<Link className="ll-inline-action-link" to="/growth/goals">{t('Thiết lập mục tiêu')}</Link>}
          />
        </Card>
      )}
    </div>
  );
}
