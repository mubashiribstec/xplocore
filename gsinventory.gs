
/**
 * SmartStock Inventory - Google Apps Script Backend
 * Serves the React frontend and handles API requests using Spreadsheet storage.
 */

function doGet(e) {
  return HtmlService.createTemplateFromFile('index.html')
    .evaluate()
    .setTitle('SmartStock Inventory')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Main API Router for Google Apps Script calls
 * @param {Object} request { action: string, path: string, data: any }
 */
function api(request) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const action = request.action;
  const path = request.path;
  const data = request.data;
  const id = request.id;

  // Initialize Sheets if they don't exist
  initSheets(ss);

  try {
    switch (action) {
      case 'GET_SETTINGS':
        return getRows(ss, 'settings')[0] || defaultSettings();
      case 'UPDATE_SETTINGS':
        updateRow(ss, 'settings', 'GLOBAL', data);
        return { success: true };
      case 'GET':
        return getRows(ss, path);
      case 'POST':
        upsertRow(ss, path, data);
        return { success: true };
      case 'DELETE':
        deleteRow(ss, path, id);
        return { success: true };
      case 'LOGIN':
        return handleLogin(ss, data.username, data.password);
      case 'WIPE':
        wipeAllData(ss);
        return { success: true };
      default:
        throw new Error('Action not supported');
    }
  } catch (e) {
    return { error: e.toString() };
  }
}

// --- HELPER FUNCTIONS ---

function initSheets(ss) {
  const required = ['settings', 'users', 'roles', 'items', 'movements', 'suppliers', 'licenses', 'maintenance_logs'];
  required.forEach(name => {
    if (!ss.getSheetByName(name)) {
      const sheet = ss.insertSheet(name);
      if (name === 'settings') {
        sheet.appendRow(['id', 'software_name', 'primary_color', 'system_id', 'license_key', 'software_description']);
        sheet.appendRow(['GLOBAL', 'SmartStock Inventory', 'indigo', 'GAS-' + Math.floor(Math.random()*9000), 'PRE-ACTIVATED', 'Enterprise Asset Management']);
      } else if (name === 'users') {
        sheet.appendRow(['id', 'username', 'password', 'role', 'full_name', 'department', 'is_active']);
        sheet.appendRow(['U-001', 'admin', 'admin', 'ADMIN', 'System Admin', 'IT', 'true']);
      } else {
        // Just header placeholders, dynamic headers handled during upsert if needed
        sheet.appendRow(['id']); 
      }
    }
  });
}

function getRows(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const rows = data.slice(1);
  
  return rows.map(row => {
    let obj = {};
    headers.forEach((h, i) => {
      let val = row[i];
      // Convert true/false strings to boolean
      if (val === 'true') val = true;
      if (val === 'false') val = false;
      obj[h] = val;
    });
    return obj;
  });
}

function upsertRow(ss, sheetName, data) {
  const sheet = ss.getSheetByName(sheetName);
  const rows = sheet.getDataRange().getValues();
  const headers = rows[0];
  const idIndex = headers.indexOf('id');
  
  // Update existing
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][idIndex] == data.id) {
      headers.forEach((h, j) => {
        if (data.hasOwnProperty(h)) {
          sheet.getRange(i + 1, j + 1).setValue(data[h]);
        }
      });
      return;
    }
  }
  
  // Append new - align with headers
  const newRow = headers.map(h => data.hasOwnProperty(h) ? data[h] : "");
  sheet.appendRow(newRow);
}

function deleteRow(ss, sheetName, id) {
  const sheet = ss.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIndex = headers.indexOf('id');
  
  for (let i = 1; i < data.length; i++) {
    if (data[i][idIndex] == id) {
      sheet.deleteRow(i + 1);
      return;
    }
  }
}

function handleLogin(ss, username, password) {
  const users = getRows(ss, 'users');
  const user = users.find(u => u.username === username && u.password === password);
  if (!user) throw new Error('Invalid credentials');
  return user;
}

function wipeAllData(ss) {
  const sheets = ['items', 'movements', 'maintenance_logs', 'licenses'];
  sheets.forEach(name => {
    const sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastRow() > 1) {
      sheet.deleteRows(2, sheet.getLastRow() - 1);
    }
  });
}

function defaultSettings() {
  return { id: 'GLOBAL', software_name: 'SmartStock Inventory', primary_color: 'indigo', license_key: 'GAS-FREE' };
}
