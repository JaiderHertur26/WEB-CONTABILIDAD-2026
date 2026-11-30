import { validAccountCode, parentsOf, missingParents, displayAccountName, financialKind, normalNature, accountUsage } from '@/lib/accountCatalogIntegrity';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Helmet } from 'react-helmet';
import { motion } from 'framer-motion';
import { Plus, Search, Edit2, Trash2, BookOpen, Download, Upload, Lock, ChevronRight, ChevronDown, Folder, FileText, FolderOpen, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/use-toast';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useCompanyData } from '@/hooks/useCompanyData';
import { exportProfessionalTable } from '@/lib/excel';
import { usePermission } from '@/hooks/usePermission';
import { useCompany } from '@/contexts/CompanyContext';
import { cn } from '@/lib/utils';
import * as XLSX from 'xlsx';
import ProfessionalModuleHero from '@/components/layout/ProfessionalModuleHero';

// Standard accounting classes definition
const ACCOUNT_CLASSES = {
  1: { name: 'Activo', color: 'text-blue-600', bg: 'bg-blue-50' },
  2: { name: 'Pasivo', color: 'text-red-600', bg: 'bg-red-50' },
  3: { name: 'Patrimonio', color: 'text-purple-600', bg: 'bg-purple-50' },
  4: { name: 'Ingresos', color: 'text-green-600', bg: 'bg-green-50' },
  5: { name: 'Gastos', color: 'text-orange-600', bg: 'bg-orange-50' },
  6: { name: 'Costos de Venta', color: 'text-amber-600', bg: 'bg-amber-50' },
  7: { name: 'Costos de Producción', color: 'text-indigo-600', bg: 'bg-indigo-50' },
  8: { name: 'Cuentas de Orden Deudoras', color: 'text-slate-600', bg: 'bg-slate-50' },
  9: { name: 'Cuentas de Orden Acreedoras', color: 'text-slate-600', bg: 'bg-slate-50' },
};

// Standard hierarchy levels
const HIERARCHY_LEVELS = [1, 2, 4, 6, 8, 10, 12, 14];

const getLevelInfo = (code) => {
  const len = code.toString().length;
  if (len === 1) return { level: 0, label: 'Clase', indent: 0 };
  if (len === 2) return { level: 1, label: 'Grupo', indent: 1 };
  if (len === 4) return { level: 2, label: 'Cuenta', indent: 2 };
  if (len >= 6) {
    const extraSteps = Math.floor((len - 6) / 2);
    return { level: 3 + extraSteps, label: len === 6 ? 'Subcuenta' : 'Auxiliar', indent: 3 + extraSteps };
  }
  return { level: 0, label: 'Desconocido', indent: 0 };
};

const Accounts = () => {
  const { canEdit, canDelete, canAdd, canImport, isReadOnly } = usePermission();
  const { activeCompany } = useCompany();
  const [accounts, saveAccounts] = useCompanyData('accounts');
  const [transactions] = useCompanyData('transactions');
  const [bankAccounts] = useCompanyData('bankAccounts');
  const [cashAccounts] = useCompanyData('cash_accounts');
  const [initialBalance] = useCompanyData('initialBalance');
  const [searchTerm, setSearchTerm] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({});
  
  const { toast } = useToast();
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (Object.keys(expandedGroups).length === 0 && accounts && accounts.length > 0) {
      const initialExpanded = {};
      accounts.forEach(acc => {
        if (acc.number.length <= 2) {
          initialExpanded[acc.number] = true;
        }
      });
      setExpandedGroups(initialExpanded);
    }
  }, [accounts]);

  const toggleExpand = (code) => {
    setExpandedGroups(prev => ({ ...prev, [code]: !prev[code] }));
  };

  const processedAccounts = useMemo(() => {
    let result = [...(accounts || [])];
    result.sort((a, b) => a.number.localeCompare(b.number));
    if (searchTerm) {
      const lowerTerm = searchTerm.toLowerCase();
      result = result.filter(a => (a.name.toLowerCase().includes(lowerTerm) || displayAccountName(a).toLowerCase().includes(lowerTerm)) || a.number.includes(lowerTerm));
    }
    return result;
  }, [accounts, searchTerm]);

  const getVisibleRows = () => {
    if (searchTerm) return processedAccounts;
    const visible = [];
    const codesWithChildren = new Set();

    processedAccounts.forEach(acc => {
        const hasChild = processedAccounts.some(child => child.number.startsWith(acc.number) && child.number !== acc.number);
        if (hasChild) codesWithChildren.add(acc.number);
    });

    processedAccounts.forEach(acc => {
        let isVisible = true;
        for (let len of HIERARCHY_LEVELS) {
            if (acc.number.length > len) {
                const parentCode = acc.number.substring(0, len);
                if (codesWithChildren.has(parentCode) && !expandedGroups[parentCode]) {
                    isVisible = false;
                    break; 
                }
            } else break;
        }
        if (isVisible) {
            visible.push({ ...acc, hasChildren: codesWithChildren.has(acc.number), isExpanded: !!expandedGroups[acc.number] });
        }
    });
    return visible;
  };

  const displayRows = getVisibleRows();

  const accountHasHistory = (account) => {
    const code = String(account?.number || '').trim();
    if (!code) return false;

    const transactionUsage = (transactions || []).some(t =>
      String(t?.category||'').trim()===String(account.name||'').trim() ||
      String(t?._accountNumber||'').trim()===code ||
      (t?.allocations||[]).some(line=>String(line?.category||'').trim()===String(account.name||'').trim()) ||
      String(t?.debitAccount?.code || '').trim() === code ||
      String(t?.creditAccount?.code || '').trim() === code ||
      (Array.isArray(t?.allocations) && t.allocations.some(line =>
        String(line?.accountNumber || line?.accountCode || line?.account?.code || '').trim() === code
      ))
    );
    const bankUsage = (bankAccounts || []).some(bank => String(bank?.accountingCode || '').trim() === code);
    const cashUsage = (cashAccounts || []).some(cash => String(cash?.accounting_account || cash?.accountingCode || '').trim() === code);
    const openingUsage = (initialBalance || []).some(item => String(item?.accountingCode || '').trim() === code);

    return transactionUsage || bankUsage || cashUsage || openingUsage;
  };

  const handleSaveAccount = (accountData) => {
    if (editingAccount ? !canEdit : !canAdd) return;
    if (!canEdit && editingAccount) return;

    const len = accountData.number.length;
    if (!validAccountCode(accountData.number) || !String(accountData.name||'').trim()) {
       toast({ variant: "destructive", title: "Código inválido", description: `Longitud (${len}) no válida.` });
       return;
    }
    
    const isDuplicate = accounts.some(a => a.number === accountData.number && a.id !== accountData.id);
    if (isDuplicate) {
        toast({ variant: "destructive", title: "Código duplicado", description: "Ya existe una cuenta con este código." });
        return;
    }

    if (
      editingAccount &&
      String(editingAccount.number || '').trim() !== String(accountData.number || '').trim() &&
      accountHasHistory(editingAccount)
    ) {
      toast({
        variant: "destructive",
        title: "Código PUC protegido",
        description: "Esta cuenta ya tiene historia contable o está vinculada a una cuenta financiera. Puedes cambiar el nombre, pero no el código."
      });
      return;
    }

    const changedCode=!editingAccount||editingAccount.number!==accountData.number;
    if(changedCode && parentsOf(accountData.number).some(code=>!accounts.some(a=>a.number===code&&a.id!==accountData.id))){toast({variant:'destructive',title:'Jerarquía incompleta',description:'Crea primero los niveles superiores de la cuenta.'});return;}
    if(editingAccount&&accountHasHistory(editingAccount)&&editingAccount.name!==accountData.name){toast({variant:'destructive',title:'Nombre vinculado a comprobantes',description:'Conserva el nombre original para no romper los vínculos contables.'});return;}
    if(editingAccount&&changedCode&&accounts.some(a=>a.number!==editingAccount.number&&a.number.startsWith(editingAccount.number))){toast({variant:'destructive',title:'Cuenta superior protegida',description:'No se puede cambiar el código de una cuenta con subcuentas.'});return;}
    let updatedAccounts;
    if (editingAccount) {
      updatedAccounts = accounts.map(a => a.id === editingAccount.id ? accountData : a);
    } else {
      updatedAccounts = [...accounts, { ...accountData, id: crypto.randomUUID() }];
    }
    
    // Auto-expand parents
    const newExpansions = {};
    for (let levelLen of HIERARCHY_LEVELS) {
        if (len > levelLen) {
            const parentCode = accountData.number.substring(0, levelLen);
            newExpansions[parentCode] = true;
        }
    }
    if (Object.keys(newExpansions).length > 0) {
        setExpandedGroups(prev => ({ ...prev, ...newExpansions }));
    }

    saveAccounts(updatedAccounts);
    setDialogOpen(false);
    setEditingAccount(null);
    toast({ title: editingAccount ? "Cuenta actualizada" : "Cuenta creada" });
  };

  const handleDeleteAccount = async (id) => {
    if (!canDelete) return;
    const accToDelete = accounts.find(a => a.id === id);
    if (!accToDelete) return;
    const hasChildren = accounts.some(a => a.number.startsWith(accToDelete.number) && a.id !== id);
    if (hasChildren) {
        toast({ variant: "destructive", title: "Error", description: "Elimine las subcuentas primero." });
        return;
    }
    if (accountHasHistory(accToDelete)) {
        toast({
          variant: "destructive",
          title: "Cuenta PUC con historia",
          description: "No puede eliminarse porque ya fue utilizada en movimientos, saldos iniciales, bancos o cajas. Consérvala para mantener la trazabilidad."
        });
        return;
    }
    try {
      const saved = await saveAccounts(accounts.filter(a => a.id !== id));
      if (saved === false) return;
      toast({ title: "Cuenta eliminada", description: "La eliminación fue autorizada con Acceso Total." });
    } catch (error) {
      toast({ variant: 'destructive', title: 'Eliminación bloqueada', description: error?.message || 'No se pudo eliminar la cuenta.' });
    }
  };
  
  const handleExport = () => {
    if (accounts.length === 0) return;

    const sortedAccounts = [...accounts].sort((a, b) =>
      String(a.number).localeCompare(String(b.number), 'es', { numeric: false, sensitivity: 'base' })
    );

    const rows = sortedAccounts.map(c => {
      const levelInfo = getLevelInfo(c.number);
      return {
        Código: String(c.number),
        Nombre: c.name,
        Presentacion:displayAccountName(c),
        Naturaleza:normalNature(c.number),
        Clasificacion:financialKind(c.number),
        Uso:accountUsage(c,accounts),
        Nivel: levelInfo.label,
        __style: levelInfo.label === 'Clase' ? 'section' : (levelInfo.label === 'Grupo' ? 'subtotal' : '')
      };
    });

    exportProfessionalTable({
      fileName: 'Plan_de_Cuentas',
      companyName: activeCompany?.name || 'ENTIDAD CONTABLE',
      nit: activeCompany?.doc || '',
      title: 'PLAN DE CUENTAS',
      period: 'ESTRUCTURA CONTABLE VIGENTE',
      sheetName: 'Plan de Cuentas',
      columns: [
        { key: 'Código', label: 'CÓDIGO PUC', width: 18, type: 'text' },
        { key: 'Nombre', label: 'NOMBRE DE LA CUENTA', width: 54, type: 'text' },
        { key: 'Nivel', label: 'NIVEL', width: 16, type: 'text' },
        {key:'Presentacion',label:'DENOMINACIÓN ACLARADA',width:54,type:'text'},{key:'Naturaleza',label:'NATURALEZA HABITUAL',width:24,type:'text'},{key:'Clasificacion',label:'CLASIFICACIÓN',width:28,type:'text'},{key:'Uso',label:'USO',width:28,type:'text'}
      ],
      rows,
      notes: [
        'Plan de cuentas ordenado jerárquicamente por código PUC.',
        'Las clases y grupos se resaltan para facilitar la lectura y revisión.'
      ]
    });

    toast({ title: 'Excel profesional generado', description: 'Plan de Cuentas exportado con entidad, NIT y orden jerárquico.' });
  };
  
  const handleImport = (event) => {
    if (!canImport) return;
    const selectedFile = event.target.files?.[0];
    if (!selectedFile) return;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array', cellDates: false });

        const normalize = (value) => String(value ?? '')
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ');

        const isCodeHeader = (value) => {
          const h = normalize(value);
          return h === 'codigo' || h === 'codigo puc' || h === 'code' || h === 'numero' || h === 'n° cuenta' || h === 'no cuenta';
        };

        const isNameHeader = (value) => {
          const h = normalize(value);
          return h === 'nombre' || h === 'nombre de la cuenta' || h === 'cuenta' || h === 'name' || h === 'descripcion';
        };

        let detected = null;

        for (const sheetName of workbook.SheetNames) {
          const worksheet = workbook.Sheets[sheetName];
          const matrix = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '', raw: false, blankrows: false });

          for (let rowIndex = 0; rowIndex < Math.min(matrix.length, 40); rowIndex += 1) {
            const row = Array.isArray(matrix[rowIndex]) ? matrix[rowIndex] : [];
            const codeIndex = row.findIndex(isCodeHeader);
            const nameIndex = row.findIndex(isNameHeader);

            if (codeIndex >= 0 && nameIndex >= 0 && codeIndex !== nameIndex) {
              detected = { sheetName, matrix, headerRow: rowIndex, codeIndex, nameIndex };
              break;
            }
          }

          if (detected) break;
        }

        if (!detected) {
          toast({
            variant: 'destructive',
            title: 'Estructura inválida',
            description: 'No se encontró una tabla con encabezados Código PUC y Nombre de la Cuenta. Puede importar el Excel profesional exportado por este mismo módulo.'
          });
          return;
        }

        const cleanCode = (value) => String(value ?? '')
          .trim()
          .replace(/^'+/, '')
          .replace(/\s+/g, '')
          .replace(/\.0+$/, '');

        const cleanName = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');
        const validCode = validAccountCode;

        const existingByCode = new Map((accounts || []).map(account => [String(account.number).trim(), account]));
        const importedByCode = new Map();
        const newAccounts = [];
        const conflicts = [];
        let exactDuplicates = 0;
        let invalidRows = 0;
        let nonStandardHierarchy = 0;

        for (let rowIndex = detected.headerRow + 1; rowIndex < detected.matrix.length; rowIndex += 1) {
          const row = detected.matrix[rowIndex] || [];
          const code = cleanCode(row[detected.codeIndex]);
          const name = cleanName(row[detected.nameIndex]);

          if (!code && !name) continue;
          if (!code || !name || !validCode(code)) {
            invalidRows += 1;
            continue;
          }

          if (!HIERARCHY_LEVELS.includes(code.length)) nonStandardHierarchy += 1;

          const previousInFile = importedByCode.get(code);
          if (previousInFile) {
            if (normalize(previousInFile) === normalize(name)) exactDuplicates += 1;
            else conflicts.push(`${code}: "${previousInFile}" / "${name}"`);
            continue;
          }
          importedByCode.set(code, name);

          const existing = existingByCode.get(code);
          if (existing) {
            if (normalize(existing.name) === normalize(name)) exactDuplicates += 1;
            else conflicts.push(`${code}: existe "${existing.name}", archivo "${name}"`);
            continue;
          }

          newAccounts.push({ id: crypto.randomUUID(), number: code, name });
          existingByCode.set(code, { number: code, name });
        }

        if (newAccounts.length > 0) {
          const merged = [...(accounts || []), ...newAccounts].sort((a, b) =>
            String(a.number).localeCompare(String(b.number), 'es', { numeric: false, sensitivity: 'base' })
          );
          if(missingParents(merged).length){toast({variant:'destructive',title:'Importación detenida',description:'Faltan niveles superiores: '+missingParents(merged).join(', ')});return;}
          saveAccounts(merged);
        }

        const details = [
          `${newAccounts.length} nuevas`,
          `${exactDuplicates} duplicadas exactas`,
          `${invalidRows} filas inválidas`,
          `${conflicts.length} conflictos no sobrescritos`
        ];

        if (nonStandardHierarchy > 0) details.push(`${nonStandardHierarchy} códigos con longitud no estándar`);

        toast({
          title: newAccounts.length > 0 ? 'Importación del PUC completada' : 'Importación revisada sin cuentas nuevas',
          description: `${details.join(' · ')}. Hoja: ${detected.sheetName}.`
        });

        if (conflicts.length > 0) {
          console.warn('Conflictos detectados al importar Plan de Cuentas:', conflicts);
        }
      } catch (error) {
        console.error(error);
        toast({
          variant: 'destructive',
          title: 'Error de importación',
          description: 'No se pudo procesar el Plan de Cuentas. Verifique que sea un archivo Excel válido y que contenga Código PUC y Nombre de la Cuenta.'
        });
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };

    reader.readAsArrayBuffer(selectedFile);
  };

  return (
    <>
      <Helmet>
        <title>Plan de Cuentas - JaiderHerTur26</title>
      </Helmet>

      <div className="space-y-6">
        <ProfessionalModuleHero
          eyebrow="Estructura contable"
          title="Plan de Cuentas"
          subtitle="Administra la jerarquía PUC, protege cuentas con historia y conserva la trazabilidad de movimientos, bancos y cajas."
          activeCompany={activeCompany}
          icon={BookOpen}
          accent="blue"
          badges={isReadOnly ? <span className="rounded-full border border-amber-300/20 bg-amber-300/10 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-amber-100">Solo lectura</span> : null}
          metrics={[
            { label: 'Cuentas', value: (accounts || []).length },
            { label: 'Niveles faltantes', value: missingParents(accounts||[]).length },
            { label: 'Clases PUC', value: (accounts || []).filter(account => String(account.number || '').length === 1).length },
          ]}
          actions={
            <>
              <Button onClick={handleExport} variant="outline" className="h-10 rounded-xl border-white/15 bg-white/10 text-white hover:bg-white/15 hover:text-white"><Download className="mr-2 h-4 w-4" />Exportar</Button>
              {canImport && <Button asChild variant="outline" className="h-10 whitespace-nowrap rounded-xl border-white/15 bg-white/10 px-3 text-sm text-white hover:bg-white/15 hover:text-white"><label className="cursor-pointer"><Upload className="mr-2 h-4 w-4" />Cargar Excel<input type="file" ref={fileInputRef} accept=".xlsx,.xls" onChange={handleImport} className="hidden" /></label></Button>}
              {canAdd && <Button onClick={() => { setEditingAccount(null); setDialogOpen(true); }} className="col-span-2 h-10 rounded-xl bg-blue-600 font-bold text-white hover:bg-blue-500 sm:col-span-1"><Plus className="mr-2 h-4 w-4" />Nueva cuenta</Button>}
            </>
          }
        />

        <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-[0_18px_50px_-32px_rgba(15,23,42,0.35)]">
          <div className="relative max-w-xl">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            <input type="text" placeholder="Buscar cuenta..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-4 text-sm outline-none transition focus:border-blue-300 focus:bg-white focus:ring-4 focus:ring-blue-100/60" />
          </div>
        </div>

        <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_18px_50px_-32px_rgba(15,23,42,0.35)]">
            <div className="md:hidden divide-y divide-slate-100 max-h-[70vh] overflow-y-auto custom-scrollbar">
                {displayRows.length === 0 ? (
                    <div className="p-12 text-center text-slate-400"><BookOpen className="w-12 h-12 mx-auto mb-3 opacity-20"/><p>No se encontraron cuentas</p></div>
                ) : displayRows.map((row) => {
                    const { level, label, indent } = getLevelInfo(row.number);
                    let textClass = 'text-slate-600';
                    let icon = <FileText className="w-4 h-4 text-slate-300" />;
                    if (level === 0) {
                        textClass = 'font-bold text-slate-800';
                        icon = <FolderOpen className="w-4 h-4 text-slate-400" />;
                        if (ACCOUNT_CLASSES[row.number[0]]) textClass = cn('font-bold', ACCOUNT_CLASSES[row.number[0]].color);
                    } else if (level === 1) {
                        textClass = 'font-semibold text-slate-700';
                        icon = <Folder className="w-4 h-4 text-blue-300" />;
                    }
                    return (
                        <article key={row.id} className="px-4 py-3 bg-white">
                            <div className="flex items-center gap-3" style={{ paddingLeft: `${Math.min(indent, 4) * 0.65}rem` }}>
                                {row.hasChildren ? (
                                    <button onClick={() => toggleExpand(row.number)} className="shrink-0 rounded-lg bg-slate-100 text-slate-500">
                                        {row.isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                                    </button>
                                ) : <span className="w-11 shrink-0" />}
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className={cn("font-mono text-sm", textClass)}>{row.number}</span>
                                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-500 font-medium uppercase border border-slate-200">{label}</span>
                                    </div>
                                    <div className={cn("mt-1 flex items-center gap-2 text-sm", textClass)}>{icon}<span className="break-words">{displayAccountName(row)}<small className="block text-slate-500">{financialKind(row.number)} · {normalNature(row.number)} · {accountUsage(row,accounts)}</small></span></div>
                                </div>
                                {(canEdit || canDelete) && (
                                    <div className="flex shrink-0">
                                        {canEdit && <Button variant="ghost" size="icon" onClick={() => { setEditingAccount(row); setDialogOpen(true); }}><Edit2 className="w-4 h-4 text-blue-500" /></Button>}
                                        {canDelete && <Button variant="ghost" size="icon" onClick={() => handleDeleteAccount(row.id)}><Trash2 className="w-4 h-4 text-red-500" /></Button>}
                                    </div>
                                )}
                            </div>
                        </article>
                    );
                })}
            </div>
            <div className="hidden md:block overflow-x-auto overscroll-x-contain touch-pan-x" style={{ WebkitOverflowScrolling: 'touch' }}>
            <div className="grid min-w-[720px] grid-cols-12 gap-4 border-b border-slate-900 bg-slate-950 px-6 py-3 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <div className="col-span-6 sm:col-span-4">Código / Cuenta</div>
                <div className="col-span-3 sm:col-span-6">Nombre</div>
                <div className="col-span-3 sm:col-span-2 text-right">Nivel</div>
            </div>
            <div className="divide-y divide-slate-100 overflow-y-auto max-h-[70vh] custom-scrollbar">
               {displayRows.length === 0 ? (
                   <div className="p-12 text-center text-slate-400"><BookOpen className="w-12 h-12 mx-auto mb-3 opacity-20"/><p>No se encontraron cuentas</p></div>
               ) : (
                   displayRows.map((row) => {
                       const { level, label, indent } = getLevelInfo(row.number);
                       let rowBg = 'bg-white';
                       let textClass = 'text-slate-600';
                       let icon = <FileText className="w-4 h-4 text-slate-300" />;

                       if (level === 0) {
                           rowBg = 'bg-slate-50/80';
                           textClass = 'font-bold text-slate-800';
                           icon = <FolderOpen className="w-4 h-4 text-slate-400" />;
                           if (ACCOUNT_CLASSES[row.number[0]]) textClass = cn('font-bold', ACCOUNT_CLASSES[row.number[0]].color);
                       } else if (level === 1) {
                           textClass = 'font-semibold text-slate-700';
                           icon = <Folder className="w-4 h-4 text-blue-300" />;
                       }

                       return (
                           <motion.div layout="position" key={row.id} className={cn("grid min-w-[720px] grid-cols-12 gap-4 px-6 py-2.5 items-center hover:bg-slate-50 transition-colors group text-sm", rowBg)}>
                               <div className="col-span-6 sm:col-span-4 flex items-center gap-2" style={{ paddingLeft: `${indent * 1.5}rem` }}>
                                   {row.hasChildren ? <button onClick={() => toggleExpand(row.number)} className="p-2 md:p-0.5 rounded hover:bg-slate-200 text-slate-400">{row.isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</button> : <span className="w-5" />}
                                   <span className={cn("font-mono", textClass)}>{row.number}</span>
                               </div>
                               <div className="col-span-3 sm:col-span-6 flex items-center gap-2 overflow-hidden">{icon}<div className="min-w-0"><span className={cn("block truncate", textClass)}>{displayAccountName(row)}</span><span className="text-xs text-slate-500">{financialKind(row.number)} · {normalNature(row.number)} · {accountUsage(row,accounts)}</span></div></div>
                               <div className="col-span-3 sm:col-span-2 flex items-center justify-end gap-3">
                                   <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-500 font-medium uppercase border border-slate-200">{label}</span>
                                   <div className="flex opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                        {canEdit && <Button variant="ghost" size="icon" className="h-10 w-10 md:h-6 md:w-6" onClick={() => { setEditingAccount(row); setDialogOpen(true); }}><Edit2 className="w-3 h-3 text-blue-500" /></Button>}
                                        {canDelete && <Button variant="ghost" size="icon" className="h-10 w-10 md:h-6 md:w-6" onClick={() => handleDeleteAccount(row.id)}><Trash2 className="w-3 h-3 text-red-500" /></Button>}
                                   </div>
                               </div>
                           </motion.div>
                       );
                   })
               )}
            </div>
            </div>
        </div>
      </div>
      <AccountDialog open={dialogOpen} onOpenChange={setDialogOpen} account={editingAccount} onSave={handleSaveAccount} />
    </>
  );
};

