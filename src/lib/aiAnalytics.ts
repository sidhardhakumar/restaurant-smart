import { formatCurrency } from '@/lib/format';

export interface HourlyPoint {
  hour: number;
  orders: number;
  revenue: number;
}

export interface DailyPoint {
  date: string;
  orders: number;
  cancelled: number;
  revenue: number;
  expenses: number;
  profit: number;
}

export interface DishStat {
  name: string;
  qty: number;
  revenue: number;
}

export interface ExpenseRecord {
  id: string;
  title: string;
  category: string;
  amount: number;
  expense_date: string;
  notes: string;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AiAnalyticsData {
  whatsapp_number: string;
  summary: {
    today_revenue: number;
    today_orders: number;
    today_expenses: number;
    period_revenue: number;
    period_orders: number;
    period_expenses: number;
    pending_orders: number;
    available_menu_count: number;
  };
  today_hourly: HourlyPoint[];
  daily_series: DailyPoint[];
  top_dishes: DishStat[];
  expenses: ExpenseRecord[];
  audit_logs: AuditLogRecord[];
}

export interface ForecastPoint {
  dayLabel: string;
  predictedRevenue: number;
  predictedOrders: number;
}

export function getShiftBreakdown(hourly: HourlyPoint[]) {
  const sum = (from: number, to: number) =>
    hourly
      .filter((h) => h.hour >= from && h.hour < to)
      .reduce(
        (acc, h) => ({ orders: acc.orders + h.orders, revenue: acc.revenue + Number(h.revenue) }),
        { orders: 0, revenue: 0 }
      );

  return {
    morning: sum(6, 12),
    afternoon: sum(12, 17),
    evening: sum(17, 24),
  };
}

/** Least-squares linear regression forecast over actual daily records. */
export function forecastNext7Days(daily: DailyPoint[]): {
  points: ForecastPoint[];
  trendPct: number;
} {
  const n = daily.length;
  if (n === 0) return { points: [], trendPct: 0 };

  const last7Rev = daily.slice(-7).reduce((s, d) => s + Number(d.revenue), 0);
  const prev7Rev = daily.slice(-14, -7).reduce((s, d) => s + Number(d.revenue), 0);
  const trendPct = prev7Rev > 0 ? Math.round(((last7Rev - prev7Rev) / prev7Rev) * 100) : 0;

  const regress = (values: number[]) => {
    const len = values.length;
    if (len < 2) return () => values[0] ?? 0;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (let i = 0; i < len; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumXX += i * i;
    }
    const denom = len * sumXX - sumX * sumX;
    const slope = denom !== 0 ? (len * sumXY - sumX * sumY) / denom : 0;
    const intercept = (sumY - slope * sumX) / len;
    return (x: number) => Math.max(0, intercept + slope * x);
  };

  const revFn = regress(daily.map((d) => Number(d.revenue)));
  const ordFn = regress(daily.map((d) => Number(d.orders)));

  const points: ForecastPoint[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i + 1);
    return {
      dayLabel: d.toLocaleDateString('en', { weekday: 'short', day: 'numeric' }),
      predictedRevenue: Math.round(revFn(n + i)),
      predictedOrders: Math.round(ordFn(n + i)),
    };
  });

  return { points, trendPct };
}

