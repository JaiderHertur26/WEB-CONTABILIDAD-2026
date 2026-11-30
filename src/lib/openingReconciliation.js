// Documentary opening comparison. Never posts a journal entry or invents assets.
const numberOrNull=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const money=v=>Math.round(v*100)/100;
export function reconcileOpening({statement,initialBalances=[],bankAccounts=[],cashAccounts=[]}) {
  const cutoff=statement?.end;
  const balance=statement?.balance;
  const sourceLiquid=numberOrNull(balance?.currentAssets);
  if(!cutoff||sourceLiquid===null)return null;
  const dated=rows=>(Array.isArray(rows)?rows:[]).filter(r=>String(r.date||'').slice(0,10)===cutoff);
  const cash=dated(initialBalances).map(r=>({code:r.accountingCode||'',name:r.accountingName||'Saldo de apertura',value:numberOrNull(r.balance)}));
  const banks=dated(bankAccounts).map(r=>({code:r.accountingCode||'',name:r.bankName||r.name||'Cuenta bancaria',value:numberOrNull(r.initialBalance)}));
  const other=dated(cashAccounts).map(r=>({code:r.accountingCode||'',name:r.name||'Caja auxiliar',value:numberOrNull(r.initialBalance)}));
  const rows=[...cash,...banks,...other];
  const valid=rows.filter(r=>r.value!==null);
  const registered=money(valid.reduce((s,r)=>s+r.value,0));
  const cashFlowAvailable=numberOrNull(statement.cashFlowAvailable);
  const annexAvailable=numberOrNull(statement.annexAvailable);
  return {cutoff,sourceLiquid,registered,difference:money(sourceLiquid-registered),cashFlowAvailable,annexAvailable,
    flowDifference:cashFlowAvailable===null?null:money(sourceLiquid-cashFlowAvailable),rows:valid,omitted:rows.length-valid.length,draft:true};
}
