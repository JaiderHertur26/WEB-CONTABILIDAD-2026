// Financial reporting classification. Explicit account codes, never cash-flow inference.
export const reportDateKey = value => String(value ?? '').slice(0, 10);
const dateKey = reportDateKey;
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const money = value => Math.round(value * 100) / 100;
export function classifyResultAccount(code) {
  const c = String(code ?? '').trim();
  if (/^41\d*$/.test(c)) return 'operatingIncome';
  if (/^42\d*$/.test(c)) return 'nonOperatingIncome';
  if (/^5[12]\d*$/.test(c) || /^[67]\d+$/.test(c)) return 'operatingExpense';
  if (/^53\d*$/.test(c)) return 'nonOperatingExpense';
  return null;
}
// Use the recorded allocation code before names; never borrow an account from another company.
export function resolveReportingAccount(accounts=[],tx={},associations=[]) {
  const cid=x=>String(x?._companyId??x?.company_id??x?.companyId??'').trim();
  const norm=x=>String(x??'').trim().toUpperCase();
  const category=norm(tx.category);
  const allocation=tx._isAllocationLine?tx.allocations?.[tx._allocationIndex]:tx.allocations?.length===1?tx.allocations[0]:null;
  const explicit=String(allocation?.accountNumber||allocation?.accountCode||'').trim();
  const legacy=String(tx._accountNumber||'').trim();
  const scoped=matches=>{
    const own=cid(tx)?matches.filter(a=>cid(a)===cid(tx)):[];
    const shared=matches.filter(a=>!cid(a));
    return own.length?own:shared.length?shared:cid(tx)?[]:matches;
  };
  const byName=scoped(accounts.filter(a=>category&&norm(a.name)===category));
  const byCode=code=>scoped(accounts.filter(a=>String(a.number||'').trim()===code));
  if(explicit){
    const matches=byCode(explicit);
    const found=matches.find(a=>norm(a.name)===category)||matches[0];
    return {...(found||{number:explicit,name:tx.category||explicit}),...(found&&category&&norm(found.name)!==category?{reviewReason:'Código explícito y categoría no coinciden'}:{})};
  }
  // A separately recorded association may clarify a locked voucher without altering it.
  const matches=(Array.isArray(associations)?associations:[]).filter(a=>cid(tx)&&cid(a)===cid(tx)&&String(a.transactionId)===String(tx.id)&&a.date===reportDateKey(tx.date)&&Number(a.amount)===Number(tx.amount)&&a.type===tx.type&&norm(a.category)===category);
  if(matches.length===1){
    const number=String(matches[0].accountNumber||'').trim();
    const found=byName.find(a=>String(a.number||'').trim()===number);
    if(found&&classifyResultAccount(number))return found;
  }
  const codes=[...new Set(byName.map(a=>String(a.number||'').trim()).filter(Boolean))];
  if(codes.length===1)return byName.find(a=>String(a.number||'').trim()===codes[0]);
  if(codes.length>1){
    const groups=[...new Set(codes.map(classifyResultAccount))];
    if(groups.length===1&&groups[0]){
      // An exact category plus a matching saved code is sufficient evidence.
      if(codes.includes(legacy))return byName.find(a=>String(a.number||'').trim()===legacy);
      // A parent and its descendants represent one account hierarchy, not conflicting categories.
      const ancestor=codes.find(code=>codes.every(other=>other.startsWith(code)));
      if(ancestor)return byName.find(a=>String(a.number||'').trim()===ancestor);
      // Distinct subaccounts agree at financial-report level. Retain the unresolved detail
      // as a separate disclosure; never choose a specific auxiliary without evidence.
      let prefix=codes[0];while(prefix&&!codes.every(code=>code.startsWith(prefix)))prefix=prefix.slice(0,-1);
      if(!classifyResultAccount(prefix))return {number:codes[0].slice(0,2),name:tx.category,reviewReason:'Cuentas de ramas diferentes; requiere revisión del grupo',candidateCodes:codes};
      return {number:prefix,name:tx.category,detailReason:'Clasificado en el grupo contable común; auxiliar no determinado en el comprobante original',candidateCodes:codes};
    }
    return null;
  }
  // No inferimos una cuenta de resultados a partir de un código auxiliar heredado.
  const exact=legacy?byCode(legacy):[];
  if(!category&&exact.length===1)return {...exact[0],reviewReason:'Cuenta heredada sin categoría'};
  return null;
}
export function summarizeResults(transactions, resolveAccount) {
  const buckets = Object.fromEntries(['operatingIncome','nonOperatingIncome','operatingExpense','nonOperatingExpense','unclassifiedIncome','unclassifiedExpense'].map(k => [k, new Map()]));
  const issues = [];
  const detailNotes = [];
  const post = (code, name, debit, credit, tx) => {
    const c = String(code ?? '').trim();
    if (!/^[4567]/.test(c)) return;
    let bucket = classifyResultAccount(c);
    if (!bucket) { issues.push({id:tx.id, code:c, reason:'Cuenta de resultados sin clasificación'}); bucket=c.startsWith('4')?'unclassifiedIncome':'unclassifiedExpense'; }
    const net = bucket.endsWith('Income') ? credit-debit : debit-credit;
    const rowKey=c.length<=2?c+'|'+String(name||c):c;
    const row = buckets[bucket].get(rowKey) || {code:c, name:String(name || c), amount:0};
    row.amount = money(row.amount + net);
    buckets[bucket].set(rowKey,row);
  };
  for (const tx of transactions || []) {
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      issues.push({id:tx.id,reason:'Importe no positivo o inválido'}); continue;
    }
    if (tx.isInternalTransfer && (tx.debitAccount || tx.creditAccount) && String(tx.id||'').endsWith('-inc')) continue;
    if (tx.debitAccount || tx.creditAccount) {
      if (!tx.debitAccount?.code || !tx.creditAccount?.code) {
        issues.push({id:tx.id,reason:'Asiento sin código contable completo'}); continue;
      }
      post(tx.debitAccount.code,tx.debitAccount.name,amount,0,tx);
      post(tx.creditAccount.code,tx.creditAccount.name,0,amount,tx);
    } else {
      if (tx.isInternalTransfer || tx.type==='transfer' || tx.isFixedAsset || tx.isPurchase) continue;
      const account = resolveAccount(tx);
      if (!account?.number) {
        issues.push({id:tx.id,reason:'Movimiento sin cuenta contable identificada'});
        if(['income','expense'].includes(tx.type)){
          const bucket=tx.type==='income'?'unclassifiedIncome':'unclassifiedExpense';
          const key='SIN CÓDIGO: '+String(tx.category||'Sin categoría');
          const row=buckets[bucket].get(key)||{code:'',name:key,amount:0};
          row.amount=money(row.amount+amount);buckets[bucket].set(key,row);
        }
        continue;
      }
      if(account.detailReason)detailNotes.push({id:tx.id,reason:account.detailReason,category:tx.category,amount,candidateCodes:account.candidateCodes});
      if(account.reviewReason)issues.push({id:tx.id,reason:account.reviewReason,category:tx.category,amount,candidateCodes:account.candidateCodes});
      const c = String(account.number);
      if (!/^[4567]/.test(c)) continue;
      if (!['income','expense'].includes(tx.type)) {
        issues.push({id:tx.id,code:c,reason:'Naturaleza del movimiento sin identificar'}); continue;
      }
      const debit = tx.type === 'expense' ? amount : 0;
      post(c,account.name,debit,amount-debit,tx);
    }
  }
  const rows = Object.fromEntries(Object.entries(buckets).map(([k,v]) => [k,[...v.values()].sort((a,b)=>a.code.localeCompare(b.code))]));
  const totals = Object.fromEntries(Object.entries(rows).map(([k,v]) => [k,money(v.reduce((s,r)=>s+r.amount,0))]));
  return {rows,totals,issues,detailNotes,net:money(totals.operatingIncome+totals.nonOperatingIncome+totals.unclassifiedIncome-totals.operatingExpense-totals.nonOperatingExpense-totals.unclassifiedExpense)};
}
export function assessCoverage({start,end,openings=[],transactions=[],requireFullMonths=true}) {
  if (!validDate(start)||!validDate(end)||start>end) return {valid:false,months:0,issues:['Rango de fechas inválido.']};
  const openingDates = openings.map(x=>dateKey(x?.date)).filter(d=>validDate(d)&&d<=end).sort();
  const latestOpening = openingDates.at(-1);
  const issues = [];
  if(latestOpening && start<=latestOpening) issues.push('El período solicitado incluye fechas anteriores o iguales al saldo de apertura ('+latestOpening+'). Verifique el historial recibido antes de certificar.');
  const months = new Set(transactions.map(t=>dateKey(t.date)).filter(d=>validDate(d)&&d>=start&&d<=end).map(d=>d.slice(0,7)));
  const monthKeys=[];
  const d=new Date(start.slice(0,7)+'-01T00:00:00Z');
  while(d.toISOString().slice(0,7)<=end.slice(0,7)){monthKeys.push(d.toISOString().slice(0,7));d.setUTCMonth(d.getUTCMonth()+1);}
  const missing=monthKeys.filter(m=>!months.has(m));
  if(requireFullMonths && missing.length) issues.push('Meses sin movimientos registrados: '+missing.join(', ')+'. Confirmar que son meses sin actividad o importar los libros faltantes.');
  const last=new Date(end+'T00:00:00Z');last.setUTCDate(last.getUTCDate()+1);
  if(requireFullMonths && (!start.endsWith('-01')||last.getUTCDate()!==1)) issues.push('El rango contiene meses parciales; no certificar un promedio mensual completo.');
  return {valid:!issues.length,months:monthKeys.length,monthsWithMovements:months.size,issues};
}

export function resultTotals(t) {
  return {income:money(t.operatingIncome+t.nonOperatingIncome+t.unclassifiedIncome),expense:money(t.operatingExpense+t.nonOperatingExpense+t.unclassifiedExpense)};
}
export function summarizeMonthlyResults(transactions,resolveAccount) {
  const groups=new Map();
  for(const tx of transactions||[]){
    const key=dateKey(tx.date).slice(0,7);
    if(!/^\d{4}-\d{2}$/.test(key))continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(tx);
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([month,txs])=>{
    const result=summarizeResults(txs,resolveAccount);
    const totals=resultTotals(result.totals);
    return {month,...totals,net:result.net,totals:result.totals,issues:result.issues};
  });
}
