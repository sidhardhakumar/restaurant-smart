import type { CartItem } from '@/lib/types';
import { formatCurrency, calcTotals } from '@/lib/format';

// wa.me requires the full international number (country code, no '+' or leading zeros).
export const WHATSAPP_NUMBER = '919347722858';

export function buildWhatsAppMessage(
  items: CartItem[],
  customerName: string,
  tableId: number | null,
  instructions: string
): string {
  const { subtotal, gst, grandTotal } = calcTotals(
    items.reduce((s, i) => s + i.item.price * i.quantity, 0)
  );

  const lines = items.map(
    (ci) => `• ${ci.item.name} × ${ci.quantity} — ${formatCurrency(ci.item.price * ci.quantity)}`
  );

  const parts: string[] = [
    `*New Order — Multy-Speciality Restaurant*`,
    '',
    `*Customer:* ${customerName}`,
    tableId ? `*Table:* ${tableId}` : '',
    '',
    '*Items:*',
    ...lines,
    '',
    `*Subtotal:* ${formatCurrency(subtotal)}`,
    `*GST (5%):* ${formatCurrency(gst)}`,
    `*Grand Total:* ${formatCurrency(grandTotal)}`,
  ];

  if (instructions.trim()) {
    parts.push('', `*Special Instructions:* ${instructions.trim()}`);
  }

  return parts.filter(Boolean).join('\n');
}

export function sendWhatsAppOrder(
  items: CartItem[],
  customerName: string,
  tableId: number | null,
  instructions: string
): void {
  const message = buildWhatsAppMessage(items, customerName, tableId, instructions);
  const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
}
