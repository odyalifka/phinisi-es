'use client';

import {
  bayarPiutangBertahap,
  logoutAction,
  simpanBonusProduksiOmAgung,
  tambahPengambilanLangsung,
  tambahPengantaran,
  tambahPengeluaran,
  editPembayaranPiutangHariIni,
  editPengeluaranHariIni,
  editDistribusiHariIni,
  editProduksiHariIni,
  tambahProduksiBatch,
  voidDistribusi,
  voidProduksi,
  simpanSemuaInputHarian
,
  simpanPengeluaranBatch,
} from '@/app/actions';
import CurrencyInput from '@/components/CurrencyInput';
import { UserSession } from '@/lib/auth';
import { useEffect, useRef, useState, useTransition } from 'react';

interface StaffData {
  iceStock: Array<{
    size: string;
    stok_awal_atau_opname: number;
    produksi_layak_jual: number;
    produk_jadi_rusak: number;
    ambil_langsung: number;
    diantar_driver: number;
    stok_teoretis_sekarang: number;
  }>;
  plasticStock: Array<{
    size: string;
    stok_awal: number;
    pembelian: number;
    plastik_terpakai: number;
    plastik_kosong_rusak: number;
    stok_teoretis: number;
  }>;
  customers: Array<{ id: string; name: string; phone: string | null }>;
  drivers: Array<{ id: string; name: string }>;
  searchedReceivables: Array<{
    id: string;
    event_date: string;
    customer_name: string;
    customer_phone: string | null;
    size: string;
    qty: number;
    total_billed: number;
    remaining_balance: number;
    status: string;
  }>;
  debtorSummary: Array<{
    customer_id: string;
    customer_name: string;
    customer_phone: string | null;
    total_remaining_balance: number;
    qty_5kg: number;
    qty_10kg: number;
    qty_20kg: number;
    active_bills_count: number;
  }>;
  debtorLogs: Array<{
    receivable_id: string;
    customer_id: string;
    event_date: string;
    size: string;
    qty: number;
    total_billed: number;
    remaining_balance: number;
    paid_amount: number;
    status: string;
    driver_name: string | null;
  }>;
  todayProductions: Array<{
    id: string;
    event_date: string;
    size: string;
    gross_qty: number;
    damaged_product_qty: number;
    good_qty: number;
    damaged_plastic_qty: number;
    notes: string | null;
    is_voided: boolean;
  }>;
  todayDistributions: Array<{
    id: string;
    event_date: string;
    dist_type: string;
    driver_name: string | null;
    customer_name: string | null;
    size: string;
    qty: number;
    payment_method: string;
    is_voided: boolean;
    notes: string | null;
  }>;
  todayExpenses: Array<{
    id: string;
    expense_date: string;
    category: string;
    description: string;
    amount: number;
    receipt_url: string | null;
    is_voided: boolean;
  }>;
  todayPayments: Array<{
    id: string;
    payment_date: string;
    customer_name: string;
    amount: number;
    method: string;
  }>;
  lastOpnameDate: string | null;
  historyDate?: string;
  dailyIceStock?: Array<{ size: string; awal: number; layak_jual: number; keluar: number; stok_siap: number }>;
  iceHistoryStock?: Array<{ size: string; awal: number; layak_jual: number; keluar: number; stok_siap: number }>;
  cashSummary: {
    cash_in_total: number;
    cash_sales: number;
    pickup_cash_sales: number;
    cash_receivable_paid: number;
    cash_expenses: number;
    driver_bonus_cash_taken: number;
    cash_out_total: number;
    cash_to_hold_or_handover: number;
    transfer_in_total: number;
  };
  weeklyStartCash: number;
  runningBalances: {
    weeklyStartCash: number;
    cashInDrawerNow: number;
    transferInAccountNow: number;
    totalCashHandedOver: number;
    totalTransferHandedOver: number;
  };
  lastWeekComparison: {
    isVisible: boolean;
    weekStart: string;
    weekEnd: string;
    weeklyStartCash: number;
    expectedCash: number;
    actualCashReceived: number;
    cashDiff: number;
    cashDiffPct: number;
    expectedTransfer: number;
    actualTransferReceived: number;
    transferDiff: number;
    transferDiffPct: number;
  };
}

const MANDATORY_CATS = new Set(['perawatan_kendaraan', 'material_operasional']);

function formatRp(n: number | string) {
  return `Rp ${Math.round(Number(n || 0)).toLocaleString('id-ID')}`;
}

function formatPackSummary(q5: number, q10: number, q20: number) {
  const parts: string[] = [];
  if (Number(q5) > 0) parts.push(`${Number(q5)} bks (5kg)`);
  if (Number(q10) > 0) parts.push(`${Number(q10)} bks (10kg)`);
  if (Number(q20) > 0) parts.push(`${Number(q20)} bks (20kg)`);
  return parts.length > 0 ? parts.join(' · ') : '0 bks';
}

