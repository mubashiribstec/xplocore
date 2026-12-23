import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { ImportResult } from '../types.ts';
import { apiService } from '../api.ts';
import { statusText, Button } from './ui.tsx';
import Modal from './Modal.tsx';

/** Upload a spreadsheet, then see exactly what happened to it. */
const ImportDialog: React.FC<{ module: string; title: string; onClose: () => void; onDone: () => void }> = ({ module, title, onClose, onDone }) => {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<(ImportResult & { file: string }) | null>(null);
  const upload = async (file: File) => {
    setBusy(true);
    try { setRes({ ...(await apiService.importSpreadsheet(module, file)), file: file.name }); onDone(); }
    catch (e: any) { toast.error(e.message || 'Import failed', { duration: 8000 }); }
    finally { setBusy(false); }
  };
  const line = (n: number, one: string, many: string) => (n ? <li><b className="text-slate-800">{n}</b> {n === 1 ? one : many}</li> : null);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-5 text-sm text-slate-600">
        <p>Use your own Excel (.xlsx) or CSV file with one heading row. Common headings such as “Employee Name”, “Designation” or “Date of Joining” are recognised. Write dates as day/month/year.</p>
        <div className="flex flex-wrap gap-3">
          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold bg-primary-600 text-white hover:bg-primary-700 cursor-pointer focus-within:ring-2 focus-within:ring-offset-2 focus-within:ring-primary-500">
            <i className={`fas ${busy ? 'fa-spinner animate-spin' : 'fa-upload'}`} aria-hidden="true"></i> {res ? 'Choose another file' : 'Choose file'}
            <input type="file" className="sr-only" disabled={busy} accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
          </label>
          <Button tone="secondary" icon="fa-file-excel" onClick={() => apiService.downloadTemplate(module).catch(e => toast.error(e.message))}>Download a template</Button>
        </div>
        {res && (
          <div className="space-y-4 border-t border-slate-200 pt-5" role="status">
            <div>
              <p className="font-semibold text-slate-800 mb-1">{res.file}</p>
              <ul className="space-y-0.5">
                {line(res.created, 'row added', 'rows added')}{line(res.updated, 'row updated', 'rows updated')}
                {line(res.skipped, 'row skipped: already in the list', 'rows skipped: already in the list')}{line(res.failed, 'row not imported', 'rows not imported')}
              </ul>
            </div>
            {!!res.errors.length && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800"><p className="font-semibold mb-1">Correct these rows and upload the file again:</p><ul className="max-h-48 overflow-y-auto space-y-0.5" tabIndex={0}>{res.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
            {!!res.notes.length && <ul className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-0.5">{res.notes.map(n => <li key={n}>{n}</li>)}</ul>}
            <details>
              <summary className="cursor-pointer font-semibold text-slate-700">Which columns were used?</summary>
              <ul className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-1">{res.used_columns.map(c => <li key={c.head}>{c.head} → {statusText(c.column)}</li>)}</ul>
              {!!res.ignored_columns.length && <p className="mt-2">Not used: {res.ignored_columns.join(', ')}</p>}
            </details>
          </div>
        )}
      </div>
    </Modal>
  );
};
export default ImportDialog;
