import { useCallback, useEffect, useState } from 'react';
import {
  Bot, Send, TrendingUp, DollarSign, ShieldCheck, MessageCircle, Download,
  Plus, Trash2, Sparkles, Clock, IndianRupee, CheckCircle2, FileText,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/context/ToastContext';
import { formatCurrency, timeAgo } from '@/lib/format';
import {
  askGeminiAdminAgent,
  buildDailyWhatsAppReport,
  downloadGraphicalSvgReport,
  forecastNext7Days,
  generateAiInsights,
  getShiftBreakdown,
  isGeminiConfigured,
  type AiAnalyticsData,
} from '@/lib/aiAnalytics';

export default function AdminAiAgentTab() {
  const { notify } = useToast();
  const [days, setDays] = useState<7 | 14 | 30>(30);
  const [data, setData] = useState<AiAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  const [whatsappInput, setWhatsappInput] = useState('');
  const [savingWa, setSavingWa] = useState(false);

  // AI Chat
  const [question, setQuestion] = useState('');
  const [askingAi, setAskingAi] = useState(false);
  const geminiReady = isGeminiConfigured();
  const [chat, setChat] = useState<{ role: 'ai' | 'admin'; text: string }[]>([
    {
      role: 'ai',
      text: geminiReady
        ? 'Hello Admin! Gemini AI is connected and payment-isolated. Ask me about today\'s P&L, morning-to-evening sales, top dishes, expenses, or 7-day demand forecasts.'
        : 'Hello Admin! I am your payment-isolated AI Analytics Agent. Ask me about today\'s P&L, morning-to-evening sales, top dishes, expenses, or 7-day demand forecasts.',
    },
  ]);

  // Expense form with explicit confirmation
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<'ingredients' | 'staff' | 'utilities' | 'rent' | 'marketing' | 'other'>('ingredients');
  const [expAmount, setExpAmount] = useState('');
  const [confirmingExp, setConfirmingExp] = useState(false);
  const [savingExp, setSavingExp] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    const { data: res, error } = await supabase.rpc('get_admin_ai_analytics', { p_days: days });
    if (!error && res) {
      const parsed = res as AiAnalyticsData;
      setData(parsed);
      setWhatsappInput(parsed.whatsapp_number || '');
      setLoading(false);
      return;
    }

    // Fallback: build analytics directly from orders & order_items if migration isn't applied yet
    const since = new Date();
    since.setDate(since.getDate() - (days - 1));
    const { data: ords } = await supabase
      .from('orders')
      .select('id, status, payment_status, grand_total, created_at, order_items(name, quantity, price)')
      .gte('created_at', since.toISOString())
      .order('created_at', { ascending: false })
      .limit(500);

    const rows = (ords ?? []) as {
      id: string;
      status: string;
      payment_status: string;
      grand_total: number;
      created_at: string;
      order_items?: { name: string; quantity: number; price: number }[];
    }[];

    const todayStr = new Date().toISOString().slice(0, 10);
    const activeRows = rows.filter((r) => r.status !== 'cancelled');
    const paidRows = activeRows.filter((r) => r.payment_status === 'paid');
    const todayRows = activeRows.filter((r) => r.created_at.slice(0, 10) === todayStr);
    const todayPaid = todayRows.filter((r) => r.payment_status === 'paid');

    const today_hourly = Array.from({ length: 18 }, (_, i) => {
      const hr = i + 6;
      const hrRows = todayRows.filter((r) => new Date(r.created_at).getHours() === hr);
      return {
        hour: hr,
        orders: hrRows.length,
        revenue: hrRows.filter((r) => r.payment_status === 'paid').reduce((s, r) => s + Number(r.grand_total), 0),
      };
    });

    const daily_series = Array.from({ length: days }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (days - 1 - i));
      const dt = d.toISOString().slice(0, 10);
      const dRows = rows.filter((r) => r.created_at.slice(0, 10) === dt);
      const rev = dRows.filter((r) => r.status !== 'cancelled' && r.payment_status === 'paid').reduce((s, r) => s + Number(r.grand_total), 0);
      return {
        date: dt,
        orders: dRows.filter((r) => r.status !== 'cancelled').length,
        cancelled: dRows.filter((r) => r.status === 'cancelled').length,
        revenue: rev,
        expenses: 0,
        profit: rev,
      };
    });

    const dishMap: Record<string, { name: string; qty: number; revenue: number }> = {};
    activeRows.forEach((r) => {
      (r.order_items ?? []).forEach((oi) => {
        if (!dishMap[oi.name]) dishMap[oi.name] = { name: oi.name, qty: 0, revenue: 0 };
        dishMap[oi.name].qty += Number(oi.quantity) || 0;
        dishMap[oi.name].revenue += (Number(oi.quantity) || 0) * (Number(oi.price) || 0);
      });
    });

    setData({
      whatsapp_number: '919347722858',
      summary: {
        today_revenue: todayPaid.reduce((s, r) => s + Number(r.grand_total), 0),
        today_orders: todayRows.length,
        today_expenses: 0,
        period_revenue: paidRows.reduce((s, r) => s + Number(r.grand_total), 0),
        period_orders: activeRows.length,
        period_expenses: 0,
        pending_orders: activeRows.filter((r) => r.payment_status === 'pending').length,
        available_menu_count: 0,
      },
      today_hourly,
      daily_series,
      top_dishes: Object.values(dishMap).sort((a, b) => b.qty - a.qty).slice(0, 10),
      expenses: [],
      audit_logs: [],
    });
    setWhatsappInput('919347722858');
    setLoading(false);
  }, [days]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleSaveWhatsapp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingWa(true);
    const { data: saved, error } = await supabase.rpc('set_admin_whatsapp', { p_phone: whatsappInput });
    setSavingWa(false);
    if (error || !saved) {
      notify('Enter a valid 10–15 digit WhatsApp number with country code.', 'error');
      return;
    }
    setWhatsappInput(String(saved));
    notify('Verified Admin WhatsApp number updated.', 'success');
    void loadAnalytics();
  };

  const handleSendWhatsAppReport = async () => {
    if (!data) return;
    const target = data.whatsapp_number.replace(/\D/g, '');
    if (!target) {
      notify('Set a verified Admin WhatsApp number first.', 'error');
      return;
    }
    const msg = buildDailyWhatsAppReport(data);
    await supabase.rpc('log_admin_ai_action', {
      p_action: 'send_whatsapp_report',
      p_details: { today_orders: data.summary.today_orders, today_revenue: data.summary.today_revenue },
    });
    window.open(`https://wa.me/${target}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
    notify('Daily graphical summary opened in WhatsApp.', 'success');
    void loadAnalytics();
  };

  const handleAskAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !question.trim() || askingAi) return;
    const q = question.trim();
    setQuestion('');
    setChat((prev) => [...prev, { role: 'admin', text: q }]);
    setAskingAi(true);
    const { text: answer, source } = await askGeminiAdminAgent(q, data);
    setAskingAi(false);
    setChat((prev) => [...prev, { role: 'ai', text: answer }]);
    await supabase.rpc('log_admin_ai_action', {
      p_action: 'ai_query',
      p_details: { query: q.slice(0, 120), source },
    });
  };

  const handleAddExpense = async () => {
    const parsed = Number(expAmount);
    if (!expTitle.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      notify('Enter a valid expense title and amount.', 'error');
      return;
    }
    setSavingExp(true);
    const { error } = await supabase.rpc('add_expense', {
      p_title: expTitle.trim(),
      p_category: expCategory,
      p_amount: parsed,
    });
    setSavingExp(false);
    setConfirmingExp(false);
    if (error) {
      notify('Could not record expense.', 'error');
      return;
    }
    setExpTitle('');
    setExpAmount('');
    notify('Expense recorded & audited.', 'success');
    void loadAnalytics();
  };

  const handleDeleteExpense = async (id: string) => {
    if (!confirm('Delete this expense entry?')) return;
    const { error } = await supabase.rpc('delete_expense', { p_expense_id: id });
    if (error) {
      notify('Failed to delete expense.', 'error');
      return;
    }
    notify('Expense removed.', 'success');
    void loadAnalytics();
  };

  if (loading || !data) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-brand-500 animate-spin" />
      </div>
    );
  }

  const { summary, today_hourly, daily_series, expenses, audit_logs } = data;
  const todayProfit = Number(summary.today_revenue) - Number(summary.today_expenses);
  const periodProfit = Number(summary.period_revenue) - Number(summary.period_expenses);
  const shifts = getShiftBreakdown(today_hourly);
  const { points: forecast, trendPct } = forecastNext7Days(daily_series);
  const insights = generateAiInsights(data);

  const maxHourRev = Math.max(...today_hourly.map((h) => Number(h.revenue)), 1);
  const recent14 = daily_series.slice(-14);
  const maxDailyVal = Math.max(...recent14.map((d) => Math.max(Number(d.revenue), Number(d.expenses))), 1);

  return (
    <div className="space-y-6">
      {/* Security & WhatsApp Control Bar */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-semibold text-zinc-900 dark:text-white text-sm flex items-center gap-2">
              Smart AI Analytics Agent
              <span className="px-2 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-medium">
                {geminiReady ? 'Gemini AI · Payment-Isolated' : 'Payment-Isolated · Admin Only'}
              </span>
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Analyzes real database records only. Never accesses payment gateways, credentials, or transaction execution.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-zinc-100 dark:bg-zinc-800 p-0.5">
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                  days === d ? 'bg-brand-500 text-white' : 'text-zinc-600 dark:text-zinc-300'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          <form onSubmit={handleSaveWhatsapp} className="flex items-center gap-1.5">
            <input
              value={whatsappInput}
              onChange={(e) => setWhatsappInput(e.target.value)}
              placeholder="919876543210"
              className="w-36 px-2.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs font-mono text-zinc-900 dark:text-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={savingWa}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-semibold"
            >
              {savingWa ? '...' : 'Save WA'}
            </button>
          </form>

          <button
            onClick={() => void handleSendWhatsAppReport()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#25D366] text-white text-xs font-semibold hover:opacity-90 transition"
          >
            <MessageCircle className="w-3.5 h-3.5" /> Daily WhatsApp Report
          </button>

          <button
            onClick={() => downloadGraphicalSvgReport(data)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs font-semibold hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
          >
            <Download className="w-3.5 h-3.5" /> SVG Graph
          </button>
        </div>
      </div>

      {/* P&L KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Today Revenue', value: formatCurrency(Number(summary.today_revenue)), sub: `${summary.today_orders} orders`, icon: IndianRupee, color: 'from-emerald-400 to-emerald-600' },
          { label: 'Today Expenses', value: formatCurrency(Number(summary.today_expenses)), sub: 'Logged costs', icon: DollarSign, color: 'from-rose-400 to-rose-600' },
          { label: `Today Net ${todayProfit >= 0 ? 'Profit' : 'Loss'}`, value: formatCurrency(Math.abs(todayProfit)), sub: todayProfit >= 0 ? 'Positive' : 'Loss', icon: TrendingUp, color: todayProfit >= 0 ? 'from-brand-400 to-brand-600' : 'from-rose-500 to-red-700' },
          { label: `${days}d Net Profit`, value: formatCurrency(periodProfit), sub: `${trendPct >= 0 ? `+${trendPct}%` : `${trendPct}%`} vs prior 7d`, icon: Sparkles, color: 'from-sky-400 to-sky-600' },
        ].map((k, i) => (
          <div key={i} className="bg-white dark:bg-zinc-900 rounded-2xl p-4 border border-zinc-200 dark:border-zinc-800">
            <div className={`w-9 h-9 rounded-xl bg-gradient-to-br ${k.color} flex items-center justify-center mb-2.5`}>
              <k.icon className="w-4 h-4 text-white" />
            </div>
            <p className="text-xl font-bold text-zinc-900 dark:text-white">{k.value}</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{k.label} · {k.sub}</p>
          </div>
        ))}
      </div>

      {/* Morning-to-Evening Chart + 14d Revenue vs Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-semibold text-sm text-zinc-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-brand-500" />
              Today: Morning to Evening (6 AM – 11 PM)
            </h4>
            <span className="text-[11px] text-zinc-400">
              AM: {formatCurrency(shifts.morning.revenue)} · PM: {formatCurrency(shifts.afternoon.revenue + shifts.evening.revenue)}
            </span>
          </div>
          <div className="flex items-end gap-1 h-40">
            {today_hourly.map((h) => (
              <div key={h.hour} className="flex-1 flex flex-col items-center gap-1 group relative">
                <div className="absolute -top-7 opacity-0 group-hover:opacity-100 transition pointer-events-none whitespace-nowrap text-[10px] bg-zinc-900 text-white px-1.5 py-0.5 rounded z-10">
                  {h.hour}:00 · {h.orders} ord · {formatCurrency(Number(h.revenue))}
                </div>
                <div
                  className="w-full rounded-t bg-gradient-to-t from-brand-600 to-brand-400 min-h-[3px]"
                  style={{ height: `${(Number(h.revenue) / maxHourRev) * 100}%` }}
                />
                <span className="text-[9px] text-zinc-400">{h.hour % 3 === 0 ? `${h.hour}` : ''}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-semibold text-sm text-zinc-900 dark:text-white">Revenue vs Expenses (Last 14 Days)</h4>
            <div className="flex gap-3 text-[11px] text-zinc-400">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Revenue</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500" /> Expenses</span>
            </div>
          </div>
          <div className="flex items-end gap-1.5 h-40">
            {recent14.map((d) => (
              <div key={d.date} className="flex-1 flex items-end justify-center gap-0.5 h-full group relative">
                <div className="absolute -top-8 opacity-0 group-hover:opacity-100 transition pointer-events-none whitespace-nowrap text-[10px] bg-zinc-900 text-white px-1.5 py-0.5 rounded z-10">
                  {d.date}: Rev {formatCurrency(Number(d.revenue))} / Exp {formatCurrency(Number(d.expenses))}
                </div>
                <div
                  className="w-1/2 rounded-t bg-emerald-500 min-h-[3px]"
                  style={{ height: `${(Number(d.revenue) / maxDailyVal) * 100}%` }}
                />
                <div
                  className="w-1/2 rounded-t bg-rose-500 min-h-[3px]"
                  style={{ height: `${(Number(d.expenses) / maxDailyVal) * 100}%` }}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* AI Insights + 7-Day Forecast + Interactive AI Chat */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800 space-y-4">
          <h4 className="font-semibold text-sm text-zinc-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-500" /> AI Business Insights & 7-Day Forecast
          </h4>
          <ul className="space-y-2">
            {insights.map((ins, i) => (
              <li key={i} className="text-xs text-zinc-600 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-800/60 p-2.5 rounded-lg">
                {ins}
              </li>
            ))}
          </ul>
          <div>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-2">Next 7 Days Projected Demand (Linear Trend)</p>
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {forecast.map((f) => (
                <div key={f.dayLabel} className="p-2 rounded-lg bg-zinc-50 dark:bg-zinc-800/60">
                  <p className="text-[10px] text-zinc-400">{f.dayLabel}</p>
                  <p className="text-xs font-bold text-brand-500 mt-0.5">{formatCurrency(f.predictedRevenue)}</p>
                  <p className="text-[10px] text-zinc-400">{f.predictedOrders} ord</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Interactive AI Assistant */}
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800 flex flex-col">
          <h4 className="font-semibold text-sm text-zinc-900 dark:text-white flex items-center gap-2 mb-3">
            <Bot className="w-4 h-4 text-brand-500" /> Ask the Admin AI Agent
          </h4>
          <div className="flex-1 max-h-64 overflow-y-auto space-y-2 mb-3 pr-1">
            {chat.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'admin' ? 'justify-end' : 'justify-start'}`}>
                <span className={`px-3 py-2 rounded-xl text-xs max-w-[85%] ${
                  m.role === 'admin'
                    ? 'bg-brand-500 text-white'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200'
                }`}>
                  {m.text}
                </span>
              </div>
            ))}
          </div>
          <form onSubmit={handleAskAi} className="flex gap-2">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about P&L, morning/evening sales, top dishes, forecast..."
              className="flex-1 px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs text-zinc-900 dark:text-white focus:outline-none"
            />
            <button type="submit" disabled={askingAi} className="px-3 py-2 rounded-lg bg-brand-500 text-white hover:bg-brand-600 transition disabled:opacity-50">
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>

      {/* Expense Management (with Confirmation) & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800 space-y-3">
          <h4 className="font-semibold text-sm text-zinc-900 dark:text-white">Log Business Expense (Admin Confirmed)</h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="Title (e.g. Vegetables)"
              className="px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs text-zinc-900 dark:text-white focus:outline-none"
            />
            <select
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value as typeof expCategory)}
              className="px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs text-zinc-900 dark:text-white focus:outline-none"
            >
              <option value="ingredients">Ingredients</option>
              <option value="staff">Staff</option>
              <option value="utilities">Utilities</option>
              <option value="rent">Rent</option>
              <option value="marketing">Marketing</option>
              <option value="other">Other</option>
            </select>
            <input
              type="number"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder="Amount (₹)"
              className="px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs text-zinc-900 dark:text-white focus:outline-none"
            />
          </div>
          {confirmingExp ? (
            <div className="flex items-center justify-between bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-lg">
              <span className="text-xs text-amber-700 dark:text-amber-300">
                Confirm logging {expTitle} ({formatCurrency(Number(expAmount || 0))})?
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingExp(false)}
                  className="px-2.5 py-1 rounded bg-zinc-200 dark:bg-zinc-800 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddExpense()}
                  disabled={savingExp}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500 text-white text-xs font-semibold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Confirm
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingExp(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-500 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> Add Expense
            </button>
          )}

          <div className="max-h-44 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
            {expenses.map((ex) => (
              <div key={ex.id} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-zinc-900 dark:text-white">{ex.title}</p>
                  <p className="text-zinc-400 capitalize">{ex.category} · {ex.expense_date}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-rose-500">{formatCurrency(Number(ex.amount))}</span>
                  <button onClick={() => void handleDeleteExpense(ex.id)} className="text-zinc-400 hover:text-rose-500">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Admin Audit Logs */}
        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800">
          <h4 className="font-semibold text-sm text-zinc-900 dark:text-white flex items-center gap-2 mb-3">
            <FileText className="w-4 h-4 text-brand-500" /> Admin Security & AI Audit Log
          </h4>
          {audit_logs.length === 0 ? (
            <p className="text-xs text-zinc-400">No audit events recorded yet.</p>
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
              {audit_logs.map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-mono font-medium text-zinc-800 dark:text-zinc-200">{log.action}</p>
                    <p className="text-[11px] text-zinc-400 truncate max-w-xs">{JSON.stringify(log.details)}</p>
                  </div>
                  <span className="text-zinc-400 shrink-0">{timeAgo(log.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
