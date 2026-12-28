import { parseBankStatementRows } from './bankReconciliation.js';

const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const moneyPattern = /^(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/;
const cents = value => {
  if (!moneyPattern.test(value)) throw new Error('Valor monetario no reconocible en el PDF.');
  const n = Math.round(Number(value.replace(/,/g, '')) * 100);
  if (!Number.isSafeInteger(n)) throw new Error('Valor monetario fuera de rango.');
  return n;
};
const dateKey = s => String(s || '').replace(/\//g, '-');
const dayPattern = /^(\d{4}\/\d{2}\/\d{2})$/;
const tokenMoney = text => String(text).split(/\s+/).filter(t => moneyPattern.test(t));
const fail = detail => { throw new Error('Extracto de la cooperativa: ' + detail); };

// PDF.js returns positioned text runs; reconstruct lines by baseline instead of
// treating the bank's columns as paragraphs or reading PDF binary as CSV.
export const positionedPdfLines = items => {
  const lines = [];
  for (const item of items) {
    if (!item.str || !item.str.trim() || !item.transform) continue;
    const x = item.transform[4], y = item.transform[5];
    let line = lines.find(l => Math.abs(l.y - y) <= 1.7);
    if (!line) { line = { y, items: [] }; lines.push(line); }
    line.items.push({ x, str: item.str.trim() });
  }
  return lines.sort((a,b) => b.y-a.y).map(l => {
    const items = l.items.sort((a,b) => a.x-b.x);
    return { items, text: items.map(i => i.str).join(' ') };
  });
};

export const parseCooperativePdfPages = pages => {
  const lines = pages.flat();
  const text = lines.map(l => norm(l.text));
  if (!text.some(t => t.includes('COOPERATIVA FRATERNIDAD SACERDOTAL'))) fail('formato PDF no admitido; se requiere el extracto original de Fraternidad Sacerdotal.');
  const kindLines = text.filter(t => /\bLINEA\s*:\s*(APOR|VIST)\b/.test(t));
  const kinds = [...new Set(kindLines.map(t => t.match(/\bLINEA\s*:\s*(APOR|VIST)\b/)[1]))];
  if (kinds.length !== 1) fail('no se identifico de forma inequivoca la linea APOR o VIST.');
  const kind = kinds[0];
  const expectedTitle = kind === 'APOR' ? 'INFORME EXTRACTO DE APORTES' : 'INFORME EXTRACTO DE AHORROS';
  if (!text.some(t => t.includes(expectedTitle))) fail('el titulo y el tipo de producto no coinciden.');
  const numbers = [...new Set(text.flatMap(t => {
    const match = t.match(/^CUENTA\s*:\s*([0-9][0-9.\-]*)\b/);
    return match ? [match[1].replace(/\D/g,'')] : [];
  }))];
  if (numbers.length !== 1) fail('no se encontro un numero de cuenta unico.');
  const accountNumber = numbers[0];
  const associates=[...new Set(text.flatMap(t=>{const m=t.match(/^ASOCIADO\s*:\s*([0-9][0-9.\-]*)\b/);return m?[m[1].replace(/\D/g,'')]:[];}))];
  if(associates.length!==1 || (kind==='APOR' && accountNumber!==associates[0])) fail('el titular no coincide con el producto de aportes.');
  const associateNumber=associates[0];
  const period = text.find(t => /\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}\s*-\s*\d{4}\/\d{2}\/\d{2}/.test(t));
  if (!period) fail('no se encontro el periodo.');
  const [from,to] = period.match(/\d{4}\/\d{2}\/\d{2}/g).map(dateKey);
  const summary = label => {
    const values = [...new Set(lines.filter(l => norm(l.text).includes(label)).flatMap(l => {
      const m = tokenMoney(l.text);
      return m.length ? [cents(m.at(-1))] : [];
    }))];
    if (values.length !== 1) fail('no se pudo verificar ' + label + '.');
    return values[0];
  };
  const opening = summary('SALDO ANTERIOR'), deposits = summary('CONSIGNACIONES'), withdrawals = summary('RETIROS'), closing = summary('NUEVO SALDO');
  const data = [['Fecha','Clase de Movimiento','Consignacion','Retiro']];
  let running=opening, credit=0, debit=0, openingRows=0;
  for (const page of pages) {
    const header = page.findIndex(l => {
      const t=norm(l.text);
      return t.includes('FECHA') && t.includes('CLASE DE MOVIMIENTO') && t.includes('CONSIGNACION') && t.includes('RETIRO') && t.includes('TASA');
    });
    if (header < 0) fail('no se encontro la tabla de movimientos en una pagina.');
    const agency = page[header].items.find(i => norm(i.str).startsWith('AGENCIA'));
    if (!agency) fail('no se reconocieron las columnas de la tabla.');
    for (const line of page.slice(header+1)) {
      const first = line.items[0]?.str;
      const date = dayPattern.test(first || '') ? dateKey(first) : null;
      const values = tokenMoney(line.text);
      if (!date) {
        if (values.length === 3 && cents(values[0]) === 0 && cents(values[1]) === 0 && cents(values[2]) === running) openingRows++;
        continue;
      }
      if (date < from || date > to || values.length !== 3) fail('hay un movimiento con fecha o columnas monetarias incompletas.');
      const [inC,outC,balance] = values.map(cents);
      if ((inC > 0 && outC > 0) || (inC === 0 && outC === 0)) fail('movimiento con consignacion y retiro ambiguos.');
      const description = line.items.slice(1).filter(i => i.x < agency.x - 2).map(i=>i.str).join(' ').trim();
      if (!description) fail('movimiento sin descripcion.');
      running += inC - outC; credit += inC; debit += outC;
      if (running !== balance) fail('la secuencia de saldos no coincide con los movimientos.');
      data.push([date,description,inC/100,outC/100]);
    }
  }
  if (running !== closing || credit !== deposits || debit !== withdrawals || opening + deposits - withdrawals !== closing) fail('los movimientos no cuadran con los totales impresos.');
  const counts = text.flatMap(t => { const m=t.match(/TOTAL REGISTROS\s*:?\s*(\d+)/);return m?[Number(m[1])]:[]; });
  if (!counts.length || counts.at(-1) !== data.length-1+openingRows) fail('el numero de registros no coincide con el PDF.');
  if (parseBankStatementRows(data,'validation').length !== data.length-1) fail('hay fechas o valores invalidos.');
  return { kind, accountNumber, associateNumber, from, to, opening:opening/100, deposits:deposits/100, withdrawals:withdrawals/100, closing:closing/100, rows:data, movementCount:data.length-1 };
};

const digits = s=>String(s??'').replace(/\D/g,'');
const isFraternity = b => /FRATERNIDAD/.test(norm((b?.bankName||'')+' '+(b?.accountingConcept||'')));
export const resolveCooperativeTarget = (statement, bankAccounts=[], accounts=[], companyDocument) => {
  const doc=digits(companyDocument);
  const associate=statement.associateNumber;
  if(doc && doc!==associate && !(doc.length===associate.length+1 && doc.startsWith(associate))) fail("el NIT del extracto no coincide con la entidad activa.");
  if(statement.kind==="APOR" && !doc) fail("configure el NIT de la entidad activa para identificar de forma segura los aportes.");
  const eligible = bankAccounts.filter(b => isFraternity(b) && /^(1110|1120)/.test(String(b.accountingCode||'')));
  const uniqueBank = b => bankAccounts.filter(a=>String(a.accountingCode||'')===String(b.accountingCode||'')).length===1;
  if (statement.kind==='VIST') {
    const found=eligible.filter(b=>digits(b.accountNumber)===statement.accountNumber);
    // An exact number always takes precedence. If the registered number is
    // different, a verified holder and a single eligible account may be
    // proposed, but only explicit user confirmation can authorize reconciliation.
    const exact=found.length===1 && uniqueBank(found[0]);
    const fallback=found.length===0 && !!doc && eligible.length===1 && uniqueBank(eligible[0]);
    if (!exact && !fallback) fail('no se encontro una cuenta de ahorros inequivoca. Revise el numero del extracto y las Cuentas Bancarias.');
    const b=exact?found[0]:eligible[0];
    return { key:String(b.id), bankId:String(b.id), code:String(b.accountingCode),
      name:b.accountingConcept||b.bankName, label:b.bankName+' - Ahorros a la vista',
      cutoff:dateKey(String(b.date||'').slice(0,10)), kind:'VIST',
      requiresConfirmation:!exact, configuredNumber:String(b.accountNumber||''),
      statementNumber:statement.accountNumber };
  }
  if (statement.kind==='APOR') {
    const investment=accounts.filter(a=>String(a.number)==='12950501');
    if (investment.length!==1 || eligible.length!==1 || !uniqueBank(eligible[0])) fail('se requiere una cuenta Fraternidad de ahorros y la cuenta contable de aportes 12950501, ambas inequivocas.');
    const b=eligible[0];
    const cutoffs=bankAccounts.filter(a=>Math.abs(Number(a.initialInvestmentBalance||0))>0.0001).map(a=>dateKey(String(a.date||'').slice(0,10))).filter(Boolean).sort();
    if (bankAccounts.some(a=>String(a.id)!==String(b.id)&&Math.abs(Number(a.initialInvestmentBalance||0))>0.0001)) fail('hay aportes iniciales en mas de una entidad; se requiere revisar su vinculacion.');
    return { key:String(b.id)+':APOR', bankId:String(b.id), code:'12950501', name:investment[0].name, label:b.bankName+' - Aportes ordinarios', cutoff:cutoffs.at(-1)||dateKey(String(b.date||'').slice(0,10)), kind:'APOR' };
  }
  fail('tipo de producto no admitido.');
};
