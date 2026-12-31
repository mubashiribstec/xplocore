'use strict';
const ExcelJS = require('exceljs');
const { columnsOf, kindOfColumn } = require('../schema');
const { bad } = require('../http');

/**
 * Offices keep lists with their own headings ("Employee Name", "Date of
 * Joining", "CNIC") and local formats (15/07/2022, 145,000). This file turns
 * such a sheet into rows with our column names and plain values.
 */
// table -> column -> heading for the template (first) and other headings people use
const HEADINGS = {
  employees: {
    id: ['Staff ID', 'Employee ID', 'Employee No', 'Employee Code', 'Emp ID', 'Emp Code'],
    name: ['Name', 'Employee Name', 'Full Name', 'Staff Name', 'Employee'],
    department: ['Department', 'Dept', 'Section'],
    role: ['Job title', 'Designation', 'Position', 'Title', 'Post'],
    joining_date: ['Joining date', 'Date of Joining', 'DOJ', 'Joined', 'Join Date', 'Hire Date', 'Start Date'],
    base_salary: ['Salary', 'Basic Salary', 'Monthly Salary', 'Basic Pay'],
    email: ['E-mail', 'Email Address', 'Mail'],
    phone: ['Phone', 'Mobile', 'Mobile No', 'Mobile Number', 'Phone No', 'Phone Number', 'Cell', 'Cell No', 'Contact', 'Contact No', 'Contact Number'],
    national_id: ['National ID', 'CNIC', 'CNIC No', 'NIC', 'ID Card', 'ID Card No'],
    bank_account: ['Bank account', 'Account No', 'Account Number', 'IBAN', 'Bank Account No'],
    emergency_contact: ['Emergency contact', 'Emergency Number'],
    address: ['Address', 'Home Address'],
    last_increment_date: ['Last increment', 'Last Increment Date'],
    is_active: ['Status', 'Active'],
    leaving_date: ['Leaving date', 'Date of Leaving', 'Last Working Day']
  },
  items: {
    id: ['Asset tag', 'Asset ID', 'Tag', 'Tag No'],
    name: ['Asset name', 'Name', 'Item', 'Item Name', 'Asset'],
    category: ['Category', 'Asset Type'],
    model: ['Model', 'Model No'], serial: ['Serial number', 'Serial', 'Serial No', 'SN', 'S/N'],
    location: ['Location', 'Room'], department: ['Department', 'Dept'],
    assignedTo: ['Assigned to', 'User', 'Used By', 'Holder', 'Custodian', 'Employee', 'Employee Name'],
    supplier: ['Supplier', 'Vendor'], cost: ['Cost', 'Price', 'Value', 'Amount', 'Purchase Price'],
    purchaseDate: ['Purchase date', 'Date of Purchase', 'Bought On', 'Bought'], warranty: ['Warranty until', 'Warranty', 'Warranty Expiry'],
    status: ['Status'], description: ['Notes', 'Remarks', 'Description']
  },
  suppliers: {
    name: ['Supplier', 'Supplier Name', 'Vendor', 'Vendor Name', 'Company', 'Company Name', 'Name'], contact_person: ['Contact person', 'Contact', 'Contact Name'],
    phone: ['Phone', 'Mobile', 'Mobile No', 'Phone No', 'Phone Number', 'Contact No', 'Contact Number'], email: ['E-mail', 'Email Address'], address: ['Address'], category: ['Category']
  },
  departments: { name: ['Department', 'Department Name', 'Name'], manager: ['Manager', 'Head of Department', 'HOD'], head: ['Second contact'], budget_allocated: ['Yearly budget', 'Budget'] },
  holidays: { date: ['Date'], label: ['Holiday', 'Name', 'Occasion'], type: ['Type'] }
};
const plain = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** heading in the file -> our column. Exact column names (as exported) always win. Own fields go by their name. */
const mapHeaders = (table, headers, fields = []) => {
  const cols = columnsOf(table), byPlain = new Map(cols.map(c => [plain(c), c]));
  for (const f of fields) byPlain.set(plain(f.label), `custom:${f.id}`);
  for (const [col, names] of Object.entries(HEADINGS[table] || {})) for (const n of names) if (!byPlain.has(plain(n)) && cols.includes(col)) byPlain.set(plain(n), col);
  if (table === 'users') byPlain.set('password', 'password');
  const map = new Map(), taken = new Set();
  for (const pass of ['exact', 'alias']) {
    for (const head of headers) {
      if (map.has(head)) continue;
      const col = pass === 'exact' ? (cols.includes(head) ? head : null) : byPlain.get(plain(head));
      if (col && !taken.has(col)) { map.set(head, col); taken.add(col); }
    }
  }
  return map;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ymd = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
const NUMERIC_DATE = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4}|\d{2})$/;
const year = (s) => (s.length === 2 ? 2000 + Number(s) - (Number(s) > 60 ? 100 : 0) : Number(s));
/** Day first, as most of the world writes it, unless the column proves otherwise (12/25/2026). */
const monthFirst = (values) => values.some(v => { const m = String(v ?? '').trim().match(NUMERIC_DATE); return m && Number(m[2]) > 12; });
const parseDate = (v, usStyle) => {
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}([T ]|$)/.test(s)) return s;
  let m = s.match(NUMERIC_DATE), out = null;
  if (m) out = usStyle ? ymd(year(m[3]), Number(m[1]), Number(m[2])) : ymd(year(m[3]), Number(m[2]), Number(m[1]));
  else if ((m = s.match(/^(\d{1,2})[\s\-/.]*([A-Za-z]{3})[A-Za-z]*[\s\-/.,]*(\d{4}|\d{2})$/))) out = ymd(year(m[3]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[1]));
  else if ((m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})$/))) out = ymd(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[2]));
  if (!out) throw bad(`"${s}" is not a date we understand. Write it as day/month/year, e.g. 15/07/2022`);
  return out;
};
const parseNumber = (v) => {
  if (typeof v === 'number') return v;
  let s = String(v).replace(/^\s*(rs\.?|pkr|usd|inr|aed|[$€£₹])\s*/i, '').replace(/\/-\s*$/, '').replace(/\s/g, '');
  // "1.234,56": one or two digits after the last comma can only be a decimal comma. Else commas part thousands (or lakhs).
  if (/^-?[\d.]*,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw bad(`"${v}" is not a number`);
  return Number(s);
};
const parseBool = (v) => (typeof v === 'boolean' ? v : !/^(0|no|n|false|off|inactive|left|resigned|terminated|disabled)$/i.test(String(v).trim()));

/** Convert parsed sheet rows. Each result is { data } or { error }, in file order. */
const normalise = (table, headers, rows, fields = []) => {
  const map = mapHeaders(table, headers, fields);
  const own = new Map(fields.map(f => [`custom:${f.id}`, f]));
  const kindOf = (col) => (own.has(col) ? { DATE: 'date', NUMBER: 'number' }[own.get(col).type] : kindOfColumn(table, col));
  const usStyle = new Map([...map].filter(([, c]) => kindOf(c) === 'date').map(([h, c]) => [c, monthFirst(rows.map(r => r[h]))]));
  const out = rows.map((raw) => {
    try {
      const data = {};
      for (const [head, col] of map) {
        let v = raw[head];
        if (typeof v === 'string') v = v.trim().replace(/^'(?=[=+\-@\t\r])/, '');      // undo the export's formula guard
        if (v === '' || v === undefined) v = null;
        if (v !== null) {
          const kind = kindOf(col);
          if (kind === 'date') v = parseDate(v, usStyle.get(col));
          else if (kind === 'number') v = parseNumber(v);
          else if (kind === 'bool') v = parseBool(v);
        }
        if (own.has(col)) (data.custom ||= {})[own.get(col).id] = v; else data[col] = v;
      }
      return { data };
    } catch (e) { return { error: e.message }; }
  });
  return { rows: out, used: [...map].map(([head, column]) => ({ head, column: own.get(column)?.label || column })), ignored: headers.filter(x => !map.has(x)) };
};

/** An empty sheet with the headings we understand best. */
const template = async (table, fields = []) => {
  if (!HEADINGS[table]) return null;
  const cols = { ...HEADINGS[table], ...Object.fromEntries(fields.map(f => [f.id, [f.label]])) };
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(table);
  const list = Object.entries(cols).filter(([c]) => c !== 'id');
  ws.columns = list.map(([, n]) => ({ header: n[0], width: Math.max(14, n[0].length + 4) }));
  ws.getRow(1).font = { bold: true };
  list.forEach(([c], i) => {
    if (kindOfColumn(table, c) === 'date' || fields.some(f => f.id === c && f.type === 'DATE')) { ws.getColumn(i + 1).numFmt = 'dd/mm/yyyy'; ws.getCell(1, i + 1).note = 'day/month/year'; }
  });
  return wb.xlsx.writeBuffer();
};

module.exports = { normalise, template, parseDate, parseNumber };
