import XLSX from 'xlsx';

export const STATUSES = ['operational', 'under_maintenance', 'out_of_service', 'decommissioned'];
export const MAX_ROWS = 5000;

// header text (lowercased, letters/digits only) -> database field
const ALIASES = {
  name: ['name', 'assetname', 'machine', 'machinename', 'asset', 'equipment'],
  category: ['category', 'type', 'assettype'],
  family: ['family', 'familyname', 'assetfamily'],
  qr_code: ['qrcode', 'qr', 'assetcode', 'code', 'tag', 'assettag'],
  status: ['status'],
  install_date: ['installdate', 'installationdate', 'installedon', 'dateinstalled'],
  location: ['location', 'site', 'area'],
  operational_hours: ['operationalhours', 'hours', 'runninghours', 'operatinghours'],
  manufacturer: ['manufacturer', 'make', 'brand'],
  model: ['model', 'modelnumber'],
  serial_number: ['serialnumber', 'serial', 'sn', 'serialno'],
  ai_equipment_type: ['aimodel', 'aiequipmenttype', 'aitype', 'mltype'],
};
const HEADER_TO_FIELD = Object.fromEntries(
  Object.entries(ALIASES).flatMap(([field, list]) => list.map((h) => [h, field]))
);
const norm = (h) => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Read an .xlsx / .xls / .csv buffer into plain records keyed by DB field names. */
export function parseSheet(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = wb.SheetNames.find((n) => n.toLowerCase() !== 'instructions') || wb.SheetNames[0];
  if (!sheetName) throw new Error('The file has no sheets.');
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '', raw: true });
  if (raw.length > MAX_ROWS) throw new Error(`The file has ${raw.length} rows. The limit is ${MAX_ROWS} per import.`);

  const unknownColumns = new Set();
  const records = raw.map((row, i) => {
    const rec = { _row: i + 2 }; // row 1 is the header
    for (const [header, value] of Object.entries(row)) {
      const field = HEADER_TO_FIELD[norm(header)];
      if (field) rec[field] = value;
      else unknownColumns.add(header);
    }
    return rec;
  });
  const hasName = raw.length === 0 || Object.keys(raw[0]).some((h) => HEADER_TO_FIELD[norm(h)] === 'name');
  if (!hasName) throw new Error('The file needs a "name" column.');
  return { records, unknownColumns: [...unknownColumns] };
}

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());

