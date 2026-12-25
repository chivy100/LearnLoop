const STEPS = { ArrowRight: 1, ArrowLeft: -1 };

function moveSelection(event) {
  const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
  const current = tabs.indexOf(event.target);
  let next = null;
  if (event.key in STEPS) next = (current + STEPS[event.key] + tabs.length) % tabs.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  if (current < 0 || next === null) return;
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}

/** Pill tabs with one tab stop; arrow, Home and End keys move and select. */
export default function Tabs({ label, items, value, onChange }) {
  const hasSelection = items.some(([id]) => id === value);
  return (
    <div className="ll-pill-tabs" role="tablist" aria-label={label} onKeyDown={moveSelection}>
      {items.map(([id, text], index) => {
        const selected = id === value;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected || (!hasSelection && index === 0) ? 0 : -1}
            className={`ll-pill-tab ${selected ? 'is-active' : ''}`}
            onClick={() => onChange(id)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}
