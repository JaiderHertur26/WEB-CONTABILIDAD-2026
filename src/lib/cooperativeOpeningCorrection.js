import { parseBankStatementRows } from './bankReconciliation.js';

const money = value => Math.round(Number(value) * 100);
const amount = value => value / 100;
const fieldFor = kind => kind === 'VIST' ? 'initialBalance' : kind === 'APOR' ? 'initialInvestmentBalance' : null;

// The validated statement must actually cover the configured opening date.
export function compareCooperativeOpening(statement, target, bankAccounts) {
    const field = fieldFor(target?.kind);
    const owners = (bankAccounts || []).filter(b => String(b.id) === String(target?.bankId));
    const owner = owners[0];
    const cutoff = target?.cutoff;
    if (!field || owners.length !== 1 || statement?.kind !== target.kind || !cutoff ||
        String(owner.date || '').slice(0,10) !== cutoff || cutoff < statement.from || cutoff > statement.to) return null;
    const rows = parseBankStatementRows(statement.rows, target.key);
    if (rows.length !== statement.movementCount) return null;
    const recorded = money(owner[field] || 0);
    const pdf = money(statement.opening) + rows.filter(r => r.date <= cutoff).reduce((sum,r) => sum + money(r.amount) * (r.type === 'income' ? 1 : -1), 0);
    if (!Number.isSafeInteger(recorded) || !Number.isSafeInteger(pdf) || pdf < 0) return null;
    return { bankId: String(owner.id), kind: target.kind, code: target.code, field, cutoff, recordedOpening: amount(recorded), pdfOpening: amount(pdf), difference: amount(pdf-recorded), openingMismatch: recorded !== pdf };
}

export function applyCooperativeOpeningCorrection({bankAccounts, statement, target, expected, lockForDate, monthlyClosings=[], now=new Date()}) {
    const comparison = compareCooperativeOpening(statement, target, bankAccounts);
    if (!comparison || !comparison.openingMismatch || !expected || ['bankId','field','code','cutoff','recordedOpening','pdfOpening'].some(k => comparison[k] !== expected[k])) throw new Error('El saldo o el corte ha cambiado. Carga de nuevo el extracto.');
    const locked = lockForDate(comparison.cutoff);
    if (locked) throw new Error(locked);
    const affectedOfficialPeriods = [...new Set(monthlyClosings.filter(c => String(c.status || 'OFICIAL').toUpperCase() !== 'ANULADO' && String(c.period || c.id || '') >= comparison.cutoff.slice(0,7)).map(c => String(c.period || c.id)))].sort();
    const audit = { version:1, ...comparison, recordedAt:now.toISOString(), source:'Extracto PDF cooperativa validado', from:statement.from, to:statement.to, statementClosing:statement.closing, affectedOfficialPeriods };
    return bankAccounts.map(b => String(b.id) === comparison.bankId ? {...b, [comparison.field]:comparison.pdfOpening, openingCorrections:[...(Array.isArray(b.openingCorrections) ? b.openingCorrections : []),audit]} : b);
}

// Prior official journal seals are not changed; reports with corrected opening must be reviewed.
export function openingCorrectionReviewNotes(bankAccounts, start, end) {
    const notes = [];
    for (const b of bankAccounts || []) for(const c of b.openingCorrections || []) {
        if (!c.cutoff || c.cutoff > end || !Array.isArray(c.affectedOfficialPeriods)) continue;
        const affected = c.affectedOfficialPeriods.filter(p => p >= start.slice(0,7) && p <= end.slice(0,7));
        if (affected.length) notes.push('Saldo de apertura corregido con extracto bancario al '+c.cutoff+'; revisar los informes previamente emitidos de '+affected.join(', ')+'. No se han alterado sus comprobantes ni sellos.');
    }
    return [...new Set(notes)];
}