export function generateAiInsights(data: AiAnalyticsData): string[] {
  const insights: string[] = [];
  const { summary, today_hourly, daily_series, top_dishes } = data;
  const todayProfit = Number(summary.today_revenue) - Number(summary.today_expenses);
  const periodProfit = Number(summary.period_revenue) - Number(summary.period_expenses);
  const shifts = getShiftBreakdown(today_hourly);

  if (summary.today_orders > 0) {
    insights.push(
      `Today's net ${todayProfit >= 0 ? 'profit' : 'loss'} is ${formatCurrency(Math.abs(todayProfit))} (${summary.today_orders} orders, ${formatCurrency(Number(summary.today_revenue))} revenue, ${formatCurrency(Number(summary.today_expenses))} expenses).`
    );
  } else {
    insights.push('No orders recorded yet today. Monitor morning check-ins to kick off daily tracking.');
  }

  const bestShift = [
    { name: 'Morning (6 AM–12 PM)', ...shifts.morning },
    { name: 'Afternoon (12 PM–5 PM)', ...shifts.afternoon },
    { name: 'Evening (5 PM–11 PM)', ...shifts.evening },
  ].sort((a, b) => b.revenue - a.revenue)[0];

  if (bestShift && bestShift.revenue > 0) {
    insights.push(
      `Strongest shift today: ${bestShift.name} with ${formatCurrency(bestShift.revenue)} across ${bestShift.orders} orders — align prep staff accordingly.`
    );
  }

  if (top_dishes.length > 0) {
    const top = top_dishes[0];
    insights.push(
      `Top performer: "${top.name}" (${top.qty} sold, ${formatCurrency(Number(top.revenue))}). Consider pairing it with high-margin beverages as a combo.`
    );
  }

  if (Number(summary.period_revenue) > 0) {
    const expenseRatio = Math.round((Number(summary.period_expenses) / Number(summary.period_revenue)) * 100);
    if (expenseRatio > 60) {
      insights.push(
        `Margin alert: Expenses are ${expenseRatio}% of period revenue (net ${formatCurrency(periodProfit)}). Review ingredient/overhead costs.`
      );
    } else {
      insights.push(
        `Healthy cost control: Expenses are ${expenseRatio}% of period revenue, yielding ${formatCurrency(periodProfit)} net profit.`
      );
    }
  }

  const { trendPct } = forecastNext7Days(daily_series);
  if (trendPct !== 0) {
    insights.push(
      `7-day revenue trend is ${trendPct > 0 ? `up +${trendPct}%` : `down ${trendPct}%`} compared to the prior 7 days.`
    );
  }

  return insights;
}

export function isGeminiConfigured(): boolean {
  const key = import.meta.env.VITE_GEMINI_API_KEY as string | undefined;
  return Boolean(key && key.trim().length > 10);
}

/**
 * Query Google Gemini with real database context and strict payment isolation.
 * Falls back to deterministic local analytics if the API is unavailable.
 */
export async function askGeminiAdminAgent(
  rawQuestion: string,
  data: AiAnalyticsData
): Promise<{ text: string; source: 'gemini' | 'local' }> {
  const q = rawQuestion.trim();

  // Strict payment isolation guard before any external call
  if (/(payment\s*gateway|razorpay|upi\s*pin|card\s*number|cvv|pay_order|initiate\s*payment|refund|transaction\s*key)/i.test(q)) {
    return {
      text: 'Security Policy: As the Analytics AI Agent, I am strictly isolated from payment gateways, credentials, and financial transaction execution. I can only analyze authorized aggregate revenue and expense summaries.',
      source: 'local',
    };
  }

  const apiKey = (import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim();
  if (!apiKey) {
    return { text: answerAdminQuestion(q, data), source: 'local' };
  }

  const shifts = getShiftBreakdown(data.today_hourly);
  const { points: forecast, trendPct } = forecastNext7Days(data.daily_series);

  const contextSnapshot = {
    summary: data.summary,
    today_shifts: shifts,
    top_dishes: data.top_dishes.slice(0, 8),
    recent_7_days: data.daily_series.slice(-7),
    next_7_days_forecast: forecast,
    weekly_trend_pct: trendPct,
    recent_expenses_count: data.expenses.length,
  };

  const systemPrompt = [
    'You are the Smart Admin Analytics AI Agent for a restaurant management dashboard.',
    'RULES:',
    '1. Answer ONLY using the real JSON database snapshot provided. Never invent or guess numbers.',
    '2. Currency is INR (₹).',
    '3. PAYMENT ISOLATION: Never access, modify, initiate, or advise on payment gateways, credentials, or financial transactions.',
    '4. Be concise, clear, and actionable for the restaurant admin.',
  ].join('\n');

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Database Snapshot:\n${JSON.stringify(contextSnapshot)}\n\nAdmin Question: ${q}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
        }),
      }
    );

    if (!res.ok) {
      return { text: answerAdminQuestion(q, data), source: 'local' };
    }

    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const reply = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!reply) {
      return { text: answerAdminQuestion(q, data), source: 'local' };
    }
    return { text: reply, source: 'gemini' };
  } catch {
    return { text: answerAdminQuestion(q, data), source: 'local' };
  }
}

