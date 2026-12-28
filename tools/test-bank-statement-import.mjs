import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { parseBankStatementRows, buildReconciliationFingerprint } from '../src/lib/bankReconciliation.js';

const read = rows => {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Extracto');
  const data = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  const parsed = XLSX.read(data, { type: 'buffer', cellDates: true });
  return parseBankStatementRows(XLSX.utils.sheet_to_json(parsed.Sheets.Extracto, { header: 1, raw: true, defval: null }), 'test-bank');
};

const extract = [
  ['Informacion Cliente:'],
  ['CLIENTE', 'DIRECCION'],
  ['Ejemplo', 'Ejemplo'],
  [],
  ['Informacion General:'],
  ['DESDE', 'HASTA'],
  ['2026/12/01', '2027/01/31'],
  [],
  ['SALDO ANTERIOR', 'TOTAL ABONOS', 'TOTAL CARGOS'],
  ['100.00', '600.00', '100.00'],
  ['Movimientos:'],
  [' FECHA ', 'DESCRIPCI\u00d3N', 'SUCURSAL', 'DCTO.', 'VALOR', 'SALDO'],
  ['31/12', 'ABONO', '', '', '300.00', '400.00'],
  ['31/12', 'ABONO', '', '', '300.00', '700.00'],
  ['01/01', 'CARGO', '', '', '-100.00', '600.00'],
  ['31/02', 'FECHA INVALIDA', '', '', '500.00', '1100.00'],
  ['', 'FIN ESTADO DE CUENTA'],
];
const parsed = read(extract);
assert.deepEqual(parsed.map(({date, amount, type, description}) => ({date, amount, type, description})), [
  {date:'2026-12-31', amount:300, type:'income', description:'ABONO'},
  {date:'2026-12-31', amount:300, type:'income', description:'ABONO'},
  {date:'2027-01-01', amount:100, type:'expense', description:'CARGO'},
]);
assert.equal(new Set(parsed.map(r => r.fingerprint)).size, 3);
assert.equal(parsed[0].fingerprint, buildReconciliationFingerprint('test-bank', parsed[0]));
assert.deepEqual(read(extract).map(r => r.fingerprint), parsed.map(r => r.fingerprint));
assert.deepEqual(read([['Fecha de Movimiento', 'Concepto', 'Cr\u00e9dito', 'D\u00e9bito'], ['12/11/2026', 'Ingreso', '1.234,56', '0'], ['2026-11-13', 'Cargo', '0', '200.25']]).map(r => [r.date,r.amount,r.type]), [
  ['2026-11-12',1234.56,'income'], ['2026-11-13',200.25,'expense'],
]);
assert.deepEqual(read([['Date','Amount','Tipo'], ['2026-11-14', 25, 'Cargo'], ['2026-11-15', -80, 'Abono']]).map(r => [r.date,r.amount,r.type]), [
  ['2026-11-14',25,'expense'], ['2026-11-15',80,'income'],
]);
assert.equal(read([['Fecha','Valor'], ['12/11', 100]]).length, 0);
assert.equal(read([['Fecha','Saldo'], ['2026-11-12', 100]]).length, 0);
console.log('PASS: bank statement format, date period, duplicate occurrences, legacy fingerprint, generic imports, signed amounts and invalid rows.');

if (process.argv[2]) {
  const book = XLSX.read(fs.readFileSync(process.argv[2]), { type: 'buffer', cellDates: true });
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: true, defval: null });
  const movements = parseBankStatementRows(rows, 'test-bank');
  const totalCents = type => movements.filter(r => r.type === type).reduce((sum, r) => sum + Math.round(r.amount * 100), 0);
  console.log(JSON.stringify({ movements:movements.length, uniqueFingerprints:new Set(movements.map(r => r.fingerprint)).size, credits:totalCents('income')/100, debits:totalCents('expense')/100, firstDate:movements[0]?.date, lastDate:movements.at(-1)?.date }));
}
