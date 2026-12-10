import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { 
  format, 
  parseISO, 
  startOfMonth, 
  endOfMonth, 
  eachDayOfInterval, 
  subDays,
  addDays
} from 'date-fns';
import { 
  DollarSign, 
  TrendingUp, 
  TrendingDown, 
  Calendar, 
  Save, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  ChevronLeft, 
  ChevronRight, 
  FileText,
  CreditCard,
  Truck,
  ShoppingBag,
  Building2,
  Users,
  Percent,
  Sparkles,
  ArrowUpRight,
  ArrowDownRight,
  Edit3,
  RotateCcw,
  AlertTriangle
} from 'lucide-react';

export interface DailyPnLRecord {
  id?: string;
  date: string;
  // Income
  incomeCash: number;
  incomeCardGross: number;
  incomeCard: number;
  incomePickme: number;
  incomeSpecial: number;
  incomeSpecialNote: string;
  totalIncome: number;
  // Expenses
  expenseStockOut: number;
  expenseDailyPurchases: number;
  expenseTransport: number;
  expenseGeneral: number;
  expenseFoodPersonal?: number;
  expensePersonal?: number;
  expenseBankCharges: number;
  expenseSalary: number;
  expenseEpfEtf: number;
  totalExpenses: number;
  expenseNotes: string;
  // Profit
  netProfit: number;
}