export default function StaffDashboard({
  session,
  today,
  customerQuery,
  data,
  errorMsg,
  successMsg,
}: {
  session: UserSession;
  today: string;
  customerQuery: string;
  data: StaffData;
  errorMsg?: string;
  successMsg?: string;
}) {
  const [expCategory, setExpCategory] = useState('bbm');
  const [bonusKantong, setBonusKantong] = useState<number>(0);
  const bonusProduksiNominal = Math.max(0, bonusKantong) * 500;
  const [prodGross, setProdGross] = useState<Record<string, number>>({ '5kg': 0, '10kg': 0, '20kg': 0 });
  const [prodDamagedPlastic, setProdDamagedPlastic] = useState<Record<string, number>>({ '5kg': 0, '10kg': 0, '20kg': 0 });
  const [pickupQty, setPickupQty] = useState<Record<string, number>>({ '5kg': 0, '10kg': 0, '20kg': 0 });
  const [deliveryQty, setDeliveryQty] = useState<Record<string, number>>({ '5kg': 0, '10kg': 0, '20kg': 0 });
  const [deliveryPayment, setDeliveryPayment] = useState('cash');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [editingDistId, setEditingDistId] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<'produksi' | 'distribusi' | 'piutang' | 'pengeluaran'>('piutang');
  const [editingPayId, setEditingPayId] = useState<string | null>(null);
  const [editingExpId, setEditingExpId] = useState<string | null>(null);
  const [selectedDebtorId, setSelectedDebtorId] = useState<string | null>(
    data.debtorSummary[0]?.customer_id || null
  );
  const [searchTerm, setSearchTerm] = useState(customerQuery || '');
  const [showSuggestions, setShowSuggestions] = useState(false);

  const debtorNameMap = new Map(
    data.debtorSummary.map((d) => [d.customer_id, d.customer_name])
  );

  const normalizedQuery = searchTerm.trim().toLowerCase();

  const matchedDebtors =
    normalizedQuery.length >= 1
      ? data.debtorSummary.filter((d) => {
          const nameMatch = String(d.customer_name || '').toLowerCase().includes(normalizedQuery);
          const phoneMatch = String(d.customer_phone || '').toLowerCase().includes(normalizedQuery);
          return nameMatch || phoneMatch;
        })
      : [];

  const matchedLogs =
    normalizedQuery.length >= 1
      ? data.debtorLogs.filter((log) => {
          const custName = String(debtorNameMap.get(log.customer_id) || '').toLowerCase();
          return custName.includes(normalizedQuery);
        })
      : [];
  const isReceiptRequired = MANDATORY_CATS.has(expCategory);
  const activeDebtor = data.debtorSummary.find((d) => d.customer_id === selectedDebtorId) || null;
  const activeDebtorLogs = selectedDebtorId
    ? data.debtorLogs.filter((log) => log.customer_id === selectedDebtorId)
    : [];

  const produksiFormRef = useRef<HTMLFormElement | null>(null);
  const pickupFormRef = useRef<HTMLFormElement | null>(null);
  const deliveryFormRef = useRef<HTMLFormElement | null>(null);
  const expenseFormRef = useRef<HTMLFormElement | null>(null);
  const [isSavingAll, startSavingAll] = useTransition();

  useEffect(() => {
    const savedY = sessionStorage.getItem('phinisi_staff_scroll_y');
    if (savedY !== null) {
      sessionStorage.removeItem('phinisi_staff_scroll_y');
      const y = Number(savedY);
      if (!Number.isNaN(y) && y > 0) {
        requestAnimationFrame(() => {
          window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
        });
      }
    }
  }, []);

  const handleSimpanSemua = () => {
    const bundle = new FormData();
    let anyFilled = false;

    const appendPrefixed = (prefix: string, formEl: HTMLFormElement | null) => {
      if (!formEl) return new FormData();
      const fd = new FormData(formEl);
      for (const [k, v] of fd.entries()) {
        bundle.append(`${prefix}__${k}`, v);
      }
      return fd;
    };

    const prodFd = appendPrefixed('produksi', produksiFormRef.current);
    const hasProd = ['5kg', '10kg', '20kg'].some((sz) => {
      const g = Number(prodFd.get(`gross_${sz}`) || 0);
      const d = Number(prodFd.get(`damaged_${sz}`) || prodFd.get(`damaged_plastic_${sz}`) || 0);
      return g > 0 || d > 0;
    });
    if (hasProd) {
      bundle.set('has_produksi', '1');
      anyFilled = true;
    }

    const pickFd = appendPrefixed('pickup', pickupFormRef.current);
    const hasPick = ['5kg', '10kg', '20kg'].some(
      (sz) => Number(pickFd.get(`qty_${sz}`) || 0) > 0
    );
    if (hasPick) {
      bundle.set('has_pickup', '1');
      anyFilled = true;
    }

    const delivFd = appendPrefixed('delivery', deliveryFormRef.current);
    const hasDeliv = ['5kg', '10kg', '20kg'].some(
      (sz) => Number(delivFd.get(`qty_${sz}`) || 0) > 0
    );
    if (hasDeliv) {
      bundle.set('has_delivery', '1');
      anyFilled = true;
    }

    const expFd = appendPrefixed('expense', expenseFormRef.current);
    const expAmount = Number(expFd.get('amount') || 0);
    if (expAmount > 0) {
      bundle.set('has_expense', '1');
      anyFilled = true;
    }

    if (!anyFilled) {
      alert('Isi minimal satu bagian input (Produksi, Pengambilan Langsung, Pengantaran, atau Pengeluaran) terlebih dahulu.');
      return;
    }

    sessionStorage.setItem('phinisi_staff_scroll_y', String(window.scrollY));
    startSavingAll(async () => {
      await simpanSemuaInputHarian(bundle);
    });
  };

  interface QueuedExpenseItem {
    id: string;
    expense_date: string;
    category: string;
    description: string;
    amount: number;
    receiptFile: File | null;
  }
  const [expenseQueue, setExpenseQueue] = useState<QueuedExpenseItem[]>([]);
  const receiptInputRef = useRef<HTMLInputElement | null>(null);
  const expDescInputRef = useRef<HTMLInputElement | null>(null);
  const [isSavingBatchExp, startSavingBatchExp] = useTransition();

  const handleAddExpenseToQueue = () => {
    const formEl = expenseFormRef.current;
    if (!formEl) return;
    const fd = new FormData(formEl);
    const expense_date = String(fd.get('expense_date') || today).trim();
    const category = String(fd.get('category') || 'bbm').trim();
    const description = String(fd.get('description') || '').trim();
    const amount = Math.round(Number(fd.get('amount') || 0));
    const fileField = fd.get('receipt');
    const receiptFile = fileField instanceof File && fileField.size > 0 ? fileField : null;

    if (amount <= 0) {
      alert('Nominal pengeluaran wajib diisi lebih dari Rp 0 sebelum ditambah ke daftar.');
      return;
    }
    if (['perawatan_kendaraan', 'material_operasional', 'konsumsi', 'lainnya'].includes(category) && !description) {
      alert('Keterangan wajib diisi untuk kategori ini sebelum ditambah ke daftar.');
      return;
    }
    if (['perawatan_kendaraan', 'material_operasional'].includes(category) && !receiptFile) {
      alert('Foto bukti nota/struk wajib dilampirkan untuk kategori ini sebelum ditambah ke daftar.');
      return;
    }

    setExpenseQueue((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        expense_date,
        category,
        description,
        amount,
        receiptFile,
      },
    ]);

    if (expDescInputRef.current) expDescInputRef.current.value = '';
    if (receiptInputRef.current) receiptInputRef.current.value = '';
    const amountInput = formEl.querySelector('input[name="amount"]') as HTMLInputElement | null;
    if (amountInput) {
      amountInput.value = category === 'uang_makan_driver' ? '15000' : '';
      amountInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  const handleRemoveExpenseFromQueue = (itemId: string) => {
    setExpenseQueue((prev) => prev.filter((item) => item.id !== itemId));
  };

  const handleSubmitExpenseCard = (e: React.FormEvent<HTMLFormElement>) => {
    const formEl = e.currentTarget;
    const fd = new FormData(formEl);
    const currentAmount = Math.round(Number(fd.get('amount') || 0));

    if (expenseQueue.length > 0) {
      e.preventDefault();
      const itemsToSave: QueuedExpenseItem[] = [...expenseQueue];
      if (currentAmount > 0) {
        const fileField = fd.get('receipt');
        itemsToSave.push({
          id: 'active-row',
          expense_date: String(fd.get('expense_date') || today).trim(),
          category: String(fd.get('category') || 'bbm').trim(),
          description: String(fd.get('description') || '').trim(),
          amount: currentAmount,
          receiptFile: fileField instanceof File && fileField.size > 0 ? fileField : null,
        });
      }

      const batchFd = new FormData();
      batchFd.set('batch_count', String(itemsToSave.length));
      itemsToSave.forEach((it, idx) => {
        batchFd.set(`item_${idx}_expense_date`, it.expense_date);
        batchFd.set(`item_${idx}_category`, it.category);
        batchFd.set(`item_${idx}_description`, it.description);
        batchFd.set(`item_${idx}_amount`, String(it.amount));
        if (it.receiptFile) {
          batchFd.set(`receipt_${idx}`, it.receiptFile);
        }
      });

      sessionStorage.setItem('phinisi_staff_scroll_y', String(window.scrollY));
      startSavingBatchExp(async () => {
        await simpanPengeluaranBatch(batchFd);
      });
      return;
    }

    sessionStorage.setItem('phinisi_staff_scroll_y', String(window.scrollY));
  };

  return (
    <main className="min-h-screen bg-slate-50 p-4 md:p-8 text-slate-800">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="bg-slate-900 text-white p-6 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Operasional Produksi & Distribusi — Phinisi Es Kristal</h1>
            <p className="text-slate-300 text-sm">Panel Pencatatan Lapangan Staff / Operator ({today})</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs bg-slate-800 px-3 py-1.5 rounded-full">
              {session.name} (STAFF)
            </span>
            <form action={logoutAction}>
              <button type="submit" className="text-xs bg-rose-600 hover:bg-rose-500 text-white font-semibold px-3 py-1.5 rounded-full">
                Keluar
              </button>
            </form>
          </div>
        </header>

        {errorMsg && (
          <div className="bg-rose-50 border border-rose-300 text-rose-800 px-4 py-3 rounded-xl text-sm font-medium">
            Peringatan: {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 px-4 py-3 rounded-xl text-sm font-medium">
            {successMsg}
          </div>
        )}

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Ringkasan Kas & Setoran Tunai Hari Ini ({today})</h2>
              <p className="text-xs text-slate-500">
                Uang tunai yang seharusnya ada di pegangan / disetorkan = Penerimaan Tunai - (Pengeluaran Kas Pabrik + Bonus Driver yang Diambil Tunai Hari Ini).
              </p>
            </div>
            <span className="text-xs font-semibold bg-emerald-50 text-emerald-900 border border-emerald-200 px-3 py-1 rounded-full">
              Bonus Driver Diambil Tunai di Laci
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <span className="block text-[11px] font-semibold text-emerald-900 uppercase">Penerimaan Tunai (+)</span>
              <span className="block text-lg font-bold text-emerald-800 mt-1">{formatRp(data.cashSummary.cash_in_total)}</span>
              <span className="block text-[11px] text-slate-600 mt-1">
                Penjualan: {formatRp(data.cashSummary.cash_sales)} · Piutang: {formatRp(data.cashSummary.cash_receivable_paid)}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-amber-50/80 border border-amber-300">
              <span className="block text-[11px] font-semibold text-amber-950 uppercase">Kas Laci Pengambilan Langsung</span>
              <span className="block text-lg font-bold text-amber-900 mt-1">{formatRp(data.cashSummary.pickup_cash_sales)}</span>
              <span className="block text-[11px] text-slate-700 mt-1 leading-relaxed">
                Diwajibkan untuk menghitung produk yang terjual dengan uang di laci agar sesuai. Uang di laci pabrik harus sesuai dengan pengambilan langsung di Pabrik
              </span>
            </div>

            <div className="p-4 rounded-xl bg-rose-50/70 border border-rose-200">
              <span className="block text-[11px] font-semibold text-rose-900 uppercase">Pengeluaran & Bonus Tunai (-)</span>
              <span className="block text-lg font-bold text-rose-800 mt-1">{formatRp(data.cashSummary.cash_out_total)}</span>
              <span className="block text-[11px] text-slate-600 mt-1">
                Biaya: {formatRp(data.cashSummary.cash_expenses)} · Bonus: {formatRp(data.cashSummary.driver_bonus_cash_taken)}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-blue-50/80 border border-blue-300">
              <span className="block text-[11px] font-semibold text-blue-950 uppercase">Tunai Harus Dipegang / Disetor</span>
              <span className="block text-lg font-bold text-blue-900 mt-1">{formatRp(data.cashSummary.cash_to_hold_or_handover)}</span>
              <span className="block text-[11px] text-slate-600 mt-1">
                Uang fisik bersih hari ini (di luar transfer)
              </span>
            </div>

            <div className="p-4 rounded-xl bg-slate-100/80 border border-slate-300">
              <span className="block text-[11px] font-semibold text-slate-800 uppercase">Masuk via Transfer (Rekening)</span>
              <span className="block text-lg font-bold text-slate-900 mt-1">{formatRp(data.cashSummary.transfer_in_total)}</span>
              <span className="block text-[11px] text-slate-600 mt-1">
                Tidak menambah uang fisik di laci kas
              </span>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-teal-50/80 border border-teal-300">
                <span className="block text-[11px] font-semibold text-teal-950 uppercase">Cash di Laci / Pabrik</span>
                <span className="block text-lg font-bold text-teal-900 mt-1">
                  {formatRp(data.runningBalances?.cashInDrawerNow ?? 0)}
                </span>
                <span className="block text-[11px] text-slate-600 mt-1">
                  Start Awal Mingguan: {formatRp(data.runningBalances?.weeklyStartCash ?? data.weeklyStartCash ?? 0)} · Reset ke Rp 0 saat serah terima ke Owner
                </span>
              </div>

              <div className="p-4 rounded-xl bg-indigo-50/80 border border-indigo-300">
                <span className="block text-[11px] font-semibold text-indigo-950 uppercase">Saldo Harusnya di Rekening</span>
                <span className="block text-lg font-bold text-indigo-900 mt-1">
                  {formatRp(data.runningBalances?.transferInAccountNow ?? 0)}
                </span>
                <span className="block text-[11px] text-slate-600 mt-1">
                  Reset ke Rp 0 saat serah terima transfer ke Owner
                </span>
              </div>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-base font-bold text-blue-950">Stok Es Cold Storage (Operasional)</h2>
              <span className="text-xs text-slate-500">
                Opname Terakhir: {data.lastOpnameDate || 'Belum ada'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-600 uppercase">
                  <tr>
                    <th className="p-2.5">Ukuran</th>
                    <th className="p-2.5">Awal</th>
                    <th className="p-2.5">Layak Jual</th>
                    <th className="p-2.5">Keluar</th>
                    <th className="p-2.5 font-bold text-blue-900">Stok Siap</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(data.dailyIceStock || []).map((row: { size: string; awal: number; layak_jual: number; keluar: number; stok_siap: number }) => (
                    <tr key={row.size}>
                      <td className="p-2.5 font-bold">{row.size}</td>
                      <td className="p-2.5">{row.awal}</td>
                      <td className="p-2.5 text-emerald-700 font-medium">+{row.layak_jual}</td>
                      <td className="p-2.5">{row.keluar}</td>
                      <td className="p-2.5 font-bold text-blue-900 text-sm">{row.stok_siap} bks</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 text-[11px] text-slate-600 space-y-1">
              <p><span className="font-semibold text-slate-800">Layak Jual:</span> Produksi - Plastik Rusak</p>
              <p><span className="font-semibold text-slate-800">Keluar:</span> Diantar (Noval & Om Agung) + Pengambilan Langsung di Pabrik</p>
              <p><span className="font-semibold text-slate-800">Stok Siap:</span> Stok Seharusnya di Cold Storage (Awal + Layak Jual - Keluar)</p>
            </div>
            <div className="border-t pt-3 space-y-3">
              <form method="GET" className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Tanggal Riwayat</label>
                  <input
                    type="date"
                    name="riwayat_stok"
                    defaultValue={data.historyDate || today}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold px-3.5 py-1.5 rounded-lg"
                >
                  Lihat Riwayat
                </button>
              </form>
              <div className="overflow-x-auto">
                <p className="text-[11px] font-semibold text-slate-700 mb-1.5">
                  Riwayat Stok Cold Storage Tanggal: {data.historyDate || today}
                </p>
                <table className="w-full text-xs text-left border rounded-lg overflow-hidden">
                  <thead className="bg-slate-100 text-slate-600 uppercase">
                    <tr>
                      <th className="p-2">Ukuran</th>
                      <th className="p-2">Awal</th>
                      <th className="p-2">Layak Jual</th>
                      <th className="p-2">Keluar</th>
                      <th className="p-2 font-bold text-blue-900">Stok Siap</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y bg-white">
                    {(data.iceHistoryStock || []).map((row: { size: string; awal: number; layak_jual: number; keluar: number; stok_siap: number }) => (
                      <tr key={row.size}>
                        <td className="p-2 font-bold">{row.size}</td>
                        <td className="p-2">{row.awal}</td>
                        <td className="p-2 text-emerald-700">+{row.layak_jual}</td>
                        <td className="p-2">{row.keluar}</td>
                        <td className="p-2 font-bold text-blue-900">{row.stok_siap} bks</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          </div>

          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
            <h2 className="text-base font-bold text-indigo-950 mb-3">Stok Plastik Kemasan (Operasional)</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-600 uppercase">
                  <tr>
                    <th className="p-2.5">Ukuran</th>
                    <th className="p-2.5">Awal</th>
                    <th className="p-2.5">Masuk</th>
                    <th className="p-2.5">Terpakai</th>
                    <th className="p-2.5">Plastik Rusak</th>
                    <th className="p-2.5 font-bold text-indigo-900">Sisa Stok</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.plasticStock.map((row) => (
                    <tr key={row.size}>
                      <td className="p-2.5 font-bold">{row.size}</td>
                      <td className="p-2.5">{row.stok_awal}</td>
                      <td className="p-2.5 text-emerald-700">+{row.pembelian}</td>
                      <td className="p-2.5">{row.plastik_terpakai}</td>
                      <td className="p-2.5 text-rose-600">{row.plastik_kosong_rusak}</td>
                      <td className="p-2.5 font-bold text-indigo-900 text-sm">{row.stok_teoretis} lbr</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {data.lastWeekComparison?.isVisible && (
            <div className="mt-4 p-4 rounded-xl bg-amber-50/70 border border-amber-300 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-2">
                <div>
                  <h3 className="text-xs font-bold text-amber-950 uppercase">
                    Evaluasi Selisih Serah Terima Mingguan ({data.lastWeekComparison.weekStart} s.d. {data.lastWeekComparison.weekEnd})
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Kas Seharusnya = Start Awal Mingguan ({formatRp(data.lastWeekComparison.weeklyStartCash)}) + Cash Masuk − Pengeluaran Kas Pabrik
                  </p>
                </div>
                <span className="text-[11px] font-semibold bg-white text-amber-900 border border-amber-300 px-2.5 py-0.5 rounded-full">
                  Periode Minggu Lalu
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="bg-white/90 p-3 rounded-lg border border-amber-200 space-y-1">
                  <div className="font-bold text-slate-900 uppercase text-[11px]">Cash (Laci / Pabrik)</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Kas Seharusnya:</span>
                    <span className="font-semibold">{formatRp(data.lastWeekComparison.expectedCash)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Aktual Diterima Owner:</span>
                    <span className="font-semibold">{formatRp(data.lastWeekComparison.actualCashReceived)}</span>
                  </div>
                  <div className="flex justify-between border-t pt-1 font-bold">
                    <span>Selisih Cash:</span>
                    <span className={data.lastWeekComparison.cashDiff < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                      {data.lastWeekComparison.cashDiff > 0 ? '+' : ''}
                      {formatRp(data.lastWeekComparison.cashDiff)} ({data.lastWeekComparison.cashDiffPct > 0 ? '+' : ''}
                      {data.lastWeekComparison.cashDiffPct}%)
                    </span>
                  </div>
                </div>

                <div className="bg-white/90 p-3 rounded-lg border border-amber-200 space-y-1">
                  <div className="font-bold text-slate-900 uppercase text-[11px]">Transfer (Rekening)</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Transfer Seharusnya:</span>
                    <span className="font-semibold">{formatRp(data.lastWeekComparison.expectedTransfer)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Aktual Diterima Owner:</span>
                    <span className="font-semibold">{formatRp(data.lastWeekComparison.actualTransferReceived)}</span>
                  </div>
                  <div className="flex justify-between border-t pt-1 font-bold">
                    <span>Selisih Transfer:</span>
                    <span className={data.lastWeekComparison.transferDiff < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                      {data.lastWeekComparison.transferDiff > 0 ? '+' : ''}
                      {formatRp(data.lastWeekComparison.transferDiff)} ({data.lastWeekComparison.transferDiffPct > 0 ? '+' : ''}
                      {data.lastWeekComparison.transferDiffPct}%)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}


        <form ref={produksiFormRef} action={tambahProduksiBatch} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b pb-3">
            <div>
              <h3 className="font-bold text-base text-blue-900">1. Input Produksi Harian (Multi-Ukuran Sekaligus)</h3>
              <p className="text-xs text-slate-500">
                Catat jumlah kemasan produksi per ukuran dan jumlah plastik rusak (jika ada) pada proses produksi.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium">Tanggal:</label>
              <input type="date" name="event_date" defaultValue={today} required className="border rounded-lg p-1.5 text-sm" />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 text-slate-700 uppercase">
                <tr>
                  <th className="p-2.5">Ukuran</th>
                  <th className="p-2.5">Produksi Bruto (Bks)</th>
                  <th className="p-2.5">Produksi Layak Jual (Otomatis)</th>
                  <th className="p-2.5">Plastik Rusak (Lbr)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(['5kg', '10kg', '20kg'] as const).map((sz) => {
                  const layak = Math.max(0, prodGross[sz] || 0);
                  return (
                    <tr key={sz}>
                      <td className="p-2.5 font-bold text-sm">{sz}</td>
                      <td className="p-2.5">
                      <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setProdGross({
                                ...prodGross,
                                [sz]: Math.max(0, (prodGross[sz] || 0) - 1),
                              })
                            }
                            className="w-8 h-8 rounded-lg border bg-slate-100 hover:bg-slate-200 font-bold text-sm"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            name={`gross_${sz}`}
                            min="0"
                            value={prodGross[sz] ?? 0}
                            onChange={(e) =>
                              setProdGross({
                                ...prodGross,
                                [sz]: Math.max(0, Number(e.target.value || 0)),
                              })
                            }
                            className="w-20 border rounded-lg p-2 text-sm text-center"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProdGross({
                                ...prodGross,
                                [sz]: (prodGross[sz] || 0) + 1,
                              })
                            }
                            className="w-8 h-8 rounded-lg border bg-slate-100 hover:bg-slate-200 font-bold text-sm"
                          >
                            +
                          </button>
                        </div>
                      </td>
                      <td className="p-2.5 font-bold text-emerald-700 text-sm">{layak} bks</td>
                      <td className="p-2.5">
                      <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setProdDamagedPlastic({
                                ...prodDamagedPlastic,
                                [sz]: Math.max(0, (prodDamagedPlastic[sz] || 0) - 1),
                              })
                            }
                            className="w-8 h-8 rounded-lg border bg-slate-100 hover:bg-slate-200 font-bold text-sm"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            name={`damaged_plastic_${sz}`}
                            min="0"
                            value={prodDamagedPlastic[sz] ?? 0}
                            onChange={(e) =>
                              setProdDamagedPlastic({
                                ...prodDamagedPlastic,
                                [sz]: Math.max(0, Number(e.target.value || 0)),
                              })
                            }
                            className="w-20 border rounded-lg p-2 text-sm text-center"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProdDamagedPlastic({
                                ...prodDamagedPlastic,
                                [sz]: (prodDamagedPlastic[sz] || 0) + 1,
                              })
                            }
                            className="w-8 h-8 rounded-lg border bg-slate-100 hover:bg-slate-200 font-bold text-sm"
                          >
                            +
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col md:flex-row gap-3">
            <input
              type="text"
              name="notes"
              placeholder="Catatan produksi (misal: Shift Pagi / Panen ke-2)"
              className="flex-1 border rounded-lg p-2 text-sm"
            />
            <button type="submit" className="bg-blue-900 hover:bg-blue-800 text-white font-semibold px-6 py-2.5 rounded-lg text-sm">
              Simpan Produksi
            </button>
          </div>
        </form>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form ref={pickupFormRef} action={tambahPengambilanLangsung} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
            <div className="border-b pb-2">
              <h3 className="font-bold text-base text-emerald-800">2A. Pengambilan Langsung di Pabrik</h3>
              <p className="text-xs text-slate-500">Tanpa driver - Wajib lunas (Tunai / Transfer) - Tidak boleh piutang</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">Tanggal</label>
                <input type="date" name="event_date" defaultValue={today} required className="w-full border rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Metode Pembayaran (Wajib Lunas)</label>
                <select name="payment_method" className="w-full border rounded-lg p-2 text-sm">
                  <option value="cash">Tunai (Cash)</option>
                  <option value="transfer">Transfer</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['5kg', '10kg', '20kg'] as const).map((sz) => (
                <div key={sz} className="bg-slate-50 p-2.5 rounded-lg border">
                  <label className="block text-xs font-bold mb-1.5">Jumlah {sz}</label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setPickupQty({
                          ...pickupQty,
                          [sz]: Math.max(0, (pickupQty[sz] || 0) - 1),
                        })
                      }
                      className="w-8 h-8 rounded-lg border bg-white hover:bg-slate-100 font-bold text-sm shrink-0"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      name={`qty_${sz}`}
                      min="0"
                      value={pickupQty[sz] ?? 0}
                      onChange={(e) =>
                        setPickupQty({
                          ...pickupQty,
                          [sz]: Math.max(0, Number(e.target.value || 0)),
                        })
                      }
                      className="w-full min-w-0 border bg-white rounded-lg p-1.5 text-sm text-center"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPickupQty({
                          ...pickupQty,
                          [sz]: (pickupQty[sz] || 0) + 1,
                        })
                      }
                      className="w-8 h-8 rounded-lg border bg-white hover:bg-slate-100 font-bold text-sm shrink-0"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Catatan (Opsional)</label>
              <input type="text" name="notes" placeholder="Nama pembeli / keterangan" className="w-full border rounded-lg p-2 text-sm" />
            </div>
            <button type="submit" className="w-full bg-emerald-700 hover:bg-emerald-600 text-white font-semibold py-2.5 rounded-lg text-sm">
              Simpan Pengambilan Langsung
            </button>
          </form>

          <form ref={deliveryFormRef} action={tambahPengantaran} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <div className="border-b pb-2">
              <h3 className="font-bold text-base text-teal-800">2B. Pengantaran Driver</h3>
              <p className="text-xs text-slate-500">Wajib nama driver - Mendukung Tunai, Transfer, atau Piutang Pelanggan</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">Tanggal</label>
                <input type="date" name="event_date" defaultValue={today} required className="w-full border rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Nama Driver (Wajib)</label>
                <select name="driver_name" required className="w-full border rounded-lg p-2 text-sm bg-white">
                  <option value="">-- Pilih Nama Driver --</option>
                  {data.drivers.map((drv) => (
                    <option key={drv.id} value={drv.name}>
                      {drv.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['5kg', '10kg', '20kg'] as const).map((sz) => (
                <div key={sz} className="bg-slate-50 p-2.5 rounded-lg border">
                  <label className="block text-xs font-bold mb-1.5">Jumlah {sz}</label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setDeliveryQty({
                          ...deliveryQty,
                          [sz]: Math.max(0, (deliveryQty[sz] || 0) - 1),
                        })
                      }
                      className="w-8 h-8 rounded-lg border bg-white hover:bg-slate-100 font-bold text-sm shrink-0"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      name={`qty_${sz}`}
                      min="0"
                      value={deliveryQty[sz] ?? 0}
                      onChange={(e) =>
                        setDeliveryQty({
                          ...deliveryQty,
                          [sz]: Math.max(0, Number(e.target.value || 0)),
                        })
                      }
                      className="w-full min-w-0 border bg-white rounded-lg p-1.5 text-sm text-center"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDeliveryQty({
                          ...deliveryQty,
                          [sz]: (deliveryQty[sz] || 0) + 1,
                        })
                      }
                      className="w-8 h-8 rounded-lg border bg-white hover:bg-slate-100 font-bold text-sm shrink-0"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className={deliveryPayment === 'receivable' ? 'grid grid-cols-1 sm:grid-cols-2 gap-2' : 'grid grid-cols-1 gap-2'}>
              <div>
                <label className="block text-xs font-medium mb-1">Pembayaran</label>
                <select
                  name="payment_method"
                  value={deliveryPayment}
                  onChange={(e) => {
                    const nextPay = e.target.value;
                    setDeliveryPayment(nextPay);
                    if (nextPay !== 'receivable') {
                      setSelectedCustomerId('');
                    }
                  }}
                  className="w-full border rounded-lg p-2 text-sm bg-white"
                >
                  <option value="cash">Tunai (Cash)</option>
                  <option value="transfer">Transfer</option>
                  <option value="receivable">Piutang Pelanggan</option>
                </select>
              </div>
              {deliveryPayment === 'receivable' && (
                <div>
                  <label className="block text-xs font-medium mb-1">Pilih Pelanggan Terdaftar</label>
                  <select
                    name="existing_customer_id"
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full border rounded-lg p-2 text-sm bg-white"
                  >
                    <option value="">-- Pelanggan Baru (Ketik Manual) --</option>
                    {data.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.phone ? ` (${c.phone})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {deliveryPayment === 'receivable' && !selectedCustomerId && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  name="customer_name"
                  placeholder="Nama pelanggan baru (wajib jika baru)"
                  required
                  className="w-full border rounded-lg p-2 text-xs"
                />
                <input
                  type="text"
                  name="customer_phone"
                  placeholder="No. HP pelanggan (opsional)"
                  className="w-full border rounded-lg p-2 text-xs"
                />
              </div>
            )}

            <button type="submit" className="w-full bg-teal-800 hover:bg-teal-700 text-white font-semibold py-2.5 rounded-lg text-sm">
              Simpan Pengantaran Driver
            </button>
          </form>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
            <div className="border-b pb-2">
              <h3 className="font-bold text-base text-amber-900">3. Pencarian & Pembayaran Piutang Pelanggan</h3>
              <p className="text-xs text-slate-500">
                Ketik nama atau nomor HP pelanggan yang hendak membayar untuk memproses pembayaran bertahap/lunas.
              </p>
            </div>

            <div className="relative">
              <div className="flex gap-2">
                <input
                  type="text"
                  name="cari_pelanggan"
                  value={searchTerm}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setShowSuggestions(true);
                  }}
                  placeholder="Ketik nama atau no. HP (misal: am untuk ambani)..."
                  autoComplete="off"
                  className="flex-1 border rounded-lg px-3 py-2 text-sm"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setShowSuggestions(false);
                    }}
                    className="bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold px-3 py-2 rounded-lg"
                  >
                    Reset
                  </button>
                )}
              </div>

              {showSuggestions && matchedDebtors.length > 0 && (
                <ul className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-300 rounded-xl shadow-lg max-h-60 overflow-y-auto divide-y text-xs">
                  {matchedDebtors.map((d) => (
                    <li key={d.customer_id}>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setSearchTerm(d.customer_name);
                          setSelectedDebtorId(d.customer_id);
                          setShowSuggestions(false);
                        }}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-amber-50 flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold text-slate-900">{d.customer_name}</span>
                          <span className="block text-[11px] text-slate-500">
                            {formatPackSummary(d.qty_5kg, d.qty_10kg, d.qty_20kg)}
                            {d.customer_phone ? ` · ${d.customer_phone}` : ''}
                          </span>
                        </div>
                        <span className="font-bold text-rose-700 shrink-0">
                          Sisa: {formatRp(d.total_remaining_balance)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {normalizedQuery.length < 1 ? (
              <p className="text-xs text-slate-400">
                Ketik huruf awal nama pelanggan (misalnya “am”) untuk memunculkan saran otomatis dan tagihan aktif.
              </p>
            ) : matchedLogs.length === 0 ? (
              <p className="text-xs text-slate-500">
                Tidak ditemukan piutang aktif untuk pencarian “{searchTerm}”.
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                {matchedLogs.map((log) => {
                  const custName = debtorNameMap.get(log.customer_id) || 'Pelanggan';
                  return (
                    <div key={log.receivable_id} className="border rounded-lg p-3 bg-amber-50/40 space-y-2">
                      <div className="flex justify-between">
                        <span className="font-bold text-sm">{custName}</span>
                        <span className="font-bold text-rose-700">Sisa: {formatRp(log.remaining_balance)}</span>
                      </div>
                      <p className="text-slate-600">
                        Tgl Nota: {log.event_date} - {log.size} x {log.qty} bks - Total Awal: {formatRp(log.total_billed)}
                        {log.driver_name ? ` · Driver: ${log.driver_name}` : ''}
                      </p>
                      <form action={bayarPiutangBertahap} className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                        <input type="hidden" name="receivable_id" value={log.receivable_id} />
                        <input
                          type="date"
                          name="payment_date"
                          defaultValue={today}
                          required
                          className="border bg-white rounded px-2 py-1 text-xs"
                        />
                        <CurrencyInput
                  name="amount"
                  defaultValue={expCategory === 'uang_makan_driver' ? 15000 : undefined}
                  min={expenseQueue.length > 0 ? 0 : 1}
                  required={expenseQueue.length === 0}
                  className="w-full border rounded-lg p-2 text-sm"
                />
                        <select name="method" className="border bg-white rounded px-2 py-1 text-xs">
                          <option value="cash">Tunai</option>
                          <option value="transfer">Transfer</option>
                        </select>
                        <button
                          type="submit"
                          className="bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded px-2 py-1 text-xs"
                        >
                          Simpan Bayar
                        </button>
                      </form>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form ref={expenseFormRef} action={tambahPengeluaran} onSubmit={handleSubmitExpenseCard} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <div className="border-b pb-2">
              <h3 className="font-bold text-base text-rose-800">4. Input Pengeluaran Operasional Staff</h3>
              <p className="text-xs text-slate-500">
                Kategori Perawatan Kendaraan dan Material Pabrik wajib melampirkan foto bukti nota; BBM bersifat opsional.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">Tanggal</label>
                <input type="date" name="expense_date" defaultValue={today} required className="w-full border rounded-lg p-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Kategori</label>
                <select
                  name="category"
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value)}
                  className="w-full border rounded-lg p-2 text-sm"
                >
                  <option value="bbm">BBM (Opsional)</option>
                  <option value="perawatan_kendaraan">Perawatan Kendaraan (Wajib Foto)</option>
                  <option value="material_operasional">Pembelian Material Pabrik (Wajib Foto)</option>
                  <option value="konsumsi">Konsumsi Harian (Opsional)</option>
                  <option value="bonus_driver">Bonus Driver</option>
                  <option value="uang_makan_driver">Uang Makan Driver (Rp 15.000)</option>
                  <option value="bonus_pengantaran_om_agung">Bonus Pengantaran Om Agung</option>
                  <option value="bonus_produksi_om_agung">Bonus Produksi Om Agung (Rp 500/Kantong)</option>
                  <option value="lainnya">Lain-lain (Opsional)</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">Keterangan</label>
                <input ref={expDescInputRef} type="text" name="description" placeholder="Contoh: Solar L300 / Lakban" className="w-full border rounded-lg p-2 text-sm" required={expenseQueue.length === 0 && ['perawatan_kendaraan', 'material_operasional', 'konsumsi', 'lainnya'].includes(expCategory)} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Nominal (Rp)</label>
                <CurrencyInput
                  name="amount"
                  defaultValue={expCategory === 'uang_makan_driver' ? 15000 : undefined}
                  min={1}
                  required
                  className="w-full border rounded-lg p-2 text-sm"
              />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Foto Bukti Nota / Struk{' '}
                {isReceiptRequired ? (
                  <span className="text-rose-600 font-bold">(WAJIB UNTUK KATEGORI INI)</span>
                ) : (
                  <span className="text-slate-400">(Opsional)</span>
                )}
              </label>
              <input
                ref={receiptInputRef}
                type="file"
                name="receipt"
                accept="image/*"
                required={expenseQueue.length === 0 && isReceiptRequired}
                className="w-full border rounded-lg p-1.5 text-xs"
              />
            </div>
            {expenseQueue.length > 0 && (
              <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-rose-950">
                  <span>Daftar Pengeluaran Siap Simpan ({expenseQueue.length} item)</span>
                  <span>Total: {formatRp(expenseQueue.reduce((acc, x) => acc + x.amount, 0))}</span>
                </div>
                <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                  {expenseQueue.map((item, idx) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 bg-white border border-rose-100 rounded px-2.5 py-1.5 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-800">
                          {idx + 1}. {item.category} ? {formatRp(item.amount)}
                        </span>
                        <span className="block text-[11px] text-slate-500 truncate">
                          {item.expense_date} ? {item.description || '-'} {item.receiptFile ? `(Nota: ${item.receiptFile.name})` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveExpenseFromQueue(item.id)}
                        className="text-rose-700 hover:text-rose-900 font-semibold px-2 py-0.5 rounded border border-rose-200 bg-rose-50 shrink-0"
                      >
                        Hapus
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleAddExpenseToQueue}
                className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-semibold py-2.5 rounded-lg text-sm"
              >
                + Tambah Pengeluaran ke Daftar
              </button>
              <button type="submit" disabled={isSavingBatchExp} className="w-full bg-rose-700 hover:bg-rose-600 disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg text-sm">
                {isSavingBatchExp ? 'Menyimpan...' : expenseQueue.length > 0 ? `Simpan ${expenseQueue.length} Pengeluaran Sekaligus` : 'Simpan Pengeluaran Staff'}
              </button>
            </div>
          </form>
        </section>

        <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-indigo-950">Simpan Semua Input Harian Sekaligus</p>
            <p className="text-xs text-indigo-800">
              Isi bagian yang diperlukan saja (Produksi, Pengambilan Langsung, Pengantaran, atau Pengeluaran). Bagian kosong otomatis dilewati.
            </p>
          </div>
          <button
            type="button"
            disabled={isSavingAll}
            onClick={handleSimpanSemua}
            className="bg-indigo-700 hover:bg-indigo-600 disabled:opacity-60 text-white font-semibold px-5 py-2.5 rounded-lg text-sm shrink-0"
          >
            {isSavingAll ? 'Menyimpan Semua...' : 'Simpan Semua Sekaligus'}
          </button>
        </div>

        <section className="bg-white p-6 rounded-xl border border-amber-200 shadow-sm space-y-4">
          <div className="border-b pb-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <div>
              <h3 className="font-bold text-base text-amber-900">Kalkulator Bonus Produksi Om Agung</h3>
              <p className="text-xs text-slate-500">
                Otomatis menghitung Rp 500 per kantong dan langsung menyimpan sebagai pengeluaran kategori Bonus Produksi Om Agung.
              </p>
            </div>
            <span className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full w-fit">
              Tarif: Rp 500 / kantong
            </span>
          </div>

          <form action={simpanBonusProduksiOmAgung} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                name="expense_date"
                defaultValue={today}
                required
                className="w-full border rounded-lg p-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Jumlah Kantong</label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setBonusKantong((prev) => Math.max(0, prev - 1))}
                  className="w-9 h-9 rounded-lg border bg-slate-100 hover:bg-slate-200 font-bold text-sm shrink-0"
                >
                  -
                </button>
                <input
                  type="number"
                  name="kantong"
                  min="1"
                  value={bonusKantong}
                  onChange={(e) => setBonusKantong(Math.max(0, Math.floor(Number(e.target.value || 0))))}
                  className="w-full min-w-0 border rounded-lg p-2 text-sm text-center font-semibold"
                />
                <button
                  type="button"
                  onClick={() => setBonusKantong((prev) => prev + 1)}
                  className="w-9 h-9 rounded-lg border bg-slate-100 hover:bg-slate-200 font-bold text-sm shrink-0"
                >
                  +
                </button>
              </div>
            </div>

            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2.5">
              <span className="block text-[11px] font-medium text-amber-800">Total Bonus Otomatis</span>
              <span className="text-base font-bold text-amber-950">{formatRp(bonusProduksiNominal)}</span>
            </div>

            <button
              type="submit"
              className="w-full bg-amber-700 hover:bg-amber-600 text-white font-semibold py-2.5 px-4 rounded-lg text-sm"
            >
              Simpan Bonus
            </button>
          </form>
        </section>

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b pb-3">
            <div>
              <h3 className="font-bold text-base text-amber-950">3B. Daftar Pelanggan Berutang & Riwayat Nota Aktif</h3>
              <p className="text-xs text-slate-500">
                Menampilkan otomatis seluruh pelanggan yang masih berutang beserta rincian bungkus per kemasan dan sisa tagihan. Klik nama pelanggan untuk melihat riwayat hari pembelian & pelunasannya. Nota yang sudah lunas otomatis hilang dari daftar aktif ini.
              </p>
            </div>
            <span className="text-xs font-semibold bg-amber-100 text-amber-900 px-3 py-1 rounded-full">
              {data.debtorSummary.length} Pelanggan Aktif Berutang
            </span>
          </div>

          {data.debtorSummary.length === 0 ? (
            <p className="text-xs text-slate-500">Tidak ada pelanggan dengan sisa utang aktif saat ini.</p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
              <div className="lg:col-span-6 space-y-2">
                {data.debtorSummary.map((deb) => {
                  const isSelected = deb.customer_id === selectedDebtorId;
                  return (
                    <button
                      key={deb.customer_id}
                      type="button"
                      onClick={() => setSelectedDebtorId(deb.customer_id)}
                      className={`w-full text-left p-3.5 rounded-xl border transition ${
                        isSelected
                          ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-500'
                          : 'bg-slate-50/70 border-slate-200 hover:bg-amber-50/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-sm text-slate-900">{deb.customer_name}</span>
                          {deb.customer_phone && (
                            <span className="ml-2 text-[11px] text-slate-500">({deb.customer_phone})</span>
                          )}
                        </div>
                        <span className="font-bold text-sm text-rose-700">
                          {formatRp(deb.total_remaining_balance)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span>
                          Kemasan aktif: <strong>{formatPackSummary(deb.qty_5kg, deb.qty_10kg, deb.qty_20kg)}</strong>
                        </span>
                        <span className="underline text-amber-900 font-medium">
                          {isSelected ? 'Riwayat dibuka' : 'Klik lihat riwayat'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="lg:col-span-6 border rounded-xl p-4 bg-slate-50/60 space-y-3">
                {!activeDebtor ? (
                  <p className="text-slate-500">Klik salah satu pelanggan di sebelah kiri untuk melihat riwayat pembelian utang dan pelunasannya.</p>
                ) : (
                  <>
                    <div className="border-b pb-2.5 flex items-center justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-sm text-slate-900">
                          Log Riwayat Utang — {activeDebtor.customer_name}
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Total kemasan: {formatPackSummary(activeDebtor.qty_5kg, activeDebtor.qty_10kg, activeDebtor.qty_20kg)}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] uppercase text-slate-500">Sisa Terutang</span>
                        <span className="font-bold text-sm text-rose-700">
                          {formatRp(activeDebtor.total_remaining_balance)}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                      {activeDebtorLogs.map((log) => (
                        <div key={log.receivable_id} className="bg-white border rounded-lg p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-bold text-slate-900">
                              Tanggal: {log.event_date} · {log.qty} bks ({log.size})
                            </span>
                            <span className="font-bold text-rose-700">
                              Sisa: {formatRp(log.remaining_balance)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            Tagihan awal: {formatRp(log.total_billed)} · Sudah dilunasi: <strong>{formatRp(log.paid_amount)}</strong>
                            {log.driver_name ? ` · Driver: ${log.driver_name}` : ''}
                          </p>
                          <form action={bayarPiutangBertahap} className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                            <input type="hidden" name="receivable_id" value={log.receivable_id} />
                            <input
                              type="date"
                              name="payment_date"
                              defaultValue={today}
                              required
                              className="border bg-slate-50 rounded px-2 py-1 text-xs"
                            />
                            <CurrencyInput
                              name="amount"
                              min={1}
                              max={log.remaining_balance}
                              defaultValue={log.remaining_balance}
                              required
                              className="border bg-slate-50 rounded px-2 py-1 text-xs"
                            />
                            <select name="method" className="border bg-slate-50 rounded px-2 py-1 text-xs">
                              <option value="cash">Tunai</option>
                              <option value="transfer">Transfer</option>
                            </select>
                            <button
                              type="submit"
                              className="bg-emerald-700 hover:bg-emerald-600 text-white font-semibold rounded px-2 py-1 text-xs"
                            >
                              Bayar Nota
                            </button>
                          </form>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h3 className="font-bold text-base text-slate-900 border-b pb-2">Riwayat Input Operasional Hari Ini ({today})</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <h4 className="font-bold text-blue-900 mb-1.5 uppercase">Produksi Hari Ini</h4>
              {data.todayProductions.length === 0 ? (
                <p className="text-slate-400">Belum ada input produksi hari ini.</p>
              ) : (
                <ul className="space-y-1">
                  {data.todayProductions.map((p) => (
                    <li key={p.id} className={`border-b pb-1 ${p.is_voided ? 'line-through opacity-50' : ''}`}>
                      <strong>{p.size}</strong>: Bruto {p.gross_qty} | Layak{' '}
                      <strong>{p.good_qty} bks</strong> | Plastik Rusak {p.damaged_plastic_qty} lbr
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="font-bold text-emerald-900 mb-1.5 uppercase">Distribusi Hari Ini</h4>
              {data.todayDistributions.length === 0 ? (
                <p className="text-slate-400">Belum ada input distribusi hari ini.</p>
              ) : (
                <ul className="space-y-1">
                  {data.todayDistributions.map((d) => (
                    <li key={d.id} className={`border-b pb-1 ${d.is_voided ? 'line-through opacity-50' : ''}`}>
                      {d.dist_type === 'pickup' ? 'Ambil' : `Antar (${d.driver_name})`} - <strong>{d.size} x {d.qty}</strong> ({d.payment_method})
                      {d.customer_name ? ` - ${d.customer_name}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="font-bold text-rose-900 mb-1.5 uppercase">Pengeluaran Staff Hari Ini</h4>
              {data.todayExpenses.length === 0 ? (
                <p className="text-slate-400">Belum ada input pengeluaran hari ini.</p>
              ) : (
                <ul className="space-y-1">
                  {data.todayExpenses.map((e) => (
                    <li key={e.id} className={`border-b pb-1 ${e.is_voided ? 'line-through opacity-50' : ''}`}>
                      <strong className="uppercase">{e.category}</strong>: {e.description} - {formatRp(e.amount)}{' '}
                      {e.receipt_url && (
                        <a href={e.receipt_url} target="_blank" rel="noreferrer" className="text-blue-700 underline">
                          [Nota]
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h4 className="font-bold text-amber-900 mb-1.5 uppercase">Pembayaran Piutang Diproses Hari Ini</h4>
              {data.todayPayments.length === 0 ? (
                <p className="text-slate-400">Belum ada pembayaran piutang hari ini.</p>
              ) : (
                <ul className="space-y-1">
                  {data.todayPayments.map((pay) => (
                    <li key={pay.id} className="border-b pb-1">
                      <strong>{pay.customer_name}</strong>: {formatRp(pay.amount)} ({pay.method})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
        <section className="bg-white p-6 rounded-xl border border-slate-300 shadow-sm space-y-4">
          <div className="border-b pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="font-bold text-base text-slate-900">
                Pusat Koreksi / Edit Transaksi Hari Ini ({today})
              </h3>
              <p className="text-xs text-slate-500">
                Koreksi salah input produksi, pengambilan/pengantaran, metode pembayaran piutang, atau pengeluaran tanpa void ulang.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setEditTab('piutang')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  editTab === 'piutang'
                    ? 'bg-amber-700 text-white border-amber-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                Piutang ({data.todayPayments.length})
              </button>
              <button
                type="button"
                onClick={() => setEditTab('produksi')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  editTab === 'produksi'
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                Produksi ({data.todayProductions.length})
              </button>
              <button
                type="button"
                onClick={() => setEditTab('distribusi')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  editTab === 'distribusi'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                Ambil / Antar ({data.todayDistributions.length})
              </button>
              <button
                type="button"
                onClick={() => setEditTab('pengeluaran')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  editTab === 'pengeluaran'
                    ? 'bg-rose-700 text-white border-rose-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                Pengeluaran ({data.todayExpenses.length})
              </button>
            </div>
          </div>

          {editTab === 'piutang' && (
            <div className="space-y-2">
              {data.todayPayments.length === 0 ? (
                <p className="text-xs text-slate-400">Belum ada pembayaran piutang pada tanggal ini.</p>
              ) : (
                data.todayPayments.map((pay) => {
                  const isEditing = editingPayId === pay.id;
                  return (
                    <div key={pay.id} className="border rounded-lg p-3 bg-slate-50/70 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-bold text-slate-900">{pay.customer_name}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="font-semibold text-emerald-800">{formatRp(pay.amount)}</span>
                          <span className="ml-2 px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold uppercase">
                            {pay.method}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditingPayId(isEditing ? null : pay.id)}
                          className="px-2.5 py-1 rounded border bg-white hover:bg-slate-100 font-semibold text-slate-700"
                        >
                          {isEditing ? 'Tutup' : 'Edit Metode'}
                        </button>
                      </div>

                      {isEditing && (
                        <form action={editPembayaranPiutangHariIni} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t">
                          <input type="hidden" name="id" value={pay.id} />
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Tanggal</label>
                            <input
                              type="date"
                              name="payment_date"
                              defaultValue={String(pay.payment_date || today).slice(0, 10)}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs font-semibold"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Nominal (Rp)</label>
                            <CurrencyInput
                              name="amount"
                              min={1}
                              defaultValue={pay.amount}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs font-semibold"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Metode Pembayaran</label>
                            <select
                              name="method"
                              defaultValue={pay.method}
                              className="w-full border bg-white rounded-lg p-2 text-xs font-semibold"
                            >
                              <option value="cash">Tunai (Cash)</option>
                              <option value="transfer">Transfer</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Catatan Koreksi (Opsional)</label>
                            <input
                              type="text"
                              name="notes"
                              placeholder="Contoh: Salah input nominal / metode"
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="submit"
                              className="w-full bg-amber-700 hover:bg-amber-600 text-white font-semibold py-2 px-3 rounded-lg text-xs"
                            >
                              Simpan Perubahan
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {editTab === 'produksi' && (
            <div className="space-y-2">
              {data.todayProductions.length === 0 ? (
                <p className="text-xs text-slate-400">Belum ada input produksi pada tanggal ini.</p>
              ) : (
                data.todayProductions.map((p) => {
                  const isEditing = editingProdId === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`border rounded-lg p-3 bg-slate-50/70 space-y-2 ${p.is_voided ? 'opacity-50' : ''}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <strong className="text-blue-900">{p.size}</strong>: Bruto <strong>{p.gross_qty}</strong> | Layak{' '}
                          <strong>{p.good_qty} bks</strong> | Plastik Rusak <strong>{p.damaged_plastic_qty} lbr</strong>
                        </div>
                        {!p.is_voided && (
                          <button
                            type="button"
                            onClick={() => setEditingProdId(isEditing ? null : p.id)}
                            className="px-2.5 py-1 rounded border bg-white hover:bg-slate-100 font-semibold text-slate-700"
                          >
                            {isEditing ? 'Tutup' : 'Edit'}
                          </button>
                        )}
                      </div>

                      {isEditing && !p.is_voided && (
                        <form action={editProduksiHariIni} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t">
                          <input type="hidden" name="id" value={p.id} />
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Tanggal</label>
                            <input
                              type="date"
                              name="event_date"
                              defaultValue={String(p.event_date || today).slice(0, 10)}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Jumlah Bruto (bks)</label>
                            <input
                              type="number"
                              name="gross_qty"
                              min={0}
                              defaultValue={p.gross_qty}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Plastik Rusak (lbr)</label>
                            <input
                              type="number"
                              name="damaged_plastic_qty"
                              min={0}
                              defaultValue={p.damaged_plastic_qty}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Catatan</label>
                            <input
                              type="text"
                              name="notes"
                              defaultValue={p.notes || ''}
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="submit"
                              className="w-full bg-blue-700 hover:bg-blue-600 text-white font-semibold py-2 px-3 rounded-lg text-xs"
                            >
                              Simpan Produksi
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {editTab === 'distribusi' && (
            <div className="space-y-2">
              {data.todayDistributions.length === 0 ? (
                <p className="text-xs text-slate-400">Belum ada input pengambilan/pengantaran pada tanggal ini.</p>
              ) : (
                data.todayDistributions.map((d) => {
                  const isEditing = editingDistId === d.id;
                  return (
                    <div
                      key={d.id}
                      className={`border rounded-lg p-3 bg-slate-50/70 space-y-2 ${d.is_voided ? 'opacity-50' : ''}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <strong className="text-emerald-900">
                            {d.dist_type === 'pickup' ? 'Ambil Langsung' : `Antar (${d.driver_name || '-'})`}
                          </strong>{' '}
                          · {d.size} x <strong>{d.qty}</strong> ·{' '}
                          <span className="uppercase font-semibold">{d.payment_method}</span>
                          {d.customer_name ? ` · ${d.customer_name}` : ''}
                        </div>
                        {!d.is_voided && (
                          <button
                            type="button"
                            onClick={() => setEditingDistId(isEditing ? null : d.id)}
                            className="px-2.5 py-1 rounded border bg-white hover:bg-slate-100 font-semibold text-slate-700"
                          >
                            {isEditing ? 'Tutup' : 'Edit'}
                          </button>
                        )}
                      </div>

                      {isEditing && !d.is_voided && (
                        <form action={editDistribusiHariIni} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t">
                          <input type="hidden" name="id" value={d.id} />
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Tanggal</label>
                            <input
                              type="date"
                              name="event_date"
                              defaultValue={String(d.event_date || today).slice(0, 10)}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Jumlah (bks)</label>
                            <input
                              type="number"
                              name="qty"
                              min={1}
                              defaultValue={d.qty}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Metode Bayar</label>
                            <select
                              name="payment_method"
                              defaultValue={d.payment_method}
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            >
                              <option value="cash">Cash</option>
                              <option value="transfer">Transfer</option>
                              {d.dist_type !== 'pickup' && <option value="receivable">Piutang</option>}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Catatan</label>
                            <input
                              type="text"
                              name="notes"
                              defaultValue={d.notes || ''}
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="submit"
                              className="w-full bg-emerald-700 hover:bg-emerald-600 text-white font-semibold py-2 px-3 rounded-lg text-xs"
                            >
                              Simpan Distribusi
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {editTab === 'pengeluaran' && (
            <div className="space-y-2">
              {data.todayExpenses.length === 0 ? (
                <p className="text-xs text-slate-400">Belum ada input pengeluaran pada tanggal ini.</p>
              ) : (
                data.todayExpenses.map((e) => {
                  const isEditing = editingExpId === e.id;
                  return (
                    <div
                      key={e.id}
                      className={`border rounded-lg p-3 bg-slate-50/70 space-y-2 ${e.is_voided ? 'opacity-50' : ''}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <strong className="uppercase text-rose-900">{e.category}</strong>: {e.description} —{' '}
                          <strong>{formatRp(e.amount)}</strong>
                        </div>
                        {!e.is_voided && (
                          <button
                            type="button"
                            onClick={() => setEditingExpId(isEditing ? null : e.id)}
                            className="px-2.5 py-1 rounded border bg-white hover:bg-slate-100 font-semibold text-slate-700"
                          >
                            {isEditing ? 'Tutup' : 'Edit'}
                          </button>
                        )}
                      </div>

                      {isEditing && !e.is_voided && (
                        <form action={editPengeluaranHariIni} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t">
                          <input type="hidden" name="id" value={e.id} />
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Tanggal</label>
                            <input
                              type="date"
                              name="expense_date"
                              defaultValue={String(e.expense_date || today).slice(0, 10)}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Kategori</label>
                            <select
                              name="category"
                              defaultValue={e.category}
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            >
                              <option value="bbm">BBM</option>
                              <option value="perawatan_kendaraan">Perawatan Kendaraan</option>
                              <option value="material_operasional">Pembelian Material Pabrik</option>
                              <option value="konsumsi">Konsumsi Harian</option>
                              <option value="bonus_driver">Bonus Driver</option>
                              <option value="uang_makan_driver">Uang Makan Driver</option>
                              <option value="bonus_pengantaran_om_agung">Bonus Pengantaran Om Agung</option>
                              <option value="bonus_produksi_om_agung">Bonus Produksi Om Agung</option>
                              <option value="lainnya">Lain-lain</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Keterangan</label>
                            <input
                              type="text"
                              name="description"
                              defaultValue={e.description}
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium mb-1">Nominal (Rp)</label>
                            <CurrencyInput
                              name="amount"
                              min={1}
                              defaultValue={e.amount}
                              required
                              className="w-full border bg-white rounded-lg p-2 text-xs"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="submit"
                              className="w-full bg-rose-700 hover:bg-rose-600 text-white font-semibold py-2 px-3 rounded-lg text-xs"
                            >
                              Simpan Pengeluaran
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
