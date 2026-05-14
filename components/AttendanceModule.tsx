
import React, { useState, useEffect, useMemo } from 'react';
import toast from 'react-hot-toast';
import { AttendanceRecord, User, UserRole, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';

interface AttendanceModuleProps {
  currentUser: User;
  allUsers?: User[];
  settings: SystemSettings;
}

const AttendanceModule: React.FC<AttendanceModuleProps> = ({ currentUser, allUsers = [], settings }) => {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeSession, setActiveSession] = useState<AttendanceRecord | null>(null);
  const [viewMode, setViewMode] = useState<'matrix' | 'list'>('matrix');
  
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth());
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());

  const todayStr = now.toISOString().split('T')[0];
  const isAdmin = currentUser.role === UserRole.ADMIN;
  const isManager = currentUser.role === UserRole.MANAGER;
  const isManagement = currentUser.role !== UserRole.STAFF;

  const calculateDuration = (start: string | null, end: string | null): number => {
    if (!start || !end) return 0;
    try {
      const startTime = new Date(start.replace(' ', 'T')).getTime();
      const endTime = new Date(end.replace(' ', 'T')).getTime();
      return Math.max(0, (endTime - startTime) / (1000 * 60 * 60));
    } catch (e) { return 0; }
  };

  const sanitizeDateForSQL = (d: any): string => {
    if (!d) return todayStr;
    try {
      const dateObj = typeof d === 'string' ? new Date(d) : d;
      if (isNaN(dateObj.getTime())) return todayStr;
      return dateObj.toISOString().split('T')[0];
    } catch (e) { return todayStr; }
  };

  const formatDateTimeForSQL = (dateVal: any): string | null => {
    if (!dateVal) return null;
    try {
      const d = typeof dateVal === 'string' ? new Date(dateVal.replace(' ', 'T')) : dateVal;
      const pad = (n: number) => n.toString().padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    } catch (e) { return null; }
  };

  const filteredRecords = useMemo(() => {
    if (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.HR) return records;
    if (currentUser.role === UserRole.MANAGER) {
      const deptUserIds = allUsers.filter(u => u.department === currentUser.department).map(u => u.id);
      return records.filter(r => deptUserIds.includes(r.user_id) || r.user_id === currentUser.id);
    }
    if (currentUser.role === UserRole.TEAM_LEAD) {
      const subordinateIds = allUsers.filter(u => u.team_lead_id === currentUser.id).map(u => u.id);
      return records.filter(r => subordinateIds.includes(r.user_id) || r.user_id === currentUser.id);
    }
    return records.filter(r => r.user_id === currentUser.id);
  }, [records, currentUser, allUsers]);

  const fetchRecords = async () => {
    setLoading(true);
    try {
      const all = await apiService.getAttendance();
      setRecords(all || []);
      const active = all
        .filter(r => r.user_id === currentUser.id && !r.check_out)
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      setActiveSession(active || null);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load attendance');
    } finally { setLoading(false); }
  };

  useEffect(() => { fetchRecords(); }, [currentUser.id]);

  // Compute if a check-in is LATE based on org working hours (with 15-min grace).
  const computeStatus = (checkInDate: Date): AttendanceRecord['status'] => {
    const start = settings.working_hours_start || '09:00';
    const [h, m] = start.split(':').map(n => parseInt(n) || 0);
    const cutoff = new Date(checkInDate);
    cutoff.setHours(h, m + 15, 0, 0);
    return checkInDate > cutoff ? 'LATE' : 'PRESENT';
  };

  const handleCheckIn = async () => {
    const alreadyCheckedInToday = records.some(
      r => r.user_id === currentUser.id && sanitizeDateForSQL(r.date) === todayStr
    );
    if (alreadyCheckedInToday && currentUser.role === UserRole.STAFF) {
      toast.error('You have already checked in today.');
      return;
    }
    const checkInDate = new Date();
    try {
      await apiService.saveAttendance({
        id: `ATT-${currentUser.id}-${Date.now()}`,
        user_id: currentUser.id,
        username: currentUser.username,
        date: todayStr,
        check_in: formatDateTimeForSQL(checkInDate),
        check_out: null,
        status: computeStatus(checkInDate),
        location: 'Office'
      });
      toast.success('Checked in');
      fetchRecords();
    } catch (err: any) {
      toast.error(err.message || 'Check-in failed');
    }
  };

  const handleCheckOut = async () => {
    if (!activeSession) return;
    try {
      await apiService.saveAttendance({
        ...activeSession,
        check_out: formatDateTimeForSQL(new Date())
      });
      toast.success('Checked out');
      fetchRecords();
    } catch (err: any) {
      toast.error(err.message || 'Check-out failed');
    }
  };

  const handleDeleteRecord = async (id: string) => {
    if (!isAdmin) {
      toast.error('Only admins can delete attendance records.');
      return;
    }
    if (!window.confirm('Permanently delete this attendance record?')) return;
    try {
      await apiService.genericDelete('attendance', id);
      toast.success('Record deleted');
      fetchRecords();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  const handleRequestDelete = async (record: AttendanceRecord) => {
    const reason = window.prompt('Reason for deletion request:');
    if (!reason) return;
    try {
      await apiService.genericSave('attendance_delete_requests', {
        id: `ADR-${Date.now()}`,
        attendance_id: record.id,
        requested_by: currentUser.full_name,
        reason,
        status: 'PENDING'
      });
      toast.success('Deletion request sent to admin.');
    } catch (err: any) {
      toast.error(err.message || 'Failed to send request.');
    }
  };

  const handleExport = async () => {
    try {
      await apiService.exportCsv('attendance');
      toast.success('Attendance exported');
    } catch (err: any) {
      toast.error(err.message || 'Export failed');
    }
  };

  const handlePrintMonthlySummary = () => {
    const monthName = months[selectedMonth];
    const summary = matrixData.map(row => {
      const totalDays = row.stats.present + row.stats.absent;
      return {
        username: row.username,
        present: row.stats.present,
        absent: row.stats.absent,
        weeklyHrs: row.stats.weeklyHrs.toFixed(1),
        monthlyHrs: row.stats.monthlyHrs.toFixed(1),
        attendancePct: totalDays > 0 ? Math.round((row.stats.present / totalDays) * 100) : 0
      };
    });
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) { toast.error('Popup blocked'); return; }
    const css = `
      body { font-family: 'Segoe UI', Arial, sans-serif; padding: 32px; color: #1e293b; }
      h1 { margin: 0; font-size: 22px; }
      .sub { color: #64748b; font-size: 12px; margin-bottom: 24px; }
      table { width: 100%; border-collapse: collapse; }
      th, td { padding: 8px 12px; text-align: left; font-size: 12px; border-bottom: 1px solid #e2e8f0; }
      th { background: #f8fafc; color: #475569; font-size: 10px; text-transform: uppercase; letter-spacing: 1px; }
      .num { text-align: right; font-variant-numeric: tabular-nums; }
      .footer { margin-top: 36px; font-size: 10px; color: #94a3b8; text-align: center; }
    `;
    const rowsHtml = summary.map(s => `
      <tr>
        <td>${s.username}</td>
        <td class="num">${s.present}</td>
        <td class="num">${s.absent}</td>
        <td class="num">${s.attendancePct}%</td>
        <td class="num">${s.weeklyHrs}</td>
        <td class="num">${s.monthlyHrs}</td>
      </tr>
    `).join('');
    win.document.write(`<!doctype html><html><head><title>Attendance ${monthName} ${selectedYear}</title><style>${css}</style></head><body>
      <h1>Monthly Attendance Summary</h1>
      <div class="sub">${monthName} ${selectedYear} · Generated ${new Date().toLocaleString()}</div>
      <table>
        <thead><tr>
          <th>Personnel</th>
          <th class="num">Present</th>
          <th class="num">Absent</th>
          <th class="num">Attendance %</th>
          <th class="num">Weekly Hrs</th>
          <th class="num">Monthly Hrs</th>
        </tr></thead>
        <tbody>${rowsHtml || '<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:32px">No data</td></tr>'}</tbody>
      </table>
      <div class="footer">Confidential · ${currentUser.full_name}</div>
      <script>window.onload = () => window.print();</script>
    </body></html>`);
    win.document.close();
  };

  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const daysInMonth = new Date(selectedYear, selectedMonth + 1, 0).getDate();
  const daysArray = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  // Restore Stats logic
  const personalStats = useMemo(() => {
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0,0,0,0);
    
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6);

    const myRecs = records.filter(r => r.user_id === currentUser.id);

    const weekly = myRecs
      .filter(r => {
        const d = new Date(sanitizeDateForSQL(r.date));
        return d >= startOfWeek && d <= endOfWeek;
      })
      .reduce((acc, r) => acc + calculateDuration(r.check_in, r.check_out), 0);

    const monthly = myRecs
      .filter(r => {
        const d = new Date(sanitizeDateForSQL(r.date));
        return d.getMonth() === selectedMonth && d.getFullYear() === selectedYear;
      })
      .reduce((acc, r) => acc + calculateDuration(r.check_in, r.check_out), 0);

    return { weekly: weekly.toFixed(1), monthly: monthly.toFixed(1) };
  }, [records, currentUser, selectedMonth, selectedYear]);

  const matrixData = useMemo(() => {
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0,0,0,0);
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6);

    const relevantUsernames = isManagement 
      ? Array.from(new Set(filteredRecords.map(r => r.username))).sort() 
      : [currentUser.username];

    return relevantUsernames.map(username => {
      const userRecords = filteredRecords.filter(r => r.username === username);
      const monthlyRecords = userRecords.filter(r => {
        const d = new Date(sanitizeDateForSQL(r.date));
        return d.getMonth() === selectedMonth && d.getFullYear() === selectedYear;
      });

      const days: Record<number, AttendanceRecord> = {};
      monthlyRecords.forEach(r => {
        days[new Date(sanitizeDateForSQL(r.date)).getDate()] = r;
      });

      const stats = {
        present: monthlyRecords.filter(r => r.status === 'PRESENT' || r.status === 'LATE').length,
        absent: 0,
        weeklyHrs: userRecords
          .filter(r => {
            const d = new Date(sanitizeDateForSQL(r.date));
            return d >= startOfWeek && d <= endOfWeek;
          })
          .reduce((acc, r) => acc + calculateDuration(r.check_in, r.check_out), 0),
        monthlyHrs: monthlyRecords.reduce((acc, r) => acc + calculateDuration(r.check_in, r.check_out), 0)
      };

      // Calculate absences for the month
      daysArray.forEach(d => {
        if (!days[d]) {
          const checkDate = new Date(selectedYear, selectedMonth, d);
          const isPast = (selectedYear < now.getFullYear() || (selectedYear === now.getFullYear() && selectedMonth < now.getMonth()) || (selectedYear === now.getFullYear() && selectedMonth === now.getMonth() && d < now.getDate()));
          if (isPast && checkDate.getDay() !== 0 && checkDate.getDay() !== 6) {
            stats.absent++;
          }
        }
      });

      return { username, days, stats };
    });
  }, [filteredRecords, selectedMonth, selectedYear, currentUser, isManagement]);

  const displayTime = (timeStr: string | null) => {
    if (!timeStr) return '-';
    try {
      const date = new Date(timeStr.replace(' ', 'T'));
      return isNaN(date.getTime()) ? '-' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return '-'; }
  };

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Shift Control Deck */}
      <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-6">
          <div className="w-16 h-16 bg-indigo-50 rounded-3xl flex items-center justify-center text-indigo-600 text-3xl border border-indigo-100">
            <i className="fas fa-clock-rotate-left"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Shift Console</h3>
            <p className="text-slate-500 font-medium">Tracking Scoped Logs</p>
          </div>
        </div>
        <div className="flex gap-4">
          {!activeSession ? (
            <button onClick={handleCheckIn} className="px-8 py-4 bg-indigo-600 text-white rounded-2xl font-bold hover:bg-indigo-700 transition flex items-center gap-2 shadow-lg shadow-indigo-100">
              <i className="fas fa-sign-in-alt"></i> Check In
            </button>
          ) : (
            <button onClick={handleCheckOut} className="px-8 py-4 bg-rose-600 text-white rounded-2xl font-bold hover:bg-rose-700 transition flex items-center gap-2 shadow-lg shadow-rose-100">
              <i className="fas fa-sign-out-alt"></i> Check Out
            </button>
          )}
        </div>
      </div>

      {/* Quick Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-2 bg-white p-6 rounded-[2rem] border border-slate-100 shadow-sm flex items-center justify-between">
           <div className="flex items-center gap-3">
              <select value={selectedMonth} onChange={e => setSelectedMonth(parseInt(e.target.value))} className="bg-slate-50 border-none rounded-xl px-4 py-2 font-bold text-slate-700">
                {months.map((m, i) => <option key={m} value={i}>{m}</option>)}
              </select>
              <select value={selectedYear} onChange={e => setSelectedYear(parseInt(e.target.value))} className="bg-slate-50 border-none rounded-xl px-4 py-2 font-bold text-slate-700">
                {[2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
              </select>
           </div>
           <div className="flex items-center gap-2">
             <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-200">
                <button onClick={() => setViewMode('matrix')} className={`px-4 py-2 rounded-lg text-xs font-bold transition ${viewMode === 'matrix' ? 'bg-indigo-600 text-white' : 'text-slate-400'}`}>Grid View</button>
                <button onClick={() => setViewMode('list')} className={`px-4 py-2 rounded-lg text-xs font-bold transition ${viewMode === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-400'}`}>Full Ledger</button>
             </div>
             {isManagement && (
               <>
                 <button
                   onClick={handlePrintMonthlySummary}
                   className="px-3 py-2 bg-blue-50 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold hover:bg-blue-600 hover:text-white transition flex items-center gap-2"
                   title="Print monthly summary"
                 >
                   <i className="fas fa-print"></i>
                 </button>
                 <button
                   onClick={handleExport}
                   className="px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold hover:bg-emerald-600 hover:text-white transition flex items-center gap-2"
                   title="Export attendance to CSV"
                 >
                   <i className="fas fa-file-csv"></i>
                 </button>
               </>
             )}
           </div>
        </div>
        <div className="bg-white px-6 py-4 rounded-[2rem] border border-slate-100 shadow-sm flex flex-col justify-center">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">My Weekly Hrs</span>
            <span className="text-2xl font-black text-indigo-600">{personalStats.weekly}</span>
        </div>
        <div className="bg-white px-6 py-4 rounded-[2rem] border border-slate-100 shadow-sm flex flex-col justify-center">
            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">My Monthly Hrs</span>
            <span className="text-2xl font-black text-indigo-600">{personalStats.monthly}</span>
        </div>
      </div>

      {viewMode === 'matrix' ? (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden animate-slideUp">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-[10px] font-black uppercase text-slate-400">
                  <th className="sticky left-0 bg-slate-50 px-6 py-4 z-10 min-w-[180px]">Personnel Profile</th>
                  {daysArray.map(d => (
                    <th key={d} className="px-1 py-4 text-center min-w-[28px]">{d}</th>
                  ))}
                  <th className="px-4 py-4 text-center text-indigo-500 min-w-[80px]">Weekly Hrs</th>
                  <th className="px-4 py-4 text-center text-indigo-600 min-w-[80px]">Monthly Hrs</th>
                  <th className="px-4 py-4 text-right min-w-[80px]">P/A</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {matrixData.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50 transition group">
                    <td className="sticky left-0 bg-white px-6 py-4 z-10 border-r border-slate-50">
                      <span className="text-xs font-bold text-slate-700">{row.username}</span>
                    </td>
                    {daysArray.map(d => {
                      const record = row.days[d];
                      const checkDate = new Date(selectedYear, selectedMonth, d);
                      const currentYr = now.getFullYear();
                      const currentMo = now.getMonth();
                      const currentDay = now.getDate();
                      const isPast = (selectedYear < currentYr || (selectedYear === currentYr && selectedMonth < currentMo) || (selectedYear === currentYr && selectedMonth === currentMo && d < currentDay));
                      const isWeekend = checkDate.getDay() === 0 || checkDate.getDay() === 6;
                      
                      let dotColor = 'bg-slate-100';
                      if (record) dotColor = 'bg-emerald-500';
                      else if (isPast && !isWeekend) dotColor = 'bg-rose-500';

                      return (
                        <td key={d} className="px-1 py-4 text-center">
                          <div 
                            title={record ? `Present` : (isPast && !isWeekend ? 'Absent' : '')}
                            className={`w-2.5 h-2.5 rounded-full mx-auto transition-all group-hover:scale-125 ${dotColor}`}
                          ></div>
                        </td>
                      );
                    })}
                    <td className="px-4 py-4 text-center text-xs font-black text-indigo-500">{row.stats.weeklyHrs.toFixed(1)}</td>
                    <td className="px-4 py-4 text-center text-xs font-black text-indigo-600">{row.stats.monthlyHrs.toFixed(1)}</td>
                    <td className="px-4 py-4 text-right">
                       <div className="flex justify-end gap-1">
                          <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-600 rounded text-[9px] font-bold">{row.stats.present}P</span>
                          <span className="px-1.5 py-0.5 bg-rose-50 text-rose-600 rounded text-[9px] font-bold">{row.stats.absent}A</span>
                       </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
              <tr>
                <th className="px-8 py-5">Date</th>
                {isManagement && <th className="px-8 py-5">Personnel</th>}
                <th className="px-8 py-5">Time Slot</th>
                <th className="px-8 py-5">Duration</th>
                <th className="px-8 py-5 text-center">Status</th>
                {isManagement && <th className="px-8 py-5 text-center">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {filteredRecords.slice(0, 50).map(record => {
                const duration = calculateDuration(record.check_in, record.check_out);
                return (
                  <tr key={record.id} className="hover:bg-slate-50/50">
                    <td className="px-8 py-4 text-xs font-bold">{sanitizeDateForSQL(record.date)}</td>
                    {isManagement && <td className="px-8 py-4 text-xs text-indigo-600 font-bold">{record.username}</td>}
                    <td className="px-8 py-4 text-xs text-slate-500">
                      {displayTime(record.check_in)} <i className="fas fa-arrow-right mx-1 opacity-20"></i> {displayTime(record.check_out)}
                    </td>
                    <td className="px-8 py-4 text-xs font-black text-slate-700">
                      {duration > 0 ? `${duration.toFixed(1)} hrs` : '-'}
                    </td>
                    <td className="px-8 py-4 text-center">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border ${
                        record.status === 'PRESENT' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                        record.status === 'LATE' ? 'bg-amber-50 text-amber-600 border-amber-100' :
                        record.status === 'ON-LEAVE' ? 'bg-blue-50 text-blue-600 border-blue-100' :
                        'bg-rose-50 text-rose-600 border-rose-100'
                      }`}>
                        {record.status}
                      </span>
                    </td>
                    {isManagement && (
                      <td className="px-8 py-4 text-center">
                        {isAdmin ? (
                           <button onClick={() => handleDeleteRecord(record.id)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-500 hover:bg-rose-500 hover:text-white transition flex items-center justify-center border border-rose-100 mx-auto">
                             <i className="fas fa-trash-alt text-[10px]"></i>
                           </button>
                        ) : isManager ? (
                           <button onClick={() => handleRequestDelete(record)} className="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-600 font-bold text-[10px] border border-amber-100 hover:bg-amber-100 transition mx-auto">
                             Request Delete
                           </button>
                        ) : null}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default AttendanceModule;
