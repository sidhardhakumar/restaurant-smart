import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '@/lib/supabase';
import { encryptForAdminIfConfigured } from '@/lib/orders';
import type { Category, MenuItem, Order, RestaurantTable } from '@/lib/types';
import { formatCurrency, timeAgo } from '@/lib/format';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { LANG_LABELS, type Lang } from '@/lib/i18n';
import AdminSecurityTab from '@/components/AdminSecurityTab';
import AdminAiAgentTab from '@/components/AdminAiAgentTab';
import {
  LayoutDashboard, UtensilsCrossed, ShoppingBag, DollarSign, TrendingUp,
  Plus, Pencil, Trash2, X, Star, Clock, Leaf, Drumstick, Save, Lock,
  ArrowRight, Ban, CheckCircle2, EyeOff, Eye, Users, BarChart3, Calendar,
  Flame, IndianRupee, ShieldCheck, Bot, Globe,
} from 'lucide-react';

type Tab = 'overview' | 'menu' | 'orders' | 'tables' | 'analytics' | 'ai' | 'security';

/**
 * A single row from the `order_items` table.
 * Different schemas name the item column differently, so every common
 * variant is listed here and resolved in `getLineName` below.
 */
type OrderLine = {
  id?: string;
  name?: string | null;
  item_name?: string | null;
  menu_item_name?: string | null;
  menu_item_id?: string | null;
  quantity: number;
  price: number;
};

const getOrderLines = (order: Order): OrderLine[] =>
  (order as unknown as { order_items?: OrderLine[] | null }).order_items ?? [];

// One query used for both the first load and every realtime refresh.
const queryOrders = () =>
  supabase
    .from('orders')
    .select('*, order_items(*)')
    .order('created_at', { ascending: false })
    .limit(100);

