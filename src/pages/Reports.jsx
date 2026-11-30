import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Helmet } from 'react-helmet';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { exportToExcel, exportProfessionalTable, exportProfessionalWorkbook } from '@/lib/excel';
import { useCompanyData } from '@/hooks/useCompanyData';
import { useCompany } from '@/contexts/CompanyContext'; 
import { Label } from "@/components/ui/label";
import { getDynamicCashAccounts } from '@/lib/cashAccountUtils';
import { expandTransactionsByAllocation } from '@/lib/transactionAllocations';
import { calculateLiquidityBalances, buildCashFlowFromLiquidity } from '@/lib/financialMovements';
import { getOpenItemDate, getOutstandingBalance } from '@/lib/outstandingBalance';
import { isValid, parseISO } from 'date-fns';
import { createPrintTarget } from '@/lib/nativePrint';
import { getCompanyScopeIds } from '@/lib/companyHierarchy';
import FinancialReportsView from '@/components/reports/FinancialReportsView';
import HistoricalReportPreview from '@/components/reports/HistoricalReportPreview';
import { buildDocumentaryReference, documentaryRows, historicalFlowRows } from '@/lib/documentaryFinancialReference';
import { findHistoricalStatement, previewHistoricalConsolidation, consolidatedClassification, historicalMonthlyReport } from '@/lib/historicalReporting';
import { summarizeResults, assessCoverage, resolveReportingAccount, resultTotals } from '@/lib/financialReportingControls';
import { summarizePatrimonialAtCutoff, PATRIMONIAL_ASSET_TYPES } from '@/lib/patrimonialAssets';
import { toAccountingDateInput } from '@/lib/accountingDate';
import { resolveAccountForTransaction, getRecordCompanyId } from '@/lib/accountScope';

const hasReportValue = value => Number.isFinite(Number(value)) && Math.abs(Number(value)) >= 0.005;
const accountDisplay = (code, name, fallback = 'CUENTA CONTABLE') => {
  const cleanCode = String(code || '').trim();
  const cleanName = String(name || fallback).trim().toUpperCase();
  return cleanCode ? `${cleanCode} · ${cleanName}` : cleanName;
};

