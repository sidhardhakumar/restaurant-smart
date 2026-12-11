import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { QrCode, Users, ArrowRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { RestaurantTable, TableStatus } from '@/lib/types';

const statusLabel: Record<TableStatus, { label: string; dot: string }> = {
  available: { label: 'Available', dot: 'bg-emerald-500' },
  reserved: { label: 'Reserved', dot: 'bg-sky-500' },
  occupied: { label: 'Occupied', dot: 'bg-rose-500' },
  waiting_bill: { label: 'Waiting for bill', dot: 'bg-amber-500' },
};

import { useLanguage } from '@/context/LanguageContext';

export default function SelectTable() {
  const { t } = useLanguage();
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase.from('tables').select('*').order('id');
        if (cancelled) return;
        if (error) setFailed(true);
        else setTables((data ?? []) as RestaurantTable[]);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="pt-20 min-h-screen">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="text-center mb-8">
          <div className="inline-flex w-14 h-14 rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 items-center justify-center mb-3">
            <QrCode className="w-7 h-7 text-white" />
          </div>
          <h1 className="font-display text-3xl font-bold text-zinc-900 dark:text-white">{t('checkin_title')}</h1>
          <p className="text-zinc-500 dark:text-zinc-400 mt-2">
            {t('checkin_sub')}
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="w-12 h-12 rounded-full border-4 border-zinc-200 dark:border-zinc-800 border-t-brand-500 animate-spin" />
          </div>
        ) : failed || tables.length === 0 ? (
          <p className="text-center text-zinc-500 dark:text-zinc-400 py-16">
            We couldn&apos;t load the tables right now. Please scan the QR code on your table or ask our staff for help.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {tables.map((t, i) => {
              const cfg = statusLabel[t.status] ?? statusLabel.available;
              return (
                <motion.div
                  key={t.id}
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: i * 0.03 }}
                >
                  <Link
                    to={`/table/${t.id}`}
                    className="block bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-4 hover:shadow-xl hover:scale-[1.03] transition-all"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-2xl font-bold text-zinc-900 dark:text-white">T{t.id}</span>
                      <span className={`w-3 h-3 rounded-full ${cfg.dot}`} />
                    </div>
                    <div className="flex items-center gap-1.5 text-sm text-zinc-500 dark:text-zinc-400 mb-2">
                      <Users className="w-3.5 h-3.5" /> {t.seats} seats
                    </div>
                    <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{cfg.label}</p>
                    <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-500">
                      Check in <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
