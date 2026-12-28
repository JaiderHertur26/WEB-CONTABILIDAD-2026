import assert from 'node:assert/strict';
import { reconciliationToday, resolveReconciliationPosting, reconciliationPostingMetadata, buildReconciliationFingerprint } from '../src/lib/bankReconciliation.js';

const today='2026-12-28';
const lock=date=>date.slice(0,7)>='2026-08'&&date.slice(0,7)<='2026-10'?'Periodo oficializado':null;
assert.equal(reconciliationToday(new Date('2026-12-29T02:00:00Z')),today);
assert.equal(reconciliationToday(new Date('2026-12-29T05:01:00Z')),'2026-12-29');

const dates=['2026-08-31','2026-09-30','2026-10-31'];
const amounts=[1200,2300,3400];
const imported=dates.map((date,i)=>{
  const row={date,type:'income',amount:amounts[i],description:'ABONO INTERES'};
  row.fingerprint=buildReconciliationFingerprint('bank-test',row);
  const posting=resolveReconciliationPosting(date,today,lock);
  assert.equal(posting.eligible,true);
  assert.equal(posting.adjusted,true);
  assert.equal(posting.date,today);
  const result=reconciliationPostingMetadata(row,posting);
  assert.equal(result.bankStatementDate,date);
  assert.equal(result.bankPostingDate,today);
  assert.equal(result.bankReconciliationFingerprint,row.fingerprint);
  assert.ok(result.description.includes(date.split('-').reverse().join('/')));
  assert.equal(result.isLateBankReconciliation,true);
  assert.equal(result.date,today);
  return {...result,amount:row.amount};
});
assert.equal(imported.reduce((n,t)=>n+t.amount,0),6900);
assert.equal(new Set(imported.map(t=>t.bankReconciliationFingerprint)).size,3);
const open=resolveReconciliationPosting('2026-11-30',today,lock);
assert.equal(open.date,'2026-11-30');
assert.equal(open.adjusted,false);
assert.equal(reconciliationPostingMetadata({date:'2026-11-30',description:'INTERES',fingerprint:'abc'},open).bankStatementDate,'2026-11-30');
assert.equal(resolveReconciliationPosting('2025-12-31',today,()=> 'Vigencia cerrada').eligible,false);
assert.equal(resolveReconciliationPosting('2026-08-31',today,()=> 'Periodo cerrado').eligible,false);
assert.equal(resolveReconciliationPosting('2026-12-31',today,lock).eligible,false);
assert.equal(resolveReconciliationPosting('2026-02-30',today,lock).eligible,false);
assert.throws(()=>reconciliationPostingMetadata({date:'2026-08-31'},resolveReconciliationPosting('2026-08-31',today,()=> 'Cerrado')));
console.log('PASS: late reconciliation posts three simulated closed-month omissions to open current date, preserves original dates and fingerprints, retains open-period dates, and blocks closed fiscal years, future dates and locked current dates.');
