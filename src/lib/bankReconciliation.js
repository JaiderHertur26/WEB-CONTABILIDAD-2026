import * as XLSX from 'xlsx';
import { isValid } from 'date-fns';

export const cleanBankNumber = value => {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;

  let text = String(value).trim();
  const negative = /^\(.*\)$/.test(text) || /^-/.test(text);
  text = text.replace(/[()$€£\s]/g, '').replace(/[^0-9,.-]/g, '');

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');

  if (lastComma >= 0 && lastDot >= 0) {
    if (lastComma > lastDot) text = text.replace(/\./g, '').replace(',', '.');
    else text = text.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const decimals = text.length - lastComma - 1;
    text = decimals > 0 && decimals <= 2
      ? text.replace(/\./g, '').replace(',', '.')
      : text.replace(/,/g, '');
  } else if (lastDot >= 0) {
    const decimals = text.length - lastDot - 1;
    if ((text.match(/\./g) || []).length > 1 || decimals === 3) {
      text = text.replace(/\./g, '');
    }
  }

  const number = Math.abs(parseFloat(text) || 0);
  return negative ? -number : number;
};

export const parseBankDate = value => {
  if (!value) return null;
  if (value instanceof Date && isValid(value)) return value;

  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return new Date(parsed.y, parsed.m - 1, parsed.d);
  }

  const text = String(value).trim().split(' ')[0];

  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) return validCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const local = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (local) return validCalendarDate(Number(local[3]), Number(local[2]), Number(local[1]));

  const localShort = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2})$/);
  if (localShort) {
    const yy = Number(localShort[3]);
    return validCalendarDate(yy >= 70 ? 1900 + yy : 2000 + yy, Number(localShort[2]), Number(localShort[1]));
  }

  const parsed = new Date(text);
  return isValid(parsed) ? parsed : null;
};

export const buildReconciliationFingerprint = (bankId, row) =>
  [
    String(bankId || ''),
    row?.date || '',
    row?.type || '',
    Number(row?.amount || 0).toFixed(2),
    String(row?.description || '').trim().toLowerCase().replace(/\s+/g, ' '),
  ].join('|');

const normalizeBankHeader = value => String(value ?? '').trim().toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');

const bankColumns = {
  date: ['fecha', 'date', 'fecha movimiento', 'fecha de movimiento'],
  description: ['clase de movimiento', 'concepto', 'descripcion', 'detalle', 'referencia', 'movimiento'],
  income: ['consignacion', 'consignaciones', 'abono', 'abonos', 'ingreso', 'ingresos', 'credito', 'creditos'],
  expense: ['retiro', 'retiros', 'cargo', 'cargos', 'egreso', 'egresos', 'debito', 'debitos'],
  amount: ['monto', 'valor', 'importe', 'amount'],
  type: ['tipo', 'naturaleza', 'tipo movimiento', 'tipo de movimiento'],
};

const validCalendarDate = (year, month, day) => {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
};

const resolveStatementDate = (value, period) => {
  if (!value) return null;
  const text = typeof value === 'string' ? value.trim() : '';
  const partial = text.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (!partial) return parseBankDate(value);
  if (!period) return null;
  const day = Number(partial[1]), month = Number(partial[2]);
  const candidates = [];
  for (let year = period.from.getFullYear(); year <= period.to.getFullYear(); year++) {
    const date = validCalendarDate(year, month, day);
    if (date && date >= period.from && date <= period.to) candidates.push(date);
  }
  return candidates.length === 1 ? candidates[0] : null;
};

const readStatementPeriod = rows => {
  for (let i = 0; i < rows.length - 1; i++) {
    const names = rows[i].map(normalizeBankHeader);
    const fromIndex = names.indexOf('desde'), toIndex = names.indexOf('hasta');
    if (fromIndex < 0 || toIndex < 0) continue;
    const fromValue = rows[i + 1][fromIndex], toValue = rows[i + 1][toIndex];
    // Only a complete date may establish the year for a statement.
    if ([fromValue, toValue].some(v => typeof v === 'string' && /^\s*\d{1,2}[-/]\d{1,2}\s*$/.test(v))) continue;
    const from = parseBankDate(fromValue), to = parseBankDate(toValue);
    if (from && to && from <= to && to.getFullYear() - from.getFullYear() <= 1) return { from, to };
  }
  return null;
};