export const ProfitAndLoss: React.FC = () => {
  const { user } = useAuth();

  // Mode: 'DAILY' | 'MONTHLY'
  const [activeTab, setActiveTab] = useState<'DAILY' | 'MONTHLY'>('DAILY');
  
  // Date states
  const [selectedDate, setSelectedDate] = useState<string>(format(new Date(), 'yyyy-MM-dd'));
  const [selectedMonth, setSelectedMonth] = useState<string>(format(new Date(), 'yyyy-MM'));

  // Loading & Saving states
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Auto-calculated defaults from DB for the selected date
  const [autoSystemCost, setAutoSystemCost] = useState({
    stockOut: 0,
    dailyPurchases: 0,
    transport: 0,
    generalExpenses: 0,
    staffSalary: 0
  });

  // Current Form State for the selected day
  const [recordId, setRecordId] = useState<string | null>(null);
  const [incomeCash, setIncomeCash] = useState<number | ''>('');
  const [incomeCardGross, setIncomeCardGross] = useState<number | ''>('');
  const [incomeCard, setIncomeCard] = useState<number | ''>('');
  const [incomePickme, setIncomePickme] = useState<number | ''>('');
  const [incomeSpecial, setIncomeSpecial] = useState<number | ''>('');
  const [incomeSpecialNote, setIncomeSpecialNote] = useState<string>('');

  const [expenseStockOut, setExpenseStockOut] = useState<number | ''>('');
  const [expenseDailyPurchases, setExpenseDailyPurchases] = useState<number | ''>('');
  const [expenseTransport, setExpenseTransport] = useState<number | ''>('');
  const [expenseGeneral, setExpenseGeneral] = useState<number | ''>('');
  const [expenseFoodPersonal, setExpenseFoodPersonal] = useState<number | ''>('');
  const [expenseBankCharges, setExpenseBankCharges] = useState<number | ''>('');
  const [expenseSalary, setExpenseSalary] = useState<number | ''>('');
  const [expenseEpfEtf, setExpenseEpfEtf] = useState<number | ''>('');
  const [expenseNotes, setExpenseNotes] = useState<string>('');

  // Monthly state
  const [monthlyRecords, setMonthlyRecords] = useState<Record<string, DailyPnLRecord>>({});
  const [monthlySalesMap, setMonthlySalesMap] = useState<Record<string, { restAmount: number; pickmeAmount: number }>>({});
  const [monthlySystemCostsMap, setMonthlySystemCostsMap] = useState<Record<string, {
    stockOut: number;
    purchases: number;
    transport: number;
    general: number;
    salary: number;
    totalSystemCost: number;
  }>>({});
  const [monthlyLoading, setMonthlyLoading] = useState<boolean>(false);

  // Net card income = gross card amount minus bank fee (auto-deducted at source)
  const netCardIncome = useMemo(() => {
    const gross = Number(incomeCardGross) || 0;
    const fee = Number(expenseBankCharges) || 0;
    return Math.max(0, gross - fee);
  }, [incomeCardGross, expenseBankCharges]);

  // Calculated Real-time Totals
  const totalIncome = useMemo(() => {
    return (
      (Number(incomeCash) || 0) +
      netCardIncome +
      (Number(incomePickme) || 0) +
      (Number(incomeSpecial) || 0)
    );
  }, [incomeCash, netCardIncome, incomePickme, incomeSpecial]);

  const totalExpenses = useMemo(() => {
    return (
      (Number(expenseStockOut) || 0) +
      (Number(expenseDailyPurchases) || 0) +
      (Number(expenseTransport) || 0) +
      (Number(expenseGeneral) || 0) +
      (Number(expenseFoodPersonal) || 0) +
      // Note: expenseBankCharges is NOT included here — it is already deducted
      // at source from netCardIncome (totalIncome = gross card - bank fee).
      // Adding it here again would double-count the deduction.
      (Number(expenseSalary) || 0) +
      (Number(expenseEpfEtf) || 0)
    );
  }, [
    expenseStockOut,
    expenseDailyPurchases,
    expenseTransport,
    expenseGeneral,
    expenseFoodPersonal,
    expenseSalary,
    expenseEpfEtf
  ]);

  const netProfit = useMemo(() => {
    return totalIncome - totalExpenses;
  }, [totalIncome, totalExpenses]);

  const profitMargin = useMemo(() => {
    if (totalIncome <= 0) return 0;
    return (netProfit / totalIncome) * 100;
  }, [netProfit, totalIncome]);

  // Helper to format currency consistently to exactly 2 decimal places
  const formatCurrency = (amount: number) => {
    return amount.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  };

  // Detect if live system costs have changed compared to saved day-close
  const dailySystemMismatch = useMemo(() => {
    if (!recordId) return null;
    const currentStockOut = Number(expenseStockOut) || 0;
    const currentPurchases = Number(expenseDailyPurchases) || 0;
    const currentTransport = Number(expenseTransport) || 0;
    const currentGeneral = Number(expenseGeneral) || 0;
    const currentSalary = Number(expenseSalary) || 0;

    const diffStock = Math.round((autoSystemCost.stockOut - currentStockOut) * 100) / 100;
    const diffPurch = Math.round((autoSystemCost.dailyPurchases - currentPurchases) * 100) / 100;
    const diffTrans = Math.round((autoSystemCost.transport - currentTransport) * 100) / 100;
    const diffGen = Math.round((autoSystemCost.generalExpenses - currentGeneral) * 100) / 100;
    const diffSal = Math.round((autoSystemCost.staffSalary - currentSalary) * 100) / 100;

    const totalDiff = Math.round((diffStock + diffPurch + diffTrans + diffGen + diffSal) * 100) / 100;
    if (Math.abs(totalDiff) < 1) return null;

    return {
      diffStock,
      diffPurch,
      diffTrans,
      diffGen,
      diffSal,
      totalDiff
    };
  }, [recordId, expenseStockOut, expenseDailyPurchases, expenseTransport, expenseGeneral, expenseSalary, autoSystemCost]);

  // Handle gross card amount input: auto-calculate 2.5% bank fee and derive net card income
  const handleCardSalesChange = (grossVal: number | '') => {
    setIncomeCardGross(grossVal);
    if (grossVal !== '' && Number(grossVal) > 0) {
      const fee = Math.round(Number(grossVal) * 0.025 * 100) / 100;
      setExpenseBankCharges(fee);
    } else if (grossVal === '') {
      setExpenseBankCharges('');
    }
    // incomeCard (net) is derived via netCardIncome memo — no need to set it here
  };

  // 1. Fetch system records & auto-aggregations for selectedDate
  const fetchDayData = async (targetDate: string) => {
    setLoading(true);
    setErrorMsg(null);
    setSaveSuccess(false);

    try {
      const dayStart = `${targetDate}T00:00:00.000Z`;
      const dayEnd = `${targetDate}T23:59:59.999Z`;

      // Parallel fetch:
      // A. Existing Saved P&L summary record (stored in expenses with expense_type = 'DAILY_PNL_SUMMARY')
      // B. Stock out movements for the date (Strictly Kitchen: Kitchen Usage & Missed Kitchen Usage)
      // C. Daily Purchases for the date (Strictly KITCHEN department, excluding JAT)
      // D. Transportation costs for the date (Strictly KITCHEN department, excluding JAT)
      // E. General restaurant expenses for the date (Strictly RESTAURANT, excluding JAT and Personal)
      // F. Staff salaries for the date (from staff_salaries)
      // G. Kitchen movement reasons
      const [
        pnlRes,
        reasonsRes,
        purchasesRes,
        transportRes,
        generalExpRes,
        staffSalariesRes
      ] = await Promise.all([
        supabase
          .from('expenses')
          .select('*')
          .eq('date', targetDate)
          .eq('expense_type', 'DAILY_PNL_SUMMARY')
          .maybeSingle(),

        supabase
          .from('movement_reasons')
          .select('id, name')
          .in('name', ['Kitchen Usage', 'Missed Kitchen Usage']),

        supabase
          .from('daily_purchases')
          .select('total_cost, department')
          .eq('date', targetDate)
          .eq('department', 'KITCHEN'),

        supabase
          .from('transportation_costs')
          .select('cost, department')
          .eq('date', targetDate)
          .eq('department', 'KITCHEN'),

        supabase
          .from('expenses')
          .select('total_amount, category')
          .eq('date', targetDate)
          .neq('expense_type', 'DAILY_PNL_SUMMARY')
          .eq('category', 'RESTAURANT'),

        supabase
          .from('staff_salaries')
          .select('amount')
          .eq('date', targetDate)
      ]);

      const kitchenReasonIds = (reasonsRes.data || []).map(r => r.id);

      // Fetch stock movements strictly for Kitchen reasons
      let sysStockOut = 0;
      if (kitchenReasonIds.length > 0) {
        const { data: movementsData } = await supabase
          .from('stock_movements')
          .select('quantity, cost_price, reason_id')
          .eq('type', 'STOCK_OUT')
          .in('reason_id', kitchenReasonIds)
          .gte('created_at', dayStart)
          .lte('created_at', dayEnd);

        sysStockOut = (movementsData || []).reduce(
          (sum, m) => sum + (Number(m.quantity) || 0) * (Number(m.cost_price) || 0),
          0
        );
      }

      const sysPurchases = (purchasesRes.data || []).reduce(
        (sum, p) => sum + (Number(p.total_cost) || 0),
        0
      );
      const sysTransport = (transportRes.data || []).reduce(
        (sum, t) => sum + (Number(t.cost) || 0),
        0
      );
      const sysGeneralExp = (generalExpRes.data || []).reduce(
        (sum, e) => sum + (Number(e.total_amount) || 0),
        0
      );
      const sysStaffSalary = (staffSalariesRes.data || []).reduce(
        (sum, s) => sum + (Number(s.amount) || 0),
        0
      );

      setAutoSystemCost({
        stockOut: Math.round(sysStockOut * 100) / 100,
        dailyPurchases: Math.round(sysPurchases * 100) / 100,
        transport: Math.round(sysTransport * 100) / 100,
        generalExpenses: Math.round(sysGeneralExp * 100) / 100,
        staffSalary: Math.round(sysStaffSalary * 100) / 100
      });

      // If a saved P&L summary exists for this day, populate from it
      if (pnlRes.data) {
        setRecordId(pnlRes.data.id);
        let parsedData: any = {};
        try {
          parsedData = JSON.parse(pnlRes.data.description || '{}');
        } catch {
          parsedData = {};
        }

        setIncomeCash(parsedData.incomeCash ?? '');
        // Restore gross card amount; fallback to saved net incomeCard for old records
        setIncomeCardGross(parsedData.incomeCardGross ?? parsedData.incomeCard ?? '');
        setIncomePickme(parsedData.incomePickme ?? '');
        setIncomeSpecial(parsedData.incomeSpecial ?? '');
        setIncomeSpecialNote(parsedData.incomeSpecialNote || '');

        setExpenseStockOut(parsedData.expenseStockOut ?? (sysStockOut > 0 ? sysStockOut : ''));
        setExpenseDailyPurchases(parsedData.expenseDailyPurchases ?? (sysPurchases > 0 ? sysPurchases : ''));
        setExpenseTransport(parsedData.expenseTransport ?? (sysTransport > 0 ? sysTransport : ''));
        setExpenseGeneral(parsedData.expenseGeneral ?? (sysGeneralExp > 0 ? sysGeneralExp : ''));
        setExpenseFoodPersonal(parsedData.expenseFoodPersonal ?? parsedData.expensePersonal ?? '');
        setExpenseBankCharges(parsedData.expenseBankCharges ?? '');
        setExpenseSalary(parsedData.expenseSalary ?? (sysStaffSalary > 0 ? sysStaffSalary : ''));
        setExpenseEpfEtf(parsedData.expenseEpfEtf ?? '');
        setExpenseNotes(parsedData.expenseNotes || '');
      } else {
        // No saved record yet: Default auto-fetched system values into the inputs
        setRecordId(null);
        setIncomeCash('');
        setIncomeCardGross('');
        setIncomePickme('');
        setIncomeSpecial('');
        setIncomeSpecialNote('');

        setExpenseStockOut(sysStockOut > 0 ? sysStockOut : '');
        setExpenseDailyPurchases(sysPurchases > 0 ? sysPurchases : '');
        setExpenseTransport(sysTransport > 0 ? sysTransport : '');
        setExpenseGeneral(sysGeneralExp > 0 ? sysGeneralExp : '');
        setExpenseFoodPersonal('');
        setExpenseBankCharges('');
        setExpenseSalary(sysStaffSalary > 0 ? sysStaffSalary : '');
        setExpenseEpfEtf('');
        setExpenseNotes('');
      }
    } catch (err: any) {
      console.error('Error fetching daily P&L data:', err);
      setErrorMsg(err.message || 'Failed to load day data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDayData(selectedDate);
  }, [selectedDate]);

  // 2. Fetch Monthly Overview Data
  const fetchMonthlyData = async (monthStr: string) => {
    setMonthlyLoading(true);
    try {
      const monthDate = parseISO(`${monthStr}-01`);
      const start = format(startOfMonth(monthDate), 'yyyy-MM-dd');
      const end = format(endOfMonth(monthDate), 'yyyy-MM-dd');
      const monthStart = `${start}T00:00:00.000Z`;
      const monthEnd = `${end}T23:59:59.999Z`;

      const [
        pnlRes,
        reasonsRes,
        purchasesRes,
        transportRes,
        genExpRes,
        salariesRes
      ] = await Promise.all([
        supabase
          .from('expenses')
          .select('*')
          .eq('expense_type', 'DAILY_PNL_SUMMARY')
          .gte('date', start)
          .lte('date', end),
        supabase
          .from('movement_reasons')
          .select('id, name')
          .in('name', ['Kitchen Usage', 'Missed Kitchen Usage']),
        supabase
          .from('daily_purchases')
          .select('date, total_cost')
          .eq('department', 'KITCHEN')
          .gte('date', start)
          .lte('date', end),
        supabase
          .from('transportation_costs')
          .select('date, cost')
          .eq('department', 'KITCHEN')
          .gte('date', start)
          .lte('date', end),
        supabase
          .from('expenses')
          .select('date, total_amount')
          .eq('category', 'RESTAURANT')
          .neq('expense_type', 'DAILY_PNL_SUMMARY')
          .gte('date', start)
          .lte('date', end),
        supabase
          .from('staff_salaries')
          .select('date, amount')
          .gte('date', start)
          .lte('date', end)
      ]);

      if (pnlRes.error) throw pnlRes.error;

      // Group menu sales by date (paginated in chunks to avoid Supabase 1,000 row cap)
      const sMap: Record<string, { restAmount: number; pickmeAmount: number }> = {};
      let salesFrom = 0;
      const salesBatchSize = 1000;
      let salesHasMore = true;

      while (salesHasMore) {
        const { data: sBatch, error: sErr } = await supabase
          .from('daily_menu_sales')
          .select('date, sales_channel, total_amount')
          .gte('date', start)
          .lte('date', end)
          .range(salesFrom, salesFrom + salesBatchSize - 1);

        if (sErr || !sBatch || sBatch.length === 0) {
          salesHasMore = false;
        } else {
          sBatch.forEach(row => {
            if (!sMap[row.date]) sMap[row.date] = { restAmount: 0, pickmeAmount: 0 };
            if (row.sales_channel === 'RESTAURANT') {
              sMap[row.date].restAmount += Number(row.total_amount) || 0;
            } else if (row.sales_channel === 'PICKME') {
              sMap[row.date].pickmeAmount += Number(row.total_amount) || 0;
            }
          });
          if (sBatch.length < salesBatchSize) {
            salesHasMore = false;
          } else {
            salesFrom += salesBatchSize;
          }
        }
      }
      setMonthlySalesMap(sMap);

      // Fetch kitchen stock out movements for the month (paginated in chunks to avoid Supabase 1,000 row cap)
      const kReasonIds = (reasonsRes.data || []).map(r => r.id);
      let movementsData: any[] = [];
      if (kReasonIds.length > 0) {
        let from = 0;
        const batchSize = 1000;
        let hasMore = true;

        while (hasMore) {
          const { data: mvData, error: mvErr } = await supabase
            .from('stock_movements')
            .select('created_at, quantity, cost_price')
            .eq('type', 'STOCK_OUT')
            .in('reason_id', kReasonIds)
            .gte('created_at', monthStart)
            .lte('created_at', monthEnd)
            .range(from, from + batchSize - 1);

          if (mvErr || !mvData || mvData.length === 0) {
            hasMore = false;
          } else {
            movementsData.push(...mvData);
            if (mvData.length < batchSize) {
              hasMore = false;
            } else {
              from += batchSize;
            }
          }
        }
      }

      // Build daily live system costs map
      const costMap: Record<string, {
        stockOut: number;
        purchases: number;
        transport: number;
        general: number;
        salary: number;
        totalSystemCost: number;
      }> = {};

      const ensureDay = (d: string) => {
        if (!costMap[d]) {
          costMap[d] = { stockOut: 0, purchases: 0, transport: 0, general: 0, salary: 0, totalSystemCost: 0 };
        }
      };

      (purchasesRes.data || []).forEach(r => {
        ensureDay(r.date);
        costMap[r.date].purchases += Number(r.total_cost || 0);
      });
      (transportRes.data || []).forEach(r => {
        ensureDay(r.date);
        costMap[r.date].transport += Number(r.cost || 0);
      });
      (genExpRes.data || []).forEach(r => {
        ensureDay(r.date);
        costMap[r.date].general += Number(r.total_amount || 0);
      });
      (salariesRes.data || []).forEach(r => {
        ensureDay(r.date);
        costMap[r.date].salary += Number(r.amount || 0);
      });
      movementsData.forEach(m => {
        const d = m.created_at.slice(0, 10);
        ensureDay(d);
        costMap[d].stockOut += (Number(m.quantity || 0) * Number(m.cost_price || 0));
      });

      // Round all values
      Object.keys(costMap).forEach(d => {
        const c = costMap[d];
        c.stockOut = Math.round(c.stockOut * 100) / 100;
        c.purchases = Math.round(c.purchases * 100) / 100;
        c.transport = Math.round(c.transport * 100) / 100;
        c.general = Math.round(c.general * 100) / 100;
        c.salary = Math.round(c.salary * 100) / 100;
        c.totalSystemCost = Math.round((c.stockOut + c.purchases + c.transport + c.general + c.salary) * 100) / 100;
      });

      setMonthlySystemCostsMap(costMap);

      const map: Record<string, DailyPnLRecord> = {};
      (pnlRes.data || []).forEach(row => {
        try {
          const p = JSON.parse(row.description || '{}');
          map[row.date] = {
            id: row.id,
            date: row.date,
            incomeCash: Number(p.incomeCash) || 0,
            incomeCardGross: Number(p.incomeCardGross ?? p.incomeCard) || 0,
            incomeCard: Number(p.incomeCard) || 0,
            incomePickme: Number(p.incomePickme) || 0,
            incomeSpecial: Number(p.incomeSpecial) || 0,
            incomeSpecialNote: p.incomeSpecialNote || '',
            totalIncome: Number(p.totalIncome) || 0,
            expenseStockOut: Number(p.expenseStockOut) || 0,
            expenseDailyPurchases: Number(p.expenseDailyPurchases) || 0,
            expenseTransport: Number(p.expenseTransport) || 0,
            expenseGeneral: Number(p.expenseGeneral) || 0,
            expenseFoodPersonal: Number(p.expenseFoodPersonal ?? p.expensePersonal) || 0,
            expensePersonal: Number(p.expenseFoodPersonal ?? p.expensePersonal) || 0,
            expenseBankCharges: Number(p.expenseBankCharges) || 0,
            expenseSalary: Number(p.expenseSalary) || 0,
            expenseEpfEtf: Number(p.expenseEpfEtf) || 0,
            totalExpenses: Number(p.totalExpenses) || 0,
            expenseNotes: p.expenseNotes || '',
            netProfit: Number(p.netProfit) || 0
          };
        } catch (e) {
          console.error('JSON parse error for row:', row.id, e);
        }
      });

      setMonthlyRecords(map);
    } catch (err: any) {
      console.error('Failed to load monthly P&L records:', err);
    } finally {
      setMonthlyLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'MONTHLY') {
      fetchMonthlyData(selectedMonth);
    }
  }, [selectedMonth, activeTab]);

  // 3. Save / Upsert Daily Record
  const handleSaveDailyRecord = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSaveSuccess(false);

    try {
      const summaryPayload = {
        incomeCash: Number(incomeCash) || 0,
        incomeCardGross: Number(incomeCardGross) || 0,
        incomeCard: netCardIncome,   // stored as Net (gross - bank fee)
        incomePickme: Number(incomePickme) || 0,
        incomeSpecial: Number(incomeSpecial) || 0,
        incomeSpecialNote,
        totalIncome,

        expenseStockOut: Number(expenseStockOut) || 0,
        expenseDailyPurchases: Number(expenseDailyPurchases) || 0,
        expenseTransport: Number(expenseTransport) || 0,
        expenseGeneral: Number(expenseGeneral) || 0,
        expenseFoodPersonal: Number(expenseFoodPersonal) || 0,
        expensePersonal: Number(expenseFoodPersonal) || 0,
        expenseBankCharges: Number(expenseBankCharges) || 0,
        expenseSalary: Number(expenseSalary) || 0,
        expenseEpfEtf: Number(expenseEpfEtf) || 0,
        totalExpenses,
        expenseNotes,

        netProfit,
        profitMargin
      };

      const payload = {
        date: selectedDate,
        category: 'RESTAURANT',
        expense_type: 'DAILY_PNL_SUMMARY',
        description: JSON.stringify(summaryPayload),
        total_amount: totalExpenses,
        status: 'PAID',
        created_by: user?.id || null
      };

      if (recordId) {
        // Update existing record
        const { error } = await supabase
          .from('expenses')
          .update(payload)
          .eq('id', recordId);

        if (error) throw error;
      } else {
        // Insert new record
        const { data, error } = await supabase
          .from('expenses')
          .insert(payload)
          .select()
          .single();

        if (error) throw error;
        if (data) setRecordId(data.id);
      }

      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3500);
    } catch (err: any) {
      console.error('Failed to save daily P&L record:', err);
      setErrorMsg(err.message || 'Failed to save summary.');
    } finally {
      setSaving(false);
    }
  };

  // Day navigation helpers
  const handlePrevDay = () => {
    try {
      const prev = subDays(parseISO(selectedDate), 1);
      setSelectedDate(format(prev, 'yyyy-MM-dd'));
    } catch (e) {
      console.error(e);
    }
  };

  const handleNextDay = () => {
    try {
      const next = addDays(parseISO(selectedDate), 1);
      setSelectedDate(format(next, 'yyyy-MM-dd'));
    } catch (e) {
      console.error(e);
    }
  };

  // Month navigation helpers
  const handlePrevMonth = () => {
    const current = parseISO(`${selectedMonth}-01`);
    const prev = subDays(startOfMonth(current), 1);
    setSelectedMonth(format(prev, 'yyyy-MM'));
  };

  const handleNextMonth = () => {
    const current = parseISO(`${selectedMonth}-01`);
    const next = endOfMonth(current);
    const nextMonth = new Date(next.getFullYear(), next.getMonth() + 1, 1);
    setSelectedMonth(format(nextMonth, 'yyyy-MM'));
  };

  // Monthly aggregated totals
  const monthlyAggregates = useMemo(() => {
    const records = Object.values(monthlyRecords);
    const totalRev = records.reduce((s, r) => s + r.totalIncome, 0);
    const totalExp = records.reduce((s, r) => s + r.totalExpenses, 0);
    const net = totalRev - totalExp;
    const margin = totalRev > 0 ? (net / totalRev) * 100 : 0;
    const daysReconciled = records.length;

    // Breakdown
    const cash = records.reduce((s, r) => s + r.incomeCash, 0);
    const card = records.reduce((s, r) => s + r.incomeCard, 0);
    const pickme = records.reduce((s, r) => s + r.incomePickme, 0);
    const special = records.reduce((s, r) => s + r.incomeSpecial, 0);

    const stockOut = records.reduce((s, r) => s + r.expenseStockOut, 0);
    const purchases = records.reduce((s, r) => s + r.expenseDailyPurchases, 0);
    const transport = records.reduce((s, r) => s + r.expenseTransport, 0);
    const general = records.reduce((s, r) => s + r.expenseGeneral, 0);
    const foodPersonal = records.reduce((s, r) => s + (r.expenseFoodPersonal || r.expensePersonal || 0), 0);
    const personal = foodPersonal;
    const salary = records.reduce((s, r) => s + r.expenseSalary, 0);
    const epfEtf = records.reduce((s, r) => s + r.expenseEpfEtf, 0);
    const bankCharges = records.reduce((s, r) => s + r.expenseBankCharges, 0);

    // Calculate total net difference between (Cash + Gross Card + PickMe) and (Restaurant + PickMe Item Sales)
    let totalMonthlyDiff = 0;
    records.forEach(r => {
      const sales = monthlySalesMap[r.date];
      if (sales && (sales.restAmount > 0 || sales.pickmeAmount > 0)) {
        const grossCard = r.incomeCardGross || r.incomeCard;
        const cashCardDiff = (r.incomeCash + grossCard) - sales.restAmount;
        const pickmeDiff = r.incomePickme - sales.pickmeAmount;
        totalMonthlyDiff += (cashCardDiff + pickmeDiff);
      }
    });

    return {
      totalRev,
      totalExp,
      net,
      margin,
      daysReconciled,
      totalMonthlyDiff,
      cash,
      card,
      pickme,
      special,
      stockOut,
      purchases,
      transport,
      general,
      foodPersonal,
      personal,
      salary,
      epfEtf,
      bankCharges
    };
  }, [monthlyRecords, monthlySalesMap]);

  // Calendar days array for the selected month
  const monthDaysList = useMemo(() => {
    try {
      const monthDate = parseISO(`${selectedMonth}-01`);
      return eachDayOfInterval({
        start: startOfMonth(monthDate),
        end: endOfMonth(monthDate)
      });
    } catch {
      return [];
    }
  }, [selectedMonth]);

  // Identify all days in the month where saved expenses != live system expenses
  const monthlyExpenseMismatches = useMemo(() => {
    const map: Record<string, {
      savedSysCost: number;
      liveSysCost: number;
      diff: number;
    }> = {};

    Object.keys(monthlyRecords).forEach(dateKey => {
      const rec = monthlyRecords[dateKey];
      if (!rec) return;
      const sysCost = monthlySystemCostsMap[dateKey];
      const savedSysCost = (Number(rec.expenseStockOut) || 0) +
                           (Number(rec.expenseDailyPurchases) || 0) +
                           (Number(rec.expenseTransport) || 0) +
                           (Number(rec.expenseGeneral) || 0) +
                           (Number(rec.expenseSalary) || 0);
      const liveSysCost = sysCost ? sysCost.totalSystemCost : 0;
      const diff = Math.round((liveSysCost - savedSysCost) * 100) / 100;
      if (Math.abs(diff) >= 1) {
        map[dateKey] = {
          savedSysCost,
          liveSysCost,
          diff
        };
      }
    });

    return map;
  }, [monthlyRecords, monthlySystemCostsMap]);

  return (
    <div className="space-y-6 pb-20">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-800 tracking-tight flex items-center gap-2">
              <DollarSign className="text-emerald-600" />
              Daily Sales, Expenses & Profit (P&L)
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              Live Reconciliation
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Track daily revenue (Cash, Card, PickMe, Events), deduct cost of sales and overheads, and see real-time net profitability.
          </p>
        </div>

        {/* Tab Switcher: Daily vs Monthly */}
        <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
          <button
            onClick={() => setActiveTab('DAILY')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeTab === 'DAILY'
                ? 'bg-white text-primary shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daily Day-Close
          </button>
          <button
            onClick={() => setActiveTab('MONTHLY')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeTab === 'MONTHLY'
                ? 'bg-white text-primary shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Monthly Overview
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: DAILY DAY-CLOSE ENTRY VIEW */}
      {/* ========================================================================= */}
      {activeTab === 'DAILY' && (
        <div className="space-y-6">
          {/* Date Selector & Action Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
              <button
                type="button"
                onClick={handlePrevDay}
                className="p-1.5 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors text-slate-600"
                title="Previous Day"
              >
                <ChevronLeft size={16} />
              </button>

              <div className="flex items-center gap-2 text-sm font-bold text-slate-700 bg-slate-50 px-2.5 py-1 rounded-xl border border-slate-100">
                <Calendar size={16} className="text-primary" />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={e => setSelectedDate(e.target.value)}
                  className="bg-transparent text-sm font-bold text-slate-800 outline-none cursor-pointer"
                />
              </div>

              <button
                type="button"
                onClick={handleNextDay}
                className="p-1.5 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors text-slate-600"
                title="Next Day"
              >
                <ChevronRight size={16} />
              </button>

              {selectedDate !== format(new Date(), 'yyyy-MM-dd') && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(format(new Date(), 'yyyy-MM-dd'))}
                  className="px-2.5 py-1 rounded-lg text-xs font-bold text-primary bg-primary/10 hover:bg-primary/20 transition-colors"
                >
                  Jump to Today
                </button>
              )}

              <button
                onClick={() => fetchDayData(selectedDate)}
                className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors"
                title="Reload from system"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              {saveSuccess && (
                <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200 animate-in fade-in">
                  <CheckCircle2 size={14} /> Saved Successfully
                </span>
              )}
              {errorMsg && (
                <span className="flex items-center gap-1.5 text-xs font-bold text-rose-600 bg-rose-50 px-3 py-1.5 rounded-lg border border-rose-200 animate-in fade-in">
                  <AlertCircle size={14} /> {errorMsg}
                </span>
              )}
              <button
                onClick={handleSaveDailyRecord}
                disabled={saving || loading}
                className={`flex items-center gap-2 px-5 py-2.5 text-white rounded-xl text-xs font-bold shadow-sm transition-all active:scale-95 disabled:opacity-50 ${
                  recordId ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:bg-primary-dark'
                }`}
              >
                {recordId ? <Edit3 size={15} /> : <Save size={15} />}
                {saving ? 'Saving...' : recordId ? 'Update Day-Close' : 'Save Day-Close'}
              </button>
            </div>
          </div>

          {/* Edit Mode Notice if editing existing day-close */}
          {recordId && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-amber-50/80 border border-amber-200 rounded-xl text-xs text-amber-900 animate-in fade-in">
              <div className="flex items-center gap-2">
                <Edit3 size={15} className="text-amber-600 shrink-0" />
                <span>
                  <strong>Editing Saved Day-Close:</strong> You are viewing previously reconciled numbers for <strong>{format(parseISO(selectedDate), 'dd MMMM yyyy')}</strong>. You can freely edit any numbers or notes below and click <strong>Update Day-Close</strong> to save the adjustments.
                </span>
              </div>
              <button
                type="button"
                onClick={() => fetchDayData(selectedDate)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold transition-colors shrink-0"
              >
                <RotateCcw size={12} /> Revert Changes
              </button>
            </div>
          )}

          {/* System Expense Discrepancy Notice if new expenses were entered after day close */}
          {dailySystemMismatch && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-orange-50 border border-orange-300 rounded-xl text-xs text-orange-950 shadow-sm animate-in fade-in">
              <div className="flex items-start sm:items-center gap-2.5">
                <AlertTriangle size={18} className="text-orange-600 shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <p className="font-bold text-orange-900">
                    ⚠️ New or Modified System Expenses Detected ({dailySystemMismatch.totalDiff > 0 ? '+' : ''}LKR {formatCurrency(dailySystemMismatch.totalDiff)})
                  </p>
                  <p className="text-[11px] text-orange-800 mt-0.5">
                    Transactions were recorded in kitchen stock out, transport, purchases, or general expenses after this day was saved.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setExpenseStockOut(autoSystemCost.stockOut);
                  setExpenseDailyPurchases(autoSystemCost.dailyPurchases);
                  setExpenseTransport(autoSystemCost.transport);
                  setExpenseGeneral(autoSystemCost.generalExpenses);
                  setExpenseSalary(autoSystemCost.staffSalary);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white font-bold transition-all shadow-sm shrink-0 whitespace-nowrap active:scale-95"
              >
                <RefreshCw size={13} /> Sync to Latest System Costs
              </button>
            </div>
          )}

          {/* Top 3 KPI Cards: Total Income, Total Expenses, Net Profit */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* 1. Total Income */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                  <ArrowUpRight size={16} className="text-emerald-500" /> Total Revenue
                </span>
                <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full border border-emerald-200">
                  Income
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-extrabold text-slate-800 mt-2">
                LKR {formatCurrency(totalIncome)}
              </p>
              <p className="text-xs text-slate-400 mt-1">Cash + Card + PickMe + Occasions</p>
            </div>

            {/* 2. Total Expenses */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-700 uppercase tracking-wider flex items-center gap-1.5">
                  <ArrowDownRight size={16} className="text-rose-500" /> Total Expenses & Cost
                </span>
                <span className="text-[10px] font-bold bg-rose-50 text-rose-700 px-2 py-0.5 rounded-full border border-rose-200">
                  Outflows
                </span>
              </div>
              <p className="text-2xl sm:text-3xl font-extrabold text-slate-800 mt-2">
                LKR {formatCurrency(totalExpenses)}
              </p>
              <p className="text-xs text-slate-400 mt-1">COGS + Purchases + Trans + Overheads</p>
            </div>

            {/* 3. Net Profit / Margin */}
            <div className={`p-5 rounded-2xl border shadow-sm relative overflow-hidden ${
              netProfit >= 0
                ? 'bg-gradient-to-br from-emerald-50 to-teal-50 border-emerald-300'
                : 'bg-gradient-to-br from-rose-50 to-red-50 border-rose-300'
            }`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                  netProfit >= 0 ? 'text-emerald-800' : 'text-rose-800'
                }`}>
                  <TrendingUp size={16} /> Restaurant Operating Profit
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  netProfit >= 0
                    ? 'bg-emerald-200 text-emerald-900'
                    : 'bg-rose-200 text-rose-900'
                }`}>
                  Margin: {profitMargin.toFixed(1)}%
                </span>
              </div>
              <p className={`text-2xl sm:text-3xl font-extrabold mt-2 ${
                netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}>
                {netProfit < 0 ? '-' : ''}LKR {formatCurrency(Math.abs(netProfit))}
              </p>
              <p className={`text-xs mt-1 ${netProfit >= 0 ? 'text-emerald-600' : 'text-rose-500'}`}>
                {netProfit >= 0 ? 'Profitable day' : 'Operating at a loss for this day'}
              </p>
            </div>
          </div>

          {/* Form Breakdown: Income on Left, Expenses on Right */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* ---------------- SECTION A: INCOME ---------------- */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="bg-emerald-50/70 border-b border-emerald-100 px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <DollarSign size={18} className="text-emerald-700" />
                  <h3 className="font-bold text-sm text-emerald-900 uppercase tracking-wide">
                    1. Daily Income Breakdown
                  </h3>
                </div>
                <span className="text-xs font-bold text-emerald-800">
                  Total: LKR {formatCurrency(totalIncome)}
                </span>
              </div>

              <div className="p-5 space-y-4 flex-1">
                {/* Cash Sales */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    💵 Cash Sales (LKR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={incomeCash}
                    onChange={e => setIncomeCash(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none"
                  />
                  <span className="text-[11px] text-slate-400">Physical drawer cash from register</span>
                </div>

                {/* Card Sales */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    💳 Card Payments / POS (LKR)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {/* Left — Gross input */}
                    <div>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        value={incomeCardGross}
                        onChange={e => handleCardSalesChange(e.target.value === '' ? '' : Number(e.target.value))}
                        className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none"
                      />
                      <span className="text-[11px] text-slate-400">Full POS amount</span>
                    </div>
                    {/* Right — Net (read-only) */}
                    <div>
                      <input
                        type="text"
                        readOnly
                        value={Number(incomeCardGross) > 0 ? formatCurrency(netCardIncome) : ''}
                        placeholder="Net after fee"
                        className="w-full px-3.5 py-2.5 border border-emerald-200 rounded-xl text-sm font-semibold text-emerald-700 bg-emerald-50 outline-none cursor-default"
                      />
                      <span className="text-[11px] text-slate-400">After bank fee (2.5%)</span>
                    </div>
                  </div>

                  {/* Live breakdown row — only when a value is entered */}
                  {Number(incomeCardGross) > 0 && (
                    <div className="mt-2 rounded-xl border border-blue-100 bg-blue-50 px-3.5 py-2.5 space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>Gross Card Amount</span>
                        <span className="font-semibold">LKR {formatCurrency(Number(incomeCardGross))}</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-rose-600">
                        <span>🏦 Bank Service Fee (2.5%) <span className="text-slate-400 font-normal">— auto-synced to Expenses</span></span>
                        <span className="font-semibold">− LKR {formatCurrency(Number(expenseBankCharges) || 0)}</span>
                      </div>
                      <div className="flex justify-between text-[12px] text-emerald-700 border-t border-blue-200 pt-1 mt-0.5">
                        <span className="font-bold">✅ Final Card Income (Net)</span>
                        <span className="font-extrabold">LKR {formatCurrency(netCardIncome)}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* PickMe Food */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    🛵 PickMe / Delivery Platforms (LKR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={incomePickme}
                    onChange={e => setIncomePickme(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none"
                  />
                  <span className="text-[11px] text-slate-400">Online delivery orders total</span>
                </div>

                {/* Special Occasion / Events */}
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-700">
                      🎉 Special Occasions & Catering (LKR)
                    </label>
                    <span className="text-[10px] text-slate-400">Parties, buffets, orders</span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={incomeSpecial}
                    onChange={e => setIncomeSpecial(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2 border border-slate-200 rounded-lg text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500/20 outline-none bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Optional reason / event name (e.g. Wedding Hall Booking, Birthday Buffet)"
                    value={incomeSpecialNote}
                    onChange={e => setIncomeSpecialNote(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-700 focus:ring-2 focus:ring-emerald-500/20 outline-none bg-white"
                  />
                </div>
              </div>
            </div>

            {/* ---------------- SECTION B: EXPENSES & COSTS ---------------- */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="bg-rose-50/70 border-b border-rose-100 px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingDown size={18} className="text-rose-700" />
                  <h3 className="font-bold text-sm text-rose-900 uppercase tracking-wide">
                    2. Expenses & Kitchen Costs
                  </h3>
                </div>
                <span className="text-xs font-bold text-rose-800">
                  Total: LKR {formatCurrency(totalExpenses)}
                </span>
              </div>

              <div className="p-5 space-y-4 flex-1">
                {/* 1. Kitchen Stock Out (COGS) */}
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      🥩 Kitchen Stock-Out Cost (COGS)
                    </label>
                    {autoSystemCost.stockOut > 0 ? (
                      <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                        ⚡ Kitchen System: LKR {formatCurrency(autoSystemCost.stockOut)}
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        (Excludes JAT)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={expenseStockOut}
                    onChange={e => setExpenseStockOut(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                  />
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-[11px] text-slate-400">Raw kitchen ingredients depleted (Kitchen Usage only)</span>
                    {autoSystemCost.stockOut > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpenseStockOut(autoSystemCost.stockOut)}
                        className="text-[11px] text-primary hover:underline font-semibold"
                      >
                        Reset to system value
                      </button>
                    )}
                  </div>
                </div>

                {/* 2. Daily Market Purchases */}
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      🛒 Daily Market Purchases (Kitchen Dept Only)
                    </label>
                    {autoSystemCost.dailyPurchases > 0 ? (
                      <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                        ⚡ Kitchen System: LKR {formatCurrency(autoSystemCost.dailyPurchases)}
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        (Excludes JAT)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={expenseDailyPurchases}
                    onChange={e => setExpenseDailyPurchases(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                  />
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-[11px] text-slate-400">Cash vegetable/meat purchases for KITCHEN</span>
                    {autoSystemCost.dailyPurchases > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpenseDailyPurchases(autoSystemCost.dailyPurchases)}
                        className="text-[11px] text-primary hover:underline font-semibold"
                      >
                        Reset to system value
                      </button>
                    )}
                  </div>
                </div>

                {/* 3. Transportation Costs */}
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      🚚 Transportation Costs (Kitchen Dept Only)
                    </label>
                    {autoSystemCost.transport > 0 ? (
                      <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                        ⚡ Kitchen System: LKR {formatCurrency(autoSystemCost.transport)}
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        (Excludes JAT)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={expenseTransport}
                    onChange={e => setExpenseTransport(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                  />
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-[11px] text-slate-400">Gas, market transport trips for KITCHEN</span>
                    {autoSystemCost.transport > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpenseTransport(autoSystemCost.transport)}
                        className="text-[11px] text-primary hover:underline font-semibold"
                      >
                        Reset to system value
                      </button>
                    )}
                  </div>
                </div>

                {/* 4. General Restaurant Expenses */}
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">
                      🧾 General Restaurant Expenses
                    </label>
                    {autoSystemCost.generalExpenses > 0 ? (
                      <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                        ⚡ System: LKR {formatCurrency(autoSystemCost.generalExpenses)}
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium text-slate-400">
                        (Excludes JAT)
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={expenseGeneral}
                    onChange={e => setExpenseGeneral(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                  />
                  <span className="text-[11px] text-slate-400">Kitchen supplies, restaurant repairs, consumables (Excludes JAT)</span>
                </div>

                {/* 5. Food Expense Personal (Optional) */}
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700 flex items-center gap-2">
                      <span>🍲 Food Expense (Personal)</span>
                      <span className="text-[10px] font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200">
                        Optional
                      </span>
                    </label>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={expenseFoodPersonal}
                    onChange={e => setExpenseFoodPersonal(e.target.value === '' ? '' : Number(e.target.value))}
                    className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                  />
                  <span className="text-[11px] text-slate-400">Personal / owner staff food consumption or food drawing for the day</span>
                </div>

                {/* 6. Labor & Overheads Grid: Bank charges, Salary, EPF/ETF */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <label className="text-[11px] font-bold text-slate-700">🏦 Bank Card Fee</label>
                      {Number(incomeCardGross) > 0 && (
                        <span className="text-[9px] font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-full border border-blue-200">
                          ⚡ Auto 2.5%
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={expenseBankCharges}
                      onChange={e => setExpenseBankCharges(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full px-3 py-1.5 border border-blue-200 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-blue-500/20 outline-none bg-blue-50/40"
                    />
                    <span className="text-[10px] text-slate-400">Edit if actual bank slip differs — Final Card Income updates live</span>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-700">
                        💼 Daily Staff Salary
                      </label>
                      {autoSystemCost.staffSalary > 0 && (
                        <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-200" title="Calculated from Staff Payroll records">
                          ⚡ Payroll: LKR {formatCurrency(autoSystemCost.staffSalary)}
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={expenseSalary}
                      onChange={e => setExpenseSalary(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                    />
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-[10px] text-slate-400">Daily labor cost</span>
                      {autoSystemCost.staffSalary > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpenseSalary(autoSystemCost.staffSalary)}
                          className="text-[10px] text-primary hover:underline font-semibold"
                        >
                          Reset to payroll
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      🏛️ EPF / ETF
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={expenseEpfEtf}
                      onChange={e => setExpenseEpfEtf(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-rose-500/20 outline-none"
                    />
                    <span className="text-[10px] text-slate-400">Statutory funds</span>
                  </div>
                </div>

                {/* Notes */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    📝 Shift Notes / Expense Details
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Any notes about today's expenses, price fluctuations, or extra staff..."
                    value={expenseNotes}
                    onChange={e => setExpenseNotes(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-700 focus:ring-2 focus:ring-rose-500/20 outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: MONTHLY OVERVIEW & CALENDAR VIEW */}
      {/* ========================================================================= */}
      {activeTab === 'MONTHLY' && (
        <div className="space-y-6">
          {/* Month Selector Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                onClick={handlePrevMonth}
                className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors text-slate-600"
                title="Previous Month"
              >
                <ChevronLeft size={16} />
              </button>
              <div className="flex items-center gap-2">
                <Calendar size={18} className="text-primary" />
                <span className="text-base font-extrabold text-slate-800">
                  {format(parseISO(`${selectedMonth}-01`), 'MMMM yyyy')}
                </span>
              </div>
              <button
                onClick={handleNextMonth}
                className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors text-slate-600"
                title="Next Month"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <div className="text-xs text-slate-500 font-medium">
              <span className="font-bold text-slate-800">{monthlyAggregates.daysReconciled}</span> days closed this month
            </div>
          </div>

          {/* Monthly KPI Overview */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider">Total Revenue</span>
              <p className="text-xl sm:text-2xl font-extrabold text-slate-800 mt-2">
                LKR {formatCurrency(monthlyAggregates.totalRev)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">Cash, Card, Delivery & Events</p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-xs font-bold text-rose-700 uppercase tracking-wider">Total Cost & Expenses</span>
              <p className="text-xl sm:text-2xl font-extrabold text-slate-800 mt-2">
                LKR {formatCurrency(monthlyAggregates.totalExp)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">Kitchen + Purchases + Overheads</p>
            </div>

            <div className={`p-4 rounded-2xl border shadow-sm ${
              monthlyAggregates.net >= 0 ? 'bg-emerald-50/50 border-emerald-300' : 'bg-rose-50/50 border-rose-300'
            }`}>
              <span className={`text-xs font-bold uppercase tracking-wider ${
                monthlyAggregates.net >= 0 ? 'text-emerald-800' : 'text-rose-800'
              }`}>
                Net Monthly Profit
              </span>
              <p className={`text-xl sm:text-2xl font-extrabold mt-2 ${
                monthlyAggregates.net >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}>
                {monthlyAggregates.net < 0 ? '-' : ''}LKR {formatCurrency(Math.abs(monthlyAggregates.net))}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Bottom-line profit for {format(parseISO(`${selectedMonth}-01`), 'MMM yyyy')}</p>
            </div>

            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
              <span className="text-xs font-bold text-blue-700 uppercase tracking-wider">Net Profit Margin</span>
              <p className="text-xl sm:text-2xl font-extrabold text-blue-900 mt-2">
                {monthlyAggregates.margin.toFixed(2)}%
              </p>
              <p className="text-[11px] text-slate-400 mt-1">Profit percentage of sales</p>
            </div>

            {/* NEW: Total Monthly Difference (Cash+Card+PickMe vs Quantities Sold) */}
            <div className={`p-4 rounded-2xl border shadow-sm ${
              Math.abs(monthlyAggregates.totalMonthlyDiff) < 0.01
                ? 'bg-emerald-50/50 border-emerald-200'
                : 'bg-amber-50/60 border-amber-300'
            }`}>
              <span className="text-xs font-bold text-amber-900 uppercase tracking-wider">
                Monthly Sales Difference
              </span>
              <p className={`text-xl sm:text-2xl font-extrabold mt-2 ${
                Math.abs(monthlyAggregates.totalMonthlyDiff) < 0.01 ? 'text-emerald-700' : 'text-amber-800'
              }`}>
                {Math.abs(monthlyAggregates.totalMonthlyDiff) < 0.01
                  ? 'LKR 0.00'
                  : `${monthlyAggregates.totalMonthlyDiff > 0 ? '+' : '-'}LKR ${formatCurrency(Math.abs(monthlyAggregates.totalMonthlyDiff))}`}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {Math.abs(monthlyAggregates.totalMonthlyDiff) < 0.01
                  ? 'Matched with portion sales'
                  : '(Cash+Card+PickMe) vs Item Portion Sales'}
              </p>
            </div>
          </div>

          {/* Monthly Unapplied Expenses Notice */}
          {Object.keys(monthlyExpenseMismatches).length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-950 shadow-sm animate-in fade-in">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center shrink-0 text-amber-700">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-amber-900">
                    ⚠️ {Object.keys(monthlyExpenseMismatches).length} closed {Object.keys(monthlyExpenseMismatches).length === 1 ? 'day has' : 'days have'} unapplied system expenses
                  </h4>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Late transactions were recorded in kitchen stock out, transport, purchases, or general expenses after those days were saved. Days with discrepancies are marked below with an amber badge.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Monthly Day-by-Day Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-800">
                Daily Breakdown for {format(parseISO(`${selectedMonth}-01`), 'MMMM yyyy')}
              </h3>
              <span className="text-xs text-slate-400">Click any row to open and edit that day's entry</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3 text-right">Cash</th>
                    <th className="px-4 py-3 text-right">Card</th>
                    <th className="px-4 py-3 text-right">PickMe</th>
                    <th className="px-4 py-3 text-right">Total Revenue</th>
                    <th className="px-4 py-3 text-right text-purple-800">🍲 Food Expense (Personal)</th>
                    <th className="px-4 py-3 text-right">Kitchen & Expenses</th>
                    <th className="px-4 py-3 text-right">Operating Profit</th>
                    <th className="px-4 py-3 text-right">Total Difference</th>
                    <th className="px-4 py-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyLoading ? (
                    <tr>
                      <td colSpan={10} className="text-center py-12 text-slate-400">
                        <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                        Loading monthly numbers...
                      </td>
                    </tr>
                  ) : monthDaysList.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="text-center py-8 text-slate-400">
                        No calendar days found.
                      </td>
                    </tr>
                  ) : (
                    monthDaysList.map(d => {
                      const dateKey = format(d, 'yyyy-MM-dd');
                      const rec = monthlyRecords[dateKey];
                      const isToday = dateKey === format(new Date(), 'yyyy-MM-dd');
                      const expenseMismatch = monthlyExpenseMismatches[dateKey];

                      return (
                        <tr
                          key={dateKey}
                          onClick={() => {
                            setSelectedDate(dateKey);
                            setActiveTab('DAILY');
                          }}
                          className={`hover:bg-slate-50/80 cursor-pointer transition-colors ${
                            isToday ? 'bg-blue-50/30' : expenseMismatch ? 'bg-amber-50/20' : ''
                          }`}
                        >
                          <td className="px-4 py-3 font-bold text-slate-800">
                            {format(d, 'dd MMM (EEE)')}
                            {isToday && (
                              <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">
                                Today
                              </span>
                            )}
                          </td>

                          <td className="px-4 py-3 text-right text-slate-600">
                            {rec ? `LKR ${formatCurrency(rec.incomeCash)}` : '—'}
                          </td>

                          <td className="px-4 py-3 text-right text-slate-600">
                            {rec ? `LKR ${formatCurrency(rec.incomeCard)}` : '—'}
                          </td>

                          <td className="px-4 py-3 text-right text-slate-600">
                            {rec ? `LKR ${formatCurrency(rec.incomePickme)}` : '—'}
                          </td>

                          <td className="px-4 py-3 text-right font-extrabold text-emerald-700">
                            {rec ? `LKR ${formatCurrency(rec.totalIncome)}` : '—'}
                          </td>

                          <td className="px-4 py-3 text-right text-purple-700 font-semibold">
                            {rec && (rec.expenseFoodPersonal || rec.expensePersonal)
                              ? `LKR ${formatCurrency(rec.expenseFoodPersonal || rec.expensePersonal || 0)}`
                              : <span className="text-slate-300">—</span>}
                          </td>

                          <td className="px-4 py-3 text-right font-extrabold text-rose-600">
                            {rec ? (
                              expenseMismatch ? (
                                <div className="flex flex-col items-end">
                                  <span>LKR {formatCurrency(rec.totalExpenses)}</span>
                                  <span
                                    className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100/90 border border-amber-300 px-1.5 py-0.5 rounded mt-0.5"
                                    title={`System costs changed after day was saved:\nSaved System Costs: LKR ${formatCurrency(expenseMismatch.savedSysCost)}\nCurrent Live System Costs: LKR ${formatCurrency(expenseMismatch.liveSysCost)}\nDifference: ${expenseMismatch.diff > 0 ? '+' : ''}LKR ${formatCurrency(expenseMismatch.diff)}\nClick row to open and update.`}
                                  >
                                    <AlertTriangle size={10} className="text-amber-700 shrink-0" />
                                    <span>{expenseMismatch.diff > 0 ? '+' : ''}{formatCurrency(expenseMismatch.diff)} unapplied</span>
                                  </span>
                                </div>
                              ) : (
                                `LKR ${formatCurrency(rec.totalExpenses)}`
                              )
                            ) : '—'}
                          </td>

                          <td className="px-4 py-3 text-right font-extrabold">
                            {rec ? (
                              <span className={rec.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                                {rec.netProfit < 0 ? '-' : ''}LKR {formatCurrency(Math.abs(rec.netProfit))}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic font-normal">Not Reconciled</span>
                            )}
                          </td>

                          {/* NEW: Total Combined Difference Column */}
                          <td className="px-4 py-3 text-right font-bold whitespace-nowrap">
                            {(() => {
                              if (!rec) return <span className="text-slate-300 font-normal">—</span>;
                              const sales = monthlySalesMap[dateKey];
                              if (!sales || (sales.restAmount === 0 && sales.pickmeAmount === 0)) {
                                 return <span className="text-slate-400 font-normal text-[11px]">No Qty</span>;
                              }

                              const grossCard = rec.incomeCardGross || rec.incomeCard;
                              const cashCardDiff = (rec.incomeCash + grossCard) - sales.restAmount;
                              const pickmeDiff = rec.incomePickme - sales.pickmeAmount;
                              const combinedDiff = cashCardDiff + pickmeDiff;
                              const isExact = Math.abs(combinedDiff) < 0.01;

                              return (
                                <span className={`text-xs ${
                                  isExact
                                    ? 'text-emerald-700 font-semibold'
                                    : combinedDiff > 0
                                    ? 'text-blue-700 font-bold'
                                    : 'text-rose-600 font-bold'
                                }`}>
                                  {isExact
                                    ? 'LKR 0.00'
                                    : `${combinedDiff > 0 ? '+' : '-'}LKR ${formatCurrency(Math.abs(combinedDiff))}`}
                                </span>
                              );
                            })()}
                          </td>

                          <td className="px-4 py-3 text-center">
                            {rec ? (
                              expenseMismatch ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300 shadow-sm"
                                  title={`Expenses were modified after day was saved (${expenseMismatch.diff > 0 ? '+' : ''}LKR ${formatCurrency(expenseMismatch.diff)}). Click row to review & update.`}
                                >
                                  <AlertCircle size={11} className="text-amber-700 shrink-0" /> Needs Re-save
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 size={11} /> Reconciled
                                </span>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedDate(dateKey);
                                  setActiveTab('DAILY');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors"
                              >
                                <Edit3 size={10} /> Enter Day
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* Monthly Totals Footer */}
                {!monthlyLoading && Object.keys(monthlyRecords).length > 0 && (
                  <tfoot className="border-t-2 border-slate-300 bg-slate-50">
                    <tr>
                      <td className="px-4 py-3 text-xs font-extrabold text-slate-700 uppercase tracking-wide">
                        Monthly Total
                      </td>

                      {/* Cash Total */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">Cash</span>
                          <span className="text-xs font-extrabold text-slate-800">
                            LKR {formatCurrency(monthlyAggregates.cash)}
                          </span>
                        </div>
                      </td>

                      {/* Card Total */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">Card</span>
                          <span className="text-xs font-extrabold text-slate-800">
                            LKR {formatCurrency(monthlyAggregates.card)}
                          </span>
                        </div>
                      </td>

                      {/* PickMe Total */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">PickMe</span>
                          <span className="text-xs font-extrabold text-slate-800">
                            LKR {formatCurrency(monthlyAggregates.pickme)}
                          </span>
                        </div>
                      </td>

                      {/* Total Revenue */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-emerald-500 uppercase tracking-wide">Revenue</span>
                          <span className="text-xs font-extrabold text-emerald-700">
                            LKR {formatCurrency(monthlyAggregates.totalRev)}
                          </span>
                        </div>
                      </td>

                      {/* Food Expense (Personal) Total */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-purple-500 uppercase tracking-wide">Food (Personal)</span>
                          <span className="text-xs font-extrabold text-purple-700">
                            LKR {formatCurrency(monthlyAggregates.foodPersonal || monthlyAggregates.personal || 0)}
                          </span>
                        </div>
                      </td>

                      {/* Total Expenses */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-rose-400 uppercase tracking-wide">Expenses</span>
                          <span className="text-xs font-extrabold text-rose-600">
                            LKR {formatCurrency(monthlyAggregates.totalExp)}
                          </span>
                        </div>
                      </td>

                      {/* Net Profit */}
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">Net Profit</span>
                          <span className={`text-xs font-extrabold ${monthlyAggregates.net >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                            {monthlyAggregates.net < 0 ? '-' : ''}LKR {formatCurrency(Math.abs(monthlyAggregates.net))}
                          </span>
                        </div>
                      </td>

                      {/* Blank for Difference & Status columns */}
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