export function answerAdminQuestion(rawQuestion: string, data: AiAnalyticsData): string {
  const q = rawQuestion.toLowerCase().trim();
  const { summary, today_hourly, daily_series, top_dishes } = data;

  // Strict payment isolation guard
  if (/(payment\s*gateway|razorpay|upi\s*pin|card\s*number|cvv|pay_order|initiate\s*payment|refund|transaction\s*key)/i.test(q)) {
    return 'Security Policy: As the Analytics AI Agent, I am strictly isolated from payment gateways, credentials, and financial transaction execution. I can only analyze authorized aggregate revenue and expense summaries.';
  }

  const todayProfit = Number(summary.today_revenue) - Number(summary.today_expenses);
  const periodProfit = Number(summary.period_revenue) - Number(summary.period_expenses);
  const shifts = getShiftBreakdown(today_hourly);

  if (/(profit|loss|p&l|margin|net)/i.test(q)) {
    const margin = Number(summary.period_revenue) > 0
      ? Math.round((periodProfit / Number(summary.period_revenue)) * 100)
      : 0;
    return `Today's P&L: Revenue ${formatCurrency(Number(summary.today_revenue))} − Expenses ${formatCurrency(Number(summary.today_expenses))} = ${todayProfit >= 0 ? 'Profit' : 'Loss'} ${formatCurrency(Math.abs(todayProfit))}. Over the selected period: Revenue ${formatCurrency(Number(summary.period_revenue))}, Expenses ${formatCurrency(Number(summary.period_expenses))}, Net ${formatCurrency(periodProfit)} (${margin}% margin).`;
  }

  if (/(morning|afternoon|evening|shift|hourly|today)/i.test(q)) {
    return `Today's Morning-to-Evening Breakdown: Morning (6a–12p): ${shifts.morning.orders} orders (${formatCurrency(shifts.morning.revenue)}) | Afternoon (12p–5p): ${shifts.afternoon.orders} orders (${formatCurrency(shifts.afternoon.revenue)}) | Evening (5p–11p): ${shifts.evening.orders} orders (${formatCurrency(shifts.evening.revenue)}).`;
  }

  if (/(top|best|popular|dish|menu|sell)/i.test(q)) {
    if (top_dishes.length === 0) return 'No dish sales data recorded yet in this period.';
    const list = top_dishes.slice(0, 5).map((d, i) => `${i + 1}. ${d.name} (${d.qty} qty, ${formatCurrency(Number(d.revenue))})`).join(' | ');
    return `Top selling dishes: ${list}`;
  }

  if (/(forecast|predict|next|future|trend)/i.test(q)) {
    const { points, trendPct } = forecastNext7Days(daily_series);
    const nextTotal = points.reduce((s, p) => s + p.predictedRevenue, 0);
    return `7-Day Forecast (based on actual daily records): Projected next 7-day revenue is ${formatCurrency(nextTotal)} (${trendPct >= 0 ? `+${trendPct}%` : `${trendPct}%`} recent weekly trend).`;
  }

  if (/(expense|cost|spend)/i.test(q)) {
    return `Expenses: Today ${formatCurrency(Number(summary.today_expenses))}, Period Total ${formatCurrency(Number(summary.period_expenses))} across ${data.expenses.length} recent entries.`;
  }

  if (/(strategy|suggest|improve|grow|advice)/i.test(q)) {
    return generateAiInsights(data).join(' ');
  }

  return `Summary: Today ${summary.today_orders} orders (${formatCurrency(Number(summary.today_revenue))} revenue, ${formatCurrency(todayProfit)} net). Period: ${summary.period_orders} orders, ${formatCurrency(Number(summary.period_revenue))} revenue, ${formatCurrency(periodProfit)} net profit. Ask me about P&L, morning-to-evening sales, top dishes, expenses, or 7-day forecast!`;
}

