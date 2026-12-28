import { getAccountingYear } from '@/lib/accountingDate';
import React, { useState, useEffect, useMemo } from 'react';
import { Helmet } from 'react-helmet';
import { motion } from 'framer-motion';
import { Plus, Landmark, Edit2, Trash2, ArrowRightLeft, Banknote, Briefcase, Lock, AlertTriangle, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogClose } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useCompanyData } from '@/hooks/useCompanyData';
import { useCompany } from '@/contexts/CompanyContext';
import { format } from 'date-fns';
import { usePermission } from '@/hooks/usePermission';
import { calculateLiquidityBalances } from '@/lib/financialMovements';
import { getAccountingPeriodLockReason } from '@/lib/accountingPeriod';
import ProfessionalModuleHero from '@/components/layout/ProfessionalModuleHero';

const BankAccounts = () => {
    const { activeCompany } = useCompany();
    const { canEdit, canDelete, canAdd, isReadOnly, isConsolidatedReadOnly } = usePermission();
    const [accounts, saveAccounts] = useCompanyData('bankAccounts');
    const [chartOfAccounts, saveChartOfAccounts] = useCompanyData('accounts');
    const [initialBalances] = useCompanyData('initialBalance');
    const [cashAccounts] = useCompanyData('cash_accounts');
    const [fiscalYears] = useCompanyData('fiscal_years');
    const [monthlyClosings] = useCompanyData('monthly_closings');

    // Dialog States
    const [dialogOpen, setDialogOpen] = useState(false);
    const [movementDialogOpen, setMovementDialogOpen] = useState(false);
    const [interestDialogOpen, setInterestDialogOpen] = useState(false);

    const [editingAccount, setEditingAccount] = useState(null);
    const [selectedAccount, setSelectedAccount] = useState(null);

    const [transactions, saveTransactions] = useCompanyData('transactions');
    const { toast } = useToast();

    const liquidityBalances = useMemo(() => calculateLiquidityBalances({
        transactions: transactions || [],
        initialBalances: initialBalances || [],
        bankAccounts: accounts || [],
        cashAccounts: cashAccounts || [],
        accounts: chartOfAccounts || [],
    }), [transactions, initialBalances, accounts, cashAccounts, chartOfAccounts]);

    const accountsWithCalculatedBalances = useMemo(() => {
        return (accounts || []).map(acc => {
            const openingDate = acc.date ? String(acc.date).slice(0, 10) : '';
            const investmentMovements = (transactions || []).reduce((sum, t) => {
                const txDate = t?.date ? String(t.date).slice(0, 10) : '';
                if (openingDate && txDate && txDate <= openingDate) return sum;
                if (['eliminado', 'anulado', 'cancelado', 'borrador'].includes(String(t?.status || '').toLowerCase())) return sum;
                const destinationId = String(t.destination || '').split('|')[0];
                if (destinationId !== String(acc.id)) return sum;
                const amount = parseFloat(t.amount) || 0;
                if (t.debitAccount && t.creditAccount) {
                    return sum + (String(t.debitAccount.code||'').startsWith('1295') ? amount : 0) - (String(t.creditAccount.code||'').startsWith('1295') ? amount : 0);
                }
                return String(t.description || '').includes('Aporte Ordinario') ? sum + amount : sum;
            }, 0);

            return {
                ...acc,
                balance: Number(liquidityBalances.banks?.[String(acc.id)] || 0),
                investmentBalance: (parseFloat(acc.initialInvestmentBalance) || 0) + investmentMovements,
            };
        });
    }, [accounts, transactions, liquidityBalances]);

    const bankHasHistory = (account) => (transactions || []).some(t => {
        const id = String(account?.id || '');
        const code = String(account?.accountingCode || '');
        const name = String(account?.accountingConcept || account?.bankName || '').trim().toLowerCase();
        const endpointIds = [t.destination, t.fromAccount, t.toAccount]
            .map(value => String(value || '').split('|')[0]);
        const accountMatch = side => side && (
            (code && String(side.code || '') === code) ||
            (name && String(side.name || '').trim().toLowerCase() === name)
        );
        return endpointIds.includes(id) || accountMatch(t.debitAccount) || accountMatch(t.creditAccount);
    });

    const handleSaveAccount = (accountData) => {
        if (isReadOnly) return;
        if (editingAccount ? !canEdit : !canAdd) return;
        if (!canEdit && editingAccount) return;
        const periodOptions = { fiscalYears, monthlyClosings };
        const financialFieldsChanged = editingAccount && (
            String(accountData.date || '') !== String(editingAccount.date || '') ||
            Number(accountData.initialBalance || 0) !== Number(editingAccount.initialBalance || 0) ||
            Number(accountData.initialInvestmentBalance || 0) !== Number(editingAccount.initialInvestmentBalance || 0) ||
            String(accountData.accountingCode || '') !== String(editingAccount.accountingCode || '')
        );
        const openingHasFinancialValue = !editingAccount && (
            Number(accountData.initialBalance || 0) !== 0 ||
            Number(accountData.initialInvestmentBalance || 0) !== 0
        );
        const targetLockReason = getAccountingPeriodLockReason(accountData.date, periodOptions);
        const sourceLockReason = editingAccount
            ? getAccountingPeriodLockReason(editingAccount.date, periodOptions)
            : null;
        const lockReason = financialFieldsChanged
            ? (sourceLockReason || targetLockReason)
            : (openingHasFinancialValue ? targetLockReason : null);
        if (lockReason) {
            toast({ variant:'destructive', title:'Período contable cerrado', description: lockReason });
            return;
        }

        let updated;
        if (editingAccount) {
            const changingAccountingCode = String(accountData.accountingCode || '') !== String(editingAccount.accountingCode || '');
            if (changingAccountingCode && bankHasHistory(editingAccount)) {
                toast({ variant:'destructive', title:'Cuenta contable protegida', description:'Esta cuenta bancaria ya tiene movimientos. No puede cambiarse su código PUC porque rompería la trazabilidad histórica.' });
                return;
            }
            updated = accounts.map(acc => acc.id === editingAccount.id ? { ...acc, ...accountData, initialBalance: parseFloat(accountData.initialBalance || 0), initialInvestmentBalance: parseFloat(accountData.initialInvestmentBalance || 0) } : acc);
            toast({ title: "Cuenta actualizada" });
            if (accountData.accountingCode && accountData.accountingConcept) {
                const existingIdx = chartOfAccounts.findIndex(c => c.number === accountData.accountingCode);
                if (existingIdx >= 0) {
                    const updatedChart = [...chartOfAccounts];
                    updatedChart[existingIdx] = { ...updatedChart[existingIdx], name: accountData.accountingConcept };
                    saveChartOfAccounts(updatedChart);
                } else {
                    const newChartAccount = { id: crypto.randomUUID(), number: accountData.accountingCode, name: accountData.accountingConcept };
                    saveChartOfAccounts([...chartOfAccounts, newChartAccount].sort((a, b) => a.number.localeCompare(b.number)));
                }
            }
        } else {
            const newAccountId = Date.now().toString();
            // NUEVO: Se guarda la fecha
            updated = [...(accounts || []), { ...accountData, id: newAccountId, initialBalance: parseFloat(accountData.initialBalance || 0), initialInvestmentBalance: parseFloat(accountData.initialInvestmentBalance || 0) }];
            if (accountData.accountingCode && accountData.accountingConcept) {
                const exists = (chartOfAccounts || []).some(c => c.number === accountData.accountingCode);
                if (!exists) {
                    const newChartAccount = { id: crypto.randomUUID(), number: accountData.accountingCode, name: accountData.accountingConcept };
                    saveChartOfAccounts([...(chartOfAccounts || []), newChartAccount].sort((a, b) => a.number.localeCompare(b.number)));
                }
            }
        }
        saveAccounts(updated);
        setDialogOpen(false);
        setEditingAccount(null);
    };

    const handleDeleteAccount = async (id) => {
        if (!canDelete) return;
        const target = (accounts || []).find(acc => acc.id === id);
        if (!target) return;

        if (bankHasHistory(target)) {
            toast({ variant:'destructive', title:'Cuenta con historial', description:'No puede eliminarse una cuenta bancaria que ya participa en movimientos contables.' });
            return;
        }
        if (Math.abs(Number(target.initialBalance || 0)) > 0.0001 || Math.abs(Number(target.initialInvestmentBalance || 0)) > 0.0001) {
            toast({ variant:'destructive', title:'Saldo inicial protegido', description:'No puede eliminarse una cuenta bancaria que conserva saldos iniciales. Corrija el asiento de apertura por el procedimiento contable correspondiente.' });
            return;
        }
        const lockReason = getAccountingPeriodLockReason(target.date, { fiscalYears, monthlyClosings });
        if (lockReason) {
            toast({ variant:'destructive', title:'Período contable cerrado', description: lockReason });
            return;
        }

        try {
            const saved = await saveAccounts((accounts || []).filter(acc => acc.id !== id));
            if (saved === false) return;
            toast({ title: "Cuenta eliminada", description:'Sólo se eliminó porque no tenía historia y la operación fue autorizada con Acceso Total.' });
        } catch (error) {
            toast({ variant:'destructive', title:'Eliminación bloqueada', description:error?.message || 'No se pudo eliminar la cuenta bancaria.' });
        }
    };

    const getNextVoucherNumber = (type, date) => {
        const year = getAccountingYear(date).toString();
        const typeTransactions = (transactions || []).filter(t => {
            let tType = t.type;
            if (t.isInternalTransfer || t.type === 'transfer') tType = 'transfer';
            const tYear = getAccountingYear(t.date).toString();
            return tType === type && tYear === year;
        });

        const maxNum = typeTransactions.reduce((max, t) => {
            return (t.voucherNumber && t.voucherNumber > max) ? t.voucherNumber : max;
        }, 0);

        return maxNum + 1;
    };

    const handleSaveMovement = (movementData) => {
        if (!canAdd) return;
        const lockReason = getAccountingPeriodLockReason(movementData.date, { fiscalYears, monthlyClosings });
        if (lockReason) {
            toast({ variant:'destructive', title:'Período contable cerrado', description: lockReason });
            return;
        }
        const amount = parseFloat(movementData.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            toast({ variant:'destructive', title:'Monto inválido', description:'El aporte debe ser mayor a cero.' });
            return;
        }
        const [year, month, day] = movementData.date.split('-').map(Number);
        const movementDate = new Date(year, month - 1, day);
        const now = Date.now();

        const voucherNumber = getNextVoucherNumber('transfer', movementData.date);

        const { sourceAccount } = movementData;
        const [sourceId, sourceName] = sourceAccount.split('|');

        // 1. Identificar Cuenta Crédito (Sale el dinero: Origen)
        let crCode = '11050501';
        let crName = 'CAJA PRINCIPAL';
        
        if (sourceId !== 'caja_principal') {
            // En BankAccounts.js los bancos se llaman 'accounts'
            const bank = (accounts || []).find(b => b.id === sourceId);
            if (bank) {
                crCode = bank.accountingCode || '111005';
                crName = bank.accountingConcept || bank.bankName;
            } else if (sourceName) {
                // Por si viene de alguna caja menor que solo pasa el nombre
                crName = sourceName;
            }
        }

        // 2. Identificar Cuenta Débito (Entra el dinero: Aporte a Cooperativa)
        const accObj = (chartOfAccounts || []).find(a => a.name === movementData.linkedAccount);
        const drCode = accObj ? accObj.number : '12950501';
        const drName = movementData.linkedAccount || 'APORTES COOPERATIVA FRATERNIDAD';

        // 3. Crear Registro de Partida Doble
        const singleTransferTransaction = {
            id: `${now}`,
            type: 'transfer',
            voucherPrefix: 'T',
            voucherNumber,
            date: movementDate,
            description: `Aporte Ordinario a cuenta ${selectedAccount.bankName} desde ${sourceName}`,
            amount: amount,
            category: movementData.linkedAccount || 'Aportes',
            isInternalTransfer: true,
            company_id: activeCompany?.id,
            companyId: activeCompany?.id,
            destination: `${selectedAccount.id}|${selectedAccount.bankName}`,
            fromAccount: sourceAccount,
            debitAccount: { code: drCode, name: drName },
            creditAccount: { code: crCode, name: crName }
        };

        saveTransactions([...(transactions || []), singleTransferTransaction]);
        setMovementDialogOpen(false);
        toast({ title: "Aporte Ordinario registrado", description: `Transferencia procesada bajo norma de partida doble.` });
    };

    const handleSaveInterest = (interestData) => {
        if (!canAdd) return;
        const lockReason = getAccountingPeriodLockReason(interestData.date, { fiscalYears, monthlyClosings });
        if (lockReason) {
            toast({ variant:'destructive', title:'Período contable cerrado', description: lockReason });
            return;
        }
        const amount = parseFloat(interestData.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            toast({ variant:'destructive', title:'Monto inválido', description:'El rendimiento debe ser mayor a cero.' });
            return;
        }
        const [year, month, day] = interestData.date.split('-').map(Number);
        const movementDate = new Date(year, month - 1, day);
        const now = Date.now();
        const voucherNumber = getNextVoucherNumber('income', interestData.date);

        // 1. Débito (Aumenta el Banco/Cooperativa porque entró dinero)
        const drCode = selectedAccount.accountingCode || '111005';
        const drName = selectedAccount.accountingConcept || selectedAccount.bankName;

        // 2. Crédito (Cuenta de Ingresos Financieros)
        const accObj = (chartOfAccounts || []).find(a => a.name === interestData.linkedAccount);
        const crCode = accObj ? accObj.number : '421005';
        const crName = interestData.linkedAccount || 'RENDIMIENTOS FINANCIEROS';

        const interestTransaction = {
            id: `${now}`,
            type: 'income',
            voucherPrefix: 'I',
            voucherNumber,
            description: `Abono de intereses / Rendimientos financieros`,
            amount: amount,
            category: interestData.linkedAccount,
            date: movementDate,
            isInternalTransfer: false,
            company_id: activeCompany?.id,
            companyId: activeCompany?.id,
            debitAccount: { code: drCode, name: drName },
            creditAccount: { code: crCode, name: crName }
        };

        saveTransactions([...(transactions || []), interestTransaction]);
        setInterestDialogOpen(false);
        toast({ title: "Intereses registrados", description: `Rendimientos guardados bajo partida doble.` });
    };

    return (
        <>
            <Helmet><title>Cuentas Bancarias - JaiderHerTur26</title></Helmet>
            <div className="space-y-6">
                <ProfessionalModuleHero
                    eyebrow="Tesorería y liquidez"
                    title="Cuentas Bancarias"
                    subtitle="Administra bancos, saldos, aportes ordinarios e intereses con vinculación contable y lectura inmediata de liquidez."
                    activeCompany={activeCompany}
                    icon={Landmark}
                    accent="cyan"
                    badges={isReadOnly ? <span className="rounded-full border border-amber-300/20 bg-amber-300/10 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-amber-100">{isConsolidatedReadOnly ? 'Solo lectura' : 'Acceso parcial'}</span> : null}
                    metrics={[
                        { label: 'Cuentas', value: (accountsWithCalculatedBalances || []).length },
                        { label: 'Saldo bancario', value: '$ ' + (accountsWithCalculatedBalances || []).reduce((sum, item) => sum + Number(item.balance || 0), 0).toLocaleString('es-CO') },
                        { label: 'Aportes', value: '$ ' + (accountsWithCalculatedBalances || []).reduce((sum, item) => sum + Number(item.investmentBalance || 0), 0).toLocaleString('es-CO') },
                    ]}
                    actions={canAdd ? <Button onClick={() => { setEditingAccount(null); setDialogOpen(true); }} className="col-span-2 h-10 rounded-xl bg-cyan-600 font-bold text-white hover:bg-cyan-500 sm:col-span-1"><Plus className="mr-2 h-4 w-4" />Nueva cuenta</Button> : null}
                />
                {(accountsWithCalculatedBalances || []).length === 0 ? (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-3xl border border-slate-200 bg-white py-16 text-center shadow-sm"><Landmark className="w-16 h-16 text-slate-300 mx-auto mb-4" /><p className="text-slate-500">No hay cuentas bancarias guardadas.</p></motion.div>
                ) : (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {accountsWithCalculatedBalances.map((account, index) => (
                            <motion.div key={account.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.1 }} className="flex flex-col justify-between rounded-3xl border border-slate-200/80 bg-white p-5 shadow-[0_18px_50px_-32px_rgba(15,23,42,0.35)]">
                                <div>
                                    <div className="flex items-center mb-4">
                                        <div className="mr-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-50 ring-1 ring-cyan-100"><Banknote className="w-6 h-6 text-blue-600" /></div>
                                        <div><h3 className="font-bold text-lg">{account.bankName}</h3><p className="text-sm text-slate-500">Cta No. {account.accountNumber}</p></div>
                                    </div>
                                    <div className="mb-2">{account.accountingCode && (<span className="inline-flex items-center px-2 py-1 rounded-md text-xs font-medium bg-slate-100 text-slate-600">PUC: {account.accountingCode} - {account.accountingConcept}</span>)}</div>
                                    <p className="text-sm text-slate-500">Balance Cta. Principal</p>
                                    <p className="whitespace-nowrap font-mono text-2xl font-black tracking-[-0.04em] text-slate-950">${(account.balance || 0).toLocaleString('es-ES', { minimumFractionDigits: 2 })}</p>
                                    <div className="mt-2 flex items-center gap-2 text-sm text-purple-700 bg-purple-100 p-2 rounded-lg"><Briefcase className="w-4 h-4" /><span>Aporte Ordinario: ${(account.investmentBalance || 0).toLocaleString('es-ES', { minimumFractionDigits: 2 })}</span></div>
                                </div>

                                <div className="mt-4">
                                    <div className="grid grid-cols-2 gap-2">
                                        {canAdd && <Button variant="outline" size="sm" onClick={() => { setSelectedAccount(account); setMovementDialogOpen(true); }} className="w-full text-xs px-2"><ArrowRightLeft className="w-3 h-3 mr-1" /> Aporte</Button>}
                                        {canAdd && <Button variant="outline" size="sm" onClick={() => { setSelectedAccount(account); setInterestDialogOpen(true); }} className="w-full text-xs px-2 text-green-700 border-green-200 bg-green-50 hover:bg-green-100"><TrendingUp className="w-3 h-3 mr-1" /> Intereses</Button>}
                                    </div>
                                    <div className="flex justify-end gap-1 mt-2 pt-2 border-t border-slate-100">
                                        {(canEdit || (isReadOnly && canAdd)) && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditingAccount(account); setDialogOpen(true) }}><Edit2 className="w-4 h-4" /></Button>}
                                        {canDelete && <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-red-50 hover:text-red-600" onClick={() => handleDeleteAccount(account.id)}><Trash2 className="w-4 h-4" /></Button>}
                                    </div>
                                </div>
                            </motion.div>
                        ))}
                    </div>
                )}
            </div>

            <AccountDialog open={dialogOpen} onOpenChange={setDialogOpen} onSave={handleSaveAccount} account={editingAccount} isReadOnly={isReadOnly} />
            {selectedAccount && <MovementDialog open={movementDialogOpen} onOpenChange={setMovementDialogOpen} onSave={handleSaveMovement} account={selectedAccount} availableAccounts={accounts} />}
            {selectedAccount && <InterestDialog open={interestDialogOpen} onOpenChange={setInterestDialogOpen} onSave={handleSaveInterest} account={selectedAccount} chartOfAccounts={chartOfAccounts} />}
        </>
    );
};

