// Lets AttendIQ read files in one Drive folder and save reports to the "AttendIQ Report" Sheet.
// Run setup once in the editor, then deploy as a web app (Execute as: Me, Access: Anyone).
// Anyone holding KEY can read that folder's files and write reports. Never commit the real values.
const KEY = 'CHANGE_ME';
const FINGERPRINT_SHEET = 'FP_ATTENDANCE_SHEET_ID';
const FOLDER_NAMES = ['AttendIQ', 'Attend IQ'];
const REPORT_NAME = 'AttendIQ Report';
const SHEET_TYPE = 'application/vnd.google-apps.spreadsheet';
const DOC_TYPE = 'application/vnd.google-apps.document';
const ENTRY = {
  tab: 'Entry Report',
  keys: [0, 1],
  header: [
    'Date',
    'ID',
    'Name',
    'IN',
    'OUT',
    'Hours',
    'Salary',
    'Status',
    'All punches',
    'Saved at',
  ],
  formats: ['dd-mm-yyyy', '@', '@', '@', '@', '@', '0.00', '@', '@', 'dd-mm-yyyy hh:mm:ss'],
};
const SALARY = {
  tab: 'Salary Report',
  keys: [0, 1, 2],
  header: [
    'From',
    'To',
    'ID',
    'Name',
    'Monthly salary',
    'Total hours',
    'Worked salary',
    'Sunday pay',
    'Leave pay',
    'Grand total',
    'Days without punches',
    'Days without OUT',
    'Saved at',
  ],
  formats: [
    'dd-mm-yyyy',
    'dd-mm-yyyy',
    '@',
    '@',
    '0.00',
    '@',
    '0.00',
    '0.00',
    '0.00',
    '0.00',
    '0',
    '0',
    'dd-mm-yyyy hh:mm:ss',
  ],
};

/** Run once by hand: find the folder, move FP Attendance into it and create the report Sheet. */
function setup() {
  const found = {};
  FOLDER_NAMES.forEach(function (name) {
    const folders = DriveApp.getFoldersByName(name);
    while (folders.hasNext()) {
      const folder = folders.next();
      if (!folder.isTrashed()) found[folder.getId()] = folder;
    }
  });
  const ids = Object.keys(found);
  if (ids.length !== 1)
    throw new Error('Expected one AttendIQ folder in Drive but found ' + ids.length);
  const folder = found[ids[0]];
  const scans = DriveApp.getFileById(FINGERPRINT_SHEET);
  if (!inFolder(scans, ids[0])) scans.moveTo(folder);
  const book = SpreadsheetApp.openById(FINGERPRINT_SHEET);
  if (!book.getSheetByName('Employees')) {
    book
      .insertSheet('Employees')
      .getRange(1, 1, 4, 2)
      .setValues([
        ['ID', 'Name'],
        [1, ''],
        [2, ''],
        [3, ''],
      ]);
  }
  // Use the report Sheet already in the folder, whatever its capital letters or spaces.
  const plain = function (name) {
    return name.toLowerCase().replace(/[^a-z]/g, '');
  };
  const reports = [];
  const existing = folder.getFiles();
  while (existing.hasNext()) {
    const file = existing.next();
    if (
      !file.isTrashed() &&
      file.getMimeType() === SHEET_TYPE &&
      plain(file.getName()) === plain(REPORT_NAME)
    )
      reports.push(file);
  }
  if (reports.length > 1)
    throw new Error('Keep only one AttendIQ Report Sheet in the folder. Found ' + reports.length);
  let report = reports[0];
  if (!report) {
    report = DriveApp.getFileById(SpreadsheetApp.create(REPORT_NAME).getId());
    report.moveTo(folder);
  }
  // Keep this script in the same folder too.
  const script = DriveApp.getFileById(ScriptApp.getScriptId());
  if (!inFolder(script, ids[0])) script.moveTo(folder);
  PropertiesService.getScriptProperties().setProperties({ folder: ids[0], report: report.getId() });
  console.log('READY. Folder: ' + folder.getUrl() + '\nReport Sheet: ' + report.getUrl());
}