function makeBar(value: number, max: number): string {
  if (max <= 0 || value <= 0) return '░░░░░░░░░░';
  const filled = Math.max(1, Math.min(10, Math.round((value / max) * 10)));
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

export function buildDailyWhatsAppReport(data: AiAnalyticsData): string {
  const { summary, today_hourly, top_dishes } = data;
  const shifts = getShiftBreakdown(today_hourly);
  const maxShift = Math.max(shifts.morning.revenue, shifts.afternoon.revenue, shifts.evening.revenue, 1);
  const todayProfit = Number(summary.today_revenue) - Number(summary.today_expenses);
  const dateStr = new Date().toLocaleDateString('en-IN', { dateStyle: 'medium' });

  const lines = [
    `*Daily Admin AI Report — ${dateStr}*`,
    '',
    `*Sales & P&L:*`,
    `• Orders: ${summary.today_orders}`,
    `• Revenue: ${formatCurrency(Number(summary.today_revenue))}`,
    `• Expenses: ${formatCurrency(Number(summary.today_expenses))}`,
    `• Net ${todayProfit >= 0 ? 'Profit' : 'Loss'}: ${formatCurrency(Math.abs(todayProfit))}`,
    '',
    `*Morning-to-Evening Graph:*`,
    `• Morning (6a-12p): ${makeBar(shifts.morning.revenue, maxShift)} ${formatCurrency(shifts.morning.revenue)}`,
    `• Afternoon (12p-5p): ${makeBar(shifts.afternoon.revenue, maxShift)} ${formatCurrency(shifts.afternoon.revenue)}`,
    `• Evening (5p-11p): ${makeBar(shifts.evening.revenue, maxShift)} ${formatCurrency(shifts.evening.revenue)}`,
  ];

  if (top_dishes.length > 0) {
    lines.push('', '*Top Dishes:*');
    top_dishes.slice(0, 3).forEach((d, i) => {
      lines.push(`${i + 1}. ${d.name} (${d.qty} sold)`);
    });
  }

  return lines.join('\n');
}

export function downloadGraphicalSvgReport(data: AiAnalyticsData): void {
  const shifts = getShiftBreakdown(data.today_hourly);
  const maxVal = Math.max(shifts.morning.revenue, shifts.afternoon.revenue, shifts.evening.revenue, 1);
  const todayProfit = Number(data.summary.today_revenue) - Number(data.summary.today_expenses);
  const bars = [
    { label: 'Morning (6a-12p)', val: shifts.morning.revenue, x: 60 },
    { label: 'Afternoon (12p-5p)', val: shifts.afternoon.revenue, x: 240 },
    { label: 'Evening (5p-11p)', val: shifts.evening.revenue, x: 420 },
  ];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" rx="16" fill="#09090b"/>
  <text x="32" y="42" fill="#ffffff" font-family="sans-serif" font-size="20" font-weight="bold">Daily Sales &amp; P&amp;L Report (${new Date().toLocaleDateString('en-IN')})</text>
  <text x="32" y="70" fill="#a1a1aa" font-family="sans-serif" font-size="13">Revenue: ${formatCurrency(Number(data.summary.today_revenue))} | Expenses: ${formatCurrency(Number(data.summary.today_expenses))} | Net: ${formatCurrency(todayProfit)}</text>
  ${bars.map((b) => {
    const h = Math.max(6, Math.round((b.val / maxVal) * 160));
    const y = 270 - h;
    return `<rect x="${b.x}" y="${y}" width="110" height="${h}" rx="8" fill="#f97316"/>
    <text x="${b.x + 55}" y="${y - 8}" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="12">${formatCurrency(b.val)}</text>
    <text x="${b.x + 55}" y="295" text-anchor="middle" fill="#a1a1aa" font-family="sans-serif" font-size="12">${b.label}</text>`;
  }).join('\n  ')}
</svg>`;

  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `daily-sales-report-${new Date().toISOString().slice(0, 10)}.svg`;
  a.click();
  URL.revokeObjectURL(url);
}
