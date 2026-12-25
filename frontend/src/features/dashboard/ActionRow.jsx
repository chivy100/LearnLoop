import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export default function ActionRow({ to, title, description, icon: Icon }) {
  return (
    <Link to={to} className="ll-action-row">
      <div className="flex items-start gap-3 min-w-0">
        {Icon && (
          <span className="ll-kpi-icon mt-0.5" aria-hidden="true">
            <Icon size={15} />
          </span>
        )}
        <div className="min-w-0">
          <strong className="block text-sm font-semibold text-teal-900">{title}</strong>
          <span className="block text-xs text-text-secondary mt-0.5 leading-relaxed">{description}</span>
        </div>
      </div>
      <ArrowRight size={16} aria-hidden="true" className="text-muted shrink-0" />
    </Link>
  );
}
