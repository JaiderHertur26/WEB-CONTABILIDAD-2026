import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
const bundled = await build({entryPoints:['src/lib/financialMovements.js'],bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('src')}});
const {calculateLiquidityBalances} = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const cashAccounts = [
  {id:'rosa',name:'CAJA CÉLULA SANTA ROSA DE LIMA',accounting_account:'11050502',date:'2026-12-06',initial_balance:0,include_opening_day_movements:true},
  {id:'roque',name:'CAJA CÉLULA SAN ROQUE',accounting_account:'11050503',date:'2026-12-06',initial_balance:0,include_opening_day_movements:true},
  {id:'legacy',name:'Caja histórica',accounting_account:'11050504',date:'2026-12-06',initial_balance:100}
];
const initialBalances=[{accountingCode:'11050501',balance:1000000,date:'2026-07-31'}];
const tx=(debit,credit,amount,date='2026-12-06',extra={})=>({date,amount,debitAccount:{code:debit},creditAccount:{code:credit},...extra});
const transactions=[
  tx('11050502','4170',500000),
  tx('5106','11050502',120000),
  tx('11050503','11050501',200000,'2026-12-06',{type:'transfer',isInternalTransfer:true}),
  tx('11050501','11050503',50000,'2026-12-06',{type:'transfer',isInternalTransfer:true}),
  tx('11050502','4170',999,'2026-12-05'),
  tx('11050503','4170',999,'2026-12-06',{status:'anulado'}),
  tx('11050504','4170',100),
];
const result=calculateLiquidityBalances({transactions,initialBalances,cashAccounts});
assert.equal(result.mainCash,850000);
assert.deepEqual(result.customCash,{rosa:380000,roque:150000,legacy:100});
assert.equal(result.totalCash,1380100);
const transferOnly=calculateLiquidityBalances({transactions:[transactions[2],transactions[3]],initialBalances,cashAccounts});
assert.equal(transferOnly.totalCash,1000100);
console.log('Pastoral cash: independent balances, same-day opening, excluded historical and canceled entries, internal transfer conservation passed.');