function toIsoDate(value) {
  if (value === '' || value === null || value === undefined) return { value: null };
  if (value instanceof Date && !isNaN(value)) {
    return { value: new Date(value.getTime() + 12 * 3600 * 1000).toISOString().slice(0, 10) };
  }
  if (typeof value === 'number') {
    const p = XLSX.SSF.parse_date_code(value);
    if (p) return { value: `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` };
  }
  const s = text(value);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [, d, mo, y] = m; // DD/MM/YYYY
  if (!y) return { error: `Install date "${s}" is not a valid date. Use YYYY-MM-DD.` };
  const dt = new Date(Date.UTC(+y, +mo - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +mo - 1 || dt.getUTCDate() !== +d) {
    return { error: `Install date "${s}" is not a real calendar date.` };
  }
  return { value: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

/**
 * Validate records against the schema rules and the current database.
 * existing = { qrCodes:Set<string> (this plant), otherQr:Set<string> (other plants), families:Map<lowercase name, family_id> }
 */
export function validateRecords(records, existing, { mode = 'skip', createFamilies = true } = {}) {
  const seenQr = new Map();
  const familyByRow = new Map();

  const rows = records.map((rec, idx) => {
    const errors = [];
    const warnings = [];
    const data = {
      name: text(rec.name),
      category: text(rec.category) || null,
      family: text(rec.family) || null,
      qr_code: text(rec.qr_code) || null,
      status: text(rec.status).toLowerCase().replace(/[\s-]+/g, '_') || 'operational',
      install_date: null,
      location: text(rec.location) || null,
      operational_hours: 0,
      manufacturer: text(rec.manufacturer) || null,
      model: text(rec.model) || null,
      serial_number: text(rec.serial_number) || null,
      ai_equipment_type: text(rec.ai_equipment_type).toLowerCase() || null,
    };

    if (!data.name) errors.push('Name is required.');
    if (data.name.length > 150) errors.push('Name is longer than 150 characters.');
    if (data.qr_code && data.qr_code.length > 100) errors.push('QR code is longer than 100 characters.');
    if (!STATUSES.includes(data.status)) {
      errors.push(`Status "${text(rec.status)}" is not valid. Use ${STATUSES.join(', ')}.`);
    }

    if (data.ai_equipment_type && !['engine', 'pump', 'compressor'].includes(data.ai_equipment_type)) {
      errors.push(`AI model "${text(rec.ai_equipment_type)}" is not valid. Use engine, pump or compressor.`);
    }

    const date = toIsoDate(rec.install_date);
    if (date.error) errors.push(date.error);
    else data.install_date = date.value;

    if (text(rec.operational_hours) !== '') {
      const hours = Number(text(rec.operational_hours).replace(/,/g, ''));
      if (!Number.isFinite(hours) || hours < 0) errors.push('Operational hours must be a number of 0 or more.');
      else data.operational_hours = hours;
    }

    if (data.family) {
      const key = data.family.toLowerCase();
      if (!existing.families.has(key)) {
        if (createFamilies) familyByRow.set(rec._row ?? idx + 2, data.family);
        else errors.push(`Family "${data.family}" does not exist.`);
      }
    }

    let action = 'insert';
    if (data.qr_code) {
      const key = data.qr_code.toLowerCase();
      if (seenQr.has(key)) errors.push(`QR code repeats row ${seenQr.get(key)} in this file.`);
      else seenQr.set(key, rec._row ?? idx + 2);
      if (existing.otherQr?.has(key)) errors.push('This QR code is already used by another asset.');
      else if (existing.qrCodes.has(key)) {
        action = mode === 'update' ? 'update' : 'skip';
        warnings.push(
          mode === 'update' ? 'QR code already exists. The asset will be updated.' : 'QR code already exists. This row will be skipped.'
        );
      }
    }
    if (errors.length) action = 'error';

    return { row: rec._row ?? idx + 2, action, data, errors, warnings };
  });

  const summary = {
    total: rows.length,
    insert: rows.filter((r) => r.action === 'insert').length,
    update: rows.filter((r) => r.action === 'update').length,
    skip: rows.filter((r) => r.action === 'skip').length,
    error: rows.filter((r) => r.action === 'error').length,
    // only families needed by rows that will actually be saved
    newFamilies: [...new Map(rows.filter((r) => r.action === 'insert' || r.action === 'update').map((r) => familyByRow.get(r.row)).filter(Boolean).map((n) => [n.toLowerCase(), n])).values()],
  };
  return { rows, summary };
}

/** Build the downloadable template workbook. */
export function buildTemplate(familyNames = []) {
  const headers = [
    'name', 'category', 'family', 'qr_code', 'status', 'install_date',
    'location', 'operational_hours', 'manufacturer', 'model', 'serial_number', 'ai_model',
  ];
  const examples = [
    ['Motor A-024', 'Motor', 'Electric motors', 'QR-A024', 'operational', '2022-03-15', 'North Plant / Line 2', 12450, 'Siemens', '1LE1', 'SN-884213', ''],
    ['Pump P-012', 'Pump', 'Centrifugal pumps', 'QR-P012', 'under_maintenance', '2021-09-01', 'North Plant / Utilities', 20310, 'Grundfos', 'CR 32', 'SN-552901', 'pump'],
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...examples]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, h.length + 4) }));
  XLSX.utils.book_append_sheet(wb, ws, 'Assets');

  const info = [
    ['Column', 'Rules'],
    ['name', 'Required. Up to 150 characters.'],
    ['category', 'Optional. For example Motor, Pump, Compressor.'],
    ['family', 'Optional. Matches an existing asset family by name. New names are created during import.'],
    ['qr_code', 'Optional but must be unique. A row whose QR code already exists is skipped or updated.'],
    ['status', `Optional. ${STATUSES.join(', ')}. Default is operational.`],
    ['install_date', 'Optional. YYYY-MM-DD (DD/MM/YYYY also works).'],
    ['operational_hours', 'Optional. Number, 0 or more.'],
    ['ai_model', 'Optional. engine, pump or compressor. Only set it if the asset\'s sensors match that model.'],
    ['', ''],
    ['Existing families', familyNames.join(', ') || 'None yet'],
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet(info);
  wsInfo['!cols'] = [{ wch: 20 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, 'Instructions');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
