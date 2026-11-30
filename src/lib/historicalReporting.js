// Historical statement import, not journal entries or new opening balances.
import { summarizeResults, resultTotals, assessCoverage, reportDateKey, summarizeMonthlyResults } from './financialReportingControls.js';
const fields=['operatingIncome','operatingExpense','nonOperatingIncome','nonOperatingExpense'];
const cents=v=>Math.round(v*100);
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const nextDate=s=>{const d=new Date(s+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);};
export const normalizedNit=x=>String(x??'').replace(/\D/g,'');
export function validateHistoricalStatement(value,companyNit){
  if(!value||value.schema!=='hertur-historical-statement-v1')throw Error('Formato de corte histórico inválido.');
  const nit=normalizedNit(value.nit),expected=normalizedNit(companyNit);
  if(!expected||!nit||!(nit===expected||(nit.length===expected.length+1&&nit.slice(0,-1)===expected)||(expected.length===nit.length+1&&expected.slice(0,-1)===nit)))throw Error('El corte histórico pertenece a otra entidad o el NIT no está registrado.');
  if(!validDate(value.start)||!validDate(value.end)||value.start>value.end)throw Error('Fechas históricas inválidas.');
  if(!String(value.source||'').trim())throw Error('Indique el documento fuente.');
  for(const k of fields)if(typeof value.totals?.[k]!=='number'||!Number.isFinite(value.totals[k]))throw Error('Falta valor válido: '+k);
  const b=value.balance;
  if(b&&(!['assets','liabilities','equity'].every(k=>typeof b[k]==='number'&&Number.isFinite(b[k]))||cents(b.assets)!==cents(b.liabilities)+cents(b.equity)))throw Error('El balance histórico no cuadra.');
  if(value.monthly!==undefined) validateHistoricalMonths(value);
  return value;
}
export function previewHistoricalConsolidation({statement,companyNit,start,end,transactions=[],resolveAccount}){
  const h=validateHistoricalStatement(statement,companyNit);
  if(!validDate(start)||!validDate(end)||start!==h.start||end<h.end)throw Error('Seleccione un período que inicie exactamente en la fecha histórica y termine en el corte o después.');
  const relevant=transactions.filter(t=>reportDateKey(t.date)>=start&&reportDateKey(t.date)<=end);
  const overlap=relevant.filter(t=>reportDateKey(t.date)<=h.end);
  if(overlap.length)throw Error('Existen movimientos registrados dentro del corte histórico. No se suman para evitar duplicidades.');
  const detailedStart=nextDate(h.end);
  const detailed=summarizeResults(relevant,resolveAccount);
  const totals={...detailed.totals};
  for(const k of fields)totals[k]=(cents(h.totals[k])+cents(totals[k]))/100;
  const {income,expense}=resultTotals(totals);
  const historicalNet=(cents(h.totals.operatingIncome)+cents(h.totals.nonOperatingIncome)-cents(h.totals.operatingExpense)-cents(h.totals.nonOperatingExpense))/100;
  const coverage=end===h.end?{issues:[],months:0}:assessCoverage({start:detailedStart,end,transactions:relevant});
  return {totals,income,expense,net:(cents(income)-cents(expense))/100,historicalNet,detailedStart,detailed,coverageIssues:[...(h.periodConfirmed?[]:['Alcance acumulado del corte histórico pendiente de confirmar.']),...coverage.issues],issues:[...(h.periodConfirmed?[]:['Alcance acumulado del corte histórico pendiente de confirmar.']),...coverage.issues,...(detailed.issues.length?['Hay '+detailed.issues.length+' movimientos posteriores pendientes de clasificación.']:[])],draft:true};
}

export function validateHistoricalMonths(h){
  if(!Array.isArray(h.monthly)||!h.monthly.length)throw Error('No hay desglose histórico mensual.');
  if(!h.start.endsWith('-01')||!nextDate(h.end).endsWith('-01'))throw Error('El desglose histórico requiere meses completos.');
  const expected=[];
  const d=new Date(h.start+'T00:00:00Z');
  while(d.toISOString().slice(0,10)<=h.end){expected.push(d.toISOString().slice(0,7));d.setUTCMonth(d.getUTCMonth()+1);}
  const rows=[...h.monthly].sort((a,b)=>String(a.month).localeCompare(String(b.month)));
  if(rows.length!==expected.length||rows.some((r,i)=>r.month!==expected[i]||!Number.isFinite(r.income)||!Number.isFinite(r.expense)))throw Error('Meses históricos incompletos, duplicados o con importes inválidos.');
  const actualI=rows.reduce((n,r)=>n+cents(r.income),0),actualE=rows.reduce((n,r)=>n+cents(r.expense),0);
  if(actualI!==cents(h.totals.operatingIncome)+cents(h.totals.nonOperatingIncome)||actualE!==cents(h.totals.operatingExpense)+cents(h.totals.nonOperatingExpense))throw Error('El comparativo mensual no coincide con los acumulados.');
  return rows.map(r=>({...r,net:(cents(r.income)-cents(r.expense))/100,origin:'Histórico documentado'}));
}
export function historicalMonthlyReport({statement,companyNit,start,end,transactions,resolveAccount}){
  const h=validateHistoricalStatement(statement,companyNit);
  const rows=validateHistoricalMonths(h);
  const relevant=(transactions||[]).filter(t=>reportDateKey(t.date)>=start&&reportDateKey(t.date)<=end);
  if(relevant.some(t=>reportDateKey(t.date)>=h.start&&reportDateKey(t.date)<=h.end))throw Error('Hay movimientos dentro del histórico; no se suman dos veces.');
  const historical=rows.filter(r=>r.month>=start.slice(0,7)&&r.month<=end.slice(0,7));
  if(historical.length&&(start>historical[0].month+'-01'||end<new Date(Date.UTC(Number(historical.at(-1).month.slice(0,4)),Number(historical.at(-1).month.slice(5)),0)).toISOString().slice(0,10)))throw Error('El comparativo histórico no permite fraccionar meses.');
  return [...historical,...summarizeMonthlyResults(relevant,resolveAccount).map(r=>({...r,origin:'Comprobantes registrados'}))].sort((a,b)=>a.month.localeCompare(b.month));
}
export function findHistoricalStatement(records,companyId,start,end){
  if(!companyId)return null;
  return (Array.isArray(records)?records:[]).filter(h=>String(h.companyId)===String(companyId)&&h.schema==='hertur-historical-statement-v1'&&h.start===start&&h.end<=end&&h.periodConfirmed===true).sort((a,b)=>b.end.localeCompare(a.end))[0]||null;
}
export function consolidatedClassification(h,detailed){
  const rows={...detailed.rows};
  const totals={...detailed.totals};
  for(const k of fields){
    const breakdown=Array.isArray(h.detail?.[k])?h.detail[k]:[];
    const exact=breakdown.every(r=>typeof r.code==='string'&&Number.isFinite(r.amount))&&breakdown.reduce((n,r)=>n+cents(r.amount),0)===cents(h.totals[k]);
    const source=exact&&breakdown.length?breakdown:[{code:'',name:'Saldo histórico documentado',amount:h.totals[k]}];
    rows[k]=[...source.map(r=>({...r,name:'HISTÓRICO · '+r.name})),...detailed.rows[k]];
    totals[k]=(cents(h.totals[k])+cents(detailed.totals[k]))/100;
  }
  const {income,expense}=resultTotals(totals);
  return {rows,totals,net:(cents(income)-cents(expense))/100,issues:detailed.issues,detailNotes:detailed.detailNotes||[]};
}