const AccountDialog = ({ open, onOpenChange, account, onSave }) => {
  const [formData, setFormData] = useState({ number: '', name: '' });
  const [levelPreview, setLevelPreview] = useState(null);

  useEffect(() => { setFormData(account ? { ...account } : { number: '', name: '', id: null }); }, [account, open]);
  useEffect(() => { setLevelPreview(formData.number ? getLevelInfo(formData.number) : null); }, [formData.number]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1rem)] max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>{account ? 'Editar Cuenta' : 'Nueva Cuenta'}</DialogTitle></DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); onSave(formData); }} className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="number">Código (PUC)</Label>
            <div className="relative">
                <input id="number" required value={formData.number} onChange={(e) => setFormData({...formData, number: e.target.value.replace(/[^0-9]/g, '')})} className={cn("h-12 w-full rounded-xl border bg-slate-50/70 pl-3 pr-24 font-mono text-lg tracking-wider outline-none transition-all focus:ring-4 focus:ring-blue-100/60", !levelPreview ? "border-slate-200" : "border-blue-300 bg-blue-50/40")} placeholder="Ej: 110505" />
                {levelPreview && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-blue-600 bg-blue-100 px-2 py-1 rounded-md uppercase">{levelPreview.label}</span>}
            </div>
            <p className="text-xs text-slate-500 flex items-center gap-1"><AlertCircle className="w-3 h-3"/> Estructura: 1, 2, 4, 6, 8, 10...</p>
          </div>
          <div className="space-y-2"><Label htmlFor="name">Nombre</Label><input id="name" required value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 text-sm outline-none transition focus:border-blue-300 focus:bg-white focus:ring-4 focus:ring-blue-100/60" placeholder="Ej: CAJA GENERAL" /></div>
          <DialogFooter className="pt-4"><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button><Button type="submit" className="bg-blue-600 hover:bg-blue-700">Guardar</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default Accounts;