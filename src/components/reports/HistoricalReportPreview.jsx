import React,{useMemo} from 'react';
import { previewHistoricalConsolidation, historicalMonthlyReport } from '@/lib/historicalReporting';
import { reconcileOpening } from '@/lib/openingReconciliation';
import { resolveReportingAccount } from '@/lib/financialReportingControls';
import { useCompanyData } from '@/hooks/useCompanyData';
import { exportProfessionalTable } from '@/lib/excel';
import { Button } from '@/components/ui/button';
const money=n=>Number(n||0).toLocaleString('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:2,maximumFractionDigits:2});
const sections={operatingIncome:'Ingresos operacionales',operatingExpense:'Egresos operacionales',nonOperatingIncome:'Ingresos no operacionales',nonOperatingExpense:'Egresos no operacionales',unclassifiedIncome:'Ingresos pendientes de clasificación',unclassifiedExpense:'Egresos pendientes de clasificación'};
export default function HistoricalReportPreview({companyId,nit,companyName,consolidated,start,end,transactions,accounts,balance,setStartDate,initialBalances,bankAccounts,cashAccounts,reportingAssociations}) {
  const [records,,loaded]=useCompanyData('historical_statements');
  const statements=useMemo(()=>(Array.isArray(records)?records:[]).filter(r=>String(r.companyId??'')===String(companyId??'')&&r.schema==='hertur-historical-statement-v1').sort((a,b)=>b.end.localeCompare(a.end)),[records,companyId]);
  const statement=statements.find(r=>r.start===start&&r.end<=end);
  const result=useMemo(()=>{
    if(!statement||consolidated)return null;
    try{return {value:previewHistoricalConsolidation({statement,companyNit:nit,start,end,transactions,resolveAccount:t=>resolveReportingAccount(accounts,t,reportingAssociations)})};}
    catch(e){return {error:e.message};}
  },[statement,nit,start,end,transactions,accounts,consolidated,reportingAssociations]);
  if(consolidated||(!statements.length&&loaded))return null;
  const current=result?.value;
  let monthly=[];let monthlyError='';
  if(statement?.monthly){try{monthly=historicalMonthlyReport({statement,companyNit:nit,start,end,transactions,resolveAccount:t=>resolveReportingAccount(accounts,t,reportingAssociations)});}catch(e){monthlyError=e.message;}}
  const archived=statement||statements[0];
  const historicBalance=archived?.balance;
  const opening=archived?reconcileOpening({statement:archived,initialBalances,bankAccounts,cashAccounts}):null;
  const compare=historicBalance&&end>=archived.end&&balance&&Number.isFinite(balance.assets);
  const alerts=[...(current?.issues||[]),...(Array.isArray(archived?.notes)?archived.notes:[])];
  const rows=current?Object.entries(sections).map(([key,label])=>({Concepto:label,Historico:statement.totals[key]||0,Registrado:current.detailed.totals[key]||0,Acumulado:current.totals[key]||0})): [];
  const exportReview=()=>{
    if(!current)return;
    exportProfessionalTable({fileName:'Revision_historica_'+start+'_a_'+end,companyName:companyName||'Entidad',nit,title:'Estado de resultados acumulado - BORRADOR PARA REVISIÓN',period:'Del '+start+' al '+end,sheetName:'Continuidad histórica',columns:[{key:'Concepto',label:'Concepto',width:45},{key:'Historico',label:'Corte histórico',width:23,type:'currency'},{key:'Registrado',label:'Libros posteriores',width:23,type:'currency'},{key:'Acumulado',label:'Total acumulado',width:23,type:'currency'}],rows:[...rows,{Concepto:'RESULTADO NETO',Historico:current.historicalNet,Registrado:current.detailed.net,Acumulado:current.net,__style:'total'}],notes:['Fuente: '+statement.source,'Corte agregado: '+statement.start+' a '+statement.end+'. No constituye un libro diario ni una certificación.',...alerts]});
  };
  return <section className="mx-auto my-4 max-w-7xl rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-slate-900">Continuidad histórica · conciliación documental</h2><p className="mt-1 text-sm text-slate-600">Cortes documentados de la entidad, conservados independientemente de los comprobantes.</p></div>{current&&<Button variant="outline" onClick={exportReview}>Excel de revisión</Button>}</div>
    {!loaded&&<p className="mt-3 text-sm text-slate-600">Consultando el archivo histórico...</p>}
    {archived&&<p className="mt-3 text-sm">Corte registrado: {archived.start} a {archived.end}. Fuente: {archived.source}</p>}
    {!statement&&archived&&<Button variant="outline" className="mt-3" onClick={()=>setStartDate(archived.start)} disabled={end<archived.end}>Consultar acumulado desde {archived.start}</Button>}
    {result?.error&&<p className="mt-3 text-sm text-rose-700">{result.error}</p>}
    {current&&<div className="mt-4 space-y-3">
      <p className="text-sm font-semibold text-amber-800">BORRADOR · {start} a {end}</p>
      <p className="text-xs text-slate-600">Detalle registrado desde {current.detailedStart}. Los meses históricos proceden del comparativo recibido; no se crean comprobantes ni se distribuye la clasificación operacional por mes.</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead><tr className="border-b text-left"><th className="p-2">Concepto</th><th className="p-2 text-right">Histórico</th><th className="p-2 text-right">Libros posteriores</th><th className="p-2 text-right">Acumulado</th></tr></thead><tbody>{rows.map(r=><tr key={r.Concepto} className="border-b"><td className="p-2">{r.Concepto}</td><td className="p-2 text-right">{money(r.Historico)}</td><td className="p-2 text-right">{money(r.Registrado)}</td><td className="p-2 text-right font-semibold">{money(r.Acumulado)}</td></tr>)}<tr className="bg-slate-50 font-bold"><td className="p-2">Resultado neto</td><td className="p-2 text-right">{money(current.historicalNet)}</td><td className="p-2 text-right">{money(current.detailed.net)}</td><td className="p-2 text-right">{money(current.net)}</td></tr></tbody></table></div>
    </div>}
    {monthlyError&&<p className="text-sm text-rose-700">{monthlyError}</p>}
    {monthly.length>0&&<div className="mt-4 overflow-x-auto"><h3 className="mb-2 font-semibold">Comparativo mensual del ejercicio</h3><table className="w-full min-w-[620px] text-sm"><thead><tr className="border-b text-left"><th className="p-2">Mes</th><th className="p-2">Fuente</th><th className="p-2 text-right">Ingresos</th><th className="p-2 text-right">Egresos</th><th className="p-2 text-right">Resultado</th></tr></thead><tbody>{monthly.map(m=><tr key={m.month} className="border-b"><td className="p-2">{m.month}</td><td className="p-2">{m.origin}</td><td className="p-2 text-right">{money(m.income)}</td><td className="p-2 text-right">{money(m.expense)}</td><td className="p-2 text-right">{money(m.net)}</td></tr>)}</tbody></table></div>}
    {historicBalance&&<div className="mt-4 rounded-lg border p-3 text-sm"><p className="font-semibold">Balance histórico al {archived.end} (no sumado al actual)</p><p>Activos: {money(historicBalance.assets)} · Pasivos: {money(historicBalance.liabilities)} · Patrimonio: {money(historicBalance.equity)}</p>
    {compare&&<><p className="mt-2 font-semibold">Comparación con el balance del sistema al {end}</p><p>Activos actuales: {money(balance.assets)} · Diferencia neta respecto al corte histórico: {money(balance.assets-historicBalance.assets)}</p><p>Propiedad, planta y equipo histórica: {money(historicBalance.propertyPlantEquipment)} · Registro patrimonial tangible actual (costo): {money(balance.grossTangible)}</p><p className="mt-1 text-xs text-slate-600">Una diferencia no equivale a una pérdida ni a un ajuste automático. Requiere conciliación de altas, bajas, depreciaciones y saldos recibidos.</p></>}
    <p className="mt-1 text-amber-800">Pendiente de conciliación patrimonial independiente. No emitir como certificación.</p></div>}
    {opening&&<div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm">
      <p className="font-semibold">Conciliación de apertura · {opening.cutoff}</p>
      <p className="mt-2">Efectivo y equivalentes según balance recibido: {money(opening.sourceLiquid)}.</p>
      {opening.cashFlowAvailable!==null&&<p>Disponible según flujo de efectivo recibido: {money(opening.cashFlowAvailable)}.</p>}
      {opening.annexAvailable!==null&&<p>Disponible según anexos: {money(opening.annexAvailable)}.</p>}
      {opening.flowDifference!==null&&<p>Brecha entre balance recibido y flujo: {money(opening.flowDifference)}.</p>}
      <p className="mt-2 font-semibold">Saldos de apertura registrados en el sistema a la fecha del corte: {money(opening.registered)}</p>
      {opening.rows.map((row,i)=><p key={i} className="text-xs text-slate-700">{row.code} · {row.name}: {money(row.value)}</p>)}
      <p className="mt-2 font-semibold text-amber-900">Diferencia entre documentos anteriores y apertura recibida: {money(opening.difference)}</p>
      <p className="mt-1 text-xs text-slate-700">Los saldos de apertura recibidos el 1 de agosto se conservan intactos. Esta comparación documental no constituye faltante de caja ni autoriza ajustes. Los documentos pueden tener distintos componentes.</p>
      {opening.omitted>0&&<p className="text-xs text-amber-900">{opening.omitted} saldos no cuantificables.</p>}
    </div>}
    {alerts.map((s,i)=><p key={i} className="mt-2 text-sm text-amber-800">{s}</p>)}
  </section>;
}
