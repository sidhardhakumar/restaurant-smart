import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { supabase } from '@/lib/supabase';
import { encryptForAdminIfConfigured, fetchOrderDetails } from '@/lib/orders';
import { getOrderAccessToken } from '@/lib/crypto';
import type { Order, OrderItem } from '@/lib/types';
import { formatCurrency } from '@/lib/format';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Receipt, Download, Printer, CheckCircle2, CreditCard, Smartphone,
  Wallet, Banknote, ArrowRight, ChefHat,
} from 'lucide-react';

const paymentMethods = [
  { id: 'razorpay', label: 'Razorpay', icon: CreditCard },
  { id: 'upi', label: 'UPI', icon: Smartphone },
  { id: 'gpay', label: 'Google Pay', icon: Smartphone },
  { id: 'phonepe', label: 'PhonePe', icon: Smartphone },
  { id: 'paytm', label: 'Paytm', icon: Wallet },
  { id: 'card', label: 'Debit / Credit Card', icon: CreditCard },
  { id: 'cash', label: 'Cash', icon: Banknote },
];

export default function Bill() {
  const { orderId } = useParams<{ orderId: string }>();
  const { notify } = useToast();
  const { isStaff } = useAuth();
  const { t } = useLanguage();
  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMethod, setSelectedMethod] = useState<string>('');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState(false);

  useEffect(() => {
    if (!orderId) {
      setLoading(false);
      return;
    }
    let mounted = true;

    const refresh = async () => {
      const token = getOrderAccessToken(orderId);
      const details = await fetchOrderDetails(orderId, token);
      if (!mounted) return;
      if (details) {
        setOrder(details.order);
        setPaid(details.order.payment_status === 'paid');
        setItems(details.items);
      }
      setLoading(false);
    };

    void refresh();

    const poll = window.setInterval(() => { void refresh(); }, 4000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    const channel = isStaff
      ? supabase
          .channel(`bill-${orderId}`)
          .on('postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` },
            (payload) => {
              const updated = payload.new as Order;
              setOrder(updated);
              setPaid(updated.payment_status === 'paid');
            }
          )
          .subscribe()
      : null;

    return () => {
      mounted = false;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [orderId, isStaff]);

  // Payment is confirmed by staff only (the database enforces this too).
  const handlePay = async () => {
    if (!selectedMethod || !order || !isStaff) return;
    setPaying(true);

    const trimmedRef = paymentReference.trim() || null;
    const e2eePayload = await encryptForAdminIfConfigured({
      order_id: order.id,
      invoice_number: order.invoice_number,
      method: selectedMethod,
      reference: trimmedRef,
      amount: order.grand_total,
      recorded_at: new Date().toISOString(),
    });

    const { error } = await supabase.rpc('pay_order', {
      p_order_id: order.id,
      p_method: selectedMethod,
      p_reference: trimmedRef,
      p_e2ee_payload: e2eePayload,
    });

    if (error) {
      notify('Could not record the payment. Please try again.', 'error');
      setPaying(false);
      return;
    }

    setPaying(false);
    setPaid(true);
    setOrder({ ...order, payment_status: 'paid', payment_method: selectedMethod });
    notify('Payment recorded and encrypted. Table is now free.', 'success');
  };

  const handlePrint = () => window.print();
  const handleDownload = () => {
    if (!order) return;
    const content = [
      'Multy-Speciality Restaurant - South Indian Kitchen',
      '===============================',
      `Invoice: ${order.invoice_number}`,
      `Date: ${new Date(order.created_at).toLocaleString()}`,
      `Customer: ${order.customer_name}`,
      `Table: ${order.table_id}`,
      '',
      'Items:',
      ...items.map((i) => `  ${i.name} x${i.quantity} = ${formatCurrency(i.price * i.quantity)}`),
      '',
      `Subtotal: ${formatCurrency(order.subtotal)}`,
      `GST (5%): ${formatCurrency(order.gst)}`,
      `Grand Total: ${formatCurrency(order.grand_total)}`,
      `Payment: ${order.payment_method || selectedMethod || 'N/A'}`,
      '',
      'Thank you for dining with us!',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${order.invoice_number}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="pt-20 min-h-screen flex items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-brand-500 animate-spin" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="pt-20 min-h-screen flex items-center justify-center text-center">
        <div>
          <p className="text-zinc-500 mb-4">Bill not found.</p>
          <Link to="/menu" className="text-brand-500 underline">Back to menu</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="pt-20 min-h-screen">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Invoice card */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white dark:bg-zinc-900 rounded-3xl border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden print:shadow-none print:border-0"
        >
          {/* Header */}
          <div className="bg-gradient-to-br from-brand-500 to-brand-700 p-6 text-white text-center print:bg-brand-600">
            <div className="inline-flex w-14 h-14 rounded-2xl bg-white/20 items-center justify-center mb-3">
              <ChefHat className="w-7 h-7" />
            </div>
            <h1 className="font-display text-2xl font-bold">Multy-Speciality Restaurant</h1>
            <p className="text-white/80 text-sm">South Indian Kitchen</p>
            <p className="text-white/60 text-xs mt-1">4-2-8, Abids Road, Hyderabad</p>
          </div>

          {/* Invoice meta */}
          <div className="p-6 border-b border-zinc-200 dark:border-zinc-800">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">Invoice</p>
                <p className="font-mono font-bold text-zinc-900 dark:text-white">{order.invoice_number}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">Date & Time</p>
                <p className="text-sm text-zinc-700 dark:text-zinc-300">
                  {new Date(order.created_at).toLocaleString('en-IN')}
                </p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">Customer</p>
                <p className="font-medium text-zinc-900 dark:text-white">{order.customer_name}</p>
              </div>
              <div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">Table Number</p>
                <p className="font-medium text-zinc-900 dark:text-white">Table {order.table_id}</p>
              </div>
            </div>
          </div>

          {/* Items */}
          <div className="p-6">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-left text-xs text-zinc-500 dark:text-zinc-400 uppercase">
                  <th className="pb-2 font-medium">Item</th>
                  <th className="pb-2 font-medium text-center">Qty</th>
                  <th className="pb-2 font-medium text-right">Price</th>
                  <th className="pb-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-zinc-100 dark:border-zinc-800/50">
                    <td className="py-2.5 text-zinc-900 dark:text-white">{item.name}</td>
                    <td className="py-2.5 text-center text-zinc-600 dark:text-zinc-400">{item.quantity}</td>
                    <td className="py-2.5 text-right text-zinc-600 dark:text-zinc-400">{formatCurrency(item.price)}</td>
                    <td className="py-2.5 text-right font-medium text-zinc-900 dark:text-white">
                      {formatCurrency(item.price * item.quantity)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals */}
            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
                <span>Subtotal</span><span>{formatCurrency(order.subtotal)}</span>
              </div>
              <div className="flex justify-between text-zinc-500 dark:text-zinc-400">
                <span>GST (5%)</span><span>{formatCurrency(order.gst)}</span>
              </div>
              <div className="flex justify-between font-bold text-lg text-zinc-900 dark:text-white pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <span>Grand Total</span><span className="text-brand-500">{formatCurrency(order.grand_total)}</span>
              </div>
              <div className="flex justify-between text-sm pt-2">
                <span className="text-zinc-500 dark:text-zinc-400">Payment Method</span>
                <span className={`font-medium ${paid ? 'text-emerald-500' : 'text-amber-500'}`}>
                  {paid ? (order.payment_method || selectedMethod) : 'Pending'}
                </span>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 pb-6 text-center">
            <p className="text-xs text-zinc-400">Thank you for dining with us!</p>
          </div>
        </motion.div>

        {/* Payment section */}
        {!paid && !isStaff ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mt-6 bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800 text-center"
          >
            <h3 className="font-semibold text-zinc-900 dark:text-white mb-2">{t('bill_ready_pay')}</h3>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Please pay {formatCurrency(order.grand_total)} to our staff at your table or at the counter.
              We accept UPI, Google Pay, PhonePe, Paytm, cards and cash. This page updates automatically
              once your payment is confirmed.
            </p>
          </motion.div>
        ) : !paid ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mt-6 bg-white dark:bg-zinc-900 rounded-2xl p-6 border border-zinc-200 dark:border-zinc-800"
          >
            <h3 className="font-semibold text-zinc-900 dark:text-white mb-4">Record Payment (staff)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {paymentMethods.map((m) => (
                <button
                  key={m.id}
                  onClick={() => setSelectedMethod(m.id)}
                  className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                    selectedMethod === m.id
                      ? 'border-brand-500 bg-brand-500/10'
                      : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <m.icon className={`w-6 h-6 ${selectedMethod === m.id ? 'text-brand-500' : 'text-zinc-500 dark:text-zinc-400'}`} />
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-200">{m.label}</span>
                </button>
              ))}
            </div>
            <div className="mt-4">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5 block">
                Transaction / UPI Reference (optional, encrypted)
              </label>
              <input
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                maxLength={120}
                placeholder="e.g. UPI Ref / Razorpay ID / Receipt #"
                className="w-full px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:border-brand-400 focus:outline-none text-sm text-zinc-900 dark:text-white"
              />
            </div>
            <button
              onClick={handlePay}
              disabled={!selectedMethod || paying}
              className="w-full mt-5 flex items-center justify-center gap-2 py-3.5 rounded-xl bg-gradient-to-r from-brand-500 to-brand-600 text-white font-semibold shadow-lg shadow-brand-500/30 hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {paying ? (
                <>
                  <div className="w-5 h-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  Saving...
                </>
              ) : (
                <>Confirm {formatCurrency(order.grand_total)} received<ArrowRight className="w-5 h-5" /></>
              )}
            </button>
          </motion.div>
        ) : (
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mt-6 bg-emerald-50 dark:bg-emerald-950/30 rounded-2xl p-6 border border-emerald-200 dark:border-emerald-800 text-center"
          >
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 200, delay: 0.1 }}
              className="inline-flex w-16 h-16 rounded-full bg-emerald-500 items-center justify-center mb-3"
            >
              <CheckCircle2 className="w-9 h-9 text-white" />
            </motion.div>
            <h3 className="font-bold text-emerald-700 dark:text-emerald-300 text-lg">Payment Successful!</h3>
            <p className="text-sm text-emerald-600 dark:text-emerald-400 mt-1">
              Your table has been freed. Thank you for visiting!
            </p>
          </motion.div>
        )}

        {/* Action buttons */}
        <div className="flex gap-3 mt-6 print:hidden">
          <button
            onClick={handlePrint}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 font-semibold hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
          >
            <Printer className="w-5 h-5" /> {t('bill_print')}
          </button>
          <button
            onClick={handleDownload}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 font-semibold hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
          >
            <Download className="w-5 h-5" /> {t('bill_download')}
          </button>
          <Link
            to="/"
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-brand-500 text-white font-semibold hover:scale-[1.02] transition-all"
          >
            <Receipt className="w-5 h-5" /> {t('bill_done')}
          </Link>
        </div>
      </div>
    </div>
  );
}
