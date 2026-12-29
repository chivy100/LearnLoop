import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

const STORAGE_KEY = 'learnloop.navGroups';

function readChoices() {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/**
 * A menu section that folds away. The person's choice is remembered; until then `defaultOpen`
 * decides. A closed section still shows the page being read.
 */
export default function NavGroup({ id, title, defaultOpen = true, children }) {
  const [choice, setChoice] = useState(() => readChoices()[id]);
  const open = choice ?? defaultOpen;

  function toggle() {
    setChoice(!open);
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ ...readChoices(), [id]: !open }));
    } catch { /* the choice then lasts until the page is reloaded */ }
  }

  return (
    <div className={`sidebar-group ${open ? '' : 'is-closed'}`}>
      <button type="button" className="sidebar-group-title" aria-expanded={open} onClick={toggle}>
        <span>{title}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {children}
    </div>
  );
}
