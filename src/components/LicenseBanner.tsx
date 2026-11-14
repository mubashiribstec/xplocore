
import { parseDate, daysBetween, todayYmd, formatDate } from '../lib/dates.ts';
import React from 'react';

interface LicenseBannerProps {
  expiry?: string | null;
  onAction?: () => void;
  threshold?: number; // days
}

const LicenseBanner: React.FC<LicenseBannerProps> = ({ expiry, onAction, threshold = 30 }) => {
  if (!expiry) return null;
  const expiryDate = parseDate(expiry);
  if (!expiryDate) return null;
  const daysLeft = daysBetween(todayYmd(), expiry);
  if (daysLeft > threshold) return null;

  const isExpired = daysLeft < 0;
  const cls = isExpired
    ? 'bg-rose-50 border-rose-200 text-rose-700'
    : daysLeft < 7
      ? 'bg-rose-50 border-rose-200 text-rose-700'
      : 'bg-amber-50 border-amber-200 text-amber-700';

  return (
    <div className={`mb-6 border ${cls} rounded-2xl px-5 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 animate-fadeIn`}>
      <div className="flex items-center gap-3 text-xs font-bold">
        <i className={`fas ${isExpired ? 'fa-exclamation-circle' : 'fa-clock'}`}></i>
        <span>
          {isExpired
            ? `License expired ${Math.abs(daysLeft)} day(s) ago — features may be disabled until renewed.`
            : `License expires in ${daysLeft} day(s) (${formatDate(expiry)}). Renew soon to avoid disruption.`}
        </span>
      </div>
      {onAction && (
        <button
          onClick={onAction}
          className="px-4 py-2 bg-white border border-slate-200 rounded-xl text-[10px] font-black uppercase tracking-wider hover:bg-slate-50"
        >
          Open settings
        </button>
      )}
    </div>
  );
};

export default LicenseBanner;
