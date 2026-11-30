import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, startOfMonth, endOfMonth, addMonths, subMonths } from 'date-fns';
import { supabase } from '../lib/supabase';
import { 
  TrendingUp,
  TrendingDown, 
  AlertTriangle, 
  PackageMinus, 
  CalendarDays, 
  Wallet, 
  Boxes,
  RefreshCw,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

interface Metrics {
  total_items: number;
  total_inventory_value: number;
  low_stock_items: number;
  out_of_stock_items: number;
  expiring_items_30_days: number;
  total_supplier_outstanding: number;
}

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [activities, setActivities] = useState<any[]>([]);
  const [jatTotal, setJatTotal] = useState(0);
  const [jatUnsettled, setJatUnsettled] = useState(0);
  const [kitchenMonthTotal, setKitchenMonthTotal] = useState(0);
  const [kitchenMonthUsage, setKitchenMonthUsage] = useState(0);
  const [kitchenMonthWaste, setKitchenMonthWaste] = useState(0);
  const [kitchenDailyTotal, setKitchenDailyTotal] = useState(0);
  const [kitchenDailyUsage, setKitchenDailyUsage] = useState(0);
  const [kitchenDailyWaste, setKitchenDailyWaste] = useState(0);
  const [loading, setLoading] = useState(true);
  const [realTimeInventoryValue, setRealTimeInventoryValue] = useState(0);
  const [lowStockCount, setLowStockCount] = useState<number>(0);
  const [trueProfit, setTrueProfit] = useState<number>(0);
  const [trueProfitBreakdown, setTrueProfitBreakdown] = useState({ opProfit: 0, home: 0, settled: 0 });

  // Calendar Tracker State
  const [calendarMonth, setCalendarMonth] = useState<Date>(new Date());
  const [calendarData, setCalendarData] = useState<Record<string, { hasKitchen: boolean; hasJat: boolean }>>({});
  const [calendarLoading, setCalendarLoading] = useState(false);

  const fetchCalendarData = async (targetMonth: Date) => {
    setCalendarLoading(true);
    try {
      const year = targetMonth.getFullYear();
      const month = targetMonth.getMonth();
      const monthStart = new Date(year, month, 1, 0, 0, 0).toISOString();
      const monthEnd = new Date(year, month + 1, 0, 23, 59, 59, 999).toISOString();

      const { data: reasonsData } = await supabase
        .from('movement_reasons')
        .select('id, name')
        .in('name', ['JAT', 'Kitchen Usage']);

      const jatReason = reasonsData?.find(r => r.name === 'JAT');
      const kitchenReason = reasonsData?.find(r => r.name === 'Kitchen Usage');

      // Fetch ONLY item Stock Movements for the target month
      let movements: any[] = [];
      let fetchMore = true;
      let from = 0;
      const step = 1000;

      while (fetchMore) {
        let query = supabase
          .from('stock_movements')
          .select('created_at, reason_id')
          .eq('type', 'STOCK_OUT')
          .gte('created_at', monthStart)
          .lte('created_at', monthEnd);

        const { data: chunk, error } = await query
          .order('created_at', { ascending: false })
          .range(from, from + step - 1);

        if (error || !chunk || chunk.length === 0) {
          fetchMore = false;
        } else {
          movements = [...movements, ...chunk];
          from += step;
          if (chunk.length < step) fetchMore = false;
        }
      }

      const dayMap: Record<string, { hasKitchen: boolean; hasJat: boolean }> = {};

      if (movements) {
        movements.forEach(m => {
          const dateStr = format(new Date(m.created_at), 'yyyy-MM-dd');
          if (!dayMap[dateStr]) dayMap[dateStr] = { hasKitchen: false, hasJat: false };
          if (jatReason && m.reason_id === jatReason.id) dayMap[dateStr].hasJat = true;
          if (kitchenReason && m.reason_id === kitchenReason.id) dayMap[dateStr].hasKitchen = true;
        });
      }

      setCalendarData(dayMap);
    } catch (err) {
      console.error('Error fetching calendar data in dashboard:', err);
    } finally {
      setCalendarLoading(false);
    }
  };

  useEffect(() => {
    fetchCalendarData(calendarMonth);
  }, [calendarMonth]);

  const fetchDashboardData = async () => {
    setLoading(true);
    try {
      // Fetch Dashboard Metrics
      const { data: metricsData, error: metricsErr } = await supabase
        .from('dashboard_metrics_view')
        .select('*')
        .single();

      if (!metricsErr && metricsData) {
        setMetrics(metricsData as Metrics);
      }

      // Manually calculate true Total Inventory Value in real-time
      const { data: batchesData } = await supabase
        .from('batches')
        .select('available_qty, inventory_items!inner(cost_price, status)')
        .eq('status', 'ACTIVE')
        .gt('available_qty', 0);
        
      if (batchesData) {
        const trueTotalValue = batchesData.reduce((sum, b: any) => {
          if (b.inventory_items?.status === 'ACTIVE') {
            return sum + ((Number(b.available_qty) || 0) * (Number(b.inventory_items.cost_price) || 0));
          }
          return sum;
        }, 0);
        setRealTimeInventoryValue(trueTotalValue);
      }

      // Fetch Low Stock Count matching Reorder Levels management page
      const { data: invItems } = await supabase
        .from('inventory_items')
        .select(`
          id, reorder_level, status,
          batches ( id, available_qty, status )
        `)
        .eq('status', 'ACTIVE');

      if (invItems) {
        let lowCount = 0;
        invItems.forEach(item => {
          const rol = Number(item.reorder_level) || 0;
          if (rol > 0) {
            const currentStock = (item.batches || [])
              .filter((b: any) => b.status === 'ACTIVE')
              .reduce((sum: number, b: any) => sum + (Number(b.available_qty) || 0), 0);
            if (currentStock <= rol) {
              lowCount++;
            }
          }
        });
        setLowStockCount(lowCount);
      }

      // Fetch JAT & Kitchen Stats
      const { data: reasonsData } = await supabase.from('movement_reasons').select('id, name').in('name', ['JAT', 'Kitchen Usage', 'Wastage', 'Damaged', 'Expired']);
      if (reasonsData) {
        const jatReason = reasonsData.find(r => r.name === 'JAT');
        const kitchenUsageReason = reasonsData.find(r => r.name === 'Kitchen Usage');
        const wasteReasonIds = reasonsData.filter(r => ['Wastage', 'Damaged', 'Expired'].includes(r.name)).map(r => r.id);
        const allKitchenReasonIds = [kitchenUsageReason?.id, ...wasteReasonIds].filter(Boolean) as string[];

        const now = new Date();
        const todayStr = format(now, 'yyyy-MM-dd');
        const monthStartStr = format(startOfMonth(now), 'yyyy-MM-dd');
        const monthEndStr = format(endOfMonth(now), 'yyyy-MM-dd');
        const monthStartIso = startOfMonth(now).toISOString();

        // Fetch True Net Profit for current month matching Personal Expenses page
        const [{ data: pnlSummaryData }, { data: personalExpensesData }] = await Promise.all([
          supabase
            .from('expenses')
            .select('description')
            .eq('expense_type', 'DAILY_PNL_SUMMARY')
            .gte('date', monthStartStr)
            .lte('date', monthEndStr),
          supabase
            .from('expenses')
            .select('total_amount, expense_type, description, status')
            .in('expense_type', ['PERSONAL_HOME', 'PERSONAL_OVIN', 'PERSONAL_HNB_OVIN', 'PERSONAL_BOC_OVIN'])
            .gte('date', monthStartStr)
            .lte('date', monthEndStr)
        ]);

        let totalOpProfit = 0;
        (pnlSummaryData || []).forEach(row => {
          try {
            const p = JSON.parse(row.description || '{}');
            totalOpProfit += (Number(p.netProfit || 0) + (Number(p.expensePersonal) || 0));
          } catch (e) {}
        });

        let totalHome = 0;
        let totalSettled = 0;
        (personalExpensesData || []).forEach(row => {
          const amt = Number(row.total_amount) || 0;
          let desc: any = {};
          try { desc = JSON.parse(row.description || '{}'); } catch (e) {}
          const pType = desc.person_type || (
            row.expense_type === 'PERSONAL_HOME' ? 'HOME' : 
            row.expense_type === 'PERSONAL_HNB_OVIN' ? 'HNB_OVIN' : 
            row.expense_type === 'PERSONAL_BOC_OVIN' ? 'BOC_OVIN' : 'OVIN'
          );
          const isSettled = Boolean(desc.is_settled || row.status === 'PAID');

          if (pType === 'HOME') {
            totalHome += amt;
          } else {
            if (isSettled) totalSettled += amt;
          }
        });

        const calculatedTrueProfit = totalOpProfit - totalHome + totalSettled;
        setTrueProfit(calculatedTrueProfit);
        setTrueProfitBreakdown({
          opProfit: totalOpProfit,
          home: totalHome,
          settled: totalSettled
        });

        // 1. Fetch JAT movements (auto-paginate so all rows are fetched without 1,000 limit cutoff)
        let totalJat = 0;
        if (jatReason) {
          let fetchMoreJat = true;
          let fromJat = 0;
          const stepJat = 1000;
          while (fetchMoreJat) {
            const { data: chunk, error: jatErr } = await supabase
              .from('stock_movements')
              .select('quantity, cost_price')
              .eq('type', 'STOCK_OUT')
              .eq('reason_id', jatReason.id)
              .range(fromJat, fromJat + stepJat - 1);

            if (jatErr || !chunk || chunk.length === 0) {
              fetchMoreJat = false;
            } else {
              chunk.forEach(row => {
                totalJat += (Number(row.quantity) || 0) * (Number(row.cost_price) || 0);
              });
              fromJat += stepJat;
              if (chunk.length < stepJat) fetchMoreJat = false;
            }
          }
        }

        // 2. Fetch JAT purchases (auto-paginate so all rows are fetched without 1,000 limit cutoff)
        let fromJatDp = 0;
        let moreJatDp = true;
        while (moreJatDp) {
          const { data: dpChunk, error: dpErr } = await supabase
            .from('daily_purchases')
            .select('total_cost')
            .eq('department', 'JAT')
            .range(fromJatDp, fromJatDp + 1000 - 1);

          if (dpErr || !dpChunk || dpChunk.length === 0) {
            moreJatDp = false;
          } else {
            dpChunk.forEach(row => {
              totalJat += Number(row.total_cost || 0);
            });
            fromJatDp += 1000;
            if (dpChunk.length < 1000) moreJatDp = false;
          }
        }

        // 3. Fetch JAT transport costs (auto-paginate so all rows are fetched without 1,000 limit cutoff)
        let fromJatTc = 0;
        let moreJatTc = true;
        while (moreJatTc) {
          const { data: tcChunk, error: tcErr } = await supabase
            .from('transportation_costs')
            .select('cost')
            .eq('department', 'JAT')
            .range(fromJatTc, fromJatTc + 1000 - 1);

          if (tcErr || !tcChunk || tcChunk.length === 0) {
            moreJatTc = false;
          } else {
            tcChunk.forEach(row => {
              totalJat += Number(row.cost || 0);
            });
            fromJatTc += 1000;
            if (tcChunk.length < 1000) moreJatTc = false;
          }
        }

        // 4. Fetch Kitchen movements for current month, JAT settlements, JAT expenses, and Kitchen purchases/transport
        const [ 
          { data: settledJatData }, 
          { data: kitchenMoves }, 
          { data: kitchenDailyPurchases }, 
          { data: kitchenTransCosts }, 
          { data: jatExpenses } 
        ] = await Promise.all([
          supabase.from('jat_settlements').select('amount').neq('status', 'BOUNCED'),
          allKitchenReasonIds.length > 0
            ? supabase
                .from('stock_movements')
                .select('quantity, cost_price, created_at, reason_id')
                .eq('type', 'STOCK_OUT')
                .in('reason_id', allKitchenReasonIds)
                .gte('created_at', monthStartIso)
            : Promise.resolve({ data: [] }),
          supabase.from('daily_purchases').select('total_cost, department, date').eq('department', 'KITCHEN').gte('date', monthStartStr),
          supabase.from('transportation_costs').select('cost, department, date').eq('department', 'KITCHEN').gte('date', monthStartStr),
          supabase.from('expenses').select('total_amount').eq('category', 'JAT')
        ]);
        
        const settled = settledJatData?.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) || 0;
        
        // Add JAT expenses to totalJat
        if (jatExpenses) {
          totalJat += jatExpenses
            .reduce((sum, exp) => sum + (Number(exp.total_amount) || 0), 0);
        }

        setJatTotal(totalJat);
        setJatUnsettled(Math.max(0, Math.round((totalJat - settled) * 100) / 100));

        let mUsageKitchen = 0;
        let mWasteKitchen = 0;
        let dUsageKitchen = 0;
        let dWasteKitchen = 0;

        if (kitchenMoves) {
          kitchenMoves.forEach(m => {
            const cost = Number(m.quantity) * Number(m.cost_price);
            const moveDateStr = format(new Date(m.created_at), 'yyyy-MM-dd');
            const isWaste = wasteReasonIds.includes(m.reason_id);

            if (moveDateStr >= monthStartStr) {
              if (isWaste) mWasteKitchen += cost;
              else mUsageKitchen += cost;
            }
            if (moveDateStr === todayStr) {
              if (isWaste) dWasteKitchen += cost;
              else dUsageKitchen += cost;
            }
          });
        }
        
        if (kitchenDailyPurchases) {
          kitchenDailyPurchases.forEach(dp => {
            const cost = Number(dp.total_cost) || 0;
            if (dp.date >= monthStartStr) mUsageKitchen += cost;
            if (dp.date === todayStr) dUsageKitchen += cost;
          });
        }
        
        if (kitchenTransCosts) {
          kitchenTransCosts.forEach(tc => {
            const cost = Number(tc.cost) || 0;
            if (tc.date >= monthStartStr) mUsageKitchen += cost;
            if (tc.date === todayStr) dUsageKitchen += cost;
          });
        }

        setKitchenMonthUsage(mUsageKitchen);
        setKitchenMonthWaste(mWasteKitchen);
        setKitchenMonthTotal(mUsageKitchen + mWasteKitchen);

        setKitchenDailyUsage(dUsageKitchen);
        setKitchenDailyWaste(dWasteKitchen);
        setKitchenDailyTotal(dUsageKitchen + dWasteKitchen);
      }

      const { data: moves, error: moveErr } = await supabase
        .from('stock_movements')
        .select(`
          id,
          movement_number,
          type,
          quantity,
          created_at,
          inventory_items ( name, base_unit:units!inventory_items_base_unit_id_fkey ( abbreviation ) )
        `)
        .order('created_at', { ascending: false })
        .limit(10);

      if (!moveErr && moves) {
        setActivities(moves);
      }
    } catch (err) {
      console.error('Error fetching dashboard content:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  if (loading && !metrics) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  const statCards = [
    {
      title: 'Total Items Cataloged',
      value: metrics?.total_items || 0,
      icon: <Boxes size={24} className="text-blue-500" />,
      bg: 'bg-blue-50 border-blue-100',
    },
    {
      title: 'Total Inventory Value',
      value: `LKR ${Number(realTimeInventoryValue).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}`,
      icon: <TrendingUp size={24} className="text-green-500" />,
      bg: 'bg-green-50 border-green-100',
    },
    {
      title: 'Low Stock Alerts',
      value: lowStockCount,
      subtitle: (
        <span className="text-[11px] text-amber-700 font-medium flex items-center gap-1 pt-0.5">
          Items below reorder level (Click to view)
        </span>
      ),
      icon: <AlertTriangle size={24} className="text-amber-500" />,
      bg: 'bg-amber-50 border-amber-100',
      onClick: () => navigate('/reorder-levels?filter=NEEDS_REORDER'),
    },
    {
      title: 'Out of Stock Items',
      value: metrics?.out_of_stock_items || 0,
      icon: <PackageMinus size={24} className="text-rose-500" />,
      bg: 'bg-rose-50 border-rose-100',
    },
    {
      title: 'True Net Profit (Month)',
      value: `LKR ${Number(trueProfit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      subtitle: (
        <div className="text-[11px] text-slate-500 font-medium flex flex-wrap items-center gap-1.5 pt-0.5">
          <span>Op: LKR {Number(trueProfitBreakdown.opProfit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          <span>•</span>
          <span className="text-purple-600 font-semibold">Home: -{Number(trueProfitBreakdown.home).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          <span>•</span>
          <span className="text-emerald-600 font-semibold">Settled: +{Number(trueProfitBreakdown.settled).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
      ),
      icon: <TrendingUp size={24} className={trueProfit >= 0 ? "text-emerald-600" : "text-rose-600"} />,
      bg: trueProfit >= 0 ? 'bg-emerald-50 border-emerald-100' : 'bg-rose-50 border-rose-100',
      onClick: () => navigate('/personal-expenses'),
    },
    {
      title: 'Supplier Balance Outstanding',
      value: `LKR ${Number(metrics?.total_supplier_outstanding || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      icon: <Wallet size={24} className="text-indigo-500" />,
      bg: 'bg-indigo-50 border-indigo-100',
    },
    {
      title: 'JAT Unsettled Balance',
      value: `LKR ${jatUnsettled.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      icon: <AlertTriangle size={24} className="text-pink-500" />,
      bg: 'bg-pink-50 border-pink-100',
    },
    {
      title: 'Kitchen Cost (Month)',
      value: `LKR ${kitchenMonthTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      subtitle: (
        <div className="text-[11px] text-slate-500 font-medium flex flex-wrap items-center gap-1.5 pt-0.5">
          <span>Usage: LKR {kitchenMonthUsage.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          <span>•</span>
          <span className={kitchenMonthWaste > 0 ? 'text-rose-600 font-bold' : 'text-slate-400'}>
            Waste: LKR {kitchenMonthWaste.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      ),
      icon: <TrendingDown size={24} className="text-sky-500" />,
      bg: 'bg-sky-50 border-sky-100',
    },
    {
      title: 'Kitchen Cost (Today)',
      value: `LKR ${kitchenDailyTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      subtitle: (
        <div className="text-[11px] text-slate-500 font-medium flex flex-wrap items-center gap-1.5 pt-0.5">
          <span>Usage: LKR {kitchenDailyUsage.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          <span>•</span>
          <span className={kitchenDailyWaste > 0 ? 'text-rose-600 font-bold' : 'text-slate-400'}>
            Waste: LKR {kitchenDailyWaste.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      ),
      icon: <TrendingDown size={24} className="text-cyan-500" />,
      bg: 'bg-cyan-50 border-cyan-100',
    }
  ];

  return (
    <div className="space-y-6 pb-20">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 tracking-tight">System Summary</h2>
          <p className="text-sm text-slate-500">Real-time status overview of Sigiri Catering and Food Centre inventory</p>
        </div>
        <button 
          onClick={fetchDashboardData}
          className="flex items-center space-x-2 px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold rounded-xl text-sm transition-all"
        >
          <RefreshCw size={16} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {statCards.map((card, idx) => {
          const isClickable = Boolean((card as any).onClick);
          const isProfitCard = card.title.includes('True Net Profit');
          return (
            <div 
              key={idx} 
              onClick={(card as any).onClick}
              className={`p-6 rounded-2xl border flex items-center justify-between shadow-sm card-shadow bg-white ${card.bg} ${
                isClickable ? 'cursor-pointer hover:shadow-md transition-all active:scale-[0.99] hover:border-slate-300' : ''
              }`}
            >
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{card.title}</p>
                <h3 className={`text-xl font-extrabold ${isProfitCard ? (trueProfit >= 0 ? 'text-emerald-700' : 'text-rose-700') : 'text-slate-800'}`}>
                  {card.value}
                </h3>
                {(card as any).subtitle}
              </div>
              <div className="p-3 bg-white rounded-xl shadow-sm border border-slate-50 shrink-0 self-start mt-1">
                {card.icon}
              </div>
            </div>
          );
        })}
      </div>

      {/* Daily Stock-Out Tracker Calendar (Kitchen & JAT) */}
      <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm card-shadow space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="font-bold text-slate-800 flex items-center gap-2 text-base">
              <CalendarDays className="text-primary" size={20} />
              <span>Daily Stock-Out Tracker (Kitchen & JAT)</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">Track daily completed or missed stock-out entries</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Legend */}
            <div className="flex items-center gap-3 text-xs bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200/60">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
                <span className="font-semibold text-slate-600">Done</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block"></span>
                <span className="font-semibold text-slate-600">Not Done</span>
              </div>
            </div>

            {/* Month Navigation */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setCalendarMonth(prev => subMonths(prev, 1))}
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded-lg transition-all"
                title="Previous Month"
              >
                <ChevronLeft size={16} />
              </button>

              <span className="px-2.5 text-xs font-bold text-slate-800 min-w-[110px] text-center">
                {format(calendarMonth, 'MMMM yyyy')}
              </span>

              <button
                type="button"
                onClick={() => setCalendarMonth(prev => addMonths(prev, 1))}
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded-lg transition-all"
                title="Next Month"
              >
                <ChevronRight size={16} />
              </button>

              {format(calendarMonth, 'yyyy-MM') !== format(new Date(), 'yyyy-MM') && (
                <button
                  type="button"
                  onClick={() => setCalendarMonth(new Date())}
                  className="px-2 py-1 text-[11px] font-bold text-primary hover:bg-white rounded-lg transition-all border-l border-slate-200 ml-1"
                >
                  This Month
                </button>
              )}
            </div>
          </div>
        </div>

        {calendarLoading ? (
          <div className="flex items-center justify-center py-12">
            <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Weekday headers */}
            <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(dayName => (
                <div key={dayName} className="text-xs font-extrabold text-slate-400 uppercase tracking-wider py-1">
                  {dayName}
                </div>
              ))}
            </div>

            {/* Calendar Day Cells */}
            {(() => {
              const start = startOfMonth(calendarMonth);
              const end = endOfMonth(calendarMonth);
              const startDayOfWeek = start.getDay();
              const totalDays = end.getDate();

              return (
                <div className="grid grid-cols-7 gap-1 sm:gap-2.5">
                  {/* Blank offset days */}
                  {Array.from({ length: startDayOfWeek }).map((_, idx) => (
                    <div key={`blank-${idx}`} className="p-2 rounded-xl bg-slate-50/40 border border-transparent min-h-[80px] hidden sm:block" />
                  ))}

                  {/* Days in Month */}
                  {Array.from({ length: totalDays }).map((_, idx) => {
                    const dayNum = idx + 1;
                    const dateObj = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), dayNum);
                    const dateStr = format(dateObj, 'yyyy-MM-dd');
                    const todayStr = format(new Date(), 'yyyy-MM-dd');
                    const isFuture = dateStr > todayStr;
                    const isCurrentDay = dateStr === todayStr;

                    const dayStatus = calendarData[dateStr] || { hasKitchen: false, hasJat: false };
                    const hasKitchen = dayStatus.hasKitchen;
                    const hasJat = dayStatus.hasJat;

                    return (
                      <div
                        key={dateStr}
                        className={`p-2 rounded-xl border flex flex-col justify-between min-h-[80px] sm:min-h-[85px] transition-all ${
                          isCurrentDay
                            ? 'border-primary ring-2 ring-primary/20 bg-blue-50/20 shadow-sm'
                            : isFuture
                              ? 'border-slate-100 bg-slate-50/30'
                              : 'border-slate-200 bg-white hover:shadow-sm'
                        }`}
                      >
                        <div className="flex justify-between items-center mb-1.5">
                          <span className={`text-xs font-bold ${isCurrentDay ? 'text-primary font-black' : isFuture ? 'text-slate-300' : 'text-slate-700'}`}>
                            {dayNum}
                          </span>
                          {isCurrentDay && (
                            <span className="text-[9px] font-extrabold uppercase px-1 py-0.2 bg-primary text-white rounded">
                              Today
                            </span>
                          )}
                        </div>

                        {!isFuture ? (
                          <div className="flex flex-col gap-1">
                            {/* Kitchen Badge */}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-bold text-center transition-colors ${
                                hasKitchen
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : 'bg-rose-100 text-rose-800 border border-rose-300'
                              }`}
                            >
                              Kitchen
                            </span>

                            {/* JAT Badge */}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-bold text-center transition-colors ${
                                hasJat
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : 'bg-rose-100 text-rose-800 border border-rose-300'
                              }`}
                            >
                              JAT
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1 opacity-25">
                            <span className="px-1.5 py-0.5 rounded text-[10px] text-center text-slate-400 border border-slate-100 bg-slate-50">
                              Kitchen
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] text-center text-slate-400 border border-slate-100 bg-slate-50">
                              JAT
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm card-shadow space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <h3 className="font-bold text-slate-800">Recent Stock Movements</h3>
        </div>
        <div className="divide-y divide-slate-100">
          {activities.length === 0 ? (
            <p className="text-slate-400 text-sm py-4">No recent stock movements found.</p>
          ) : (
            activities.map((move) => (
              <div key={move.id} className="py-3.5 flex items-center justify-between first:pt-0 last:pb-0">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-800">{move.inventory_items?.name}</p>
                  <div className="flex items-center space-x-2 text-xs text-slate-400 font-medium">
                    <span>{move.movement_number}</span>
                    <span>•</span>
                    <span>{new Date(move.created_at).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold uppercase
                    ${move.type === 'STOCK_IN' ? 'bg-green-50 text-green-700' : ''}
                    ${move.type === 'STOCK_OUT' ? 'bg-rose-50 text-rose-700' : ''}
                    ${move.type === 'ADJUSTMENT' ? 'bg-amber-50 text-amber-700' : ''}
                  `}>
                    {move.type === 'STOCK_IN' ? (
                      <span className="flex items-center gap-1"><TrendingUp size={12}/> IN: {move.quantity} {move.inventory_items?.base_unit?.abbreviation}</span>
                    ) : move.type === 'STOCK_OUT' ? (
                      <span className="flex items-center gap-1"><TrendingDown size={12}/> OUT: {move.quantity} {move.inventory_items?.base_unit?.abbreviation}</span>
                    ) : (
                      <span>{move.quantity} {move.inventory_items?.base_unit?.abbreviation}</span>
                    )}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
export default Dashboard;