// A bank statement may contain customer details and balance summaries before its table.
export const parseBankStatementRows = (rows, bankId) => {
  if (!Array.isArray(rows)) return [];
  const headers = rows.map(row => row.map(normalizeBankHeader));
  const headerIndex = headers.findIndex(row =>
    bankColumns.date.some(name => row.includes(name)) &&
    [...bankColumns.income, ...bankColumns.expense, ...bankColumns.amount].some(name => row.includes(name))
  );
  if (headerIndex < 0) return [];
  const header = headers[headerIndex];
  const period = readStatementPeriod(rows.slice(0, headerIndex));
  const columns = Object.fromEntries(Object.entries(bankColumns).map(([key, aliases]) =>
    [key, aliases.map(alias => header.indexOf(alias)).filter(index => index >= 0)]
  ));
  const value = (row, key) => columns[key].map(index => row[index]).find(v => v != null && String(v).trim() !== '');
  const candidates = [];
  const occurrences = new Map();
  for (let index = headerIndex + 1; index < rows.length; index++) {
    const row = rows[index];
    const parsedDate = resolveStatementDate(value(row, 'date'), period);
    if (!parsedDate || !isValid(parsedDate)) continue;
    const amountIn = cleanBankNumber(value(row, 'income'));
    const amountOut = cleanBankNumber(value(row, 'expense'));
    const rawAmount = cleanBankNumber(value(row, 'amount'));
    const typeHint = normalizeBankHeader(value(row, 'type'));
    let amount = 0, type = 'income';
    if (amountIn !== 0) { amount = Math.abs(amountIn); }
    else if (amountOut !== 0) { amount = Math.abs(amountOut); type = 'expense'; }
    else if (rawAmount !== 0) {
      amount = Math.abs(rawAmount);
      if (/debito|cargo|retiro|egreso/.test(typeHint)) type = 'expense';
      else if (/credito|abono|consign|ingreso/.test(typeHint)) type = 'income';
      else type = rawAmount > 0 ? 'income' : 'expense';
    }
    if (!amount) continue;
    const date = [parsedDate.getFullYear(), String(parsedDate.getMonth() + 1).padStart(2, '0'), String(parsedDate.getDate()).padStart(2, '0')].join('-');
    const candidate = {
      id: `import-${index}`, date,
      description: String(value(row, 'description') ?? 'Movimiento Importado').substring(0, 100),
      amount, type,
      originalRow: Object.fromEntries(rows[headerIndex].map((name, i) => [name, row[i]]).filter(([name]) => name)),
    };
    // Preserve distinct transactions with identical dates, amounts and descriptions.
    // The first occurrence retains the old fingerprint for previously reconciled data.
    const base = buildReconciliationFingerprint(bankId, candidate);
    const occurrence = (occurrences.get(base) || 0) + 1;
    occurrences.set(base, occurrence);
    candidate.fingerprint = occurrence === 1 ? base : `${base}|occurrence:${occurrence}`;
    candidates.push(candidate);
  }
  return candidates;
};

// Use Colombia's civil date, not UTC or the user's device timezone.
export const reconciliationToday = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Bogota', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(now);
  const pick=type=>parts.find(part=>part.type===type)?.value;
  return [pick('year'),pick('month'),pick('day')].join('-');
};

// A closed monthly ledger must remain unchanged. A reviewed omission in the
// same fiscal year can be posted as a late adjustment on today's open date.
// Closed prior fiscal years are not automatically treated as current income.
export const resolveReconciliationPosting = (originalDate, today, lockForDate) => {
  const blocked = reason => ({ date:null, originalDate, adjusted:false, eligible:false, reason });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(originalDate||'') || !parseBankDate(originalDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(today||'') || !parseBankDate(today)) return blocked('Fecha no valida.');
  if (originalDate>today) return blocked('Fecha del extracto posterior a hoy.');
  const originalLock=lockForDate(originalDate);
  if (!originalLock) return { date:originalDate, originalDate, adjusted:false, eligible:true, reason:null };
  if (originalDate.slice(0,4)!==today.slice(0,4)) return blocked('Vigencia anterior cerrada: requiere revision contable.');
  if (lockForDate(today)) return blocked('El periodo actual tambien esta cerrado: requiere un periodo abierto.');
  return { date:today, originalDate, adjusted:true, eligible:true, reason:originalLock };
};

export const reconciliationPostingMetadata = (row, posting) => {
  if (!posting?.eligible || !posting.date || posting.originalDate!==row.date) throw new Error('Fecha de contabilizacion no autorizada.');
  if (!posting.adjusted) return { date:row.date, bankStatementDate:row.date, bankPostingDate:row.date, isLateBankReconciliation:false, description:row.description+' (Conciliacion bancaria)', bankReconciliationFingerprint:row.fingerprint };
  const original=posting.originalDate.split('-').reverse().join('/');
  return { date:posting.date, bankStatementDate:row.date, bankPostingDate:posting.date, isLateBankReconciliation:true, bankReconciliationReason:'Omision detectada en periodo cerrado. '+posting.reason, description:row.description+' (Ajuste conciliacion bancaria; fecha original '+original+')', bankReconciliationFingerprint:row.fingerprint };
};