const AccountDialog = ({ open, onOpenChange, onSave, account, isReadOnly }) => {
    // NUEVO: Agregamos el campo date, por defecto la fecha de hoy
    const [data, setData] = useState({ bankName: '', accountNumber: '', initialBalance: '', initialInvestmentBalance: '', accountingCode: '', accountingConcept: '', date: format(new Date(), 'yyyy-MM-dd') });

    useEffect(() => {
        if (account) setData({ bankName: account.bankName || '', accountNumber: account.accountNumber || '', initialBalance: account.initialBalance || '', initialInvestmentBalance: account.initialInvestmentBalance || '', accountingCode: account.accountingCode || '', accountingConcept: account.accountingConcept || '', date: account.date || format(new Date(), 'yyyy-MM-dd') });
        else setData({ bankName: '', accountNumber: '', initialBalance: '', initialInvestmentBalance: '', accountingCode: '', accountingConcept: '', date: format(new Date(), 'yyyy-MM-dd') });
    }, [account, open]);

    const handleSubmit = (e) => { e.preventDefault(); if (!isReadOnly) onSave(data); };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="w-[calc(100vw-1rem)] max-h-[92dvh] overflow-y-auto sm:max-w-xl">
                <DialogHeader><DialogTitle>{account ? 'Editar' : 'Nueva'} Cuenta Bancaria</DialogTitle></DialogHeader>
                {isReadOnly && account && <div className="bg-amber-50 text-amber-800 p-4 rounded-lg flex items-center gap-2 mb-4"><AlertTriangle className="w-5 h-5" />Modo Solo Lectura</div>}
                <form onSubmit={handleSubmit} className="space-y-4 pt-4">
                    <div className="space-y-2"><Label>Nombre del Banco/Entidad</Label><input required disabled={isReadOnly} value={data.bankName} onChange={e => setData({ ...data, bankName: e.target.value })} className="w-full px-3 py-2 border rounded-lg disabled:bg-slate-100" /></div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2"><Label>Número de Cuenta Bancaria</Label><input required disabled={isReadOnly} value={data.accountNumber} onChange={e => setData({ ...data, accountNumber: e.target.value })} className="w-full px-3 py-2 border rounded-lg disabled:bg-slate-100" /></div>
                        {/* NUEVO CAMPO: Fecha */}
                        <div className="space-y-2"><Label>Fecha Apertura / Saldo</Label><input type="date" required disabled={isReadOnly} value={data.date} onChange={e => setData({ ...data, date: e.target.value })} className="w-full px-3 py-2 border rounded-lg disabled:bg-slate-100" /></div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-slate-50 rounded-lg border border-slate-200">
                        <div className="col-span-1 sm:col-span-2 flex items-center gap-2 text-sm font-semibold text-blue-800 pb-2 border-b border-slate-200 mb-2"><Landmark className="w-4 h-4 shrink-0" /> Vinculación Contable (Automática)</div>
                        <div className="space-y-2"><Label className="text-xs">Código PUC</Label><input disabled={isReadOnly} value={data.accountingCode} onChange={e => setData({ ...data, accountingCode: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm disabled:bg-slate-100" /></div>
                        <div className="space-y-2"><Label className="text-xs">Nombre Cuenta PUC</Label><input disabled={isReadOnly} value={data.accountingConcept} onChange={e => setData({ ...data, accountingConcept: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm disabled:bg-slate-100" /></div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-2"><Label>Saldo Inicial Cta. Principal</Label><input type="number" disabled={isReadOnly} step="0.01" value={data.initialBalance} onChange={e => setData({ ...data, initialBalance: e.target.value })} className="w-full px-3 py-2 border rounded-lg disabled:bg-slate-100" /></div>
                        <div className="space-y-2"><Label>Saldo Inicial Aporte</Label><input type="number" disabled={isReadOnly} step="0.01" value={data.initialInvestmentBalance} onChange={e => setData({ ...data, initialInvestmentBalance: e.target.value })} className="w-full px-3 py-2 border rounded-lg disabled:bg-slate-100" /></div>
                    </div>
                    <div className="flex justify-end gap-2 pt-4"><DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose>{!isReadOnly && <Button type="submit" className="bg-blue-600 hover:bg-blue-700">Guardar</Button>}</div>
                </form>
            </DialogContent>
        </Dialog>
    );
};

const MovementDialog = ({ open, onOpenChange, onSave, account, availableAccounts = [] }) => {
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
    const [linkedAccount, setLinkedAccount] = useState('');
    const [sourceAccount, setSourceAccount] = useState('caja_principal|CAJA PRINCIPAL');
    const [chartOfAccounts] = useCompanyData('accounts');
    const { toast } = useToast();
    useEffect(() => { if (open) { setAmount(''); setDate(format(new Date(), 'yyyy-MM-dd')); setSourceAccount('caja_principal|CAJA PRINCIPAL'); const defaultInvestmentAccount = (chartOfAccounts || []).find(acc => acc.number === '321501'); setLinkedAccount(defaultInvestmentAccount ? defaultInvestmentAccount.name : ''); } }, [open, chartOfAccounts]);
    const handleSubmit = (e) => { e.preventDefault(); if (!linkedAccount) { toast({ variant: 'destructive', title: 'Error', description: 'Debes seleccionar una cuenta contable vinculada.' }); return; } onSave({ amount, date, linkedAccount, sourceAccount }); };
    const sortedAccounts = [...(chartOfAccounts || [])].sort((a, b) => a.number.localeCompare(b.number));
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader><DialogTitle>Registrar Aporte Ordinario</DialogTitle></DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4 pt-4">
                    <div className="space-y-2"><Label>Origen de Fondos</Label><select required value={sourceAccount} onChange={e => setSourceAccount(e.target.value)} className="w-full px-3 py-2 border rounded-lg"><option value="caja_principal|CAJA PRINCIPAL">CAJA PRINCIPAL</option>{(availableAccounts || []).map(acc => (<option key={acc.id} value={`${acc.id}|${acc.bankName}`}>{acc.bankName}</option>))}</select></div>
                    <div className="space-y-2"><Label>Monto</Label><input type="number" step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} className="w-full px-3 py-2 border rounded-lg" /></div>
                    <div className="space-y-2"><Label>Fecha</Label><input type="date" required value={date} onChange={e => setDate(e.target.value)} className="w-full px-3 py-2 border rounded-lg" /></div>
                    <div className="space-y-2"><Label>Cuenta Contable Vinculada</Label><select required value={linkedAccount} onChange={e => setLinkedAccount(e.target.value)} className="w-full px-3 py-2 border rounded-lg"><option value="" disabled>Selecciona una cuenta</option>{sortedAccounts.map(acc => (<option key={acc.id} value={acc.name}>{acc.number} - {acc.name}</option>))}</select></div>
                    <div className="flex justify-end gap-2 pt-4"><DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose><Button type="submit" className="bg-blue-600 hover:bg-blue-700">Registrar</Button></div>
                </form>
            </DialogContent>
        </Dialog>
    );
};

const InterestDialog = ({ open, onOpenChange, onSave, account, chartOfAccounts = [] }) => {
    const [amount, setAmount] = useState('');
    const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
    const [linkedAccount, setLinkedAccount] = useState('');
    const { toast } = useToast();

    useEffect(() => {
        if (open) {
            setAmount('');
            setDate(format(new Date(), 'yyyy-MM-dd'));
            const defaultAcc = (chartOfAccounts || []).find(acc => acc.number.startsWith('4210')) || (chartOfAccounts || []).find(acc => acc.number.startsWith('4'));
            setLinkedAccount(defaultAcc ? defaultAcc.name : '');
        }
    }, [open, chartOfAccounts]);

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!linkedAccount) { toast({ variant: 'destructive', title: 'Error', description: 'Selecciona una cuenta de Ingreso.' }); return; }
        onSave({ amount, date, linkedAccount });
    };

    const incomeAccounts = [...(chartOfAccounts || [])].filter(a => !a.groupingOnly && /^4[12]/.test(a.number)).sort((a, b) => a.number.localeCompare(b.number));

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader><DialogTitle>Registrar Intereses / Rendimientos</DialogTitle></DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4 pt-4">
                    <div className="space-y-2">
                        <Label>Cuenta Destino</Label>
                        <input disabled value={account?.bankName || ''} className="w-full px-3 py-2 border rounded-lg bg-slate-100 text-slate-600 font-medium" />
                    </div>
                    <div className="space-y-2">
                        <Label>Monto (Intereses)</Label>
                        <input type="number" step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} className="w-full px-3 py-2 border rounded-lg" placeholder="Ej: 228.00" />
                    </div>
                    <div className="space-y-2"><Label>Fecha</Label><input type="date" required value={date} onChange={e => setDate(e.target.value)} className="w-full px-3 py-2 border rounded-lg" /></div>
                    <div className="space-y-2">
                        <Label>Cuenta Contable de Ingreso</Label>
                        <select required value={linkedAccount} onChange={e => setLinkedAccount(e.target.value)} className="w-full px-3 py-2 border rounded-lg">
                            <option value="" disabled>Selecciona una cuenta de ingreso</option>
                            {incomeAccounts.map(acc => (<option key={acc.id} value={acc.name}>{acc.number} - {acc.name}</option>))}
                        </select>
                    </div>
                    <div className="flex justify-end gap-2 pt-4">
                        <DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose>
                        <Button type="submit" className="bg-green-600 hover:bg-green-700">Abonar Intereses</Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
};

export default BankAccounts;