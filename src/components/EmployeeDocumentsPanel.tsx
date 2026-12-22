
import { can } from '../lib/permissions.ts';
import { formatDate } from '../lib/dates.ts';
import React, { useEffect, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { EmployeeDocument } from '../types.ts';

interface Props {
  employeeId: string;
}

const FALLBACK_TYPES = ['CONTRACT', 'NID', 'PASSPORT', 'CERTIFICATE', 'OFFER_LETTER', 'OTHER'];

const fmtSize = (b: number) => {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB']; let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 10 ? 0 : 1)} ${u[i]}`;
};

const EmployeeDocumentsPanel: React.FC<Props> = ({ employeeId }) => {
  const [docs, setDocs] = useState<EmployeeDocument[]>([]);
  const [busy, setBusy] = useState(false);
  const [docType, setDocType] = useState('CONTRACT');
  const [docTypes, setDocTypes] = useState<string[]>(FALLBACK_TYPES);
  useEffect(() => {
    apiService.getLookups('DOC_TYPE').then(rows => {
      const vals = (rows || []).map(r => r.value).filter(Boolean);
      if (vals.length) {
        setDocTypes(vals);
        setDocType(prev => vals.includes(prev) ? prev : vals[0]);
      }
    }).catch(() => {});
  }, []);

  const canEdit = can('hr.employees.manage');

  const load = async () => {
    try { setDocs(await apiService.getEmployeeDocuments(employeeId)); }
    catch (err: any) { toast.error(err.message || 'Failed to load documents'); }
  };

  useEffect(() => { load(); }, [employeeId]); // eslint-disable-line react-hooks/exhaustive-deps -- reload when the employee changes

  const handleUpload = async (file: File) => {
    setBusy(true);
    try {
      await apiService.uploadEmployeeDocument(employeeId, file, docType);
      toast.success('Document uploaded');
      load();
    } catch (err: any) {
      toast.error(err.message || 'Upload failed');
    } finally { setBusy(false); }
  };

  const handleDownload = async (d: EmployeeDocument) => {
    try { await apiService.downloadEmployeeDocument(d.id, d.original_filename); }
    catch (err: any) { toast.error(err.message || 'Download failed'); }
  };

  const handleDelete = async (d: EmployeeDocument) => {
    if (!await confirmDialog({ title: 'Delete this document?', body: d.original_filename, tone: 'danger', confirmLabel: 'Delete' })) return;
    try {
      await apiService.deleteEmployeeDocument(d.id);
      toast.success('Deleted');
      load();
    } catch (err: any) { toast.error(err.message || 'Delete failed'); }
  };

  return (
    <div className="bg-slate-50 rounded-2xl border border-slate-100 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-bold text-slate-500">Documents</h4>
        {canEdit && (
          <label className="px-3 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-bold cursor-pointer hover:bg-primary-700 transition">
            {busy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-upload mr-1"></i> Upload</>}
            <input
              type="file"
              className="hidden"
              disabled={busy}
              onChange={e => { const f = e.target.files?.[0]; if (f) handleUpload(f); e.target.value = ''; }}
            />
          </label>
        )}
      </div>
      {canEdit && (
        <label className="block flex items-center gap-2">
          <span className="text-xs font-bold text-slate-500">Type</span>
          <select value={docType} onChange={e => setDocType(e.target.value)} className="px-2 py-1 bg-white border border-slate-100 rounded text-xs">
            {docTypes.map(t => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
          </select>
          <p className="text-xs text-slate-500">PDF / DOC / image · max 10 MB</p>
        </label>
      )}
      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
        {docs.length === 0 && (
          <p className="text-xs text-slate-500 italic text-center py-4">No documents on file yet.</p>
        )}
        {docs.map(d => (
          <div key={d.id} className="flex items-center justify-between p-3 bg-white border border-slate-100 rounded-xl">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 bg-slate-50 text-slate-500 rounded-lg flex items-center justify-center text-sm">
                <i className={`fas ${d.mime_type?.startsWith('image/') ? 'fa-image' : 'fa-file-alt'}`}></i>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-800 truncate">{d.original_filename}</p>
                <p className="text-xs text-slate-500">{(d.type || 'OTHER').replace(/_/g, ' ')} · {fmtSize(d.size)} · {formatDate(d.uploaded_at)}</p>
              </div>
            </div>
            <div className="flex gap-1 ml-2 shrink-0">
              <button type="button" onClick={() => handleDownload(d)} className="w-8 h-8 rounded-lg bg-primary-50 text-primary-600 hover:bg-primary-100" title="Download" aria-label="Download">
                <i className="fas fa-download text-xs"></i>
              </button>
              {canEdit && (
                <button type="button" onClick={() => handleDelete(d)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100" title="Delete" aria-label="Delete">
                  <i className="fas fa-trash-alt text-xs"></i>
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default EmployeeDocumentsPanel;
