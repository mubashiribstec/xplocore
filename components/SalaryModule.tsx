
import React, { useMemo, useState, useEffect } from 'react';
import { Employee, User, SalaryHistory, UserRole } from '../types.ts';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';

interface SalaryModuleProps {
  employees: Employee[];
  currentUser: User;
}

const SalaryModule: React.FC<SalaryModuleProps> = ({ employees, currentUser }) => {
  const [activeTab, setActiveTab] = useState<'payouts' | 'history'>('payouts');
  const [history, setHistory] = useState<SalaryHistory[]>([]);
  const [adjustingEmp, setAdjustingEmp] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const fetchHistory = async () => {
    try {
      const data = await apiService.get<SalaryHistory>('salary_history');
      setHistory(data || []);
    } catch (e) { console.error(e); }
  };

  useEffect(() => { fetchHistory(); }, []);

  const calculateTotalPF = (empId: string) => {
    return history
      .filter(h => h.employee_id === empId)
      .reduce((acc, curr) => acc + (Number(curr.pf_deduction) || 0), 0);
  };

  const getSalaryInfo = (emp: Employee) => {
    const base = Number(emp.base_salary) || 30000;
    const joining = emp.joining_date ? new Date(emp.joining_date) : null;
    const now = new Date();
    
    let isAnniversaryAlert = false;
    let pfDeduction = 0;

    if (joining) {
      // Calculate full months difference
      const monthsDiff = (now.getFullYear() - joining.getFullYear()) * 12 + (now.getMonth() - joining.getMonth());
      const yearsDiff = monthsDiff / 12;

      // Rule: Anniversary alert after 1 year
      if (yearsDiff >= 1) isAnniversaryAlert = true;

      // Rule: Count PF only after 3 full months of joining (effectively from the 4th month/salary onwards)
      if (monthsDiff >= 3) {
        pfDeduction = 2000;
      }
    }

    const totalPF = calculateTotalPF(emp.id);
    const isProbation = joining ? ((now.getTime() - joining.getTime()) / (1000 * 3600 * 24 * 30.44)) < (emp.probation_months || 3) : true;

    return { 
      base, 
      pfDeduction, 
      net: base - pfDeduction, 
      isProbation, 
      isAnniversaryAlert, 
      totalPF 
    };
  };

  const handleProcessPayout = async (emp: Employee) => {
    const info = getSalaryInfo(emp);
    const id = `PAY-${Date.now()}`;
    const payload: SalaryHistory = {
      id,
      employee_id: emp.id,
      employee_name: emp.name,
      amount_paid: info.net,
      pf_deduction: info.pfDeduction,
      bonus: 0,
      payment_date: new Date().toISOString().split('T')[0],
      month_year: new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date())
    };

    if (window.confirm(`Confirm payout of Rs. ${info.net.toLocaleString()} for ${emp.name}?`)) {
      await apiService.genericSave('salary_history', payload);
      fetchHistory();
      alert("Payout recorded successfully.");
    }
  };

  const handleUpdateBase = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget as HTMLFormElement);
    const newVal = Number(formData.get('base'));
    
    if (isNaN(newVal) || newVal < 0) {
      alert("Invalid salary value.");
      return;
    }

    setLoading(true);
    try {
      const updatedEmp = { ...adjustingEmp, base_salary: newVal };
      // Persistent save
      await apiService.genericSave('employees', updatedEmp);
      setAdjustingEmp(null);
      alert("Manual increment applied successfully.");
      // Hard refresh of app state to ensure directory and payroll match
      window.location.reload(); 
    } catch (err) {
      alert("Failed to update salary: " + err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8 animate-fadeIn">
      <div className="flex justify-center mb-6">
        <div className="bg-white p-1 rounded-2xl border border-slate-200 shadow-sm flex">
          <button onClick={() => setActiveTab('payouts')} className={`px-8 py-3 rounded-xl font-bold text-sm transition ${activeTab === 'payouts' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-100' : 'text-slate-400 hover:text-slate-600'}`}>
            <i className="fas fa-hand-holding-usd mr-2"></i> Monthly Payouts
          </button>
          <button onClick={() => setActiveTab('history')} className={`px-8 py-3 rounded-xl font-bold text-sm transition ${activeTab === 'history' ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-100' : 'text-slate-400 hover:text-slate-600'}`}>
            <i className="fas fa-history mr-2"></i> Salary History
          </button>
        </div>
      </div>

      {activeTab === 'payouts' ? (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50 flex items-center justify-between">
             <h3 className="text-xl font-bold text-slate-800 poppins">Enterprise Payroll Projection</h3>
             <div className="flex items-center gap-3">
                <span className="w-3 h-3 bg-indigo-500 rounded-full animate-pulse"></span>
                <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest">PF eligibility: After 3 months of joining</p>
             </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                  <th className="px-8 py-5">Employee & Status</th>
                  <th className="px-8 py-5 text-right">Base Salary</th>
                  <th className="px-8 py-5 text-right">PF Contribution</th>
                  <th className="px-8 py-5 text-right font-black">Net Payable</th>
                  <th className="px-8 py-5 text-right">Total PF Fund</th>
                  <th className="px-8 py-5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {employees.map(emp => {
                  const info = getSalaryInfo(emp);
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/50 transition">
                      <td className="px-8 py-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-sm ${info.isAnniversaryAlert ? 'bg-amber-500' : 'bg-indigo-500'}`}>
                             {info.isAnniversaryAlert ? <i className="fas fa-gift"></i> : emp.name.charAt(0)}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                               <p className="text-sm font-bold text-slate-800">{emp.name}</p>
                               {info.isAnniversaryAlert && <span className="bg-amber-50 text-amber-600 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md border border-amber-200">Anniversary!</span>}
                            </div>
                            <p className="text-[10px] text-slate-400">{emp.joining_date || 'N/A'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-8 py-4 text-sm font-bold text-slate-600 text-right">Rs. {info.base.toLocaleString()}</td>
                      <td className="px-8 py-4 text-sm font-bold text-rose-500 text-right">{info.pfDeduction > 0 ? `-Rs. ${info.pfDeduction.toLocaleString()}` : (info.isProbation ? 'Probation' : 'New Joined')}</td>
                      <td className="px-8 py-4 text-sm font-black text-indigo-600 text-right">Rs. {info.net.toLocaleString()}</td>
                      <td className="px-8 py-4 text-sm font-bold text-emerald-600 text-right">Rs. {info.totalPF.toLocaleString()}</td>
                      <td className="px-8 py-4">
                        <div className="flex justify-center gap-2">
                          <button onClick={() => handleProcessPayout(emp)} className="px-3 py-1.5 bg-indigo-50 text-indigo-600 rounded-lg text-[10px] font-bold border border-indigo-100 hover:bg-indigo-600 hover:text-white transition">Process Payout</button>
                          <button onClick={() => setAdjustingEmp(emp)} className="w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:bg-emerald-500 hover:text-white flex items-center justify-center transition shadow-sm border" title="Manual Increment"><i className="fas fa-plus text-[10px]"></i></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50"><h3 className="text-xl font-bold text-slate-800 poppins">Salary Disbursal History</h3></div>
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400">
              <tr><th className="px-8 py-5">Date</th><th className="px-8 py-5">Personnel</th><th className="px-8 py-5 text-right">Amount</th><th className="px-8 py-5 text-right">Month</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {history.sort((a,b) => b.payment_date.localeCompare(a.payment_date)).map(h => (
                <tr key={h.id} className="hover:bg-slate-50 transition text-xs">
                  <td className="px-8 py-4 font-bold">{h.payment_date}</td>
                  <td className="px-8 py-4">{h.employee_name}</td>
                  <td className="px-8 py-4 text-right font-bold text-emerald-600">Rs. {Number(h.amount_paid).toLocaleString()}</td>
                  <td className="px-8 py-4 text-right font-medium text-slate-400">{h.month_year}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {adjustingEmp && (
        <Modal title={`Manual Increment: ${adjustingEmp.name}`} onClose={() => setAdjustingEmp(null)}>
           <form onSubmit={handleUpdateBase} className="space-y-6">
              <div className="space-y-2">
                 <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">New Base Salary (PKR)</label>
                 <input 
                  name="base" 
                  type="number" 
                  step="1000" 
                  className="w-full px-5 py-4 bg-slate-50 border border-slate-100 rounded-2xl font-bold text-2xl text-indigo-600" 
                  defaultValue={adjustingEmp.base_salary} 
                  required 
                 />
              </div>
              <p className="text-[10px] text-amber-600 font-bold">This change will permanently update the baseline for future payouts.</p>
              <button 
                type="submit" 
                disabled={loading}
                className="w-full py-4 bg-indigo-600 text-white rounded-2xl font-bold shadow-lg shadow-indigo-100 transition disabled:opacity-50"
              >
                {loading ? <i className="fas fa-spinner animate-spin"></i> : 'Apply Increment'}
              </button>
           </form>
        </Modal>
      )}
    </div>
  );
};

export default SalaryModule;
