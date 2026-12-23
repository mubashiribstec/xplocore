'use strict';
const { addColumns } = require('./helpers');

module.exports = {
  version: 5,
  name: 'field_test',
  async up(conn) {
    // Details every HR office keeps about its staff.
    await addColumns(conn, 'employees', [
      ['phone', 'VARCHAR(50)'], ['national_id', 'VARCHAR(50)'], ['address', 'VARCHAR(255)'],
      ['emergency_contact', 'VARCHAR(255)'], ['bank_account', 'VARCHAR(100)']
    ]);
    // Each leave type can have its own yearly allowance (empty = the general default).
    await addColumns(conn, 'lookup_options', [['default_days', 'DECIMAL(5,1)']]);
    await addColumns(conn, 'leave_requests', [['half_day', 'BOOLEAN DEFAULT FALSE'], ['decision_note', 'VARCHAR(255)']]);
    // An administrator can let account managers (HR) hand out a role although it
    // contains access they do not have themselves.
    await addColumns(conn, 'roles', [['delegable', 'BOOLEAN DEFAULT FALSE']]);
    await addColumns(conn, 'settings', [
      ['working_days', "VARCHAR(20) DEFAULT '1,2,3,4,5'"],
      // Days before this are never absences (empty = the first day anyone was recorded).
      ['attendance_start_date', 'DATE']
    ]);
  }
};
