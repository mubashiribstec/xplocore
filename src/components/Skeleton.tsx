
import React from 'react';

/** Generic shimmer rectangle. */
export const SkeletonLine: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`bg-slate-100 rounded animate-pulse ${className}`} />
);

/** A card placeholder used while initial data is loading. */
export const CardSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-3 animate-pulse">
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 bg-slate-100 rounded-xl" />
      <div className="flex-1 space-y-2">
        <div className="h-3 w-1/3 bg-slate-100 rounded" />
        <div className="h-2 w-1/5 bg-slate-100 rounded" />
      </div>
    </div>
    <div className="space-y-2 pt-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-3 bg-slate-100 rounded" style={{ width: `${85 - i * 12}%` }} />
      ))}
    </div>
  </div>
);

/** Loose page-level placeholder. Use when first-load data is missing. */
export const PageSkeleton: React.FC = () => (
  <div className="space-y-6">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} rows={1} />)}
    </div>
    <CardSkeleton rows={6} />
  </div>
);

export default PageSkeleton;
