/**
 * Transactional email content (Vietnamese). Deliberately carries no user-supplied text, so the
 * messages cannot be used to relay someone else's wording to an address.
 */
const KINDS = Object.freeze({
  email_verification: {
    path: '/verify-email',
    subject: 'Xác minh email cho tài khoản LearnLoop',
    intro: 'Bạn (hoặc ai đó) vừa đăng ký tài khoản LearnLoop bằng địa chỉ email này.',
    action: 'Xác minh email',
    ignore: 'Nếu bạn không đăng ký, hãy bỏ qua thư này. Tài khoản chưa xác minh sẽ không đăng nhập được.',
  },
  password_reset: {
    path: '/reset-password',
    subject: 'Đặt mật khẩu LearnLoop',
    intro: 'Địa chỉ email này đã có tài khoản LearnLoop. Bạn nhận thư vì có người yêu cầu đặt lại mật khẩu, hoặc vừa đăng ký lại bằng địa chỉ này.',
    action: 'Đặt mật khẩu mới',
    ignore: 'Nếu bạn không yêu cầu, hãy bỏ qua thư này. Không ai đặt được mật khẩu mới nếu không mở liên kết trên.',
  },
});

function describeLifetime(expiresAt, now) {
  const minutes = Math.max(1, Math.round((expiresAt.getTime() - now.getTime()) / 60000));
  return minutes >= 60 ? `${Math.round(minutes / 60)} giờ` : `${minutes} phút`;
}

export function buildMailMessage(kind, { publicAppUrl, token, expiresAt, now = new Date() }) {
  const spec = KINDS[kind];
  if (!spec) throw new Error(`Unknown mail kind: ${kind}`);
  const url = new URL(`${publicAppUrl.replace(/\/+$/u, '')}${spec.path}`);
  url.searchParams.set('token', token);
  const link = url.toString();
  const lifetime = expiresAt instanceof Date ? describeLifetime(expiresAt, now) : null;
  const validity = `${lifetime ? `Liên kết có hiệu lực trong ${lifetime} và` : 'Liên kết'} chỉ dùng được một lần.`;
  const text = [
    'Xin chào,', '', spec.intro, '', `${spec.action}: ${link}`, '', validity, spec.ignore, '', 'LearnLoop',
  ].join('\n');
  const href = link.replaceAll('&', '&amp;');
  const html = `<!doctype html><html lang="vi"><body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.6">
<p>Xin chào,</p><p>${spec.intro}</p>
<p><a href="${href}" style="display:inline-block;padding:10px 18px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:6px">${spec.action}</a></p>
<p>Nếu nút không mở được, hãy sao chép liên kết này vào trình duyệt:<br>${href}</p>
<p>${validity}<br>${spec.ignore}</p><p>LearnLoop</p></body></html>`;
  return Object.freeze({ subject: spec.subject, text, html, link });
}
