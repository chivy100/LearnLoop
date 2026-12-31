import { useEffect } from 'react';
import { t } from '../i18n/locale.js';

/** The link a plain left click would follow to another page of this app, or null. */
function leavingLink(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target?.closest?.('a[href]');
  if (!link || link.target === '_blank' || link.hasAttribute('download')) return null;
  const next = new URL(link.href, window.location.href);
  if (next.origin !== window.location.origin) return null;
  return next.pathname === window.location.pathname && next.search === window.location.search ? null : link;
}

/**
 * While `dirty`, asks before a link, a reload or closing the tab throws away what was written.
 * The browser's Back button is not covered: the router cannot hold it back.
 */
export function useUnsavedWarning(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const onUnload = (event) => { event.preventDefault(); event.returnValue = ''; };
    // Capture phase, so the question comes before the router follows the link.
    const onClick = (event) => {
      if (!leavingLink(event) || window.confirm(t('Nội dung bạn viết chưa được lưu. Rời trang sẽ mất nội dung này. Vẫn rời trang?'))) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}