const Reports = () => {
  const { activeCompany, companies, isConsolidated } = useCompany();

  const [transactions] = useCompanyData('transactions');
  const [historicalStatements,,historyLoaded] = useCompanyData('historical_statements');
  const [reportingAssociations] = useCompanyData('reporting_account_associations');
  const [accounts] = useCompanyData('accounts');
  const [bankAccounts] = useCompanyData('bankAccounts');
  const [initialBalance] = useCompanyData('initialBalance');
  const [cashAccounts] = useCompanyData('cash_accounts');
  const [fixedAssets] = useCompanyData('fixedAssets');
  const [realEstates] = useCompanyData('realEstates');
  const [accountsReceivable] = useCompanyData('accountsReceivable');
  const [accountsPayable] = useCompanyData('accountsPayable');
  const [inventory] = useCompanyData('inventory');
  
  // Rango de fechas
  const [startDate, setStartDate] = useState(`${new Date().getFullYear()}-01-01`);
  const [endDate, setEndDate] = useState(toAccountingDateInput(new Date()));
  const todayDateKey = toAccountingDateInput(new Date());
  const effectiveEndDate = endDate > todayDateKey ? todayDateKey : endDate;
  const initializedRangeCompanyRef = useRef('');

  const [reportData, setReportData] = useState({ 
      incomeStatement: [], 
      balanceSheet: { assets: [], liabilities: [], equity: [], totals: {} }, 
      cashFlow: { initial: 0, sources: [], uses: [], totalSources: 0, totalUses: 0, final: 0 }, 
      summary: { totalIncome: 0, totalExpenses: 0, netProfit: 0, profitMargin: 0 } 
  });
  const { toast } = useToast();

  const [printConfigOpen, setPrintConfigOpen] = useState(false);
  const [printType, setPrintType] = useState(null);
  const [signatures, setSignatures] = useState({
      repLegalName: '',
      repLegalId: 'C.C. ',
      contadorName: '',
      contadorId: 'T.P. '
  });

  const getSafeYear = (dateStr) => {
      if (!dateStr) return 0;
      if (typeof dateStr === 'string' && dateStr.includes('-')) {
          return parseInt(dateStr.split('-')[0], 10);
      }
      return new Date(dateStr).getFullYear();
  };

  const companyScopeIds = useMemo(
      () => getCompanyScopeIds(companies, activeCompany?.id),
      [companies, activeCompany?.id]
  );

  const filterByCompany = useMemo(() => (items) => {
      if (!items) return [];
      return items.filter(item => {
          const cid = item.company_id || item._companyId || item.companyId;
          if (!isConsolidated) return !cid || String(cid) === String(activeCompany?.id);
          return !cid || companyScopeIds.has(String(cid));
      });
  }, [isConsolidated, activeCompany, companyScopeIds]);

  // El período sugerido comienza el día siguiente al saldo de apertura cuando
  // esa apertura pertenece al año actual. Así Santa Cruz abre el 01/08/2026
  // a partir de los saldos recibidos al 31/07/2026, sin inventar enero-julio.
  useEffect(() => {
      if (!activeCompany?.id || !historyLoaded) return;
      const rangeKey = `${activeCompany.id}|${isConsolidated ? 'C' : 'N'}`;
      if (initializedRangeCompanyRef.current === rangeKey) return;

      const openingItems = [
          ...filterByCompany(initialBalance || []),
          ...filterByCompany(bankAccounts || [])
      ];
      if (openingItems.length === 0) return;

      const currentYear = new Date().getFullYear();
      const yearStart = `${currentYear}-01-01`;
      const openingDates = openingItems
          .map(item => String(item?.date || '').slice(0, 10))
          .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value))
          .sort();

      let suggestedStart = yearStart;
      const latestOpening = openingDates.at(-1);
      if (latestOpening) {
          const opening = new Date(`${latestOpening}T12:00:00`);
          opening.setDate(opening.getDate() + 1);
          const nextDay = `${opening.getFullYear()}-${String(opening.getMonth() + 1).padStart(2, '0')}-${String(opening.getDate()).padStart(2, '0')}`;
          if (nextDay.startsWith(String(currentYear)) && nextDay > yearStart) suggestedStart = nextDay;
      }

      const history=!isConsolidated&&findHistoricalStatement(historicalStatements,activeCompany.id,yearStart,todayDateKey);
      setStartDate(history?yearStart:suggestedStart);
      setEndDate(todayDateKey);
      initializedRangeCompanyRef.current = rangeKey;
  }, [activeCompany?.id, isConsolidated, initialBalance, bankAccounts, filterByCompany, todayDateKey, historicalStatements, historyLoaded]);

  useEffect(() => { generateReportData(); }, [transactions, accounts, bankAccounts, initialBalance, cashAccounts, fixedAssets, realEstates, accountsReceivable, accountsPayable, inventory, startDate, effectiveEndDate, isConsolidated, filterByCompany, historicalStatements, reportingAssociations]);

  const generateReportData = () => {
    const safeParseFloat = (value) => { const parsed = parseFloat(value); return isNaN(parsed) ? 0 : parsed; };
    
    const allTransactions = filterByCompany(transactions);
    const fInitialBalance = filterByCompany(initialBalance);
    const fCashAccounts = filterByCompany(cashAccounts);
    const fBankAccounts = filterByCompany(bankAccounts);
    const fFixedAssets = filterByCompany(fixedAssets);
    const fRealEstates = filterByCompany(realEstates);
    const fAccountsReceivable = filterByCompany(accountsReceivable);
    const fAccountsPayable = filterByCompany(accountsPayable);
    const fInventory = filterByCompany(inventory);

    const uniqueAccountsMap = new Map();
    (accounts || []).forEach(acc => {
        if (!acc || !acc.name) return;
        const exactName = String(acc.name).trim().toUpperCase();
        const scopedKey = `${getRecordCompanyId(acc)}|${String(acc.number || '').trim()}|${exactName}`;
        if (!uniqueAccountsMap.has(scopedKey)) {
            uniqueAccountsMap.set(scopedKey, acc);
        }
    });
    const allAccounts = Array.from(uniqueAccountsMap.values());
    
    // Mantenemos currentYear derivado dinámicamente para que la lógica de depreciación siga funcionando intacta
    const currentYear = getSafeYear(effectiveEndDate).toString();

    const baseValidTransactions = allTransactions.filter(t => 
        !['eliminado', 'anulado', 'cancelado', 'borrador'].includes(t.status?.toLowerCase())
    );
    const validTransactions = expandTransactionsByAllocation(baseValidTransactions);
    
    const cashAccountIds = new Set();
    cashAccountIds.add('caja_principal');
    if (allAccounts) { 
        allAccounts.forEach(acc => { 
            if (acc.number === '11050501' || acc.name.toUpperCase() === 'CAJA PRINCIPAL') { 
                cashAccountIds.add(acc.id); 
            } 
        }); 
    }

    // Filtrado exacto por fechas
    const pnlTransactions = validTransactions.filter(t => {
        const tDate = t.date?.substring(0, 10) || '';
        return tDate >= startDate && tDate <= effectiveEndDate;
    });
    
    const bsTransactions = validTransactions.filter(t => {
        const tDate = t.date?.substring(0, 10) || '';
        return tDate <= effectiveEndDate;
    });

    const getAccountCreationYear = (accountId, defaultDate) => {
        if (defaultDate && isValid(parseISO(defaultDate))) return getSafeYear(defaultDate);
        
        const accountTransactions = validTransactions.filter(t => 
            t.destination?.startsWith(accountId) || 
            t.fromAccount?.startsWith(accountId) || 
            t.toAccount?.startsWith(accountId) ||
            (t.debitAccount && t.debitAccount.code === accountId) ||
            (t.creditAccount && t.creditAccount.code === accountId)
        );
        
        if (accountTransactions.length > 0) {
            const oldestDate = accountTransactions.reduce((min, t) => t.date < min ? t.date : min, accountTransactions[0].date);
            return getSafeYear(oldestDate);
        }
        return new Date().getFullYear();
    };

    const bookClassification = summarizeResults(pnlTransactions, t => resolveReportingAccount(allAccounts,t,reportingAssociations));
    const history=!isConsolidated&&findHistoricalStatement(historicalStatements,activeCompany?.id,startDate,effectiveEndDate);
    let historical=null,historyError=null;
    if(history){try{historical=previewHistoricalConsolidation({statement:history,companyNit:activeCompany?.doc,start:startDate,end:effectiveEndDate,transactions:pnlTransactions,resolveAccount:t=>resolveReportingAccount(allAccounts,t,reportingAssociations)});}catch(e){historyError=e.message;}}
    const classified=historical?consolidatedClassification(history,bookClassification):bookClassification;
    const cashFlowStart=historical?historical.detailedStart:startDate;
    const hasRegisteredFlow=effectiveEndDate>=cashFlowStart;
    const { operatingIncome, nonOperatingIncome, operatingExpense, nonOperatingExpense } = classified.totals;
    const {income:totalIncome,expense:totalExpenses} = resultTotals(classified.totals);
    const netProfit = classified.net;
    const summaryData = { totalIncome, totalExpenses, netProfit, profitMargin: totalIncome > 0 ? ((netProfit/totalIncome)*100).toFixed(2) : 0 };
    const coverage = assessCoverage({start:startDate,end:effectiveEndDate,openings:[...fInitialBalance,...fBankAccounts],transactions:pnlTransactions});
    const scopeNote=historical?'Estado de resultados con histórico documentado hasta '+history.end+'. Caja y bancos: movimientos desde '+cashFlowStart+'.':'';
    if(historical){coverage.issues=historical.coverageIssues;coverage.valid=!coverage.issues.length;}else if(historyError){coverage.issues.push(historyError);coverage.valid=false;}
    const section = (title, key, sign) => [
        {item:title,isBold:true},
        ...classified.rows[key].filter(r=>Math.abs(r.amount)>=0.005).map(r=>({item:'  '+accountDisplay(r.code,r.name),amount:sign*r.amount})),
        {item:'TOTAL '+title,amount:sign*classified.totals[key],isSubtotal:true,isTopBorder:true}
    ];
    const incomeStatement = [
        ...section('INGRESOS OPERACIONALES','operatingIncome',1),
        ...section('GASTOS Y COSTOS OPERACIONALES','operatingExpense',-1),
        {item:'RESULTADO OPERACIONAL',amount:operatingIncome-operatingExpense,isSubtotal:true},
        ...section('INGRESOS NO OPERACIONALES','nonOperatingIncome',1),
        ...section('GASTOS NO OPERACIONALES','nonOperatingExpense',-1),
        ...(classified.rows.unclassifiedIncome.length ? section('INGRESOS PENDIENTES DE CLASIFICACIÓN','unclassifiedIncome',1) : []),
        ...(classified.rows.unclassifiedExpense.length ? section('GASTOS PENDIENTES DE CLASIFICACIÓN','unclassifiedExpense',-1) : []),
        {item:'RESULTADO NETO DEL PERÍODO',amount:netProfit,isBold:true,isTotal:true},
    ];
    const controls = {classification:classified,coverage,historical:!!historical,cashFlowStart,hasRegisteredFlow,scopeNote};

    const isAccountMatch = (targetId, accountIdOrString) => {
        if (!accountIdOrString) return false;
        if (accountIdOrString === targetId) return true;
        if (accountIdOrString.startsWith(`${targetId}|`)) return true;
        if (targetId === 'caja_principal' && accountIdOrString.toLowerCase().includes('caja principal')) return true;
        return false;
    };

    // MOTOR ÚNICO DE LIQUIDEZ:
    // Caja, Bancos y Aportes se calculan siempre con la misma regla en todos los reportes.
    // Un ingreso contable sin movimiento de cuentas líquidas (p. ej. activo fijo recibido en donación)
    // NO se interpreta como entrada de efectivo.
    const liquidity = calculateLiquidityBalances({
        transactions: baseValidTransactions,
        initialBalances: fInitialBalance,
        bankAccounts: fBankAccounts,
        cashAccounts: fCashAccounts,
        accounts: allAccounts,
        cutoffDate: effectiveEndDate,
    });

    const cajaPrincipalBalance = liquidity.mainCash;
    const totalBankBalances = liquidity.totalBanks;
    const totalInvestmentBalances = liquidity.investments;
    const customCashBalance = liquidity.totalCustomCash;
    
    let anticiposValue = 0, construccionesValue = 0, otherAssetsValue = 0, otherLiabilitiesValue = 0, legacyIntangiblesValue = 0;
    const isMasterIntangibleTransaction = t => Boolean(t?.isPatrimonialAsset || t?.isFixedAsset) && (
        t?.patrimonialAssetType === PATRIMONIAL_ASSET_TYPES.INTANGIBLE ||
        String(t?.fixedAssetAccountCode || '').startsWith('16')
    );

    bsTransactions.forEach(t => {
        const amount = safeParseFloat(t.amount);

        if (t.debitAccount && t.creditAccount) {
            if (String(t.id).endsWith('-inc')) return;
            const drCode = String(t.debitAccount.code || '');
            const crCode = String(t.creditAccount.code || '');

            if (drCode.startsWith('1330')) anticiposValue += amount;
            else if (drCode.startsWith('1508')) construccionesValue += amount;
            else if (drCode.startsWith('16') && !isMasterIntangibleTransaction(t)) legacyIntangiblesValue += amount;
            else if (drCode.startsWith('1') && !drCode.startsWith('11') && !drCode.startsWith('1295') && !drCode.startsWith('1305') && !drCode.startsWith('14') && !drCode.startsWith('15')) {
                otherAssetsValue += amount;
            }
            else if (drCode.startsWith('2') && !drCode.startsWith('2305')) otherLiabilitiesValue -= amount;

            if (crCode.startsWith('1330')) anticiposValue -= amount;
            else if (crCode.startsWith('1508')) construccionesValue -= amount;
            else if (crCode.startsWith('16') && !isMasterIntangibleTransaction(t)) legacyIntangiblesValue -= amount;
            else if (crCode.startsWith('1') && !crCode.startsWith('11') && !crCode.startsWith('1295') && !crCode.startsWith('1305') && !crCode.startsWith('14') && !crCode.startsWith('15')) {
                otherAssetsValue -= amount;
            }
            else if (crCode.startsWith('2') && !crCode.startsWith('2305')) otherLiabilitiesValue += amount;

            return;
        }

        const acc = resolveAccountForTransaction(allAccounts, t);
        if (!acc) return;
        const num = String(acc.number);
        const assetImpact = t.type === 'expense' ? amount : -amount;
        const liabilityImpact = t.type === 'income' ? amount : -amount;

        if (num.startsWith('1330')) anticiposValue += assetImpact;
        else if (num.startsWith('1508')) construccionesValue += assetImpact;
        else if (num.startsWith('16') && !isMasterIntangibleTransaction(t)) legacyIntangiblesValue += assetImpact;
        else if (num.startsWith('1') && !num.startsWith('11') && !num.startsWith('1295') && !num.startsWith('1305') && !num.startsWith('14') && !num.startsWith('15')) {
            otherAssetsValue += assetImpact;
        }
        else if (num.startsWith('2') && !num.startsWith('2305')) {
            otherLiabilitiesValue += liabilityImpact;
        }
    });

    const totalCashBalance = cajaPrincipalBalance + customCashBalance;
    const cajaGeneralValue = totalCashBalance + totalBankBalances + totalInvestmentBalances;
    const dynamicCashAccounts = fCashAccounts.map(acc => ({
        ...acc,
        balance: liquidity.customCash[String(acc.id)] || 0,
    }));

    const inventoryValue = fInventory.reduce((sum, p) => sum + ((parseFloat(p.quantity) || 0) * (parseFloat(p.unit_cost) || 0)), 0);
    
    const patrimonialSummary = summarizePatrimonialAtCutoff(
        fFixedAssets,
        fRealEstates,
        effectiveEndDate,
        baseValidTransactions
    );
    const manualFixedAssetsValue = patrimonialSummary.tangible.grossCost;
    const realEstatesValue = patrimonialSummary.realEstate.grossCost;
    const intangiblesValue = legacyIntangiblesValue + patrimonialSummary.intangible.grossCost;
    const totalDepreciacionInventario = patrimonialSummary.tangible.accumulatedDepreciation;
    const totalDepreciacionPropiedades = patrimonialSummary.realEstate.accumulatedDepreciation;
    const totalAmortizacionIntangibles = patrimonialSummary.intangible.accumulatedAmortization;
    const depreciacionAcumuladaValue = -Math.abs(totalDepreciacionInventario + totalDepreciacionPropiedades);
    const amortizacionAcumuladaValue = -Math.abs(totalAmortizacionIntangibles);

    const accountsReceivableValue = fAccountsReceivable.reduce((sum, r) => {
        const rDate = getOpenItemDate(r);
        const rYear = rDate ? getSafeYear(rDate) : (r.year ? parseInt(r.year) : parseInt(currentYear));
        if (rYear > parseInt(currentYear)) return sum;
        return sum + getOutstandingBalance(r, effectiveEndDate);
    }, 0);

    const accountsPayableValue = fAccountsPayable.reduce((sum, p) => {
        const pDate = getOpenItemDate(p);
        const pYear = pDate ? getSafeYear(pDate) : (p.year ? parseInt(p.year) : parseInt(currentYear));
        if (pYear > parseInt(currentYear)) return sum;
        return sum + getOutstandingBalance(p, effectiveEndDate);
    }, 0);

    const totalActivoCorriente = cajaGeneralValue + accountsReceivableValue + anticiposValue + otherAssetsValue;
    const totalActivoNoCorriente = intangiblesValue + construccionesValue + realEstatesValue + manualFixedAssetsValue + inventoryValue + depreciacionAcumuladaValue + amortizacionAcumuladaValue;
    
    const totalAssets = totalActivoCorriente + totalActivoNoCorriente; 
    const totalLiabilities = accountsPayableValue + otherLiabilitiesValue;
    const totalEquity = totalAssets - totalLiabilities; 
    const retainedEquity = totalEquity - bookClassification.net;

    const mainCashAccount = allAccounts.find(account => String(account.number || '') === '11050501')
        || allAccounts.find(account => String(account.number || '').startsWith('1105'));
    const investmentAccount = allAccounts.find(account => String(account.number || '') === '12950501')
        || allAccounts.find(account => String(account.number || '').startsWith('1295'));

    const customCashRows = dynamicCashAccounts
        .filter(account => hasReportValue(account.balance))
        .map(account => ({
            item: `      ${accountDisplay(account.accountingCode, account.accountingConcept || account.name, account.name || 'CAJA')}`,
            amount: account.balance,
        }));

    const bankRows = fBankAccounts
        .map(account => ({
            item: `        ${accountDisplay(account.accountingCode, account.accountingConcept || account.bankName, account.bankName || 'CUENTA BANCARIA')}`,
            amount: liquidity.banks[String(account.id)] || 0,
        }))
        .filter(row => hasReportValue(row.amount));

    const cashDetailRows = [
        ...(hasReportValue(cajaPrincipalBalance) ? [{
            item: `      ${accountDisplay(mainCashAccount?.number || '11050501', mainCashAccount?.name || 'CAJA PRINCIPAL')}`,
            amount: cajaPrincipalBalance,
        }] : []),
        ...customCashRows,
        ...(bankRows.length > 0 ? [
            { item: '      CUENTAS BANCARIAS', amount: totalBankBalances, isSubtotal: true },
            ...bankRows,
        ] : []),
        ...(hasReportValue(totalInvestmentBalances) ? [
            { item: '  APORTES / INVERSIONES (NO INCLUIDOS EN EL EFECTIVO)', amount: totalInvestmentBalances, isSubtotal: true },
            {
                item: `        ${accountDisplay(investmentAccount?.number || '12950501', investmentAccount?.name || 'APORTES ORDINARIOS')}`,
                amount: totalInvestmentBalances,
            },
        ] : []),
    ];

    const groupPatrimonialAccounts = (snapshots, valueKey, codeField, nameField, negative = false, fallback = 'SIN CUENTA PUC') => {
        const grouped = new Map();
        (snapshots || []).forEach(snapshot => {
            const rawValue = Number(snapshot?.[valueKey] || 0);
            if (!hasReportValue(rawValue)) return;
            const asset = snapshot.asset || {};
            const code = String(asset?.[codeField] || '').trim();
            const name = String(asset?.[nameField] || asset?.accountName || asset?.category || fallback).trim();
            const key = `${code}|${name}`;
            grouped.set(key, {
                code,
                name,
                amount: (grouped.get(key)?.amount || 0) + rawValue,
            });
        });
        return [...grouped.values()]
            .filter(row => hasReportValue(row.amount))
            .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name))
            .map(row => ({
                item: `      ${accountDisplay(row.code, row.name, fallback)}`,
                amount: negative ? -Math.abs(row.amount) : row.amount,
            }));
    };

    const tangibleAccountRows = groupPatrimonialAccounts(
        patrimonialSummary.tangible.assets,
        'originalValue',
        'accountCode',
        'accountName',
        false,
        'ACTIVO FIJO SIN CUENTA PUC'
    );
    const realEstateAccountRows = groupPatrimonialAccounts(
        patrimonialSummary.realEstate.assets,
        'originalValue',
        'accountCode',
        'accountName',
        false,
        'INMUEBLE SIN CUENTA PUC'
    );
    const intangibleAccountRows = groupPatrimonialAccounts(
        patrimonialSummary.intangible.assets,
        'originalValue',
        'accountCode',
        'accountName',
        false,
        'INTANGIBLE SIN CUENTA PUC'
    );
    const tangibleDepreciationRows = groupPatrimonialAccounts(
        patrimonialSummary.tangible.assets,
        'accumulatedDepreciation',
        'accumulatedDepreciationAccountCode',
        'accumulatedDepreciationAccountName',
        true,
        'DEPRECIACIÓN ACUMULADA SIN CUENTA PUC'
    );
    const realEstateDepreciationRows = groupPatrimonialAccounts(
        patrimonialSummary.realEstate.assets,
        'accumulatedDepreciation',
        'accumulatedDepreciationAccountCode',
        'accumulatedDepreciationAccountName',
        true,
        'DEPRECIACIÓN ACUMULADA DE INMUEBLES SIN CUENTA PUC'
    );
    const intangibleAmortizationRows = groupPatrimonialAccounts(
        patrimonialSummary.intangible.assets,
        'accumulatedAmortization',
        'accumulatedAmortizationAccountCode',
        'accumulatedAmortizationAccountName',
        true,
        'AMORTIZACIÓN ACUMULADA SIN CUENTA PUC'
    );

    const currentAssetRows = [
        ...(cashDetailRows.length > 0 || hasReportValue(cajaGeneralValue) ? [
            { item: '  Efectivo y equivalentes (Caja y Bancos)', isBold: true },
            { item: '    Total efectivo disponible', amount: totalCashBalance+totalBankBalances, isSubtotal: true },
            ...cashDetailRows,
        ] : []),
        ...(hasReportValue(accountsReceivableValue) ? [{ item: '  Cuentas por Cobrar', amount: accountsReceivableValue }] : []),
        ...(hasReportValue(anticiposValue) ? [{ item: '  Anticipos a Proveedores', amount: anticiposValue }] : []),
        ...(hasReportValue(otherAssetsValue) ? [{ item: '  Otros Activos Corrientes', amount: otherAssetsValue }] : []),
    ];

    const nonCurrentAssetRows = [
        ...(hasReportValue(intangiblesValue) ? [
            { item: '  Activos Intangibles (Licencias)', amount: intangiblesValue, isSubtotal: true },
            ...intangibleAccountRows,
            ...(hasReportValue(legacyIntangiblesValue) ? [{
                item: '      Intangibles heredados sin ficha patrimonial',
                amount: legacyIntangiblesValue,
            }] : []),
        ] : []),
        ...(hasReportValue(construccionesValue) ? [{ item: '  Construcciones en Curso', amount: construccionesValue }] : []),
        ...(hasReportValue(realEstatesValue) ? [
            { item: '  Propiedades, Planta y Equipo (Inmuebles)', amount: realEstatesValue, isSubtotal: true },
            ...realEstateAccountRows,
        ] : []),
        ...(hasReportValue(manualFixedAssetsValue) ? [
            { item: '  Activos Fijos Tangibles', amount: manualFixedAssetsValue, isSubtotal: true },
            ...tangibleAccountRows,
        ] : []),
        ...(hasReportValue(inventoryValue) ? [{ item: '  Inventario', amount: inventoryValue }] : []),
        ...(hasReportValue(depreciacionAcumuladaValue) ? [
            { item: '  Depreciación Acumulada (Tangibles e Inmuebles)', amount: depreciacionAcumuladaValue, isSubtotal: true },
            ...tangibleDepreciationRows,
            ...realEstateDepreciationRows,
        ] : []),
        ...(hasReportValue(amortizacionAcumuladaValue) ? [
            { item: '  Amortización Acumulada de Intangibles', amount: amortizacionAcumuladaValue, isSubtotal: true },
            ...intangibleAmortizationRows,
        ] : []),
    ];

    const assets = [
        ...(currentAssetRows.length > 0 ? [
            { item: 'ACTIVO CORRIENTE', isBold: true },
            ...currentAssetRows,
            { item: 'TOTAL ACTIVO CORRIENTE', amount: totalActivoCorriente, isSubtotal: true, isTopBorder: true },
        ] : []),
        ...(nonCurrentAssetRows.length > 0 ? [
            { item: 'ACTIVO NO CORRIENTE', isBold: true },
            ...nonCurrentAssetRows,
            { item: 'TOTAL ACTIVO NO CORRIENTE', amount: totalActivoNoCorriente, isSubtotal: true, isTopBorder: true },
        ] : []),
    ];

    const liabilityRows = [
        ...(hasReportValue(accountsPayableValue) ? [{ item: '  Cuentas por Pagar', amount: accountsPayableValue }] : []),
        ...(hasReportValue(otherLiabilitiesValue) ? [{ item: '  Otros Pasivos (Fondos de Terceros)', amount: otherLiabilitiesValue }] : []),
    ];
    const liabilities = liabilityRows.length > 0
        ? [{ item: 'PASIVO', isBold: true }, ...liabilityRows]
        : [];

    const equity = [
        ...(hasReportValue(retainedEquity) ? [{ item: '  Patrimonio Institucional (Inc. Utilidades Acum.)', amount: retainedEquity }] : []),
        ...(hasReportValue(bookClassification.net) ? [{ item: '  Resultado de los movimientos registrados', amount: bookClassification.net }] : []),
    ];

    const balanceSheet = {
        assets,
        liabilities,
        equity,
        totals: {
            assets: totalAssets,
            liabilities: totalLiabilities,
            equity: totalEquity,
            liabilitiesAndEquity: totalLiabilities + totalEquity,
        }
    };

    // FLUJO DE EFECTIVO POR MOVIMIENTO REAL:
    // Solo entra al flujo lo que efectivamente afecta Caja/Bancos. Los ingresos contables en especie,
    // como los $44,4 millones reconocidos contra Activo Fijo, quedan fuera del efectivo.
    const cashFlow = buildCashFlowFromLiquidity({
        transactions: baseValidTransactions,
        initialBalances: fInitialBalance,
        bankAccounts: fBankAccounts,
        cashAccounts: fCashAccounts,
        accounts: allAccounts,
        startDate:cashFlowStart,
        endDate: effectiveEndDate,
    });

    const documentary=buildDocumentaryReference({records:historicalStatements,companyId:activeCompany?.id,cutoff:effectiveEndDate,registered:{assets:totalAssets,liabilities:totalLiabilities,equity:totalEquity,ppe:manualFixedAssetsValue+realEstatesValue},consolidated:isConsolidated});
    const balanceReference=documentaryRows(documentary);
    const flowReference=historical?historicalFlowRows(documentary,cashFlow.initial):[];
    const balanceTitle=documentary?'ESTADO DE SALDOS REGISTRADOS (PATRIMONIO POR CONCILIAR)':'BALANCE GENERAL';
    setReportData({ summary: summaryData, incomeStatement, balanceSheet, cashFlow, controls, documentary,balanceReference,flowReference,balanceTitle,historicalComparison: {assets:totalAssets,liabilities:totalLiabilities,equity:totalEquity,grossTangible:manualFixedAssetsValue+realEstatesValue} });
  };
  
  const handleExportReport = (data, name) => { 
      try {
          const companyName = activeCompany?.name || 'ENTIDAD CONTABLE';
          const companyNit = activeCompany?.doc || '';
          const rows = (data || []).map(row => ({
              Concepto: row.item ? String(row.item).trim() : '',
              Valor: row.amount != null ? Number(row.amount) : null,
              __style: row.isTotal ? 'total' : (row.isSubtotal ? 'subtotal' : (row.isBold ? 'section' : ''))
          }));

          exportProfessionalTable({
              fileName: `${name}_${startDate}_al_${effectiveEndDate}`,
              companyName,
              nit: companyNit,
              title: 'ESTADO DE RESULTADOS INTEGRAL',
              period: `DEL ${startDate} AL ${effectiveEndDate}`,
              sheetName: 'Estado de Resultados',
              columns: [
                  { key: 'Concepto', label: 'CONCEPTO / CUENTA', width: 58, type: 'text' },
                  { key: 'Valor', label: 'VALOR (COP)', width: 22, type: 'currency' }
              ],
              rows,
              notes: [
                  'Cifras expresadas en pesos colombianos (COP).',
                  'Los fondos de terceros y traslados internos no forman parte del resultado operacional.',
                  'Documento para revisión del contador.',
                  ...(reportData.controls?.scopeNote ? [reportData.controls.scopeNote] : []),
                  ...(reportData.controls?.coverage.issues || []),
                  ...(reportData.controls?.classification.issues.length ? ['BORRADOR: existen movimientos pendientes de clasificación.'] : [])
              ]
          }); 
          toast({ title: 'Excel profesional generado', description: 'Estado de Resultados exportado con formato de revisión contable.' }); 
      } catch (error) {
          toast({ variant: 'destructive', title: 'Error de Exportación', description: error.message });
      }
  };

  const handlePrintClick = (type) => {
      try {
          if (reportData.controls && (!reportData.controls.coverage.valid || reportData.controls.classification.issues.length)) {
              toast({ variant: 'destructive', title: 'Reporte pendiente de revisión', description: 'El periodo o la clasificación presenta alertas. Revise el control de integridad antes de certificar.' });
          }
          setPrintType(type);
          setPrintConfigOpen(true);
      } catch (error) {
          toast({ variant: 'destructive', title: 'Error', description: error.message });
      }
  };

  const executePrint = () => {
      try {
          setPrintConfigOpen(false);
          const printWindow = createPrintTarget('width=1000,height=800');
          if (!printWindow) { toast({ variant: 'destructive', title: "Bloqueador", description: "Permite los pop-ups para imprimir." }); return; }

          const companyName = activeCompany?.name || ' ';
          const companyNit = activeCompany?.doc ? `NIT: ${activeCompany.doc}` : 'NIT: PENDIENTE';
          const fechaCorte = printType === 'balance' ? `AL ${effectiveEndDate}` : `DEL ${printType==='cashflow'?(reportData.controls?.cashFlowStart||startDate):startDate} AL ${effectiveEndDate}`;

          const styles = `
              <style>
                  @media print {
                      @page { margin: 20mm; size: letter portrait; }
                      body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: black; }
                  }
                  body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: black; padding: 20px; }
                  h1, h2, h3 { text-align: center; margin: 2px 0; font-size: 14px; font-weight: bold; }
                  .header { text-align: center; margin-bottom: 30px; font-weight: bold; font-size: 13px; line-height: 1.3; }
                  .reference { border: 1px solid #cbd5e1; padding: 8px; margin-top: 14px; page-break-inside: avoid; font-size: 10px; } .table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
                  .td { padding: 4px 0; vertical-align: bottom; }
                  .td-right { text-align: right; }
                  .border-bottom { border-bottom: 1px solid black; }
                  .border-bottom-double { border-bottom: 3px double black; }
                  .bold { font-weight: bold; }
                  .signatures { display: flex; justify-content: space-between; margin-top: 35px; page-break-inside: avoid; }
                  .sig-box { text-align: center; width: 40%; font-size: 12px; }
                  .sig-line { border-top: 1px solid black; margin-bottom: 5px; }
              </style>
          `;

          let content = '';     
          
          const formatNum = (val) => {
              const num = parseFloat(val) || 0;
              const absVal = Math.abs(num);
              if (absVal < 0.01) return (0).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              const str = absVal.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              return num < -0.01 ? `(${str})` : str;
          };

          if (printType === 'balance') {
              const { assets, liabilities, equity, totals } = reportData.balanceSheet;
              
              const renderItems = (items) => (items || []).map(item => {
                  const rawName = String(item.item || '');
                  const leadingSpaces = Math.max(rawName.search(/\\S/), 0);
                  const paddingLeft = leadingSpaces > 0 ? (leadingSpaces * 6) + 'px' : '0px';
                  const cleanName = rawName.toUpperCase();

                  if (item.isBold && item.amount == null) return `<tr><td class="td bold" colspan="2" style="padding-left: ${paddingLeft};"><br/>${cleanName}</td></tr>`;
                  
                  let amountStr = item.amount != null ? `$ ${formatNum(item.amount)}` : '';
                  let rowClass = item.isTotal ? 'bold border-bottom-double' : (item.isSubtotal ? 'bold border-bottom' : '');
                  return `<tr><td class="td ${item.isBold || item.isSubtotal ? 'bold' : ''}" style="padding-left: ${paddingLeft};">${cleanName}</td><td class="td td-right ${rowClass}">${amountStr}</td></tr>`;
              }).join('');

              content = `
                  <div class="header">
                      ${companyName}<br/>
                      ${companyNit}<br/>
                      ${reportData.balanceTitle||'BALANCE GENERAL'} ${fechaCorte}
                  </div>
                  <table class="table">
                      <tr><td class="td bold" colspan="2">ACTIVO</td></tr>
                      ${renderItems(assets)}
                      <tr><td class="td bold"><br/>TOTAL ACTIVO</td><td class="td td-right bold border-bottom-double"><br/>$ ${formatNum(totals?.assets)}</td></tr>
                      
                      <tr><td class="td bold" colspan="2"><br/>PASIVO</td></tr>
                      ${renderItems(liabilities)}
                      <tr><td class="td bold"><br/>TOTAL PASIVOS</td><td class="td td-right bold border-bottom-double"><br/>$ ${formatNum(totals?.liabilities)}</td></tr>
                      
                      <tr><td class="td bold" colspan="2"><br/>PATRIMONIO</td></tr>
                      ${renderItems(equity)}
                      <tr><td class="td bold"><br/>TOTAL PATRIMONIO</td><td class="td td-right bold border-bottom-double"><br/>$ ${formatNum(totals?.equity)}</td></tr>
                      
                      <tr><td class="td bold"><br/>TOTAL PASIVO + PATRIMONIO</td><td class="td td-right bold border-bottom-double"><br/>$ ${formatNum(totals?.liabilitiesAndEquity)}</td></tr>
                  </table>
                  ${reportData.balanceReference?.length?'<div class="reference"><table class="table">'+renderItems(reportData.balanceReference)+'</table><p>Referencia documental: no se suma al balance registrado ni constituye certificación patrimonial.</p></div>':''}
              `;
          } else if (printType === 'pnl') {
              content = `
                  <div class="header">
                      ${companyName}<br/>
                      ${companyNit}<br/>
                      ESTADO DE RESULTADO ${fechaCorte}
                  </div>
                  <table class="table">
                      ${(reportData.incomeStatement || []).map(item => {
                          const rawName = String(item.item || '');
                          const leadingSpaces = Math.max(rawName.search(/\\S/), 0);
                          const paddingLeft = leadingSpaces > 0 ? (leadingSpaces * 6) + 'px' : '0px';
                          const cleanName = rawName.trim().toUpperCase();

                          if (item.isBold && !item.amount && !item.isTotal) return `<tr><td class="td bold" colspan="2" style="padding-left: ${paddingLeft};"><br/>${cleanName}</td></tr>`;
                          let amountStr = item.amount != null ? `$ ${formatNum(item.amount)}` : '';
                          let rowClass = item.isTotal || item.isSubtotal ? 'bold border-bottom-double' : '';
                          return `<tr><td class="td ${item.isBold ? 'bold' : ''}" style="padding-left: ${paddingLeft};">${cleanName}</td><td class="td td-right ${rowClass}">${amountStr}</td></tr>`;
                      }).join('')}
                  </table>
              `;
          } else if (printType === 'cashflow') {
              const { initial, sources, uses, totalSources, totalUses, final, reconciliationDifference } = reportData.cashFlow;
              content = `
                  <div class="header">
                      ${companyName}<br/>
                      ${companyNit}<br/>
                      ${reportData.controls?.hasRegisteredFlow===false?'FLUJO HISTÓRICO DOCUMENTADO AL '+effectiveEndDate:'FLUJO DE EFECTIVO REGISTRADO '+fechaCorte}
                  </div>
                  <table class="table">
                      ${reportData.controls?.hasRegisteredFlow===false?'<tr><td colspan="2">No existe un período de movimientos posteriores al corte. Los saldos mostrados corresponden a la apertura registrada, no al flujo histórico.</td></tr>':''}
                      <tr><td class="td bold" colspan="2">Fuentes:</td></tr>
                      <tr><td class="td" style="padding-left:12px;">Disponible Inicial (Caja-Bancos)</td><td class="td td-right border-bottom">${formatNum(initial)}</td></tr>
                      <tr><td class="td bold" style="padding-left:12px;">Más: Entradas reales de efectivo del período</td><td class="td td-right bold border-bottom">${formatNum(totalSources)}</td></tr>
                      ${(sources || []).map(s => `<tr><td class="td" style="padding-left:36px;">${s.item}</td><td class="td td-right border-bottom">${formatNum(s.amount)}</td></tr>`).join('')}
                      <tr><td class="td bold" style="padding-left:12px;"><br/>Total Disponible</td><td class="td td-right bold border-bottom-double"><br/>${formatNum((initial || 0) + (totalSources || 0))}</td></tr>
                      
                      <tr><td class="td bold" colspan="2"><br/>Usos de Fondo:</td></tr>
                      <tr><td class="td bold" style="padding-left:12px;">Menos: Salidas reales de efectivo del período</td><td class="td td-right bold border-bottom">${formatNum(totalUses)}</td></tr>
                      ${(uses || []).map(u => `<tr><td class="td" style="padding-left:36px;">${u.item}</td><td class="td td-right border-bottom">${formatNum(u.amount)}</td></tr>`).join('')}
                      <tr><td class="td bold" style="padding-left:12px;"><br/>Total Usos de Fondo</td><td class="td td-right bold border-bottom-double"><br/>${formatNum(totalUses)}</td></tr>
                      
                      <tr><td class="td bold" style="padding-left:12px;"><br/>Saldo Disponible</td><td class="td td-right bold border-bottom-double"><br/>${formatNum(final)}</td></tr>
                      <tr><td class="td bold" style="padding-left:12px;">Conciliación con Caja/Bancos</td><td class="td td-right bold">${Math.abs(reconciliationDifference || 0) < 0.01 ? 'OK' : `Diferencia ${formatNum(reconciliationDifference)}`}</td></tr>
                  </table>
                  ${reportData.flowReference?.length?'<div class="reference"><h3>Antecedentes del flujo de efectivo</h3><table class="table">'+reportData.flowReference.filter(x=>x.amount!=null).map(x=>'<tr><td class="td">'+x.item+'</td><td class="td td-right">$ '+formatNum(x.amount)+'</td></tr>').join('')+'</table><p>Referencia histórica separada; no se suma al flujo actual.</p></div>':''}
              `;
          }

          printWindow.document.write(`
              <!DOCTYPE html>
              <html>
              <head><title>Reporte_${printType}</title>${styles}</head>
              <body>
                  ${content}
                  <p style="font-size:11px;">Documento sujeto a revisión del contador. ${reportData.controls?.scopeNote||''} ${reportData.controls && (!reportData.controls.coverage.valid || reportData.controls.classification.issues.length) ? 'BORRADOR: cobertura o clasificación pendiente de verificar.' : ''} El patrimonio requiere conciliación independiente con los libros y el registro patrimonial.</p>
                  <div class="signatures">
                      <div class="sig-box">
                          <div class="sig-line"></div>
                          <span class="bold">${signatures.repLegalName}</span><br/>
                          REPRESENTANTE LEGAL<br/>
                          ${signatures.repLegalId}
                      </div>
                      <div class="sig-box">
                          <div class="sig-line"></div>
                          <span class="bold">${signatures.contadorName}</span><br/>
                          CONTADOR PÚBLICO<br/>
                          ${signatures.contadorId}
                      </div>
                  </div>
              </body>
              </html>
          `);
          printWindow.document.close();
          printWindow.focus();
          setTimeout(() => { printWindow.print(); printWindow.close(); }, 500);
      } catch (error) {
          toast({ variant: 'destructive', title: 'Error', description: 'Hubo un error generando el PDF: ' + error.message });
      }
  };

  const handleExportBalanceSheet = () => { 
      try {
          const { assets, liabilities, equity, totals } = reportData.balanceSheet;
          const toRows = (items = []) => items.map(item => ({
              Concepto: item.item ? String(item.item).trim() : '',
              Valor: item.amount != null ? Number(item.amount) : null,
              __style: item.isTotal ? 'total' : (item.isSubtotal ? 'subtotal' : (item.isBold ? 'section' : ''))
          }));

          const rows = [
              { Concepto: 'ACTIVO', Valor: null, __style: 'section' },
              ...toRows(assets),
              { Concepto: 'TOTAL ACTIVO', Valor: Number(totals?.assets || 0), __style: 'total' },
              { Concepto: 'PASIVO', Valor: null, __style: 'section' },
              ...toRows(liabilities),
              { Concepto: 'TOTAL PASIVOS', Valor: Number(totals?.liabilities || 0), __style: 'subtotal' },
              { Concepto: 'PATRIMONIO', Valor: null, __style: 'section' },
              ...toRows(equity),
              { Concepto: 'TOTAL PATRIMONIO', Valor: Number(totals?.equity || 0), __style: 'subtotal' },
              { Concepto: 'TOTAL PASIVO + PATRIMONIO', Valor: Number(totals?.liabilitiesAndEquity || 0), __style: 'total' },
              ...toRows(reportData.balanceReference||[])
          ];

          exportProfessionalTable({
              fileName: `Balance_General_al_${effectiveEndDate}`,
              companyName: activeCompany?.name || 'ENTIDAD CONTABLE',
              nit: activeCompany?.doc || '',
              title: reportData.balanceTitle||'BALANCE GENERAL',
              period: `AL ${effectiveEndDate}`,
              sheetName: 'Balance General',
              columns: [
                  { key: 'Concepto', label: 'CONCEPTO / CUENTA', width: 58, type: 'text' },
                  { key: 'Valor', label: 'VALOR (COP)', width: 22, type: 'currency' }
              ],
              rows,
              notes: [
                  'Cifras expresadas en pesos colombianos (COP).',
                  'BORRADOR: patrimonio calculado por diferencia; requiere conciliación independiente con libros y soportes.',
                  ...(reportData.controls?.scopeNote ? [reportData.controls.scopeNote] : []),
                  ...(reportData.controls?.coverage.issues || []),
                  'Los aportes son inversiones, no efectivo disponible.'
              ]
          });
          toast({ title: 'Excel profesional generado', description: 'Balance General exportado con estructura formal de revisión.' });
      } catch (error) {
          toast({ variant: 'destructive', title: 'Error de Exportación', description: error.message });
      }
  };

  const handleExportCashFlow = () => {
      try {
          const { initial, sources = [], uses = [], totalSources, totalUses, final, reconciliationDifference } = reportData.cashFlow || {};
          const rows = [
              { Concepto: 'FUENTES', Valor: null, __style: 'section' },
              { Concepto: 'Disponible Inicial (Caja-Bancos)', Valor: Number(initial || 0) },
              { Concepto: 'Entradas reales de efectivo del período', Valor: Number(totalSources || 0), __style: 'subtotal' },
              ...sources.map(item => ({ Concepto: item.item, Valor: Number(item.amount || 0) })),
              { Concepto: 'TOTAL DISPONIBLE', Valor: Number(initial || 0) + Number(totalSources || 0), __style: 'total' },
              { Concepto: 'USOS DE FONDO', Valor: null, __style: 'section' },
              { Concepto: 'Salidas reales de efectivo del período', Valor: Number(totalUses || 0), __style: 'subtotal' },
              ...uses.map(item => ({ Concepto: item.item, Valor: Number(item.amount || 0) })),
              { Concepto: 'TOTAL USOS DE FONDO', Valor: Number(totalUses || 0), __style: 'subtotal' },
              { Concepto: 'SALDO DISPONIBLE', Valor: Number(final || 0), __style: 'total' },
              {
                  Concepto: Math.abs(Number(reconciliationDifference || 0)) < 0.01
                      ? 'CONCILIACIÓN CON CAJA/BANCOS: OK'
                      : 'DIFERENCIA DE CONCILIACIÓN',
                  Valor: Number(reconciliationDifference || 0),
                  __style: Math.abs(Number(reconciliationDifference || 0)) < 0.01 ? 'success' : 'total'
              },
              ...(reportData.flowReference||[]).map(x=>({Concepto:x.item,Valor:x.amount??null,__style:x.isBold?'section':x.isSubtotal?'subtotal':''}))
          ];

          exportProfessionalTable({
              fileName: `Flujo_de_Efectivo_${reportData.controls?.cashFlowStart||startDate}_al_${effectiveEndDate}`,
              companyName: activeCompany?.name || 'ENTIDAD CONTABLE',
              nit: activeCompany?.doc || '',
              title: 'FLUJO DE EFECTIVO REGISTRADO',
              period: reportData.controls?.hasRegisteredFlow===false?`CORTE HISTÓRICO AL ${effectiveEndDate}; SIN MOVIMIENTOS POSTERIORES`:`DEL ${reportData.controls?.cashFlowStart||startDate} AL ${effectiveEndDate}`,
              sheetName: 'Flujo de Efectivo',
              columns: [
                  { key: 'Concepto', label: 'CONCEPTO / CUENTA', width: 60, type: 'text' },
                  { key: 'Valor', label: 'VALOR (COP)', width: 22, type: 'currency' }
              ],
              rows,
              notes: [
                  'El flujo refleja movimientos reales de Caja y Bancos; traslados internos se presentan sin duplicar el efectivo.',
                  'Los recursos de terceros pueden entrar y salir por Caja sin afectar la utilidad operacional.',
                  'Documento para revisión; la conciliación interna no sustituye la conciliación contra extractos bancarios.',
                  ...(reportData.controls?.scopeNote ? [reportData.controls.scopeNote] : []),
                  ...(reportData.controls?.coverage.issues || [])
              ]
          });
          toast({ title: 'Excel profesional generado', description: 'Flujo de Efectivo exportado con conciliación visible.' });
      } catch (error) {
          toast({ variant: 'destructive', title: 'Error de Exportación', description: error.message });
      }
  };

  return (
    <>
      <Helmet><title>Reportes - JaiderHerTur26</title></Helmet>
      <FinancialReportsView
        activeCompany={activeCompany}
        isConsolidated={isConsolidated}
        startDate={startDate}
        setStartDate={setStartDate}
        endDate={endDate}
        setEndDate={setEndDate}
        effectiveEndDate={effectiveEndDate}
        todayDateKey={todayDateKey}
        reportData={reportData}
        onPrint={handlePrintClick}
        onExportBalance={handleExportBalanceSheet}
        onExportPnl={() => handleExportReport(reportData.incomeStatement, 'Estado_de_Resultados')}
        onExportCashFlow={handleExportCashFlow}
      />

      {reportData.controls && (
        <section className="mx-auto my-4 max-w-7xl rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
          <h2 className="text-lg font-bold text-slate-900">Control de integridad y datos financieros para trámites</h2>
          <p className="mt-1 text-sm text-slate-600">Periodo solicitado: {startDate} a {effectiveEndDate}. Los promedios solo se muestran para meses completos sin alertas de cobertura o clasificación. No constituyen certificación contable.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries({operatingIncome:'Ingresos operacionales',operatingExpense:'Egresos operacionales',nonOperatingIncome:'Ingresos no operacionales',nonOperatingExpense:'Egresos no operacionales'}).map(([key,label])=>{
            const value=reportData.controls.classification.totals[key];
            const canAverage=reportData.controls.coverage.valid && !reportData.controls.classification.issues.length;
            return <div key={key} className="rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold text-slate-600">{label}</p><p className="mt-2 font-mono text-lg font-bold text-slate-900">{value.toLocaleString('es-CO',{style:'currency',currency:'COP'})}</p><p className="mt-1 text-xs text-slate-600">{canAverage ? 'Promedio mensual: '+(value/reportData.controls.coverage.months).toLocaleString('es-CO',{style:'currency',currency:'COP'}) : 'Promedio pendiente de verificación'}</p></div>;
          })}
          </div>
          {reportData.controls.scopeNote&&<p className="mt-3 text-sm text-slate-600">{reportData.controls.scopeNote}</p>}
          {reportData.controls.classification.detailNotes?.length>0&&<details className="mt-3 text-sm text-slate-600"><summary>Detalle de auxiliares contables ({reportData.controls.classification.detailNotes.length})</summary>{reportData.controls.classification.detailNotes.map((n,i)=><p key={i}>{n.category} · {n.amount.toLocaleString('es-CO',{style:'currency',currency:'COP'})} · {n.reason}. Cuentas posibles: {n.candidateCodes.join(', ')}</p>)}</details>}
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-semibold">Revisión requerida antes de certificar</p>
            <p>Contrastar patrimonio con los libros y el inventario recibido; el balance calculado por diferencia no es una conciliación independiente.</p>
            {reportData.controls.coverage.issues.map((issue,i)=><p key={i} className="mt-2">{issue}</p>)}
            {reportData.controls.classification.issues.length>0 && <details className="mt-2"><summary className="cursor-pointer font-semibold">{reportData.controls.classification.issues.length} comprobantes requieren revisión de cuenta o clasificación</summary><ul className="mt-2 space-y-2">{reportData.controls.classification.issues.map((issue,i)=><li key={i} className="rounded bg-white/70 p-2"><strong>{issue.category||'Movimiento'} · {issue.id||'Sin identificador'}</strong><p>{issue.reason}{issue.amount!=null?' · '+issue.amount.toLocaleString('es-CO',{style:'currency',currency:'COP'}):''}</p>{issue.candidateCodes?.length>0&&<p>Cuentas posibles: {issue.candidateCodes.join(', ')}. El grupo financiero se conserva; no se asigna un auxiliar sin respaldo.</p>}</li>)}</ul></details>}
          </div>
        </section>
      )}

      <HistoricalReportPreview reportingAssociations={reportingAssociations} key={activeCompany?.id||'none'} companyId={activeCompany?.id} nit={activeCompany?.doc} companyName={activeCompany?.name} consolidated={isConsolidated} start={startDate} end={effectiveEndDate} balance={reportData.historicalComparison} setStartDate={setStartDate} initialBalances={filterByCompany(initialBalance)} bankAccounts={filterByCompany(bankAccounts)} cashAccounts={filterByCompany(cashAccounts)} accounts={filterByCompany(accounts)} transactions={expandTransactionsByAllocation(filterByCompany(transactions).filter(t=>!['eliminado','anulado','cancelado','borrador'].includes(String(t.status||'').toLowerCase())))} />

      <Dialog open={printConfigOpen} onOpenChange={setPrintConfigOpen}>
        <DialogContent className="sm:max-w-md">
            <DialogHeader>
                <DialogTitle>Configuración de Firmas</DialogTitle>
                <DialogDescription>Confirma los nombres que aparecerán en la firma del documento antes de imprimir.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                    <Label>Nombre Representante Legal</Label>
                    <input type="text" className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={signatures.repLegalName} onChange={e => setSignatures({...signatures, repLegalName: e.target.value})} />
                </div>
                <div className="grid gap-2">
                    <Label>Documento Representante</Label>
                    <input type="text" className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={signatures.repLegalId} onChange={e => setSignatures({...signatures, repLegalId: e.target.value})} />
                </div>
                <div className="grid gap-2">
                    <Label>Nombre Contador Público</Label>
                    <input type="text" className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={signatures.contadorName} onChange={e => setSignatures({...signatures, contadorName: e.target.value})} />
                </div>
                <div className="grid gap-2">
                    <Label>Tarjeta Profesional Contador</Label>
                    <input type="text" className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={signatures.contadorId} onChange={e => setSignatures({...signatures, contadorId: e.target.value})} />
                </div>
            </div>
            <DialogFooter>
                <Button variant="outline" onClick={() => setPrintConfigOpen(false)}>Cancelar</Button>
                <Button onClick={executePrint} className="bg-blue-600 hover:bg-blue-700 text-white">Generar PDF para revisión</Button>
            </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default Reports;