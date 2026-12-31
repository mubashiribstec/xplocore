import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { AttendanceCorrection, AttendanceRecord } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate, formatTime, todayYmd, toYmd } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { promptDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import { Button, Field, Notice, SubmitButton, inputCls } from './ui.tsx';

/** Staff ask for their attendance to be corrected; a manager decides. */
export const mayAskCorrection = () => can('hr.attendance') && Number(settingsNow().correction_days ?? 31) > 0;
const clock = (v?: string | null) => (v ? String(v).slice(11, 16) : '');
const span = (a?: string | null, b?: string | null) => (a ? `${formatTime(a)} to ${b ? formatTime(b) : 'open'}` : 'no times');

/** "Change 28 Dec 2026 to 09:00 to 17:00" */
export const correctionText = (c: AttendanceCorrection, now?: AttendanceRecord | null): string => {
  const day = formatDate(c.date || now?.date, 'an entry');
  if (c.kind === 'ADD') return `Add ${day}, ${span(c.check_in, c.check_out)}`;
  if (c.kind === 'CHANGE') return `Change ${day} to ${span(c.check_in, c.check_out)}`;
  return `Remove the entry of ${day}`;
};

/** Approve or decline, with a reason when declining. Resolves to true when something was decided. */
export const decideCorrection = async (c: AttendanceCorrection, status: 'APPROVED' | 'REJECTED'): Promise<boolean> => {
  const note = status === 'REJECTED' ? await promptDialog({ title: `Decline the request of ${c.requested_by}?`, tone: 'danger', confirmLabel: 'Decline', input: { label: 'Reason (the person sees this)', optional: true } }) : '';
  if (note === null) return false;
  try { await apiService.decideCorrection(c.id, status, note || undefined); toast.success(status === 'APPROVED' ? 'Attendance corrected' : 'Request declined'); return true; }
  catch (e: any) { toast.error(e.message || 'Could not save the decision', { duration: 7000 }); return false; }
};

/** What should be corrected: an entry that exists, or a day without one. */
export const CorrectionForm: React.FC<{ record?: AttendanceRecord | null; onClose: () => void; onSaved: () => void }> = ({ record, onClose, onSaved }) => {
  const today = todayYmd(), back = Number(settingsNow().correction_days ?? 31), s = settingsNow();
  const [kind, setKind] = useState<'CHANGE' | 'REMOVE'>('CHANGE');
  const [f, setF] = useState({ date: record ? toYmd(record.date) : addDaysYmd(today, -1), in: record ? clock(record.check_in) : s.working_hours_start || '09:00', out: record ? clock(record.check_out) : s.working_hours_end || '17:00', reason: '' });
  const remove = !!record && kind === 'REMOVE';
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    // A check-out earlier than the check-in means that work ended after midnight.
    const outDay = f.out && f.out < f.in ? addDaysYmd(f.date, 1) : f.date;
    try {
      await apiService.requestCorrection({
        kind: record ? kind : 'ADD', ...(record ? { attendance_id: record.id } : { date: f.date }), reason: f.reason.trim(),
        ...(remove ? {} : { check_in: f.in ? `${f.date} ${f.in}:00` : null, check_out: f.out ? `${outDay} ${f.out}:00` : null })
      });
      toast.success('Request sent. Your manager decides.');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not send the request', { duration: 7000 }); }
  });
  return (
    <Modal size="sm" title={record ? `Correct ${formatDate(record.date)}` : 'Add a missing day'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {record && (
          <Field label="What is wrong?">
            <select className={inputCls} value={kind} onChange={e => setKind(e.target.value as 'CHANGE' | 'REMOVE')}><option value="CHANGE">The times are not right</option><option value="REMOVE">This entry should not exist</option></select>
          </Field>
        )}
        {!record && <Field label="Day"><input required type="date" max={today} min={addDaysYmd(today, -back)} className={inputCls} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>}
        {!remove && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Came at"><input required type="time" className={inputCls} value={f.in} onChange={e => setF({ ...f, in: e.target.value })} /></Field>
            <Field label="Left at"><input required={!record || !!record.check_out || toYmd(record.date) < today} type="time" className={inputCls} value={f.out} onChange={e => setF({ ...f, out: e.target.value })} /></Field>
          </div>
        )}
        {!remove && !!f.out && f.out < f.in && <Notice>Leaving is earlier than coming, so this counts as the next morning.</Notice>}
        <Field label="Reason"><textarea required rows={2} maxLength={500} placeholder="For example: I forgot to check out" className={inputCls} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon="fa-paper-plane">Send request</SubmitButton>
      </form>
    </Modal>
  );
};

/** Requests that wait: with decisions for managers, with "Withdraw" for the person who asked. */
export const CorrectionList: React.FC<{ rows: AttendanceCorrection[]; records: AttendanceRecord[]; mine: (c: AttendanceCorrection) => boolean; onChanged: () => void }> = ({ rows, records, mine, onChanged }) => {
  const [busy, setBusy] = useState('');
  const act = async (id: string, fn: () => Promise<unknown>) => { setBusy(id); try { if (await fn() !== false) onChanged(); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); } };
  return (
    <ul className="divide-y divide-slate-100">
      {rows.map(c => {
        const now = records.find(r => r.id === c.attendance_id), own = mine(c);
        return (
          <li key={c.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-slate-800">{own ? '' : `${c.requested_by}: `}{correctionText(c, now)}</p>
              <p className="text-slate-500">{c.kind === 'CHANGE' && now ? `Now ${span(now.check_in, now.check_out)}. ` : ''}“{c.reason}”</p>
            </div>
            <div className="flex gap-2 shrink-0">
              {own ? <Button size="sm" tone="secondary" busy={busy === c.id} onClick={() => act(c.id, () => apiService.withdrawCorrection(c.id))}>Withdraw</Button> : <>
                <Button size="sm" tone="success" disabled={!!busy} onClick={() => act(c.id, () => decideCorrection(c, 'APPROVED'))}>Approve</Button>
                <Button size="sm" tone="secondary" disabled={!!busy} onClick={() => act(c.id, () => decideCorrection(c, 'REJECTED'))}>Decline</Button>
              </>}
            </div>
          </li>
        );
      })}
    </ul>
  );
};
