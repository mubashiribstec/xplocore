
import { parseDate, daysBetween, todayYmd, formatDate } from '../lib/dates.ts';
import { plural } from '../lib/text.ts';
import React from 'react';

interface LicenseBannerProps {
  expiry?: string | null;
  trial?: boolean;
  onAction?: () => void;
  threshold?: number; // days
}

const LicenseBanner: React.FC<LicenseBannerProps> = ({ expiry, trial, onAction, threshold = 30 }) => {
  if (!expiry) return null;
  const expiryDate = parseDate(expiry);
  if (!expiryDate) return null;
  const daysLeft = daysBetween(todayYmd(), expiry);
  if (!trial && daysLeft > threshold) return null;

  const isExpired = daysLeft < 0;
  const cls = daysLeft < 7
    ? 'bg-rose-50 border-rose-200 text-rose-700'
    : trial
      ? 'bg-blue-50 border-blue-200 text-blue-700'
      : 'bg-amber-50 border-amber-200 text-amber-700';

  return (
    <div className={`mb-6 border ${cls} rounded-2xl px-5 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 animate-fadeIn`}>
      <div className="flex items-center gap-3 text-xs font-bold">
        <i className={`fas ${isExpired ? 'fa-exclamation-circle' : 'fa-clock'}`}></i>
        <span>
          {isExpired
            ? `The ${trial ? 'trial' : 'licence'} has ended. Enter a new key to go on.`
            : `${trial ? 'Trial' : 'Licence'}: ${daysLeft ? `${plural(daysLeft, 'day')} left, until ${formatDate(expiry)}` : 'today is the last day'}. ${trial ? 'To go on after that, enter a licence key.' : 'Ask your vendor for a new key in time.'}`}
        </span>
      </div>
      {onAction && (
        <button type="button"
          onClick={onAction}
          className="px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-bold hover:bg-slate-50"
        >
          {trial ? 'Enter a key' : 'Open settings'}
        </button>
      )}
    </div>
  );
};

export default LicenseBanner;
