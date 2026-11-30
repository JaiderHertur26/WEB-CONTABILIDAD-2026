// Documentary references are never posted as new assets or opening balances.
export const cop = n => Number(n||0).toLocaleString('es-CO',{minimumFractionDigits:2,maximumFractionDigits:2});
export function buildDocumentaryReference({records=[],companyId,cutoff,registered,consolidated=false}){
 if(consolidated||!companyId)return null;
 const h=(Array.isArray(records)?records:[]).filter(r=>String(r.companyId)===String(companyId)&&r.periodConfirmed===true&&r.balance&&r.end<=cutoff).sort((a,b)=>b.end.localeCompare(a.end))[0];
 if(!h)return null;
 const b=h.balance;
 if(![b.assets,b.liabilities,b.equity,b.propertyPlantEquipment].every(Number.isFinite))return null;
 return {date:h.end,source:h.source,historicalAssets:b.assets,historicalLiabilities:b.liabilities,historicalEquity:b.equity,historicalPPE:b.propertyPlantEquipment,registeredAssets:registered.assets,registeredPPE:registered.ppe,registeredEquity:registered.equity,registeredLiabilities:registered.liabilities,flow:h.cashFlow||null,available:h.cashFlowAvailable??h.cashFlow?.available??null,openingDate:h.handover?.date||null};
}
export function documentaryRows(d){
 if(!d)return [];
 return [
 {item:'REFERENCIA DOCUMENTAL HISTÓRICA (NO SUMAR AL BALANCE REGISTRADO)',isBold:true},
 {item:'Activos según balance histórico al '+d.date,amount:d.historicalAssets},
 {item:'Propiedad, planta y equipo histórica',amount:d.historicalPPE},
 {item:'Pasivos históricos',amount:d.historicalLiabilities},
 {item:'Patrimonio histórico',amount:d.historicalEquity},
 {item:'Propiedad, planta y equipo registrada en HERTUR',amount:d.registeredPPE},
 ];
}
export function historicalFlowRows(d,opening){
 if(!d||!d.flow)return [];
 const f=d.flow;
 const rows=[{item:'FLUJO HISTÓRICO DOCUMENTADO AL '+d.date+' (REFERENCIA)',isBold:true}];
 for(const [key,label] of [['initial','Saldo inicial según documento recibido'],['investments','Inversiones según documento recibido'],['assetPurchasesAndImprovements','Adquisiciones y mejoras según documento recibido'],['thirdPartyPending','Recursos de terceros pendientes según documento recibido']]){
 if(Number.isFinite(f[key]))rows.push({item:label,amount:f[key]});
 }
 if(Number.isFinite(d.available))rows.push({item:'Disponible según flujo histórico',amount:d.available,isSubtotal:true});
 if(Number.isFinite(opening))rows.push({item:'Apertura registrada de caja y bancos (administración actual)',amount:opening,isSubtotal:true});
 return rows;
}
