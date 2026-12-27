import { t } from '../i18n/locale.js';
import { Component, createElement } from 'react';

function reloadPage() {
  if (typeof window !== 'undefined') window.location.reload();
}

function safeErrorName(error) {
  return typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,60}$/.test(error.name)
    ? error.name
    : 'Error';
}

export default class RenderErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  // A page that failed must not hide the next one the person opens.
  componentDidUpdate(previous) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) this.setState({ hasError: false });
  }

  componentDidCatch(error, info) {
    console.error('[LearnLoop] UI render failure', {
      errorName: safeErrorName(error),
      componentStack: typeof info?.componentStack === 'string' ? info.componentStack : '',
    });
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    const region = this.props.region ? t('Không thể tải {region}.', { region: this.props.region }) : t('LearnLoop không thể hiển thị trang này.');

    return createElement(
      'section',
      { className: 'runtime-error-fallback', role: 'alert', 'aria-label': t('Lỗi hiển thị LearnLoop') },
      createElement('h2', null, t('Không thể hiển thị khu vực này')),
      createElement(
        'p',
        null,
        t('{region} Nếu bạn đang nhập thông tin, hãy kiểm tra xem đã được lưu chưa trước khi tiếp tục.', { region }),
      ),
      createElement('button', { className: 'button button-primary', type: 'button', onClick: reloadPage }, t('Tải lại LearnLoop')),
    );
  }
}
