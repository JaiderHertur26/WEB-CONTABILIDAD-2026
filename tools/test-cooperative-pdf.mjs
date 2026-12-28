import fs from 'node:fs';
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { positionedPdfLines, parseCooperativePdfPages, resolveCooperativeTarget } from '../src/lib/cooperativePdfStatement.js';
import { parseBankStatementRows } from '../src/lib/bankReconciliation.js';
const bank={id:'bank-test',bankName:'COOPERATIVA FRATERNIDAD SACERDOTAL',accountNumber:'0000',accountingCode:'11200502',accountingConcept:'COOPERATIVA FRATERNIDAD AHORROS',date:'2026-07-31',initialInvestmentBalance:1};
const accounts=[{number:'12950501',name:'APORTES COOPERATIVA FRATERNIDAD'}];
for (const path of process.argv.slice(2)) {
  const task=getDocument({data:new Uint8Array(fs.readFileSync(path)),isEvalSupported:false,useSystemFonts:true}); const pdf=await task.promise;
  const pages=[];
  try {
    for(let i=1;i<=pdf.numPages;i++){ const page=await pdf.getPage(i); pages.push(positionedPdfLines((await page.getTextContent()).items)); }
    const s=parseCooperativePdfPages(pages);
    const configured={...bank,accountNumber:s.kind==="VIST"?s.accountNumber:"0000"};
    const actual=resolveCooperativeTarget(s,[configured],accounts,s.associateNumber);
    if (s.kind==='VIST') {
      const fallback=resolveCooperativeTarget(s,[{...configured,accountNumber:'99999999999999'}],accounts,s.associateNumber);
      assert.equal(fallback.requiresConfirmation,true);
      assert.equal(fallback.bankId,actual.bankId);
      assert.equal(fallback.code,actual.code);
    }
    const rows=parseBankStatementRows(s.rows,actual.key);
    assert.equal(rows.length,s.movementCount);
    assert.equal(rows.reduce((a,r)=>a+Math.round(r.amount*100)*(r.type==='income'?1:-1),0),Math.round((s.closing-s.opening)*100));
    assert.equal(new Set(rows.map(r=>r.fingerprint)).size,rows.length);
    if (s.kind==='APOR') assert.equal(actual.code,'12950501');
    else assert.equal(actual.code,'11200502');
    assert.throws(()=>resolveCooperativeTarget(s,[],accounts,s.associateNumber));
    assert.throws(()=>resolveCooperativeTarget(s,[configured,{...configured,id:'other'}],accounts,s.associateNumber));
    assert.throws(()=>resolveCooperativeTarget(s,[configured],accounts,"000000000"));
    const damaged=structuredClone(pages);const row=damaged[0].findIndex(l=>/^\d{4}\/\d{2}\/\d{2}\s/.test(l.text));damaged[0].splice(row,1);
    assert.throws(()=>parseCooperativePdfPages(damaged));
    console.log(JSON.stringify({kind:s.kind,count:s.movementCount,opening:s.opening,deposits:s.deposits,withdrawals:s.withdrawals,closing:s.closing,code:actual.code,afterOpening:rows.filter(r=>r.date>actual.cutoff).length}));
  } catch(e) { console.error(e.message); console.error(pages[0].filter(l=>/LINEA|CUENTA:|CLASE DE MOVIMIENTO|TOTAL REGISTROS|^2026\//i.test(l.text)).slice(0,5)); process.exitCode=1; }
  finally { await task.destroy(); }
}

// Synthetic data exercises classification and totals without committing private statement files.
const line=(text, items=[{x:0,str:text}])=>({text,items});
const sample=[
 line('COOPERATIVA FRATERNIDAD SACERDOTAL--PRINCIPAL'),
 line('INFORME EXTRACTO DE AHORROS'),
 line('LINEA: VIST AHORROS A LA VISTA'),
 line('ASOCIADO: 123456789 EJEMPLO'),
 line('CUENTA: 1234'),
 line('2026/01/01 00:00:00 - 2026/12/31 00:00:00'),
 line('SALDO ANTERIOR 100.00'),line('CONSIGNACIONES 30.00'),line('RETIROS 10.00'),line('NUEVO SALDO 120.00'),
 line('Fecha Clase de Movimiento Agencia Consignacion Retiro Saldo Tasa',[{x:10,str:'Fecha'},{x:60,str:'Clase de Movimiento'},{x:180,str:'Agencia'},{x:350,str:'Consignacion'},{x:420,str:'Retiro'},{x:490,str:'Saldo'},{x:550,str:'Tasa'}]),
 line('2 0.00 0.00 100.00 0.000'),
 line('2026/02/01 ABONO INTERES 2 30.00 0.00 130.00 0.000',[{x:10,str:'2026/02/01'},{x:60,str:'ABONO INTERES'},{x:180,str:'2'},{x:350,str:'30.00'},{x:420,str:'0.00'},{x:490,str:'130.00'},{x:550,str:'0.000'}]),
 line('2026/02/02 RETIRO 2 0.00 10.00 120.00 0.000',[{x:10,str:'2026/02/02'},{x:60,str:'RETIRO'},{x:180,str:'2'},{x:350,str:'0.00'},{x:420,str:'10.00'},{x:490,str:'120.00'},{x:550,str:'0.000'}]),
 line('TOTAL REGISTROS 3')
];
const synthetic=parseCooperativePdfPages([sample]);
assert.equal(synthetic.closing,120);
assert.deepEqual(parseBankStatementRows(synthetic.rows,'sample').map(r=>r.type),['income','expense']);
assert.equal(resolveCooperativeTarget(synthetic,[{...bank,accountNumber:'1234'}],accounts,'123456789-0').kind,'VIST');
const unmatchedNumber=resolveCooperativeTarget(synthetic,[{...bank,accountNumber:'9999'}],accounts,'123456789');
assert.equal(unmatchedNumber.kind,'VIST');
assert.equal(unmatchedNumber.requiresConfirmation,true);
assert.equal(unmatchedNumber.configuredNumber,'9999');
assert.equal(unmatchedNumber.statementNumber,'1234');
assert.equal(resolveCooperativeTarget(synthetic,[{...bank,accountNumber:'1234'}],accounts,'123456789').requiresConfirmation,false);
assert.throws(()=>resolveCooperativeTarget(synthetic,[{...bank,accountNumber:'9999'}],accounts,''));
assert.throws(()=>resolveCooperativeTarget(synthetic,[{...bank,accountNumber:'9999'}],accounts,'999999999'));
assert.throws(()=>resolveCooperativeTarget(synthetic,[{...bank,accountNumber:'9999'},{...bank,id:'other',accountingCode:'11200503',accountNumber:'9998'}],accounts,'123456789'));
assert.throws(()=>parseCooperativePdfPages([sample.filter((_,i)=>i!==12)]));
const aportes=sample.map(l=>({...l,text:l.text.replace('INFORME EXTRACTO DE AHORROS','INFORME EXTRACTO DE APORTES').replace('LINEA: VIST AHORROS A LA VISTA','LINEA: APOR APORTES ORDINARIOS PAGADOS').replace('CUENTA: 1234','CUENTA: 123456789')}));
const syntheticApor=parseCooperativePdfPages([aportes]);
assert.equal(resolveCooperativeTarget(syntheticApor,[bank],accounts,'123456789').code,'12950501');
assert.throws(()=>resolveCooperativeTarget(syntheticApor,[bank],accounts,''));
console.log('PASS: synthetic PDF layouts, account identity, signed movements and completeness guards.');