export default function AdminDashboard() {
  const { notify } = useToast();
  const { isAdmin, loading: authLoading } = useAuth();
  const { adminLang, setAdminLang, ta } = useLanguage();
  const [tab, setTab] = useState<Tab>('overview');
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [showForm, setShowForm] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!isAdmin) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    const loadDashboard = async () => {
      try {
        const [cats, menu, ords, tbls] = await Promise.all([
          supabase.from('categories').select('*').order('sort_order'),
          supabase
            .from('menu_items')
            .select('*')
            .order('created_at', { ascending: false }),
          queryOrders(),
          supabase.from('tables').select('*').order('id'),
        ]);

        if (cancelled) return;

        const queryError = cats.error || menu.error || ords.error || tbls.error;
        if (queryError) {
          console.error('Dashboard loading error:', queryError);
          notify('Failed to load dashboard data. Check your connection and database permissions.', 'error');
          return;
        }

        setCategories((cats.data ?? []) as Category[]);
        setMenuItems((menu.data ?? []) as MenuItem[]);
        setOrders((ords.data ?? []) as unknown as Order[]);
        setTables((tbls.data ?? []) as RestaurantTable[]);
      } catch (error) {
        console.error('Unexpected dashboard loading error:', error);
        if (!cancelled) {
          notify('Something went wrong while loading the dashboard.', 'error');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadDashboard();

    const refreshOrders = async () => {
      const { data, error } = await queryOrders();
      if (error) {
        console.error('Realtime orders refresh error:', error);
        return;
      }
      if (!cancelled && data) setOrders(data as unknown as Order[]);
    };

    const refreshTables = async () => {
      const { data, error } = await supabase.from('tables').select('*').order('id');
      if (error) {
        console.error('Realtime tables refresh error:', error);
        return;
      }
      if (!cancelled && data) setTables(data as RestaurantTable[]);
    };

    // order_items is listened to as well: items are usually inserted AFTER the
    // order row, so listening to `orders` alone would miss them.
    const channel = supabase
      .channel('admin-orders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        void refreshOrders();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
        void refreshOrders();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tables' }, () => {
        void refreshTables();
      })
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, isAdmin]);

  // Resolve an item name no matter which column the schema uses.
  const getLineName = (line: OrderLine): string =>
    line.name ??
    line.item_name ??
    line.menu_item_name ??
    menuItems.find((m) => m.id === line.menu_item_id)?.name ??
    'Unknown item';

  // Stats
  const paidOrdersList = orders.filter((o) => o.payment_status === 'paid');
  const paidOrders = paidOrdersList.length;
  const totalRevenue = paidOrdersList.reduce((s, o) => s + Number(o.grand_total), 0);
  const totalOrders = orders.length;
  const avgOrderValue = paidOrders > 0 ? totalRevenue / paidOrders : 0;
  const occupiedTables = tables.filter((t) => t.status === 'occupied').length;

  // Popular dishes — computed from order_items joined with orders
  const dishStats: Record<string, { count: number; name: string; gradient: string }> = {};
  orders.forEach((o) => {
    getOrderLines(o).forEach((line) => {
      const name = getLineName(line);
      if (!dishStats[name]) {
        const mi = menuItems.find((m) => m.name === name);
        dishStats[name] = {
          count: 0,
          name,
          gradient: mi?.gradient || 'from-amber-400 to-orange-500',
        };
      }
      dishStats[name].count += Number(line.quantity) || 0;
    });
  });
  const popularDishes = Object.values(dishStats)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const maxDishCount = Math.max(...popularDishes.map((d) => d.count), 1);

  // Revenue by day (last 7)
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return d;
  });
  const revenueByDay = last7Days.map((d) => {
    const dayOrders = orders.filter((o) => {
      const od = new Date(o.created_at);
      return od.toDateString() === d.toDateString() && o.payment_status === 'paid';
    });
    return {
      label: d.toLocaleDateString('en', { weekday: 'short' }),
      value: dayOrders.reduce((s, o) => s + Number(o.grand_total), 0),
    };
  });
  const maxRevenue = Math.max(...revenueByDay.map((r) => r.value), 1);

  // Analytics: peak ordering hours (by hour of day)
  const hourBuckets = Array.from({ length: 24 }, (_, h) => {
    const hourOrders = orders.filter((o) => new Date(o.created_at).getHours() === h);
    return {
      hour: h,
      label: h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`,
      count: hourOrders.length,
      revenue: hourOrders
        .filter((o) => o.payment_status === 'paid')
        .reduce((s, o) => s + Number(o.grand_total), 0),
    };
  }).filter((b) => b.count > 0);
  const maxHourCount = Math.max(...hourBuckets.map((b) => b.count), 1);

  // Analytics: top 10 dishes by quantity
  const allDishStats: Record<string, { count: number; name: string; gradient: string; revenue: number }> = {};
  orders.forEach((o) => {
    getOrderLines(o).forEach((line) => {
      const name = getLineName(line);
      if (!allDishStats[name]) {
        const mi = menuItems.find((m) => m.name === name);
        allDishStats[name] = { count: 0, name, gradient: mi?.gradient || 'from-amber-400 to-orange-500', revenue: 0 };
      }
      allDishStats[name].count += Number(line.quantity) || 0;
      allDishStats[name].revenue += Number(line.quantity) * Number(line.price) || 0;
    });
  });
  const topDishes = Object.values(allDishStats).sort((a, b) => b.count - a.count).slice(0, 10);
  const maxTopDishCount = Math.max(...topDishes.map((d) => d.count), 1);

  // Analytics: revenue by day of week
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dowBuckets = Array.from({ length: 7 }, (_, dow) => {
    const dowOrders = orders.filter((o) => {
      const od = new Date(o.created_at);
      return od.getDay() === dow && o.payment_status === 'paid';
    });
    return {
      label: dayNames[dow],
      revenue: dowOrders.reduce((s, o) => s + Number(o.grand_total), 0),
      orders: dowOrders.length,
    };
  });
  const maxDowRevenue = Math.max(...dowBuckets.map((d) => d.revenue), 1);

  // Analytics: last 14 days revenue trend
  const last14Days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    return d;
  });
  const revenue14Days = last14Days.map((d) => {
    const dayOrders = orders.filter((o) => {
      const od = new Date(o.created_at);
      return od.toDateString() === d.toDateString() && o.payment_status === 'paid';
    });
    return {
      label: d.toLocaleDateString('en', { month: 'short', day: 'numeric' }),
      value: dayOrders.reduce((s, o) => s + Number(o.grand_total), 0),
      orders: dayOrders.length,
    };
  });
  const maxRevenue14 = Math.max(...revenue14Days.map((r) => r.value), 1);

  // Analytics summary stats
  const totalRevenueAll = orders.filter((o) => o.payment_status === 'paid').reduce((s, o) => s + Number(o.grand_total), 0);
  const totalItemsSold = Object.values(allDishStats).reduce((s, d) => s + d.count, 0);
  const pendingPayments = orders.filter((o) => o.payment_status !== 'paid' && o.status !== 'cancelled').length;
  const peakHour = hourBuckets.length > 0
    ? hourBuckets.reduce((max, b) => (b.count > max.count ? b : max), hourBuckets[0])
    : null;

  const deleteMenuItem = async (id: string) => {
    if (!confirm('Are you sure you want to delete this menu item?')) return;

    try {
      const { error } = await supabase.from('menu_items').delete().eq('id', id);
      if (error) throw error;

      setMenuItems((prev) => prev.filter((item) => item.id !== id));
      notify('Menu item deleted successfully.', 'success');
    } catch (error) {
      console.error('Error deleting menu item:', error);
      notify('Failed to delete menu item. Check your admin permissions.', 'error');
    }
  };

  const saveMenuItem = async (item: Partial<MenuItem>) => {
    try {
      if (editingItem) {
        const { data, error } = await supabase
          .from('menu_items')
          .update(item)
          .eq('id', editingItem.id)
          .select()
          .single();

        if (error) throw error;
        if (!data) throw new Error('No menu item was returned by the database.');

        setMenuItems((prev) =>
          prev.map((menuItem) =>
            menuItem.id === editingItem.id ? (data as MenuItem) : menuItem
          )
        );
        notify('Menu item updated successfully.', 'success');
      } else {
        const { data, error } = await supabase
          .from('menu_items')
          .insert(item)
          .select()
          .single();

        if (error) throw error;
        if (!data) throw new Error('No menu item was returned by the database.');

        setMenuItems((prev) => [data as MenuItem, ...prev]);
        notify('Menu item added successfully.', 'success');
      }

      setShowForm(false);
      setEditingItem(null);
    } catch {
      notify('Failed to save menu item. Please check your inputs and admin permissions.', 'error');
    }
  };

  const toggleAvailability = async (item: MenuItem) => {
    try {
      const { error } = await supabase
        .from('menu_items')
        .update({ is_available: !item.is_available })
        .eq('id', item.id);
      if (error) throw error;
      setMenuItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, is_available: !m.is_available } : m))
      );
      notify(`${item.name} is now ${!item.is_available ? 'available' : 'unavailable'}`, 'success');
    } catch {
      notify('Failed to update availability.', 'error');
    }
  };

  const advanceOrder = async (orderId: string) => {
    try {
      const { error } = await supabase.rpc('advance_order_status', { p_order_id: orderId });
      if (error) throw error;
      notify('Order status advanced.', 'success');
    } catch {
      notify('Failed to advance order status.', 'error');
    }
  };

  const cancelOrder = async (orderId: string) => {
    if (!confirm('Cancel this order? This cannot be undone.')) return;
    try {
      const { error } = await supabase.rpc('cancel_order', { p_order_id: orderId });
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) => (o.id === orderId ? { ...o, status: 'cancelled' } : o))
      );
      notify('Order cancelled.', 'success');
    } catch {
      notify('Failed to cancel order.', 'error');
    }
  };

  const markPaid = async (order: Order) => {
    try {
      const e2eePayload = await encryptForAdminIfConfigured({
        order_id: order.id,
        invoice_number: order.invoice_number,
        method: 'cash',
        reference: null,
        amount: order.grand_total,
        recorded_at: new Date().toISOString(),
      });
      const { error } = await supabase.rpc('pay_order', {
        p_order_id: order.id,
        p_method: 'cash',
        p_reference: null,
        p_e2ee_payload: e2eePayload,
      });
      if (error) throw error;
      notify('Order marked as paid.', 'success');
    } catch {
      notify('Failed to mark order as paid.', 'error');
    }
  };

  const changeTableStatus = async (tableId: number, status: string) => {
    try {
      const { error } = await supabase.rpc('set_table_status', {
        p_table_id: tableId,
        p_status: status,
      });
      if (error) throw error;
      notify(`Table ${tableId} set to ${status.replace('_', ' ')}.`, 'success');
    } catch {
      notify('Failed to update table status.', 'error');
    }
  };

  if (authLoading || loading) {
    return (
      <div className="pt-20 min-h-screen flex items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-brand-500 animate-spin" />
        </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="pt-20 min-h-screen bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center px-4">
        <div className="text-center max-w-sm">
          <div className="w-20 h-20 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center mx-auto mb-6">
            <Lock className="w-10 h-10 text-zinc-300 dark:text-zinc-600" />
            </div>
          <h2 className="font-display text-xl font-bold text-zinc-900 dark:text-white mb-2">Admin Access Required</h2>
          <p className="text-zinc-500 dark:text-zinc-400 mb-6 text-sm">
            The Admin Dashboard is restricted to restaurant administrators. Please sign in with your admin account.
          </p>
          <Link to="/admin/login" className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-brand-500 text-white font-semibold hover:scale-105 transition-all">
            <Lock className="w-4 h-4" /> Admin Login
          </Link>
          </div>
        </div>
    );
  }

  return (
    <div className="pt-20 min-h-screen bg-zinc-50 dark:bg-zinc-950">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <h1 className="font-display text-3xl font-bold text-zinc-900 dark:text-white flex items-center gap-3">
            <span className="inline-flex w-11 h-11 rounded-xl bg-gradient-to-br from-brand-400 to-brand-600 items-center justify-center">
              <LayoutDashboard className="w-6 h-6 text-white" />
            </span>
            {ta('admin_dashboard')}
          </h1>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 self-start sm:self-auto">
            <Globe className="w-4 h-4 text-brand-500" />
            <select
              aria-label="Admin language"
              value={adminLang}
              onChange={(e) => setAdminLang(e.target.value as Lang)}
              className="bg-transparent text-xs font-medium text-zinc-700 dark:text-zinc-200 focus:outline-none cursor-pointer"
            >
              {(Object.keys(LANG_LABELS) as Lang[]).map((code) => (
                <option key={code} value={code} className="bg-white dark:bg-zinc-900">
                  {LANG_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 mb-6 overflow-x-auto no-scrollbar">
          {([
            { key: 'overview', label: ta('admin_tab_overview'), icon: TrendingUp },
            { key: 'menu', label: ta('admin_tab_menu'), icon: UtensilsCrossed },
            { key: 'orders', label: ta('admin_tab_orders'), icon: ShoppingBag },
            { key: 'tables', label: ta('admin_tab_tables'), icon: LayoutDashboard },
            { key: 'analytics', label: ta('admin_tab_analytics'), icon: BarChart3 },
            { key: 'ai', label: ta('admin_tab_ai'), icon: Bot },
            { key: 'security', label: ta('admin_tab_security'), icon: ShieldCheck },
          ] as const).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition ${
                tab === t.key
                  ? 'bg-brand-500 text-white'
                  : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800'
              }`}
            >
              <t.icon className="w-4 h-4" />
              {t.label}
            </button>
          ))}
          </div>

        {/* Overview */}
        {tab === 'overview' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
            {/* Stat cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Total Revenue', value: formatCurrency(totalRevenue), icon: DollarSign, color: 'from-emerald-400 to-emerald-600' },
                { label: 'Total Orders', value: totalOrders.toString(), icon: ShoppingBag, color: 'from-sky-400 to-sky-600' },
                { label: 'Avg Order Value', value: formatCurrency(avgOrderValue), icon: TrendingUp, color: 'from-brand-400 to-brand-600' },
                { label: 'Paid Orders', value: paidOrders.toString(), icon: Star, color: 'from-amber-400 to-amber-600' },
              ].map((s, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.05 }}
                  className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800"
                >
                  <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${s.color} flex items-center justify-center mb-3`}>
                    <s.icon className="w-5 h-5 text-white" />
                    </div>
                  <p className="text-2xl font-bold text-zinc-900 dark:text-white">{s.value}</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{s.label}</p>
                </motion.div>
              ))}
              </div>

            {/* Revenue chart */}
            <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
              <h3 className="font-semibold text-zinc-900 dark:text-white mb-4">Revenue (Last 7 Days)</h3>
              <div className="flex items-end justify-between gap-3 h-48">
                {revenueByDay.map((d, i) => (
                  <div key={i} className="flex-1 flex flex-col items-center gap-2">
                    <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                      {d.value > 0 ? formatCurrency(d.value) : ''}
                    </span>
                    <motion.div
                      initial={{ height: 0 }}
                      animate={{ height: `${(d.value / maxRevenue) * 100}%` }}
                      transition={{ delay: i * 0.05, type: 'spring', stiffness: 100 }}
                      className="w-full bg-gradient-to-t from-brand-500 to-brand-400 rounded-t-lg min-h-[4px]"
                    />
                    <span className="text-xs text-zinc-400">{d.label}</span>
                    </div>
                ))}
                </div>
              </div>

            {/* Popular dishes + table occupancy */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
                <h3 className="font-semibold text-zinc-900 dark:text-white mb-4">Popular Dishes</h3>
                <div className="space-y-3">
                  {popularDishes.length === 0 ? (
                    <p className="text-sm text-zinc-400">No order data yet.</p>
                  ) : popularDishes.map((d, i) => (
                    <div key={d.name} className="flex items-center gap-3">
                      <span className="text-sm font-bold text-zinc-400 w-5">#{i + 1}</span>
                      <div className={`w-8 h-8 rounded-lg bg-gradient-to-br ${d.gradient} shrink-0`} />
                      <span className="flex-1 text-sm font-medium text-zinc-900 dark:text-white">{d.name}</span>
                      <div className="flex-1 max-w-[100px]">
                        <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${(d.count / maxDishCount) * 100}%` }}
                            className="h-full bg-brand-500 rounded-full"
                          />
                          </div>
                        </div>
                      <span className="text-xs text-zinc-400 w-8 text-right">{d.count}</span>
                      </div>
                  ))}
                  </div>
                </div>

              <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
                <h3 className="font-semibold text-zinc-900 dark:text-white mb-4">Table Occupancy</h3>
                <div className="grid grid-cols-5 gap-2">
                  {tables.map((t) => {
                    const colors: Record<string, string> = {
                      available: 'bg-emerald-500', occupied: 'bg-rose-500',
                      waiting_bill: 'bg-amber-500', reserved: 'bg-sky-500',
                    };
                    return (
                      <div key={t.id} className="aspect-square rounded-lg bg-zinc-100 dark:bg-zinc-800 flex flex-col items-center justify-center gap-1">
                        <div className={`w-3 h-3 rounded-full ${colors[t.status] || 'bg-zinc-400'}`} />
                        <span className="text-xs font-bold text-zinc-600 dark:text-zinc-300">T{t.id}</span>
                        </div>
                    );
                  })}
                  </div>
                <div className="mt-4 flex flex-wrap gap-3 text-xs">
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Available ({tables.filter((t) => t.status === 'available').length})</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> Occupied ({occupiedTables})</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Bill ({tables.filter((t) => t.status === 'waiting_bill').length})</span>
                  </div>
                </div>
              </div>
          </motion.div>
        )}

        {/* Menu management */}
        {tab === 'menu' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="flex justify-between items-center mb-4">
              <p className="text-sm text-zinc-500 dark:text-zinc-400">{menuItems.length} menu items</p>
              <button
                onClick={() => { setEditingItem(null); setShowForm(true); }}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-semibold hover:scale-105 transition"
              >
                <Plus className="w-4 h-4" /> Add Item
              </button>
              </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {menuItems.map((item) => {
                const cat = categories.find((c) => c.id === item.category_id);
                return (
                  <div key={item.id} className="bg-white dark:bg-zinc-900 rounded-xl p-4 border border-zinc-200 dark:border-zinc-800">
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${item.gradient} shrink-0`} />
                        <div>
                          <p className="font-semibold text-zinc-900 dark:text-white text-sm">{item.name}</p>
                          <p className="text-xs text-zinc-400">{cat?.name}</p>
                          </div>
                        </div>
                      <div className="flex gap-1">
                        <button
                          onClick={() => toggleAvailability(item)}
                          title={item.is_available ? 'Make unavailable' : 'Make available'}
                          className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
                        >
                          {item.is_available
                            ? <Eye className="w-4 h-4 text-emerald-400" />
                            : <EyeOff className="w-4 h-4 text-zinc-400" />}
                        </button>
                        <button onClick={() => { setEditingItem(item); setShowForm(true); }} className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition">
                          <Pencil className="w-4 h-4 text-zinc-400" />
                        </button>
                        <button onClick={() => deleteMenuItem(item.id)} className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 transition">
                          <Trash2 className="w-4 h-4 text-rose-400" />
                        </button>
                        </div>
                      </div>
                    <div className="flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="font-bold text-brand-500 text-sm">{formatCurrency(item.price)}</span>
                      <span className="flex items-center gap-0.5"><Star className="w-3 h-3 text-amber-400 fill-amber-400" />{item.rating}</span>
                      <span className="flex items-center gap-0.5"><Clock className="w-3 h-3" />{item.prep_time}m</span>
                      {item.is_veg ? <Leaf className="w-3 h-3 text-emerald-500" /> : <Drumstick className="w-3 h-3 text-rose-500" />}
                      </div>
                    </div>
                );
              })}
              </div>
          </motion.div>
        )}

        {/* Orders */}
        {tab === 'orders' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {orders.length === 0 ? (
              <p className="text-center text-zinc-500 py-20">No orders yet.</p>
            ) : (
              <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-zinc-50 dark:bg-zinc-950/50 text-left text-xs text-zinc-500 uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">Invoice</th>
                      <th className="px-4 py-3 font-medium">Table</th>
                      <th className="px-4 py-3 font-medium">Customer</th>
                      <th className="px-4 py-3 font-medium">Items</th>
                      <th className="px-4 py-3 font-medium">Total</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Payment</th>
                      <th className="px-4 py-3 font-medium">Time</th>
                      <th className="px-4 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => {
                      const lines = getOrderLines(o);
                      return (
                        <tr key={o.id} className="border-t border-zinc-100 dark:border-zinc-800/50 align-top">
                          <td className="px-4 py-3 font-mono text-xs text-zinc-600 dark:text-zinc-300">{o.invoice_number}</td>
                          <td className="px-4 py-3 font-medium text-zinc-900 dark:text-white">T{o.table_id}</td>
                          <td className="px-4 py-3 text-zinc-600 dark:text-zinc-300">{o.customer_name}</td>
                          <td className="px-4 py-3 text-zinc-500 min-w-[220px]">
                            {lines.length === 0 ? (
                              <span className="text-xs text-zinc-400">{o.item_count} item(s)</span>
                            ) : (
                              <ul className="space-y-0.5">
                                {lines.map((line, idx) => (
                                  <li key={line.id ?? idx} className="text-xs text-zinc-700 dark:text-zinc-300">
                                    <span className="font-semibold">{line.quantity}×</span> {getLineName(line)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="px-4 py-3 font-bold text-zinc-900 dark:text-white">{formatCurrency(Number(o.grand_total))}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 rounded-full text-xs font-medium capitalize bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                              {o.status}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                              o.payment_status === 'paid'
                                ? 'bg-emerald-100 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-100 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400'
                            }`}>
                              {o.payment_status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-zinc-400">{timeAgo(o.created_at)}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1">
                              {o.status !== 'served' && o.status !== 'cancelled' && (
                                <button
                                  onClick={() => advanceOrder(o.id)}
                                  title="Advance status"
                                  className="p-1.5 rounded-lg bg-brand-500/10 text-brand-500 hover:bg-brand-500/20 transition"
                                >
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {o.payment_status !== 'paid' && o.status !== 'cancelled' && (
                                <button
                                  onClick={() => markPaid(o)}
                                  title="Mark as paid"
                                  className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 transition"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {o.status !== 'served' && o.status !== 'cancelled' && (
                                <button
                                  onClick={() => cancelOrder(o.id)}
                                  title="Cancel order"
                                  className="p-1.5 rounded-lg bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 transition"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                </button>
                              )}
                              </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
            )}
          </motion.div>
        )}

        {/* Tables */}
        {tab === 'tables' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {tables.map((t) => {
                const colors: Record<string, string> = {
                  available: 'bg-emerald-500', occupied: 'bg-rose-500',
                  waiting_bill: 'bg-amber-500', reserved: 'bg-sky-500',
                };
                const statusLabels: Record<string, string> = {
                  available: 'Available', occupied: 'Occupied',
                  waiting_bill: 'Waiting Bill', reserved: 'Reserved',
                };
                return (
                  <div key={t.id} className="bg-white dark:bg-zinc-900 rounded-xl p-4 border border-zinc-200 dark:border-zinc-800 text-center">
                    <div className={`h-1.5 rounded-full ${colors[t.status]} mb-3`} />
                    <p className="text-xl font-bold text-zinc-900 dark:text-white">T{t.id}</p>
                    <div className="flex items-center justify-center gap-1 text-xs text-zinc-400 mt-1 mb-3">
                      <Users className="w-3 h-3" /> {t.seats} seats
                      </div>
                    <p className="text-xs text-zinc-400 capitalize mb-3">{t.status.replace('_', ' ')}</p>
                    <select
                      value={t.status}
                      onChange={(e) => changeTableStatus(t.id, e.target.value)}
                      className="w-full text-xs rounded-lg bg-zinc-100 dark:bg-zinc-800 border-0 text-zinc-600 dark:text-zinc-300 px-2 py-1.5 focus:outline-none cursor-pointer"
                    >
                      {Object.keys(statusLabels).map((s) => (
                        <option key={s} value={s}>{statusLabels[s]}</option>
                      ))}
                    </select>
                    </div>
                );
              })}
              </div>
          </motion.div>
        )}
        {/* Analytics */}
        {tab === 'analytics' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
            {orders.length === 0 ? (
              <div className="text-center py-20">
                <BarChart3 className="w-16 h-16 text-zinc-300 dark:text-zinc-700 mx-auto mb-4" />
                <p className="text-zinc-500 dark:text-zinc-400">No order data to analyze yet.</p>
                </div>
            ) : (
              <>
                {/* Summary stat cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    { label: 'Total Revenue', value: formatCurrency(totalRevenueAll), icon: IndianRupee, color: 'from-emerald-400 to-emerald-600' },
                    { label: 'Items Sold', value: totalItemsSold.toString(), icon: Flame, color: 'from-orange-400 to-orange-600' },
                    { label: 'Pending Payments', value: pendingPayments.toString(), icon: ShoppingBag, color: 'from-amber-400 to-amber-600' },
                    { label: 'Peak Hour', value: peakHour ? peakHour.label : '—', icon: Clock, color: 'from-sky-400 to-sky-600' },
                  ].map((s, i) => (
                    <motion.div
                      key={i}
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.05 }}
                      className="bg-white dark:bg-zinc-900 rounded-2xl p-5 border border-zinc-200 dark:border-zinc-800"
                    >
                      <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${s.color} flex items-center justify-center mb-3`}>
                        <s.icon className="w-5 h-5 text-white" />
                        </div>
                      <p className="text-2xl font-bold text-zinc-900 dark:text-white">{s.value}</p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{s.label}</p>
                    </motion.div>
                  ))}
                  </div>

                {/* Revenue trend — 14 days */}
                <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
                  <div className="flex items-center gap-2 mb-4">
                    <TrendingUp className="w-5 h-5 text-brand-500" />
                    <h3 className="font-semibold text-zinc-900 dark:text-white">Revenue Trend (14 Days)</h3>
                    </div>
                  <div className="flex items-end justify-between gap-1.5 h-48">
                    {revenue14Days.map((d, i) => (
                      <div key={i} className="flex-1 flex flex-col items-center gap-1.5 group relative">
                        <div className="absolute -top-8 opacity-0 group-hover:opacity-100 transition pointer-events-none whitespace-nowrap text-xs bg-zinc-900 text-white px-2 py-1 rounded-lg z-10">
                          {formatCurrency(d.value)} · {d.orders} orders
                          </div>
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${(d.value / maxRevenue14) * 100}%` }}
                          transition={{ delay: i * 0.03, type: 'spring', stiffness: 100 }}
                          className="w-full bg-gradient-to-t from-brand-600 to-brand-400 rounded-t-lg min-h-[3px] hover:from-brand-500 hover:to-brand-300 transition-colors"
                        />
                        <span className="text-[10px] text-zinc-400 hidden sm:block">{d.label}</span>
                        </div>
                    ))}
                    </div>
                  </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Popular menu items — top 10 */}
                  <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
                    <div className="flex items-center gap-2 mb-4">
                      <Flame className="w-5 h-5 text-orange-500" />
                      <h3 className="font-semibold text-zinc-900 dark:text-white">Popular Menu Items</h3>
                      </div>
                    {topDishes.length === 0 ? (
                      <p className="text-sm text-zinc-400">No dish data yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {topDishes.map((d, i) => (
                          <div key={d.name} className="flex items-center gap-3">
                            <span className="text-xs font-bold text-zinc-400 w-6 shrink-0">#{i + 1}</span>
                            <div className={`w-7 h-7 rounded-lg bg-gradient-to-br ${d.gradient} shrink-0`} />
                            <span className="flex-1 text-sm font-medium text-zinc-900 dark:text-white truncate">{d.name}</span>
                            <div className="flex-1 max-w-[80px]">
                              <div className="h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{ width: `${(d.count / maxTopDishCount) * 100}%` }}
                                  transition={{ delay: i * 0.05 }}
                                  className="h-full bg-gradient-to-r from-orange-400 to-orange-500 rounded-full"
                                />
                                </div>
                              </div>
                            <span className="text-xs text-zinc-500 dark:text-zinc-400 w-8 text-right">{d.count}</span>
                            <span className="text-xs text-emerald-500 font-medium w-16 text-right">{formatCurrency(d.revenue)}</span>
                            </div>
                        ))}
                        </div>
                    )}
                    </div>

                  {/* Revenue by day of week */}
                  <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
                    <div className="flex items-center gap-2 mb-4">
                      <Calendar className="w-5 h-5 text-sky-500" />
                      <h3 className="font-semibold text-zinc-900 dark:text-white">Revenue by Day of Week</h3>
                      </div>
                    <div className="flex items-end justify-between gap-3 h-48">
                      {dowBuckets.map((d, i) => (
                        <div key={i} className="flex-1 flex flex-col items-center gap-2">
                          <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-medium">
                            {d.revenue > 0 ? formatCurrency(d.revenue) : ''}
                          </span>
                          <motion.div
                            initial={{ height: 0 }}
                            animate={{ height: `${(d.revenue / maxDowRevenue) * 100}%` }}
                            transition={{ delay: i * 0.05, type: 'spring', stiffness: 100 }}
                            className="w-full bg-gradient-to-t from-sky-600 to-sky-400 rounded-t-lg min-h-[4px]"
                          />
                          <span className="text-xs text-zinc-400">{d.label}</span>
                          </div>
                      ))}
                      </div>
                    </div>
                  </div>

                {/* Peak ordering times — hourly heatmap */}
                <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800">
                  <div className="flex items-center gap-2 mb-4">
                    <Clock className="w-5 h-5 text-brand-500" />
                    <h3 className="font-semibold text-zinc-900 dark:text-white">Peak Ordering Times</h3>
                    </div>
                  {hourBuckets.length === 0 ? (
                    <p className="text-sm text-zinc-400">No hourly data yet.</p>
                  ) : (
                    <>
                      <div className="flex items-end justify-between gap-1.5 h-40">
                        {hourBuckets.map((b, i) => (
                          <div key={i} className="flex-1 flex flex-col items-center gap-1.5 group relative">
                            <div className="absolute -top-8 opacity-0 group-hover:opacity-100 transition pointer-events-none whitespace-nowrap text-xs bg-zinc-900 text-white px-2 py-1 rounded-lg z-10">
                              {b.count} orders · {formatCurrency(b.revenue)}
                              </div>
                            <motion.div
                              initial={{ height: 0 }}
                              animate={{ height: `${(b.count / maxHourCount) * 100}%` }}
                              transition={{ delay: i * 0.04, type: 'spring', stiffness: 100 }}
                              className="w-full rounded-t-lg min-h-[4px] bg-gradient-to-t from-brand-600 to-brand-400 group-hover:from-brand-500 group-hover:to-brand-300 transition-colors"
                            />
                            <span className="text-[10px] text-zinc-400">{b.label}</span>
                            </div>
                        ))}
                        </div>
                      <div className="mt-4 flex items-center justify-between text-xs text-zinc-400">
                        <span>Quietest: {hourBuckets[0]?.label ?? '—'}</span>
                        <div className="flex items-center gap-2">
                          <span>Less</span>
                          <div className="flex gap-0.5">
                            {[0.2, 0.4, 0.6, 0.8, 1].map((o) => (
                              <div
                                key={o}
                                className="w-4 h-3 rounded-sm bg-brand-500"
                                style={{ opacity: o }}
                              />
                            ))}
                            </div>
                          <span>More</span>
                          </div>
                        <span>Busiest: {peakHour?.label ?? '—'}</span>
                        </div>
                    </>
                  )}
                  </div>
              </>
            )}
          </motion.div>
        )}

        {/* AI Agent */}
        {tab === 'ai' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <AdminAiAgentTab />
          </motion.div>
        )}

        {/* Security & Vault */}
        {tab === 'security' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <AdminSecurityTab />
          </motion.div>
        )}

      </div>

      {/* Menu item form modal */}
      <AnimatePresence>
        {showForm && (
          <MenuItemForm
            item={editingItem}
            categories={categories}
            onSave={saveMenuItem}
            onClose={() => { setShowForm(false); setEditingItem(null); }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function MenuItemForm({
  item, categories, onSave, onClose,
}: {
  item: MenuItem | null;
  categories: Category[];
  onSave: (item: Partial<MenuItem>) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(item?.name || '');
  const [description, setDescription] = useState(item?.description || '');
  const [price, setPrice] = useState(item?.price.toString() || '');
  const [categoryId, setCategoryId] = useState(item?.category_id || categories[0]?.id || '');
  const [isVeg, setIsVeg] = useState(item?.is_veg ?? true);
  const [rating, setRating] = useState(item?.rating.toString() || '4.5');
  const [prepTime, setPrepTime] = useState(item?.prep_time.toString() || '15');
  const [gradient, setGradient] = useState(item?.gradient || 'from-amber-400 to-orange-500');
  const [formError, setFormError] = useState('');

  const gradients = [
    'from-amber-400 to-orange-500', 'from-orange-400 to-red-500',
    'from-green-400 to-emerald-600', 'from-red-500 to-rose-700',
    'from-yellow-400 to-amber-600', 'from-slate-300 to-gray-500',
  ];

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');

    const parsedPrice = Number(price);
    const parsedRating = Number(rating);
    const parsedPrepTime = Number(prepTime);

    if (!name.trim()) {
      setFormError('Please enter the menu item name.');
      return;
    }
    if (!price.trim() || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setFormError('Please enter a valid price greater than zero.');
      return;
    }
    if (!categoryId) {
      setFormError('Please select a category.');
      return;
    }

    onSave({
      name: name.trim(),
      description: description.trim(),
      price: parsedPrice,
      category_id: categoryId,
      is_veg: isVeg,
      rating: Number.isFinite(parsedRating)
        ? Math.min(5, Math.max(0, parsedRating))
        : 4.5,
      prep_time:
        Number.isInteger(parsedPrepTime) && parsedPrepTime > 0
          ? parsedPrepTime
          : 15,
      gradient,
      is_available: item ? item.is_available : true,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ scale: 0.9, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        exit={{ scale: 0.9, y: 20 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-zinc-900 rounded-3xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto"
      >
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-display text-xl font-bold text-zinc-900 dark:text-white">
            {item ? 'Edit Menu Item' : 'Add Menu Item'}
          </h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition">
            <X className="w-5 h-5 text-zinc-400" />
          </button>
          </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required
              className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white" />
            </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Description</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2}
              className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white resize-none" />
            </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Price (₹)</label>
              <input type="number" value={price} onChange={(e) => setPrice(e.target.value)} required
                className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white" />
              </div>
            <div>
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Category</label>
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white">
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              </div>
            </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Rating</label>
              <input type="number" step="0.1" value={rating} onChange={(e) => setRating(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white" />
              </div>
            <div>
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Prep (min)</label>
              <input type="number" value={prepTime} onChange={(e) => setPrepTime(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white" />
              </div>
            <div>
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Veg</label>
              <button type="button" onClick={() => setIsVeg(!isVeg)}
                className={`w-full px-3 py-2 rounded-lg text-sm font-medium transition ${
                  isVeg ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'
                }`}>
                {isVeg ? 'Veg' : 'Non-Veg'}
              </button>
              </div>
            </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1 block">Color Theme</label>
            <div className="flex gap-2 flex-wrap">
              {gradients.map((g) => (
                <button key={g} type="button" onClick={() => setGradient(g)}
                  className={`w-10 h-10 rounded-lg bg-gradient-to-br ${g} ${gradient === g ? 'ring-2 ring-offset-2 ring-brand-500' : ''}`} />
              ))}
              </div>
            </div>
          {formError && (
            <p className="text-sm text-rose-500 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 rounded-lg">{formError}</p>
          )}
          <button type="submit"
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-brand-500 text-white font-semibold hover:scale-[1.02] transition">
            <Save className="w-5 h-5" /> {item ? 'Update' : 'Add'} Item
          </button>
        </form>
      </motion.div>
    </motion.div>
  );
}
