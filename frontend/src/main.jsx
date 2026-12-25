import { getLocale, registerCatalogue } from './i18n/locale.js';
import './fonts.css';
import './styles.css';

// Many labels are module constants, so the catalogue must be in place before the app is imported.
async function start() {
  document.documentElement.lang = getLocale();
  if (getLocale() === 'en') {
    try {
      const [{ EN }, { CONTENT_EN }, { registerContent }] = await Promise.all([
        import('./i18n/messages.en.js'),
        import('./i18n/content.en.js'),
        import('./i18n/server-content.js'),
      ]);
      registerCatalogue('en', EN);
      registerContent(CONTENT_EN);
      document.title = 'LearnLoop — LEARN SMART · MOVE FORWARD WITH CONFIDENCE';
      document.querySelector('meta[name="description"]')?.setAttribute('content', 'LearnLoop — a career learning platform for IT: track skills and learn with a community.');
    } catch {
      // Without the catalogue the interface stays in Vietnamese rather than not starting.
      document.documentElement.lang = 'vi';
    }
  }
  await import('./bootstrap.jsx');
}

void start();
