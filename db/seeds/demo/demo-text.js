// Demo sentences that earlier seeds wrote in English. Re-seeding rewrites them in place, so
// existing demo databases read the same as new ones and nothing is inserted twice.
// History tables are append-only for the runtime account and are left as they were written.
export const DEMO_TEXT_RENAMES = Object.freeze([
  ['job_postings', 'description_summary', 'Synthetic academic fixture posting only.', 'Tin tuyển dụng minh họa, chỉ dùng cho mục đích học tập.'],
  ['market_reports', 'provenance_summary', 'SYNTHETIC_DEMO academic fixture only; not a real hiring measure.', 'SYNTHETIC_DEMO dữ liệu minh họa cho học tập; không phản ánh tuyển dụng thực tế.'],
  ['career_goals', 'title', 'DEMO: Backend Junior Readiness', 'DEMO: Sẵn sàng cho vị trí Backend Junior'],
  ['skill_evidence', 'title', 'DEMO: JS API Exercise', 'DEMO: Bài tập API JavaScript'],
  ['skill_evidence', 'description', 'Synthetic demo URL-only evidence.', 'Minh chứng minh họa, chỉ gồm một liên kết.'],
  ['roadmaps', 'title', 'DEMO: 8-Week Full Stack Roadmap', 'DEMO: Lộ trình Full Stack 8 tuần'],
  ['roadmap_items', 'title', 'DEMO: Review SQL joins & indexing', 'DEMO: Ôn phép JOIN và chỉ mục SQL'],
  ['learning_pulses', 'notes', 'DEMO pulse fixture', 'DEMO: Check-in minh họa'],
  ['learning_pulses', 'progress_note', 'Practiced core labs', 'Đã làm các bài lab chính'],
  ['learning_pulses', 'difficult_topic', 'Async patterns', 'Xử lý bất đồng bộ'],
  ['feedback_submissions', 'topic', 'DEMO: Lab pacing', 'DEMO: Nhịp độ buổi lab'],
  ['feedback_submissions', 'body', 'SYNTHETIC_DEMO anonymous feedback item.', 'DEMO: Góp ý ẩn danh, mong buổi lab đi chậm hơn một chút.'],
  ['improvement_proposals', 'title', 'DEMO: Add guided async debugging lab', 'DEMO: Thêm buổi lab gỡ lỗi bất đồng bộ có hướng dẫn'],
  ['improvement_proposals', 'problem_summary', 'Aggregate pulse shows async patterns difficulty.', 'Số liệu check-in cho thấy người học gặp khó với xử lý bất đồng bộ.'],
  ['improvement_proposals', 'evidence_summary', 'Linked to visible N=10 snapshot.', 'Dựa trên bản tổng hợp đủ ngưỡng 10 người.'],
  ['you_said_we_did_items', 'summary_headline', 'DEMO: Extra Q&A office hour added', 'DEMO: Đã thêm giờ hỏi đáp ngoài buổi học'],
  ['you_said_we_did_items', 'action_or_reason', 'Scheduled weekly 45-minute synthetic demo office hour.', 'Đã xếp lịch giờ hỏi đáp 45 phút mỗi tuần (dữ liệu minh họa).'],
  ['study_groups', 'description', 'SYNTHETIC_DEMO public study group.', 'Nhóm học công khai minh họa.'],
  ['study_groups', 'description', 'SYNTHETIC_DEMO study group.', 'Nhóm học minh họa.'],
  ['community_posts', 'title', 'DEMO: How to write clear async unit tests?', 'DEMO: Viết unit test bất đồng bộ sao cho rõ ràng?'],
  ['community_posts', 'body', 'SYNTHETIC_DEMO discussion post.', 'Mọi người thường tổ chức test cho hàm bất đồng bộ như thế nào?'],
  ['post_comments', 'body', 'DEMO: Keep tests deterministic and isolated.', 'DEMO: Giữ cho test ổn định và độc lập với nhau.'],
  ['post_comments', 'body', 'DEMO: Thanks, that helped!', 'DEMO: Cảm ơn bạn, mình làm được rồi!'],
]);

export async function localizeDemoText(tx) {
  for (const [table, column, from, to] of DEMO_TEXT_RENAMES) {
    await tx.execute(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, [to, from]);
  }
}
