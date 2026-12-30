import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { EmployeeDocument } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { addDaysYmd, formatDate, todayYmd } from '../lib/dates.ts';
import { labelOf, optionsOf } from '../lib/lists.ts';
import { confirmDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import { Button, Field, IconButton, inputCls } from './ui.tsx';

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
const blank = () => ({ type: optionsOf('DOC_TYPE')[0]?.[0] || 'OTHER', title: '', expires_on: '' });

/** Papers of a staff member: contracts, ID copies, certificates. */
const EmployeeDocumentsPanel: React.FC<{ employeeId: string }> = ({ employeeId }) => {
  const [docs, setDocs] = useState<EmployeeDocument[] | null>(null);
  const [form, setForm] = useState<{ doc?: EmployeeDocument; about: ReturnType<typeof blank>; file: File | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = can('hr.documents');
  const load = useCallback(() => apiService.getEmployeeDocuments(employeeId).then(setDocs).catch((e: any) => { setDocs([]); toast.error(e.message || 'Could not load the documents'); }), [employeeId]);
  useEffect(() => { load(); }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    try {
      if (form.doc) await apiService.updateEmployeeDocument(form.doc.id, form.about);
      else if (form.file) await apiService.uploadEmployeeDocument(employeeId, form.file, form.about);
      toast.success('Document saved'); setForm(null); load();
    } catch (err: any) { toast.error(err.message || 'Could not save the document', { duration: 6000 }); }
    finally { setBusy(false); }
  };
  const remove = async (d: EmployeeDocument) => {
    if (!await confirmDialog({ title: 'Delete this document?', body: d.title || d.original_filename, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.deleteEmployeeDocument(d.id); toast.success('Deleted'); load(); } catch (e: any) { toast.error(e.message || 'Could not delete'); }
  };
  const expiry = (d?: string | null) => (!d ? null : d < todayYmd() ? <b className="text-rose-700">ended {formatDate(d)}</b> : d <= addDaysYmd(todayYmd(), 30) ? <b className="text-amber-800">ends {formatDate(d)}</b> : <>ends {formatDate(d)}</>);

  return (
    <section>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="font-bold text-slate-800">Documents</h3>
        {canEdit && <Button size="sm" tone="secondary" icon="fa-plus" onClick={() => setForm({ about: blank(), file: null })}>Add document</Button>}
      </div>
      {docs && !docs.length && <p className="text-sm text-slate-500">No documents yet.</p>}
      <ul className="divide-y divide-slate-100">
        {docs?.map(d => (
          <li key={d.id} className="py-2.5 flex items-center gap-3">
            <i className={`fas ${d.mime_type?.startsWith('image/') ? 'fa-image' : 'fa-file-lines'} text-slate-500 w-5 text-center`} aria-hidden="true"></i>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-800 truncate">{d.title || d.original_filename}</p>
              <p className="text-xs text-slate-500">{labelOf('DOC_TYPE', d.type)} · {size(d.size)} · added {formatDate(d.uploaded_at)}{d.expires_on && <> · {expiry(d.expires_on)}</>}</p>
            </div>
            <IconButton icon="fa-download" label={`Download ${d.title || d.original_filename}`} onClick={() => apiService.downloadEmployeeDocument(d.id, d.original_filename).catch(e => toast.error(e.message))} />
            {canEdit && <IconButton icon="fa-pen" label={`Edit ${d.title || d.original_filename}`} onClick={() => setForm({ doc: d, about: { type: d.type || 'OTHER', title: d.title || '', expires_on: d.expires_on || '' }, file: null })} />}
            {canEdit && <IconButton icon="fa-trash-alt" tone="danger" label={`Delete ${d.title || d.original_filename}`} onClick={() => remove(d)} />}
          </li>
        ))}
      </ul>
      {form && (
        <Modal title={form.doc ? 'Edit document' : 'Add document'} size="sm" onClose={() => setForm(null)}>
          <form onSubmit={save} className="space-y-5">
            {!form.doc && <Field label="File" hint="PDF, Word, Excel, text or a picture, up to 10 MB"><input type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,image/png,image/jpeg,image/webp" className={`${inputCls} file:mr-3 file:border-0 file:bg-transparent file:font-semibold`} onChange={e => setForm({ ...form, file: e.target.files?.[0] || null })} /></Field>}
            <Field label="Kind"><select className={inputCls} value={form.about.type} onChange={e => setForm({ ...form, about: { ...form.about, type: e.target.value } })}>{optionsOf('DOC_TYPE', form.about.type).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Name (optional)"><input maxLength={150} className={inputCls} value={form.about.title} onChange={e => setForm({ ...form, about: { ...form.about, title: e.target.value } })} placeholder="For example Passport" /></Field>
            <Field label="Valid until (optional)" hint="HR is reminded before this day"><input type="date" className={inputCls} value={form.about.expires_on} onChange={e => setForm({ ...form, about: { ...form.about, expires_on: e.target.value } })} /></Field>
            <div className="flex justify-end gap-3"><Button tone="secondary" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" icon="fa-save" busy={busy}>Save</Button></div>
          </form>
        </Modal>
      )}
    </section>
  );
};
export default EmployeeDocumentsPanel;
