import React, { useState } from 'react';
import { SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';

/** The uploaded logo, or the icon chosen in Settings. */
export const BrandMark: React.FC<{ settings: SystemSettings; className?: string; onDark?: boolean }> = ({ settings, className = 'w-10 h-10', onDark }) => {
  const [broken, setBroken] = useState('');
  const logo = settings.company_logo;
  if (logo && broken !== logo) return (
    <span className={`${className} shrink-0 rounded-xl bg-[#fff] border border-slate-200 p-1 flex items-center justify-center overflow-hidden`}>
      <img src={apiService.logoUrl(logo)} alt="" className="max-w-full max-h-full object-contain" onError={() => setBroken(logo)} />
    </span>
  );
  return <span className={`${className} shrink-0 rounded-xl flex items-center justify-center text-xl ${onDark ? 'bg-white/15 text-white' : 'bg-primary-600 text-white'}`}><i className={`fas ${settings.software_logo || 'fa-user-shield'}`} aria-hidden="true"></i></span>;
};

/** Page shown before someone is signed in, or while something must be done first. */
export const Gate: React.FC<{ settings: SystemSettings; title: string; intro?: React.ReactNode; wide?: boolean; children: React.ReactNode }> = ({ settings, title, intro, wide, children }) => (
  <main className="min-h-dvh flex items-center justify-center bg-slate-100 p-4">
    <div className={`w-full ${wide ? 'max-w-xl' : 'max-w-md'} bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden animate-fadeIn`}>
      <div className="px-6 sm:px-8 pt-7 flex items-center gap-3">
        <BrandMark settings={settings} />
        <p className="font-bold text-slate-800 poppins">{settings.software_name}</p>
      </div>
      <div className="p-6 sm:p-8 pt-6 sm:pt-6 space-y-5">
        <div><h1 className="text-xl font-bold text-slate-800">{title}</h1>{intro && <div className="text-sm text-slate-600 mt-1.5">{intro}</div>}</div>
        {children}
      </div>
    </div>
  </main>
);
