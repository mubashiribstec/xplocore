import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { ImportResult } from '../types.ts';
import { apiService } from '../api.ts';
import { plural, statusText } from '../lib/text.ts';
import { Button, Notice } from './ui.tsx';
import Modal from './Modal.tsx';

/** Choose a spreadsheet, see what would happen, then import it. */
const ImportDialog: React.FC<{ module: string; title: string; onClose: () => void; onDone: () => void }> = ({ module, title, onClose, onDone }) => {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<ImportResult | null>(null);
  const run = async (f: File, dry: boolean) => {
    setBusy(true);
    try {
      const r = await apiService.importSpreadsheet(module, f, dry);
      setFile(f); setRes(r);
      if (!dry) { toast.success(`${plural(r.created + r.updated, 'row')} imported`); onDone(); }
    } catch (e: any) { setRes(null); toast.error(e.message || 'Could not read the file', { duration: 8000 }); }
    finally { setBusy(false); }
  };
  const good = res ? res.created + res.updated : 0;
  const facts = res ? ([
    [res.created, res.dry_run ? 'will be added' : 'added'], [res.updated, res.dry_run ? 'will be updated' : 'updated'],
    [res.skipped, 'already in the list, skipped'], [res.failed, res.dry_run ? 'have a problem' : 'not imported']
  ] as [number, string][]).filter(([n]) => n) : [];
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-5 text-sm text-slate-600">
        <p>Use your own Excel (.xlsx) or CSV file with one heading row. Common headings such as “Employee Name”, “Designation” or “Date of Joining” are recognised. Write dates as day/month/year. Nothing is saved until you have seen the result of a check.</p>
        <div className="flex flex-wrap gap-3">
          <label className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold cursor-pointer focus-within:ring-2 focus-within:ring-offset-2 focus-within:ring-primary-500 ${res ? 'border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-primary-600 text-white hover:bg-primary-700'}`}>
            <i className={`fas ${busy ? 'fa-spinner animate-spin' : 'fa-upload'}`} aria-hidden="true"></i> {res ? 'Choose another file' : 'Choose file'}
            <input type="file" className="sr-only" disabled={busy} accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => { const f = e.target.files?.[0]; if (f) run(f, true); e.target.value = ''; }} />
          </label>
          {!res && <Button tone="secondary" icon="fa-file-excel" onClick={() => apiService.downloadTemplate(module).catch(e => toast.error(e.message))}>Download a template</Button>}
        </div>
        {res && file && (
          <div className="space-y-4 border-t border-slate-200 pt-5" role="status">
            <div>
              <p className="font-semibold text-slate-800">{file.name}</p>
              <p className="text-xs text-slate-500 mb-3">{res.dry_run ? 'Checked. Nothing is saved yet.' : 'Imported.'}</p>
              <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">{facts.map(([n, what]) => <li key={what} className="rounded-xl bg-slate-50 p-3"><b className="block text-xl text-slate-800">{n.toLocaleString()}</b><span className="text-xs">{what}</span></li>)}</ul>
            </div>
            {!!res.errors.length && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700"><p className="font-semibold mb-1">{res.dry_run ? 'These rows cannot be imported. Correct them in the file and choose it again, or go on without them:' : 'Not imported. Correct these rows and choose the file again:'}</p><ul className="max-h-48 overflow-y-auto space-y-0.5" tabIndex={0}>{res.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
            {!!res.notes.length && <Notice tone="warning"><ul className="space-y-0.5">{res.notes.map(n => <li key={n}>{n}</li>)}</ul></Notice>}
            <details>
              <summary className="cursor-pointer font-semibold text-slate-700">Which columns are used?</summary>
              <ul className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-1">{res.used_columns.map(c => <li key={c.head}>{c.head} → {statusText(c.column)}</li>)}</ul>
              {!!res.ignored_columns.length && <p className="mt-2">Not used: {res.ignored_columns.join(', ')}</p>}
            </details>
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
              <Button tone="secondary" onClick={onClose}>{res.dry_run ? 'Cancel' : 'Close'}</Button>
              {res.dry_run && <Button icon="fa-check" busy={busy} disabled={!good} onClick={() => run(file, false)}>Import {plural(good, 'row')}</Button>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
export default ImportDialog;