/** Handle one JSON request from AttendIQ. */
function doPost(e) {
  let result;
  try {
    const request = JSON.parse(e.postData.contents);
    if (request.key !== KEY)
      throw new Error('This Drive link is not valid. Disconnect and paste the new link.');
    const actions = { list: listFiles, file: readFile, save: saveReport };
    if (!Object.prototype.hasOwnProperty.call(actions, request.action))
      throw new Error('Unknown request.');
    result = { ok: true, data: actions[request.action](request) };
  } catch (error) {
    result = { ok: false, error: String((error && error.message) || error) };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function saved(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) throw new Error('Run setup in the AttendIQ Bridge script first.');
  return value;
}

function inFolder(file, folderId) {
  const parents = file.getParents();
  while (parents.hasNext()) if (parents.next().getId() === folderId) return true;
  return false;
}

function listFiles() {
  const report = saved('report');
  const files = DriveApp.getFolderById(saved('folder')).getFiles();
  const list = [];
  while (files.hasNext() && list.length < 200) {
    const file = files.next();
    const sheet = file.getMimeType() === SHEET_TYPE;
    const doc = file.getMimeType() === DOC_TYPE;
    if (file.isTrashed() || file.getId() === report) continue;
    if (!sheet && !doc && !/\.(txt|csv|xlsx?|xlsm|ods|docx)$/i.test(file.getName())) continue;
    list.push({
      id: file.getId(),
      name: file.getName(),
      sheet: sheet,
      live: file.getId() === FINGERPRINT_SHEET,
    });
  }
  return list.sort(function (a, b) {
    return a.name.localeCompare(b.name);
  });
}

function readFile(request) {
  const file = DriveApp.getFileById(String(request.id));
  if (file.isTrashed() || !inFolder(file, saved('folder')) || file.getId() === saved('report'))
    throw new Error('That file is no longer in the AttendIQ folder.');
  const name = file.getName();
  if (file.getId() === FINGERPRINT_SHEET) return { name: name + '.txt', text: fingerprintText() };
  if (file.getMimeType() === SHEET_TYPE) {
    const tabs = SpreadsheetApp.openById(file.getId())
      .getSheets()
      .filter(function (tab) {
        return tab.getLastRow() > 0;
      });
    if (!tabs.length) throw new Error(name + ' is empty.');
    const rows = tabs[0].getDataRange().getDisplayValues();
    if (request.kind === 'attendance')
      return {
        name: name + '.txt',
        text: rows
          .map(function (row) {
            return row.join('\t');
          })
          .join('\n'),
      };
    return {
      name: name + '.csv',
      text: rows
        .map(function (row) {
          return row
            .map(function (cell) {
              return '"' + cell.replace(/"/g, '""') + '"';
            })
            .join(',');
        })
        .join('\n'),
    };
  }
  if (file.getMimeType() === DOC_TYPE)
    return { name: name + '.txt', text: documentText(file.getId()) };
  if (file.getSize() > 10000000) throw new Error(name + ' is larger than 10 MB.');
  return { name: name, base64: Utilities.base64Encode(file.getBlob().getBytes()) };
}

/** Read a Google Doc as lines, with table cells separated by tabs. */
function documentText(id) {
  const body = DocumentApp.openById(id).getBody();
  const lines = [];
  for (let i = 0; i < body.getNumChildren(); i++) {
    const part = body.getChild(i);
    if (part.getType() === DocumentApp.ElementType.TABLE) {
      const table = part.asTable();
      for (let r = 0; r < table.getNumRows(); r++) {
        const cells = [];
        for (let c = 0; c < table.getRow(r).getNumCells(); c++)
          cells.push(table.getCell(r, c).getText().replace(/\s+/g, ' ').trim());
        lines.push(cells.join('\t'));
      }
    } else if (part.getType() === DocumentApp.ElementType.PARAGRAPH)
      lines.push(part.asParagraph().getText());
    else if (part.getType() === DocumentApp.ElementType.LIST_ITEM)
      lines.push(part.asListItem().getText());
  }
  return lines.join('\n');
}

/** Give the scans in the attendance device format. Names come from the Employees tab. */
function fingerprintText() {
  const book = SpreadsheetApp.openById(FINGERPRINT_SHEET);
  const names = {};
  const people = book.getSheetByName('Employees');
  if (people && people.getLastRow() > 1)
    people
      .getRange(2, 1, people.getLastRow() - 1, 2)
      .getDisplayValues()
      .forEach(function (row) {
        names[row[0].trim()] = row[1].replace(/\s+/g, ' ').trim();
      });
  const lines = ['No\tTMNo\tEnNo\tName GMNo\tMode\tDateTime'];
  const scans = book.getSheetByName('Attendance');
  if (scans && scans.getLastRow() > 1)
    scans
      .getRange(2, 1, scans.getLastRow() - 1, 3)
      .getDisplayValues()
      .forEach(function (row) {
        const day = /^(\d\d)-(\d\d)-(\d{4})$/.exec(row[0]);
        const id = Number(row[2]);
        // Skip Unknown and dummy rows. The sensor's own IDs stay below 1000.
        if (!day || !/^\d\d:\d\d:\d\d$/.test(row[1]) || !(id >= 1 && id < 1000)) return;
        lines.push(
          [
            lines.length,
            1,
            id,
            (names[id] || '') + ' ' + id,
            0,
            day[3] + '/' + day[2] + '/' + day[1] + ' ' + row[1],
          ].join('\t'),
        );
      });
  return lines.join('\n');
}

/** Save daily entries and salary totals. Saving the same day or period again updates its row. */
function saveReport(request) {
  if (
    !Array.isArray(request.entries) ||
    !Array.isArray(request.salaries) ||
    request.entries.length > 20000 ||
    request.salaries.length > 1000
  )
    throw new Error('Report data is not valid.');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Another report is being saved. Try again.');
  try {
    const book = SpreadsheetApp.openById(saved('report'));
    const now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss');
    upsert(book, ENTRY, request.entries, now);
    upsert(book, SALARY, request.salaries, now);
    return { url: book.getUrl() };
  } finally {
    lock.releaseLock();
  }
}

function upsert(book, table, incoming, now) {
  if (!incoming.length) return;
  const width = table.header.length;
  const clean = incoming.map(function (row) {
    if (!Array.isArray(row) || row.length !== width - 1)
      throw new Error('Report data is not valid.');
    return row
      .map(function (cell) {
        if (typeof cell === 'number') return cell;
        const text = String(cell === null ? '' : cell).slice(0, 2000);
        return /^[=+@]/.test(text) ? "'" + text : text; // Never let a name become a formula.
      })
      .concat(now);
  });
  let sheet = book.getSheetByName(table.tab);
  if (!sheet) {
    sheet = book.insertSheet(table.tab);
    sheet.getRange(1, 1, 1, width).setValues([table.header]);
    sheet.setFrozenRows(1);
  }
  if (sheet.getRange(1, 1, 1, width).getDisplayValues()[0].join() !== table.header.join())
    throw new Error(
      'The ' + table.tab + ' column headings were changed. Restore them to save reports.',
    );
  const count = sheet.getLastRow() - 1;
  const rows = count > 0 ? sheet.getRange(2, 1, count, width).getValues() : [];
  const shown = count > 0 ? sheet.getRange(2, 1, count, width).getDisplayValues() : [];
  const at = {};
  shown.forEach(function (row, i) {
    at[
      table.keys
        .map(function (k) {
          return row[k];
        })
        .join('|')
    ] = i;
  });
  clean.forEach(function (row) {
    const key = table.keys
      .map(function (k) {
        return String(row[k])
          .replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3-$2-$1')
          .replace(/^'/, '');
      })
      .join('|');
    if (!(key in at)) at[key] = rows.length;
    rows[at[key]] = row;
  });
  if (sheet.getMaxRows() < rows.length + 1)
    sheet.insertRowsAfter(sheet.getMaxRows(), rows.length + 1 - sheet.getMaxRows());
  sheet
    .getRange(2, 1, rows.length, width)
    .setNumberFormats(
      rows.map(function () {
        return table.formats;
      }),
    )
    .setValues(rows);
}
