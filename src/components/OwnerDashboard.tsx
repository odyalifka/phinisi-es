'use client';

import {
  bayarBonusDriver,
  tambahDriver,
  ubahDriver,
  hapusDriver,
  bayarPiutangBertahap,
  beliPlastik,
  logoutAction,
  simpanOpnameColdStorage,
  simpanOpnamePlastik,
  batalkanSerahKasOwner,
  simpanSerahKasOwner,
  simpanUangStartAwalMingguan,
  tambahPengambilanLangsung,
  tambahPengantaran,
  tambahPengeluaran,
  tambahProduksiBatch,
  voidDistribusi,
  voidPengeluaran,
  voidProduksi,
} from '@/app/actions';
import { UserSession } from '@/lib/auth';
import { PeriodMode } from '@/lib/queries/owner';
import CurrencyInput from '@/components/CurrencyInput';
import { useState } from 'react';
import CopyReportButton from './CopyReportButton';

const MANDATORY_CATS = new Set(['bbm', 'perawatan_kendaraan', 'material_operasional']);

function rp(n: number | string) {
  return `Rp ${Math.round(Number(n || 0)).toLocaleString('id-ID')}`;
}

const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  bbm: 'BBM',
  perawatan_kendaraan: 'Perawatan Kendaraan',
  material_operasional: 'Material Pabrik',
  konsumsi: 'Konsumsi',
  bonus_driver: 'Bonus Driver',
  uang_makan_driver: 'Uang Makan Driver',
  bonus_pengantaran_om_agung: 'Bonus Antar Om Agung',
  bonus_produksi_om_agung: 'Bonus Prod. Om Agung',
  lainnya: 'Lainnya',
};

const DONUT_COLORS = [
  '#e11d48',
  '#d97706',
  '#2563eb',
  '#0d9488',
  '#7c3aed',
  '#4f46e5',
  '#64748b',
];

function ExpenseDonutChart({
  items,
  totalLabelAmount,
}: {
  items: { category: string; amount: number }[];
  totalLabelAmount: number;
}) {
  const groupedMap = new Map<string, number>();
  for (const row of items || []) {
    const amt = Math.max(0, Number(row.amount || 0));
    if (amt <= 0) continue;
    const key = String(row.category || 'lainnya').toLowerCase();
    groupedMap.set(key, (groupedMap.get(key) || 0) + amt);
  }

  const slices = Array.from(groupedMap.entries())
    .map(([category, amount]) => ({
      category,
      label: EXPENSE_CATEGORY_LABELS[category] || category.replace(/_/g, ' '),
      amount,
    }))
    .sort((a, b) => b.amount - a.amount);

  const sumSlices = slices.reduce((acc, item) => acc + item.amount, 0);
  const denominator = sumSlices > 0 ? sumSlices : Math.max(totalLabelAmount, 0);

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let accumulatedOffset = 0;

  return (
    <div className="border rounded-xl p-4 bg-white space-y-3">
      <div className="flex items-center justify-between gap-2 border-b pb-2">
        <div>
          <h3 className="font-bold text-sm text-slate-900">Komposisi Pengeluaran Operasional</h3>
          <p className="text-[11px] text-slate-500">Proporsi kategori pengeluaran pada periode aktif</p>
        </div>
        <span className="text-xs font-bold text-rose-700">{rp(denominator)}</span>
      </div>

      {slices.length === 0 ? (
        <p className="text-xs text-slate-400 py-8 text-center">Belum ada pengeluaran tercatat pada periode ini.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
          <div className="sm:col-span-5 flex justify-center">
            <svg width="136" height="136" viewBox="0 0 136 136" className="-rotate-90" role="img" aria-label="Donut chart pengeluaran">
              <circle
                cx="68"
                cy="68"
                r={radius}
                fill="transparent"
                stroke="#f1f5f9"
                strokeWidth="18"
              />
              {slices.map((slice, idx) => {
                const pct = denominator > 0 ? slice.amount / denominator : 0;
                const dashLen = pct * circumference;
                const dashArray = `${dashLen} ${circumference}`;
                const strokeDashoffset = -accumulatedOffset;
                accumulatedOffset += dashLen;
                const color = DONUT_COLORS[idx % DONUT_COLORS.length];

                return (
                  <circle
                    key={slice.category}
                    cx="68"
                    cy="68"
                    r={radius}
                    fill="transparent"
                    stroke={color}
                    strokeWidth="18"
                    strokeDasharray={dashArray}
                    strokeDashoffset={strokeDashoffset}
                  />
                );
              })}
            </svg>
          </div>

          <div className="sm:col-span-7 space-y-1.5">
            {slices.map((slice, idx) => {
              const pct = denominator > 0 ? ((slice.amount / denominator) * 100).toFixed(1) : '0.0';
              const color = DONUT_COLORS[idx % DONUT_COLORS.length];
              return (
                <div key={slice.category} className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="truncate text-slate-700 font-medium">{slice.label}</span>
                    <span className="text-[11px] text-slate-400 shrink-0">({pct}%)</span>
                  </div>
                  <span className="font-semibold text-slate-900 shrink-0">{rp(slice.amount)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function RevenueExpenseBarChart({
  pendapatan,
  pengeluaran,
  hppPlastik,
  keuntunganBersih,
  periodeLabel,
}: {
  pendapatan: number;
  pengeluaran: number;
  hppPlastik: number;
  keuntunganBersih: number;
  periodeLabel: string;
}) {
  const bars = [
    { label: 'Pendapatan', value: Number(pendapatan || 0), barClass: 'bg-blue-600', textClass: 'text-blue-700' },
    { label: 'Pengeluaran Ops', value: Number(pengeluaran || 0), barClass: 'bg-rose-600', textClass: 'text-rose-700' },
    { label: 'HPP Plastik', value: Number(hppPlastik || 0), barClass: 'bg-amber-500', textClass: 'text-amber-700' },
    {
      label: 'Laba Bersih',
      value: Number(keuntunganBersih || 0),
      barClass: Number(keuntunganBersih || 0) >= 0 ? 'bg-emerald-600' : 'bg-red-700',
      textClass: Number(keuntunganBersih || 0) >= 0 ? 'text-emerald-700' : 'text-red-700',
    },
  ];

  const maxAbs = Math.max(...bars.map((b) => Math.abs(b.value)), 1);

  return (
    <div className="border rounded-xl p-4 bg-white space-y-3">
      <div className="flex items-center justify-between gap-2 border-b pb-2">
        <div>
          <h3 className="font-bold text-sm text-slate-900">Perbandingan Pendapatan, Biaya & Laba Bersih</h3>
          <p className="text-[11px] text-slate-500">Ringkasan batang periode {periodeLabel}</p>
        </div>
        <span className="text-[11px] font-medium text-slate-500">Skala proporsional</span>
      </div>

      <div className="space-y-3 pt-1">
        {bars.map((b) => {
          const widthPct = Math.min(100, Math.max(2, Math.round((Math.abs(b.value) / maxAbs) * 100)));
          return (
            <div key={b.label} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">{b.label}</span>
                <span className={`font-bold ${b.textClass}`}>{rp(b.value)}</span>
              </div>
              <div className="w-full h-3 rounded-full overflow-hidden glass-kpi-peach rounded-2xl">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${b.barClass}`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function OwnerDashboard({
  session,
  today,
  mode,
  refDate,
  data,
  errorMsg,
  successMsg,
}: {
  session: UserSession;
  today: string;
  mode: PeriodMode;
  refDate: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  errorMsg?: string;
  successMsg?: string;
}) {
  const [expCategory, setExpCategory] = useState('bbm');
  const [selectedAuditDate, setSelectedAuditDate] = useState<string>('');
  const isReceiptRequired = MANDATORY_CATS.has(expCategory);

  const m = data.periodReport.metrics;
  const cash = data.cash;

  const waSummary = [
    `*LAPORAN PHINISI ES KRISTAL*`,
    `Periode: ${data.range.label}`,
    ``,
    `*A. KEUNTUNGAN BERSIH (LABA RUGI)*`,
    `- Pendapatan Penjualan: ${rp(m.pendapatanPenjualan)}`,
    `- HPP Plastik Terpakai: ${rp(m.hppPlastik)}`,
    `- Pengeluaran Operasional Total: ${rp(m.totalPengeluaranOperasional)}`,
    `- Kewajiban Bonus Driver: ${rp(m.totalBonusTerbentuk)}`,
    `- *Keuntungan Bersih: ${rp(m.keuntunganBersih)}*`,
    ``,
    `*B. ARUS KAS & PENYERAHAN OWNER*`,
    `- Penerimaan Tunai (Jual + Bayar Piutang): ${rp(m.penerimaanTunaiTotal)}`,
    `- Penerimaan Transfer: ${rp(m.penerimaanTransferTotal)}`,
    `- Keluar Kas Pabrik: ${rp(m.pengeluaranKasPabrik)}`,
    `- Bonus Driver Dibayar: ${rp(m.bonusSudahDibayar)}`,
    `- Setoran ke Owner: ${rp(m.penyerahanKeOwner)}`,
    ``,
    `*C. SALDO KAS PABRIK SAAT INI*`,
    `- Saldo Kas Pabrik: ${rp(cash.saldo_kas_pabrik_sekarang)}`,
    `- Total Diterima Owner (Akumulasi): ${rp(data.totalHandoversAllTime ?? m.penyerahanKeOwner)}`,
  ].join('\n');

  const latestIceOpnameMap = new Map<string, { actual_qty: number; theoretical_qty: number; opname_date: string }>(
    data.latestIceOpnames.map((o: { size: string; actual_qty: number; theoretical_qty: number; opname_date: string }) => [
      o.size,
      o,
    ])
  );
  const latestPlasticOpnameMap = new Map<string, { actual_qty: number; theoretical_qty: number; opname_date: string }>(
    data.latestPlasticOpnames.map((o: { size: string; actual_qty: number; theoretical_qty: number; opname_date: string }) => [
      o.size,
      o,
    ])
  );

  const lastOpnameDates = data.latestIceOpnames.map((o: { opname_date: string }) => o.opname_date).sort();
  const latestOpnameDateStr: string | null = lastOpnameDates[lastOpnameDates.length - 1] || null;
  let daysSinceOpname = 999;
  if (latestOpnameDateStr) {
    const diffMs = new Date(today).getTime() - new Date(latestOpnameDateStr).getTime();
    daysSinceOpname = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  const totalTransferMasuk = Number(data.transferSummary?.total_transfer_masuk || 0);
  const totalTransferDiserahkan = Number(data.transferSummary?.total_transfer_diserahkan || 0);
  const saldoTransferStaf = Math.max(totalTransferMasuk - totalTransferDiserahkan, 0);

  const [syncingSheets, setSyncingSheets] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const handleSyncGoogleSheets = async (syncAll = false) => {
    setSyncingSheets(true);
    setSyncMessage(null);
    try {
      const res = await fetch('/api/sheets/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(syncAll ? { all: true } : { start: data.range?.start, end: data.range?.end }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setSyncMessage(`Gagal sync: ${json.error || 'Terjadi kesalahan'}`);
      } else {
        const s = json.summary || {};
        setSyncMessage(
          `Sync berhasil: Pengeluaran +${s.pengeluaranInserted || 0}, Penjualan ${s.penjualanUpdated || 0}, Buku Besar ${s.bukuBesarUpdated || 0}, Produksi ${s.produksiUpdated || 0}, Plastik ${s.kontrolPlastikUpdated || 0}, Kas Owner ${s.kasOwnerUpdated || 0}.`
        );
      }
    } catch (err) {
      setSyncMessage(`Gagal sync: ${err instanceof Error ? err.message : 'Kesalahan jaringan'}`);
    } finally {
      setSyncingSheets(false);
    }
  };

  return (
    <main className="glass-canvas text-stone-800 p-3 md:p-5">
      <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row gap-4 md:gap-5 items-start">
        <aside className="glass-sidebar text-stone-100 rounded-3xl p-4 w-full lg:w-60 shrink-0 lg:sticky lg:top-5 shadow-xl">
          <div className="px-2 pb-4 mb-4 border-b border-white/10 glass-section-audit rounded-2xl">
            <p className="text-[11px] uppercase tracking-[0.2em] text-orange-300/90 font-semibold">Phinisi Es</p>
            <h2 className="text-base font-bold text-white mt-0.5">Owner Console</h2>
            <p className="text-[11px] text-stone-300/80 mt-0.5">Sudiang, Makassar</p>
          </div>
          <nav className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0 text-xs font-medium">
            <a href="#ringkasan-kas" className="glass-nav-active text-white px-3 py-2.5 rounded-xl whitespace-nowrap">
              Ringkasan Kas
            </a>
            <a href="#laporan-operasional" className="text-stone-200/85 hover:bg-white/10 hover:text-white px-3 py-2.5 rounded-xl transition whitespace-nowrap">
              Laporan & Filter
            </a>
            <a href="#kontrol-plastik" className="text-stone-200/85 hover:bg-white/10 hover:text-white px-3 py-2.5 rounded-xl transition whitespace-nowrap">
              Kontrol Plastik
            </a>
            <a href="#audit-log" className="text-stone-200/85 hover:bg-white/10 hover:text-white px-3 py-2.5 rounded-xl transition whitespace-nowrap">
              Audit Log
            </a>
          </nav>
          <div className="hidden lg:block mt-5 pt-4 border-t border-white/10 px-2">
            <p className="text-[11px] text-stone-300/75">Mode tampilan: Warm Glass</p>
          </div>
        </aside>
        <div id="ringkasan-kas" className="flex-1 w-full min-w-0 space-y-5">
      <div className="max-w-7xl mx-auto space-y-6">
        <header className="glass-hero-coral text-white rounded-3xl p-5 md:p-6 shadow-lg">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Sistem Operasional & Keuangan Phinisi Es Kristal</h1>
            <p className="text-blue-200 text-sm">Panel Pengawasan Penuh Owner - Laba Rugi, Arus Kas, Kontrol Plastik & Audit Trail</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs bg-blue-900 px-3 py-1.5 rounded-full">
              {session.name} (OWNER)
            </span>
            <form action={logoutAction}>
              <button type="submit" className="text-xs bg-rose-600 hover:bg-rose-500 text-white font-semibold px-3 py-1.5 rounded-full">
                Keluar
              </button>
            <button
              type="button"
              disabled={syncingSheets}
              onClick={() => handleSyncGoogleSheets(false)}
              className="text-xs bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold px-3 py-1.5 rounded-full"
            >
              {syncingSheets ? 'Menyinkronkan...' : 'Sync Periode ke Sheets'}
            </button>
            <button
              type="button"
              disabled={syncingSheets}
              onClick={() => handleSyncGoogleSheets(true)}
              className="text-xs bg-teal-700 hover:bg-teal-600 disabled:opacity-60 text-white font-semibold px-3 py-1.5 rounded-full"
            >
              Sync Semua ke Sheets
            </button>
            </form>
          </div>
        </header>
        {syncMessage && (
          <div className="glass-panel border-white/60 text-slate-800 text-xs px-4 py-3 rounded-xl shadow-sm flex items-center justify-between gap-3">
            <span>{syncMessage}</span>
            <button type="button" onClick={() => setSyncMessage(null)} className="text-slate-400 hover:text-slate-700 font-bold">?</button>
          </div>
        )}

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

        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm" style={{ background: 'linear-gradient(145deg, rgba(255, 214, 206, 0.90), rgba(244, 179, 169, 0.76))', backdropFilter: 'blur(16px)', borderColor: 'rgba(255,255,255,0.75)' }}>
            <p className="text-xs font-medium text-slate-500 uppercase">Saldo Kas Pabrik Sekarang</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">{rp(cash.saldo_kas_pabrik_sekarang)}</p>
            <p className="text-xs text-slate-400 mt-1">Total Tunai Masuk: {rp(cash.total_uang_tunai_masuk)}</p>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm" style={{ background: 'linear-gradient(145deg, rgba(255, 228, 196, 0.92), rgba(245, 196, 154, 0.78))', backdropFilter: 'blur(16px)', borderColor: 'rgba(255,255,255,0.75)' }}>
            <p className="text-xs font-medium text-slate-500 uppercase">Keuntungan Bersih ({data.range.label})</p>
            <p className={`text-2xl font-bold mt-1 ${m.keuntunganBersih >= 0 ? 'text-blue-900' : 'text-rose-600'}`}>
              {rp(m.keuntunganBersih)}
            </p>
            <p className="text-xs text-slate-400 mt-1">Setoran ke owner tidak mengurangi laba</p>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm" style={{ background: 'linear-gradient(145deg, rgba(244, 215, 200, 0.92), rgba(226, 188, 170, 0.78))', backdropFilter: 'blur(16px)', borderColor: 'rgba(255,255,255,0.75)' }}>
            <p className="text-xs font-medium text-slate-500 uppercase">Saldo Transfer di Staf</p>
            <p className="text-2xl font-bold text-blue-900 mt-1">{rp(saldoTransferStaf)}</p>
            <p className="text-xs text-slate-400 mt-1">
              Total Transfer Masuk: {rp(totalTransferMasuk)} · Diserahkan: {rp(totalTransferDiserahkan)} (reset ke Rp 0 saat disetor)
            </p>
          </div>
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <p className="text-xs font-medium text-slate-500 uppercase">Rekapan Historis Serah Terima Owner</p>
            <div className="flex items-baseline justify-between gap-2" style={{ background: 'linear-gradient(145deg, rgba(232, 214, 208, 0.92), rgba(206, 183, 176, 0.80))', backdropFilter: 'blur(16px)', borderColor: 'rgba(255,255,255,0.75)' }}>
              <span className="text-xs text-slate-600">Kas Pabrik Teoretis Harus Diserahkan:</span>
              <span className="text-base font-bold text-emerald-700">
                {rp(Math.max(Number(cash.saldo_kas_pabrik_sekarang || 0), 0))}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-slate-100 pt-2">
              <span className="text-xs text-slate-600">Total Diterima Owner (Cash + Transfer):</span>
              <span className="text-base font-bold text-slate-900">
                {rp(data.totalHandoversAllTime ?? m.penyerahanKeOwner)}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Akumulasi seluruh serah terima ke owner termasuk catatan historis.
            </p>
          </div>
        </section>

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b pb-4">
            <div>
              <span id="laporan-operasional" className="block -mt-6 pt-6" /><h2 className="text-lg font-bold text-slate-900">Laporan Keuntungan, Arus Kas & Rekap Operasional</h2>
              <p className="text-xs text-slate-500">Periode Aktif: <strong>{data.range.label}</strong></p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <form method="GET" className="flex flex-wrap items-center gap-2">
                <select name="mode" defaultValue={mode} className="border rounded-lg px-3 py-1.5 text-xs font-semibold">
                  <option value="daily">Harian</option>
                  <option value="weekly">Mingguan</option>
                  <option value="monthly">Bulanan</option>
                </select>
                <input type="date" name="date" defaultValue={refDate} className="border rounded-lg px-3 py-1.5 text-xs" />
                <button type="submit" className="bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold px-3 py-2 rounded-lg">
                  Terapkan Filter
                </button>
              </form>
              <a
                href={`/api/export?format=xlsx&mode=${mode}&date=${refDate}`}
                className="bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg"
              >
                Ekspor Excel (.XLSX)
              </a>
              <a
                href={`/api/export?format=pdf&mode=${mode}&date=${refDate}`}
                className="bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold px-3.5 py-2 rounded-lg"
              >
                Ekspor PDF (.PDF)
              </a>
              <CopyReportButton text={waSummary} />
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border rounded-xl p-3.5 bg-blue-50/50 border-blue-200">
              <p className="text-[11px] font-medium text-blue-900">Keuntungan Bersih</p>
              <p className="text-base font-bold text-blue-950 mt-0.5">{rp(m.keuntunganBersih)}</p>
              <p className="text-[10px] text-slate-500 mt-0.5">{data.range.label}</p>
            </div>
            <div className="border rounded-xl p-3.5 bg-slate-50 border-slate-200">
              <p className="text-[11px] font-medium text-slate-600">Total Pendapatan Penjualan</p>
              <p className="text-base font-bold text-slate-900 mt-0.5">{rp(m.pendapatanPenjualan)}</p>
              <p className="text-[10px] text-slate-500 mt-0.5">Tunai + Transfer + Piutang</p>
            </div>
            <div className="border rounded-xl p-3.5 bg-rose-50/50 border-rose-200">
              <p className="text-[11px] font-medium text-rose-900">Total Pengeluaran Operasional</p>
              <p className="text-base font-bold text-rose-700 mt-0.5">{rp(m.totalPengeluaranOperasional)}</p>
              <p className="text-[10px] text-slate-500 mt-0.5">Termasuk bonus & operasional</p>
            </div>
            <div className="border rounded-xl p-3.5 bg-emerald-50/50 border-emerald-200">
              <p className="text-[11px] font-medium text-emerald-950">Kas Tunai Periode Ini</p>
              <p className="text-base font-bold text-emerald-700 mt-0.5">{rp(m.cashSeharusnyaPeriode ?? 0)}</p>
              <p className="text-[10px] text-slate-500 mt-0.5">Transfer periode ini: {rp(m.transferSeharusnyaPeriode ?? 0)}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ExpenseDonutChart
              items={data.periodReport?.expenses || []}
              totalLabelAmount={Number(m.totalPengeluaranOperasional || 0)}
            />
            <RevenueExpenseBarChart
              pendapatan={Number(m.pendapatanPenjualan || 0)}
              pengeluaran={Number(m.totalPengeluaranOperasional || 0)}
              hppPlastik={Number(m.hppPlastik || 0)}
              keuntunganBersih={Number(m.keuntunganBersih || 0)}
              periodeLabel={data.range.label}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
            <div className="border rounded-xl p-4 bg-blue-50/40 space-y-2">
              <h3 className="font-bold text-sm text-blue-950 border-b border-blue-200 pb-1.5">
                A. Laporan Keuntungan (Laba Rugi Akrual)
              </h3>
              <div className="flex justify-between"><span>Pendapatan Penjualan Tunai</span><span>{rp(m.penjualanTunai)}</span></div>
              <div className="flex justify-between"><span>Pendapatan Penjualan Transfer</span><span>{rp(m.penjualanTransfer)}</span></div>
              <div className="flex justify-between"><span>Pendapatan Penjualan Piutang</span><span>{rp(m.penjualanPiutang)}</span></div>
              <div className="flex justify-between font-bold border-t pt-1"><span>Total Pendapatan Penjualan</span><span>{rp(m.pendapatanPenjualan)}</span></div>
              <div className="flex justify-between text-rose-700"><span>(-) HPP Plastik Terpakai (Rata-Rata Tertimbang)</span><span>-{rp(m.hppPlastik)}</span></div>
              <div className="flex justify-between text-rose-700"><span>(-) Pengeluaran Operasional Kas Pabrik</span><span>-{rp(m.pengeluaranKasPabrik)}</span></div>
              <div className="flex justify-between text-rose-700"><span>(-) Biaya Dibayar Langsung Owner</span><span>-{rp(m.biayaDibayarOwner)}</span></div>
              <div className="flex justify-between text-rose-700"><span>(-) Pengeluaran Transfer Rekening Lain</span><span>-{rp(m.pengeluaranTransferLain)}</span></div>
              <div className="flex justify-between font-bold text-sm border-t border-blue-200 pt-1.5 text-blue-950">
                <span>KEUNTUNGAN BERSIH</span>
                <span>{rp(m.keuntunganBersih)}</span>
              </div>
            </div>

            <div className="border rounded-xl p-4 bg-emerald-50/40 space-y-2">
              <h3 className="font-bold text-sm text-emerald-950 border-b border-emerald-200 pb-1.5">
                B. Arus Kas Aktual & Penyerahan Uang ke Owner
              </h3>
              <div className="flex justify-between"><span>Penerimaan Tunai Penjualan Baru</span><span>{rp(m.penjualanTunai)}</span></div>
              <div className="flex justify-between"><span>Penerimaan Tunai Pembayaran Piutang (Tgl Diterima)</span><span>{rp(m.bayarPiutangTunai)}</span></div>
              <div className="flex justify-between font-bold border-t pt-1"><span>Total Penerimaan Tunai Periode Ini</span><span>{rp(m.penerimaanTunaiTotal)}</span></div>
              <div className="flex justify-between"><span>Total Penerimaan Transfer (Jual + Bayar Piutang)</span><span>{rp(m.penerimaanTransferTotal)}</span></div>
              <div className="flex justify-between text-rose-700"><span>(-) Pengeluaran Operasional Kas Pabrik</span><span>-{rp(m.pengeluaranKasPabrik)}</span></div>
              <div className="flex justify-between font-bold text-teal-900 border-t border-emerald-200 pt-1.5">
                <span>Penyerahan Uang ke Owner (Non-Biaya Operasional)</span>
                <span>{rp(m.penyerahanKeOwner)}</span>
              </div>
              <div className="flex justify-between text-slate-700 border-t border-emerald-200 pt-1.5">
                <span>Uang Start Awal Mingguan (Cash)</span>
                <span>{rp(m.uangStartAwalPeriode ?? 0)}</span>
              </div>
              <div className="flex justify-between font-bold text-teal-950">
                <span>Cash di Kas Pabrik Seharusnya (Periode Ini)</span>
                <span>{rp(m.cashSeharusnyaPeriode ?? 0)}</span>
              </div>
              <div className="flex justify-between text-emerald-900 font-semibold">
                <span>Cash Telah Diterima Owner (Periode Ini)</span>
                <span>{rp(m.cashTelahDiterimaPeriode ?? 0)}</span>
              </div>
              <div className="flex justify-between font-bold text-indigo-950 border-t border-emerald-200 pt-1.5">
                <span>Saldo Transfer di Staff Seharusnya (Periode Ini)</span>
                <span>{rp(m.transferSeharusnyaPeriode ?? m.penerimaanTransferTotal)}</span>
              </div>
              <div className="flex justify-between text-indigo-800 font-semibold">
                <span>Transfer Telah Diterima Owner (Periode Ini)</span>
                <span>{rp(m.transferTelahDiterimaPeriode ?? 0)}</span>
              </div>
              <p className="text-[11px] text-slate-500 pt-1">
                * Pembayaran piutang lama dicatat sebagai penerimaan pada tanggal uang diterima dan tidak dihitung ulang sebagai penjualan baru.
              </p>
            </div>
          </div>
        </section>

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4 text-xs">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b pb-3 glass-section-cold rounded-2xl">
            <div>
              <h2 className="text-base font-bold text-blue-950">Rekapan Stok Es Cold Storage (Owner)</h2>
              <p className="text-slate-500">
                Rekap otomatis pergerakan bungkus es di cold storage berdasarkan alur harian agar Owner mudah mencocokkan stok siap dengan transaksi keluar & opname.
              </p>
            </div>
            <span className="text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 px-3 py-1 rounded-full">
              Periode Acuan: {refDate} | Opname Terakhir: {data.lastOpnameDate || 'Belum ada'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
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
                    <td className="p-2.5 font-bold text-sm">{row.size}</td>
                    <td className="p-2.5">{row.awal} bks</td>
                    <td className="p-2.5 text-emerald-700 font-semibold">+{row.layak_jual} bks</td>
                    <td className="p-2.5">{row.keluar} bks</td>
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
        </section>
        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4 text-xs">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b pb-3 glass-section-cold rounded-2xl">
            <div>
              <h2 className="text-base font-bold text-blue-950">Stok Opname Cold Storage (Sisa Fisik Hari Opname)</h2>
              <p className="text-slate-500">
                Catat sisa fisik bungkus es di cold storage pada hari Anda mengecek/opname. Bandingkan dengan sisa lembar plastik untuk melihat pergerakan bungkus sebelum dicocokkan dengan kas & piutang.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-600 bg-slate-100 px-3 py-1 rounded-full">
              Opname Terakhir: {data.lastOpnameDate || 'Belum pernah dilakukan'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-100 text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Ukuran</th>
                  <th className="p-2.5">Sisa Fisik Cold Storage (Opname Terakhir)</th>
                  <th className="p-2.5">Sisa Plastik Tersedia</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.iceStock.map((row: { size: string; stok_awal_atau_opname: number }) => {
                  const plastikRow = data.plasticStock.find(
                    (p: { size: string; stok_teoretis: number }) => p.size === row.size
                  );
                  return (
                    <tr key={row.size}>
                      <td className="p-2.5 font-bold text-sm">{row.size}</td>
                      <td className="p-2.5 font-bold text-blue-900 text-sm">
                        {row.stok_awal_atau_opname} bks
                      </td>
                      <td className="p-2.5 font-semibold text-indigo-900">
                        {plastikRow ? `${plastikRow.stok_teoretis} lbr` : '-'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <form action={simpanOpnameColdStorage} className="bg-blue-50/50 border border-blue-100 rounded-xl p-4 space-y-3">
            <h3 className="font-bold text-sm text-blue-950">Catat Sisa Fisik Cold Storage Hari Opname</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium mb-1">Tanggal Opname</label>
                <input
                  type="date"
                  name="opname_date"
                  defaultValue={today}
                  required
                  className="w-full border bg-white rounded-lg p-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Sisa Cold Storage 5kg (Bks)</label>
                <input
                  type="number"
                  name="actual_5kg"
                  min="0"
                  placeholder="Contoh: 10 atau 0"
                  className="w-full border bg-white rounded-lg p-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Sisa Cold Storage 10kg (Bks)</label>
                <input
                  type="number"
                  name="actual_10kg"
                  min="0"
                  placeholder="Contoh: 10 atau 0"
                  className="w-full border bg-white rounded-lg p-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Sisa Cold Storage 20kg (Bks)</label>
                <input
                  type="number"
                  name="actual_20kg"
                  min="0"
                  placeholder="Contoh: 10 atau 0"
                  className="w-full border bg-white rounded-lg p-2"
                />
              </div>
            </div>
            <div className="flex flex-col md:flex-row gap-2">
              <input
                type="text"
                name="notes"
                placeholder="Catatan opname (opsional, misal: Cek akhir pekan sebelum pulang / minggu depan)"
                className="flex-1 border bg-white rounded-lg p-2"
              />
              <button
                type="submit"
                className="bg-blue-900 hover:bg-blue-800 text-white font-semibold px-5 py-2 rounded-lg"
              >
                Simpan Sisa Cold Storage
              </button>
            </div>
          </form>
        </section>

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
          <div className="border-b pb-3 glass-section-plastic rounded-2xl">
            <span id="kontrol-plastik" className="block -mt-6 pt-6" /><h2 className="text-lg font-bold text-purple-950">Modul Kontrol Persediaan Plastik (5 kg, 10 kg, 20 kg)</h2>
            <p className="text-xs text-slate-500">
              Pembelian plastik oleh Owner otomatis menghitung ulang Harga Rata-Rata Tertimbang (Weighted Average Cost).
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 text-slate-600 uppercase">
                <tr>
                  <th className="p-2.5">Ukuran</th>
                  <th className="p-2.5">Stok Awal</th>
                  <th className="p-2.5">Pembelian</th>
                  <th className="p-2.5">Terpakai</th>
                  <th className="p-2.5">Plastik Rusak</th>
                  <th className="p-2.5 font-bold text-purple-900">Stok Teoretis</th>
                  <th className="p-2.5">Stok Aktual Opname</th>
                  <th className="p-2.5">Selisih & %</th>
                  <th className="p-2.5 font-bold">Harga Rata-Rata Tertimbang</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.plasticStock.map((row: {
                  size: string;
                  stok_awal: number;
                  pembelian: number;
                  plastik_terpakai: number;
                  plastik_kosong_rusak: number;
                  stok_teoretis: number;
                  harga_rata_rata_tertimbang: number;
                }) => {
                  const lastOp = latestPlasticOpnameMap.get(row.size);
                  const teoretisNow = Number(row.stok_teoretis || 0);
                  const selisih = lastOp ? Number(lastOp.actual_qty) - teoretisNow : 0;
                  const pct =
                    lastOp && teoretisNow > 0
                      ? ((selisih / teoretisNow) * 100).toFixed(2)
                      : '0.00';
                  return (
                    <tr key={row.size}>
                      <td className="p-2.5 font-bold">{row.size}</td>
                      <td className="p-2.5">{row.stok_awal}</td>
                      <td className="p-2.5 text-emerald-700">+{row.pembelian}</td>
                      <td className="p-2.5">{row.plastik_terpakai}</td>
                      <td className="p-2.5 text-rose-600">{row.plastik_kosong_rusak}</td>
                      <td className="p-2.5 font-bold text-purple-900 text-sm">{row.stok_teoretis} lbr</td>
                      <td className="p-2.5">{lastOp ? `${lastOp.actual_qty} lbr (${lastOp.opname_date})` : '-'}</td>
                      <td className={`p-2.5 font-bold ${selisih !== 0 ? 'text-rose-600' : 'text-slate-600'}`}>
                        {lastOp ? `${selisih} lbr (${pct}%)` : '-'}
                      </td>
                      <td className="p-2.5 font-bold text-slate-900">{rp(row.harga_rata_rata_tertimbang)} / lbr</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <form action={beliPlastik} className="border rounded-xl p-4 bg-purple-50/40 space-y-2.5">
              <h3 className="font-bold text-sm text-purple-950">Input Pembelian Plastik (Khusus Owner)</h3>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium mb-1">Tanggal Beli</label>
                  <input type="date" name="purchase_date" defaultValue={today} required className="w-full border bg-white rounded p-1.5" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Ukuran</label>
                  <select name="size" className="w-full border bg-white rounded p-1.5">
                    <option value="5kg">5 kg</option>
                    <option value="10kg">10 kg</option>
                    <option value="20kg">20 kg</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Jumlah (Lembar)</label>
                  <input type="number" name="qty" min="1" required className="w-full border bg-white rounded p-1.5" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium mb-1">Harga Beli per Lembar (Rp)</label>
                  <CurrencyInput name="unit_price" min="0" required className="w-full border bg-white rounded p-1.5"  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Supplier</label>
                  <input type="text" name="supplier_name" placeholder="Nama toko/pabrik plastik" className="w-full border bg-white rounded p-1.5" />
                </div>
              </div>
              <button type="submit" className="w-full bg-purple-900 hover:bg-purple-800 text-white font-semibold py-2 rounded-lg">
                Simpan Pembelian Plastik
              </button>
            </form>

            <form action={simpanOpnamePlastik} className="border rounded-xl p-4 bg-slate-50 space-y-2.5">
              <h3 className="font-bold text-sm text-slate-900">Stock Opname Persediaan Plastik</h3>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium mb-1">Tanggal Opname</label>
                  <input type="date" name="opname_date" defaultValue={today} required className="w-full border bg-white rounded p-1.5" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Ukuran</label>
                  <select name="size" className="w-full border bg-white rounded p-1.5">
                    <option value="5kg">5 kg</option>
                    <option value="10kg">10 kg</option>
                    <option value="20kg">20 kg</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Stok Fisik (Lembar)</label>
                  <input type="number" name="actual_qty" min="0" required className="w-full border bg-white rounded p-1.5" />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Keterangan (Wajib jika ada selisih)</label>
                <input type="text" name="notes" placeholder="Alasan selisih fisik plastik" className="w-full border bg-white rounded p-1.5" />
              </div>
              <button type="submit" className="w-full bg-slate-800 hover:bg-slate-700 text-white font-semibold py-2 rounded-lg">
                Simpan Opname Plastik
              </button>
            </form>
          </div>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form action={tambahProduksiBatch} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3 text-xs">
              <h3 className="font-bold text-base text-blue-900 border-b pb-2">Input Produksi Multi-Ukuran</h3>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" name="event_date" defaultValue={today} required className="border rounded p-2" />
                <input type="text" name="notes" placeholder="Catatan produksi" className="border rounded p-2" />
              </div>
              <div className="grid grid-cols-3 gap-2 px-2 text-[11px] font-semibold text-slate-500">
                <span>Ukuran</span>
                <span>Produksi (Bks)</span>
                <span>Plastik Rusak (Lbr)</span>
              </div>
              {(['5kg', '10kg', '20kg'] as const).map((sz) => (
                <div key={sz} className="grid grid-cols-3 gap-2 items-center bg-slate-50 p-2 rounded border">
                  <span className="font-bold">{sz}</span>
                  <input type="number" name={`gross_${sz}`} min="0" defaultValue="0" placeholder="Produksi (Bks)" className="border bg-white rounded p-1.5" />
                  <input type="number" name={`damaged_plastic_${sz}`} min="0" defaultValue="0" placeholder="Plastik Rusak (Lbr)" className="border bg-white rounded p-1.5" />
                </div>
              ))}
              <button type="submit" className="w-full bg-blue-900 hover:bg-blue-800 text-white font-semibold py-2 rounded-lg">
                Simpan Produksi
              </button>
            </form>

            <form action={simpanSerahKasOwner} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3 text-xs">
            <h3 className="font-bold text-base text-teal-900 border-b pb-2">Serah Terima Kas ke Owner</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div>
                <label className="block font-medium mb-1">Tanggal Setor</label>
                <input type="date" name="handover_date" defaultValue={today} required className="w-full border rounded p-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal Cash (Rp)</label>
                <input type="number" name="cash_handed_over" min="0" defaultValue="0" required className="w-full border rounded p-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal Transfer (Rp)</label>
                <input type="number" name="transfer_handed_over" min="0" defaultValue="0" required className="w-full border rounded p-2" />
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Catatan Setoran</label>
              <input type="text" name="notes" placeholder="Contoh: Setoran kas & transfer ke owner" className="w-full border rounded p-2" />
            </div>
            <button type="submit" className="w-full bg-teal-800 hover:bg-teal-700 text-white font-semibold py-2 rounded-lg">
              Catat Setoran ke Owner
            </button>
          </form>
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3 text-xs md:col-span-2">
              <h3 className="font-bold text-base text-slate-900 border-b pb-2">Riwayat Serah Terima ke Owner</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-2 pr-3">Tanggal</th>
                      <th className="py-2 pr-3">Cash</th>
                      <th className="py-2 pr-3">Transfer</th>
                      <th className="py-2 pr-3">Total</th>
                      <th className="py-2 pr-3">Catatan</th>
                      <th className="py-2">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.recentHandovers || []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-4 text-center text-slate-400">
                          Belum ada riwayat serah terima.
                        </td>
                      </tr>
                    ) : (
                      (data.recentHandovers || []).map((h: {
                        id: string;
                        handover_date: string;
                        cash_handed_over?: number | string;
                        transfer_handed_over?: number | string;
                        amount_handed_over: number | string;
                        notes?: string | null;
                      }) => (
                        <tr key={h.id} className="border-b last:border-b-0">
                          <td className="py-2 pr-3 whitespace-nowrap">{h.handover_date}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">{rp(Number(h.cash_handed_over || 0))}</td>
                          <td className="py-2 pr-3 whitespace-nowrap">{rp(Number(h.transfer_handed_over || 0))}</td>
                          <td className="py-2 pr-3 whitespace-nowrap font-semibold">{rp(Number(h.amount_handed_over || 0))}</td>
                          <td className="py-2 pr-3">{h.notes || '-'}</td>
                          <td className="py-2">
                            <form
                              action={batalkanSerahKasOwner}
                              onSubmit={(e) => {
                                if (!window.confirm(`Yakin batalkan serah terima tanggal ${h.handover_date} sebesar ${rp(Number(h.amount_handed_over || 0))}?`)) {
                                  e.preventDefault();
                                }
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <input type="hidden" name="id" value={h.id} />
                              <input
                                type="text"
                                name="reason"
                                placeholder="Alasan batal..."
                                required
                                className="border rounded px-2 py-1 text-[11px] w-36"
                              />
                              <button
                                type="submit"
                                className="bg-rose-600 hover:bg-rose-500 text-white font-semibold px-2.5 py-1 rounded text-[11px] whitespace-nowrap"
                              >
                                Batalkan
                              </button>
                            </form>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
        </section>
        
        <form action={simpanUangStartAwalMingguan} className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3 text-xs">
            <h3 className="font-bold text-base text-blue-950 border-b pb-2">Uang Start Awal Mingguan (Cash)</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div>
                <label className="block font-medium mb-1">Tanggal Awal Minggu</label>
                <input type="date" name="week_start_date" defaultValue={today} required className="w-full border rounded p-2" />
              </div>
              <div>
                <label className="block font-medium mb-1">Nominal Start Awal Cash (Rp)</label>
                <input
                  type="number"
                  name="start_cash_amount"
                  min="0"
                  defaultValue={data.weeklyStartCash ?? 0}
                  required
                  className="w-full border rounded p-2"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium mb-1">Catatan</label>
              <input type="text" name="notes" placeholder="Contoh: Modal kas awal minggu di laci pabrik" className="w-full border rounded p-2" />
            </div>
            <button type="submit" className="w-full bg-blue-900 hover:bg-blue-800 text-white font-semibold py-2 rounded-lg">
              Simpan Uang Start Awal Mingguan
            </button>
          </form>

        <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4 text-xs">
          <div className="border-b pb-2">
            <h2 className="text-base font-bold text-slate-900">Manajemen Karyawan Driver (Dropdown Pengantaran)</h2>
            <p className="text-slate-500">Tambah driver baru, ubah nama driver, atau hapus driver yang sudah keluar. Riwayat pengantaran lama tetap aman tersimpan.</p>
          </div>

          <form action={tambahDriver} className="flex flex-col sm:flex-row gap-2 max-w-md">
            <input type="text" name="driver_name" required placeholder="Nama driver baru..." className="flex-1 border rounded-lg px-3 py-2" />
            <button type="submit" className="bg-blue-900 hover:bg-blue-800 text-white font-semibold px-4 py-2 rounded-lg">
              + Tambah Driver
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.drivers.map((drv: { id: string; name: string }) => (
              <div key={drv.id} className="border rounded-lg p-3 bg-slate-50 flex items-center justify-between gap-2">
                <form action={ubahDriver} className="flex items-center gap-1.5 flex-1">
                  <input type="hidden" name="driver_id" value={drv.id} />
                  <input type="text" name="new_name" defaultValue={drv.name} required className="w-full border bg-white rounded px-2 py-1 text-xs font-semibold" />
                  <button type="submit" className="bg-slate-800 hover:bg-slate-700 text-white px-2.5 py-1 rounded font-semibold">
                    Simpan
                  </button>
                </form>
                <form action={hapusDriver}>
                  <input type="hidden" name="driver_id" value={drv.id} />
                  <button type="submit" className="bg-rose-600 hover:bg-rose-500 text-white px-2.5 py-1 rounded font-semibold">
                    Hapus
                  </button>
                </form>
              </div>
            ))}
          </div>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <form action={tambahPengambilanLangsung} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <h3 className="font-bold text-sm text-emerald-800 border-b pb-1.5">Pengambilan Langsung (Lunas)</h3>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" name="event_date" defaultValue={today} required className="border rounded p-1.5" />
              <select name="payment_method" className="border rounded p-1.5">
                <option value="cash">Tunai (Cash)</option>
                <option value="transfer">Transfer</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['5kg', '10kg', '20kg'] as const).map((sz) => (
                <div key={sz}>
                  <label className="block font-bold">{sz}</label>
                  <input type="number" name={`qty_${sz}`} min="0" defaultValue="0" className="w-full border rounded p-1.5" />
                </div>
              ))}
            </div>
            <input type="text" name="notes" placeholder="Catatan" className="w-full border rounded p-1.5" />
            <button type="submit" className="w-full bg-emerald-700 text-white font-semibold py-2 rounded-lg">
              Simpan Ambil Langsung
            </button>
          </form>

          <form action={tambahPengantaran} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <h3 className="font-bold text-sm text-teal-800 border-b pb-1.5">Pengantaran Driver</h3>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" name="event_date" defaultValue={today} required className="border rounded p-1.5" />
              <select name="driver_name" required className="border rounded p-1.5 bg-white">
                  <option value="">-- Pilih Driver --</option>
                  {data.drivers.filter((d: { is_active: boolean }) => d.is_active).map((d: { id: string; name: string }) => (
                    <option key={d.id} value={d.name}>{d.name}</option>
                  ))}
                </select>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['5kg', '10kg', '20kg'] as const).map((sz) => (
                <div key={sz}>
                  <label className="block font-bold">{sz}</label>
                  <input type="number" name={`qty_${sz}`} min="0" defaultValue="0" className="w-full border rounded p-1.5" />
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select name="payment_method" className="border rounded p-1.5">
                <option value="cash">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="receivable">Piutang</option>
              </select>
              <select name="existing_customer_id" className="border rounded p-1.5">
                <option value="">-- Pelanggan Baru --</option>
                {data.customers.map((c: { id: string; name: string }) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <input type="text" name="customer_name" placeholder="Nama pelanggan baru (jika piutang)" className="w-full border rounded p-1.5" />
            <button type="submit" className="w-full bg-teal-800 text-white font-semibold py-2 rounded-lg">
              Simpan Pengantaran
            </button>
          </form>

          <form action={tambahPengeluaran} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <h3 className="font-bold text-sm text-rose-800 border-b pb-1.5">Input Pengeluaran</h3>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" name="expense_date" defaultValue={today} required className="border rounded p-1.5" />
              <select
                name="category"
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="border rounded p-1.5"
              >
                <option value="bbm">BBM (Wajib Foto)</option>
                <option value="perawatan_kendaraan">Perawatan Kendaraan (Wajib Foto)</option>
                <option value="material_operasional">Material Pabrik (Wajib Foto)</option>
                <option value="konsumsi">Konsumsi Harian (Opsional)</option>
                <option value="listrik">Listrik (Opsional)</option>
                <option value="gaji">Gaji Karyawan (Opsional)</option>
                <option value="perawatan_mesin">Perawatan Mesin (Opsional)</option>
              </select>
            </div>
            <input type="text" name="description" required placeholder="Keterangan pengeluaran" className="w-full border rounded p-1.5" />
            <div className="grid grid-cols-2 gap-2">
              <CurrencyInput name="amount" min="1" required placeholder="Nominal (Rp)" className="border rounded p-1.5"  />
              <select name="source" className="border rounded p-1.5">
                <option value="factory_cash">Kas Pabrik</option>
                <option value="owner_direct">Dibayar Langsung Owner</option>
                <option value="other_transfer">Transfer Rekening Lain</option>
              </select>
            </div>
            <input type="file" name="receipt" accept="image/*" required={isReceiptRequired} className="w-full border rounded p-1" />
            <button type="submit" className="w-full bg-rose-700 text-white font-semibold py-2 rounded-lg">
              Simpan Pengeluaran
            </button>
          </form>
        </section>

        <section className="grid grid-cols-1 lg:grid-cols-1 gap-6 text-xs">
          <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3">
            <h3 className="font-bold text-base text-slate-900">Piutang Pelanggan Aktif (Pembayaran Bertahap / Lunas)</h3>
            {data.allReceivables.length === 0 ? (
              <p className="text-slate-400">Tidak ada piutang berjalan.</p>
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                {data.allReceivables.map((r: {
                  id: string;
                  event_date: string;
                  customer_name: string;
                  size: string;
                  qty: number;
                  remaining_balance: number;
                }) => (
                  <div key={r.id} className="border rounded-lg p-3 space-y-2">
                    <div className="flex justify-between">
                      <span className="font-bold">{r.customer_name} ({r.event_date} - {r.size}x{r.qty})</span>
                      <span className="font-bold text-rose-700">Sisa: {rp(r.remaining_balance)}</span>
                    </div>
                    <form action={bayarPiutangBertahap} className="grid grid-cols-4 gap-1.5">
                      <input type="hidden" name="receivable_id" value={r.id} />
                      <input type="date" name="payment_date" defaultValue={today} required className="border rounded px-2 py-1" />
                      <CurrencyInput name="amount" min="1" max={r.remaining_balance} defaultValue={r.remaining_balance} required className="border rounded px-2 py-1"  />
                      <select name="method" className="border rounded px-2 py-1">
                        <option value="cash">Cash</option>
                        <option value="transfer">Transfer</option>
                      </select>
                      <button type="submit" className="bg-emerald-700 text-white font-semibold rounded px-2 py-1">
                        Bayar
                      </button>
                    </form>
                  </div>
                ))}
              </div>
            )}
          </div>

        </section>


        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <h3 className="font-bold text-sm text-blue-950 border-b pb-1.5">Riwayat Produksi & Void</h3>
            {data.recentProductions.map((p: {
              id: string;
              event_date: string;
              size: string;
              gross_qty: number;
              damaged_product_qty: number;
              good_qty: number;
              is_voided: boolean;
            }) => (
              <div key={p.id} className={`border-b pb-2 ${p.is_voided ? 'opacity-50' : ''}`}>
                <p className="font-semibold">
                  [{p.event_date}] {p.size} - Bruto {p.gross_qty} | Layak {p.good_qty}
                </p>
                {p.is_voided ? (
                  <span className="text-rose-700 font-bold">VOID</span>
                ) : (
                  <form action={voidProduksi} className="flex gap-1 mt-1">
                    <input type="hidden" name="production_id" value={p.id} />
                    <input type="text" name="void_reason" required placeholder="Alasan void" className="flex-1 border rounded px-1.5 py-0.5" />
                    <button type="submit" className="bg-rose-700 text-white px-2 py-0.5 rounded font-semibold">Void</button>
                  </form>
                )}
              </div>
            ))}
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <h3 className="font-bold text-sm text-emerald-950 border-b pb-1.5">Riwayat Distribusi & Void</h3>
            {data.recentDistributions.map((d: {
              id: string;
              event_date: string;
              dist_type: string;
              driver_name: string | null;
              size: string;
              qty: number;
              total_amount: number;
              is_voided: boolean;
            }) => (
              <div key={d.id} className={`border-b pb-2 ${d.is_voided ? 'opacity-50' : ''}`}>
                <p className="font-semibold">
                  [{d.event_date}] {d.dist_type === 'pickup' ? 'Ambil' : `Antar (${d.driver_name})`} {d.size}x{d.qty} ({rp(d.total_amount)})
                </p>
                {d.is_voided ? (
                  <span className="text-rose-700 font-bold">VOID</span>
                ) : (
                  <form action={voidDistribusi} className="flex gap-1 mt-1">
                    <input type="hidden" name="distribution_id" value={d.id} />
                    <input type="text" name="void_reason" required placeholder="Alasan void" className="flex-1 border rounded px-1.5 py-0.5" />
                    <button type="submit" className="bg-rose-700 text-white px-2 py-0.5 rounded font-semibold">Void</button>
                  </form>
                )}
              </div>
            ))}
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-2.5">
            <h3 className="font-bold text-sm text-rose-950 border-b pb-1.5">Riwayat Pengeluaran & Void</h3>
            {data.recentExpenses.map((e: {
              id: string;
              expense_date: string;
              category: string;
              description: string;
              amount: number;
              receipt_url: string | null;
              is_voided: boolean;
            }) => (
              <div key={e.id} className={`border-b pb-2 ${e.is_voided ? 'opacity-50' : ''}`}>
                <p className="font-semibold">
                  [{e.expense_date}] {e.category.toUpperCase()} {rp(e.amount)}{' '}
                  {e.receipt_url && (
                    <a href={e.receipt_url} target="_blank" rel="noreferrer" className="text-blue-700 underline">[Nota]</a>
                  )}
                </p>
                <p className="text-slate-500">{e.description}</p>
                {e.is_voided ? (
                  <span className="text-rose-700 font-bold">VOID</span>
                ) : (
                  <form action={voidPengeluaran} className="flex gap-1 mt-1">
                    <input type="hidden" name="expense_id" value={e.id} />
                    <input type="text" name="void_reason" required placeholder="Alasan void" className="flex-1 border rounded px-1.5 py-0.5" />
                    <button type="submit" className="bg-rose-700 text-white px-2 py-0.5 rounded font-semibold">Void</button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </section>

                <section className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2" data-card="audit-log">
            <span id="audit-log" className="block -mt-6 pt-6" /><h2 className="text-base font-bold text-slate-900">Audit Log Perubahan & Pembatalan Sistem</h2>
            <span className="text-xs text-slate-500">Riwayat 7 hari terakhir · Klik tanggal untuk melihat log per hari</span>
          </div>

          {(() => {
            type AuditLogItem = {
              id: string;
              tanggal_wita?: string;
              waktu_wita: string;
              changed_by: string;
              action_type: string;
              table_name: string;
              reason: string;
              old_values: unknown;
              new_values: unknown;
            };
            const logs = (data.auditLogs || []) as AuditLogItem[];
            const dateList = Array.from(
              new Set(
                logs.map((l) => l.tanggal_wita || (l.waktu_wita ? l.waktu_wita.slice(0, 10) : today))
              )
            );
            const activeLogDate =
              (typeof selectedAuditDate !== 'undefined' && selectedAuditDate) ||
              dateList[0] ||
              today;
            const dayLogs = logs.filter((l: AuditLogItem) => (l.tanggal_wita || (l.waktu_wita ? l.waktu_wita.slice(0, 10) : '')) === activeLogDate);
            const filteredLogs = dayLogs.filter((l: AuditLogItem, idx: number) => {
              const actorStr = String(l.changed_by || '').trim();
              const isSys =
                !actorStr ||
                actorStr === 'Sistem / Trigger DB' ||
                actorStr === 'Sistem' ||
                actorStr === '22222222-2222-2222-2222-222222222222' ||
                /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorStr);
              if (!isSys) return true;

              const rawVal = typeof l.new_values === 'string' ? l.new_values : JSON.stringify(l.new_values || {});
              const sizeMatch = rawVal.match(/\b(5kg|10kg|20kg)\b/i);
              const lSize = sizeMatch && sizeMatch[1] ? sizeMatch[1].toLowerCase() : '';
              const qtyMatch = rawVal.match(/"?(?:good_qty|qty|amount)"?\s*[:=]\s*"?([0-9.]+)/i);
              const lQty = qtyMatch && qtyMatch[1] ? qtyMatch[1] : '';
              const lTs = String(l.waktu_wita || '');
              const lSecPrefix = lTs.slice(0, 19);
              const lParsed = Date.parse(lTs.includes('T') ? lTs : lTs.replace(' ', 'T'));
              const lSec = Number.isNaN(lParsed) ? Number.NaN : Math.floor(lParsed / 1000);

              return !dayLogs.some((other: AuditLogItem, oIdx: number) => {
                if (oIdx === idx) return false;
                const oActorStr = String(other.changed_by || '').trim();
                const oIsSys =
                  !oActorStr ||
                  oActorStr === 'Sistem / Trigger DB' ||
                  oActorStr === 'Sistem' ||
                  oActorStr === '22222222-2222-2222-2222-222222222222' ||
                  /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(oActorStr);
                if (oIsSys) return false;
                if (other.action_type !== l.action_type || other.table_name !== l.table_name) return false;

                const oRawVal = typeof other.new_values === 'string' ? other.new_values : JSON.stringify(other.new_values || {});
                const oSizeMatch = oRawVal.match(/\b(5kg|10kg|20kg)\b/i);
                const oSize = oSizeMatch && oSizeMatch[1] ? oSizeMatch[1].toLowerCase() : '';
                const oQtyMatch = oRawVal.match(/"?(?:good_qty|qty|amount)"?\s*[:=]\s*"?([0-9.]+)/i);
                const oQty = oQtyMatch && oQtyMatch[1] ? oQtyMatch[1] : '';
                if (lSize && oSize && lSize !== oSize) return false;
                if (lQty && oQty && lQty !== oQty) return false;

                const oTs = String(other.waktu_wita || '');
                if (lSecPrefix && oTs.slice(0, 19) === lSecPrefix) return true;
                const oParsed = Date.parse(oTs.includes('T') ? oTs : oTs.replace(' ', 'T'));
                const oSec = Number.isNaN(oParsed) ? Number.NaN : Math.floor(oParsed / 1000);
                return !Number.isNaN(lSec) && !Number.isNaN(oSec) && Math.abs(lSec - oSec) <= 2;
              });
            });
            const formatActor = (actor: string) => {
              const raw = String(actor || '').trim().toLowerCase();
              if (!raw) return 'Sistem';
              if (
                raw === 'sistem' ||
                raw === 'sistem / trigger db' ||
                raw === '22222222-2222-2222-2222-222222222222' ||
                /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw)
              ) {
                return 'Sistem';
              }
              if (raw.includes('owner')) return 'Owner';
              if (raw.includes('staff') || raw.includes('operator')) return 'Staff';
              return actor;
            };

            const formatActionLabel = (actionType: string, tableName: string, rawVal?: unknown) => {
              const act = String(actionType || '').toUpperCase();
              const tbl = String(tableName || '').toLowerCase();
              const isDeleteOrVoid = act === 'VOID' || act === 'DELETE';

              if (tbl === 'distributions') {
                return isDeleteOrVoid ? 'Hapus Distribusi' : 'Tambah Distribusi';
              }
              if (tbl === 'expenses') {
                return isDeleteOrVoid ? 'Hapus Pengeluaran' : 'Tambah Pengeluaran';
              }
              if (tbl === 'productions') {
                return isDeleteOrVoid ? 'Hapus Produksi' : 'Tambah Produksi';
              }
              if (tbl === 'plastic_opnames') {
                return isDeleteOrVoid ? 'Hapus Opname Plastik' : 'Opname Plastik';
              }
              if (tbl === 'plastic_purchases') {
                return isDeleteOrVoid ? 'Hapus Beli Plastik' : 'Beli Plastik';
              }
              if (tbl === 'cash_handovers') {
                return isDeleteOrVoid ? 'Batal Serah Terima' : 'Catat Serah Terima';
              }
              if (tbl === 'receivable_payments') {
                return isDeleteOrVoid ? 'Hapus Bayar Piutang' : 'Bayar Piutang';
              }
              if (tbl === 'receivables') {
                let parsed: Record<string, unknown> | null = null;
                if (rawVal && typeof rawVal === 'object') {
                  parsed = rawVal as Record<string, unknown>;
                } else if (typeof rawVal === 'string') {
                  try {
                    parsed = JSON.parse(rawVal) as Record<string, unknown>;
                  } catch {
                    parsed = null;
                  }
                }
                if (parsed && (parsed.paid_amount !== undefined || parsed.payment_id !== undefined)) {
                  return isDeleteOrVoid ? 'Hapus Bayar Piutang' : 'Bayar Piutang';
                }
                return isDeleteOrVoid ? 'Hapus Piutang' : 'Catat Piutang';
              }
              if (tbl === 'drivers') {
                return act === 'INSERT' ? 'Tambah Driver' : act === 'UPDATE' ? 'Ubah Driver' : 'Hapus Driver';
              }

              const actLabel =
                act === 'INSERT'
                  ? 'Tambah'
                  : act === 'UPDATE'
                  ? 'Ubah'
                  : isDeleteOrVoid
                  ? 'Hapus'
                  : act === 'PAYMENT'
                  ? 'Pembayaran'
                  : act;
              const tblLabel = tbl ? tbl.replace(/_/g, ' ') : '';
              return tblLabel ? `${actLabel} ${tblLabel}` : actLabel;
            };

            const formatPaymentLabel = (pm: unknown) => {
              const v = String(pm || '').toLowerCase();
              if (v === 'cash') return 'Tunai';
              if (v === 'transfer') return 'Transfer';
              if (v === 'receivable') return 'Piutang';
              return String(pm || '');
            };

            const formatDistTypeLabel = (dt: unknown) => {
              const v = String(dt || '').toLowerCase();
              if (v === 'delivery') return 'Antar';
              if (v === 'pickup') return 'Ambil';
              return String(dt || '');
            };

            const formatMoneyShort = (val: unknown) => {
              const num = Number(val);
              if (!Number.isFinite(num)) return String(val);
              return `Rp ${Math.round(num).toLocaleString('id-ID')}`;
            };

            const formatSummary = (val: unknown) => {
              if (!val) return '-';
              let obj: Record<string, unknown> | null = null;
              if (typeof val === 'string') {
                try {
                  obj = JSON.parse(val) as Record<string, unknown>;
                } catch {
                  return val;
                }
              } else if (typeof val === 'object') {
                obj = val as Record<string, unknown>;
              }
              if (!obj) return String(val);

              const sep = ' \u00b7 ';
              const parts: string[] = [];

              const distType = obj.dist_type ? formatDistTypeLabel(obj.dist_type) : '';
              const size = obj.size ? String(obj.size) : '';
              if (distType || size) {
                parts.push([distType, size].filter(Boolean).join(' '));
              }

              const qtyVal = obj.qty ?? obj.good_qty ?? obj.gross_qty;
              if (qtyVal !== undefined && qtyVal !== null && qtyVal !== '') {
                const labelQty =
                  obj.qty !== undefined && obj.qty !== null && obj.qty !== ''
                    ? `${String(qtyVal)} bks`
                    : `Produksi ${String(qtyVal)} bks`;
                parts.push(labelQty);
              }

              if (obj.damaged_plastic_qty !== undefined && obj.damaged_plastic_qty !== null && Number(obj.damaged_plastic_qty) > 0) {
                parts.push(`Plastik rusak ${String(obj.damaged_plastic_qty)} lbr`);
              }

              const moneyVal =
                obj.paid_amount ?? obj.amount ?? obj.total_amount ?? obj.amount_handed_over ?? obj.total_billed;
              if (moneyVal !== undefined && moneyVal !== null && moneyVal !== '') {
                parts.push(formatMoneyShort(moneyVal));
              }

              const payMethod = obj.payment_method ?? obj.method;
              if (payMethod) {
                parts.push(formatPaymentLabel(payMethod));
              }

              if (obj.remaining_balance !== undefined && obj.remaining_balance !== null && obj.remaining_balance !== '') {
                parts.push(`Sisa ${formatMoneyShort(obj.remaining_balance)}`);
              }

              if (obj.driver_name) {
                parts.push(`Driver: ${String(obj.driver_name)}`);
              }

              if (obj.customer_name) {
                parts.push(`Pelanggan: ${String(obj.customer_name)}`);
              }

              if (obj.category) {
                parts.push(String(obj.category).replace(/_/g, ' '));
              }

              if (obj.notes) {
                parts.push(String(obj.notes));
              }

              return parts.length > 0 ? parts.join(sep) : JSON.stringify(obj);
            };

            return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {dateList.length === 0 ? (
                    <span className="text-xs text-slate-400">Belum ada log tercatat.</span>
                  ) : (
                    dateList.map((tgl) => {
                      const isSelected = tgl === activeLogDate;
                      return (
                        <button
                          key={tgl}
                          type="button"
                          onClick={() => {
                            if (typeof setSelectedAuditDate === 'function') {
                              setSelectedAuditDate(tgl);
                            }
                          }}
                          className={`px-3 py-1 rounded-lg text-xs font-semibold border transition ${
                            isSelected
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {tgl}
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="max-h-96 overflow-y-auto overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-100 text-slate-600 uppercase sticky top-0 z-10">
                      <tr>
                        <th className="p-2">Waktu (WITA)</th>
                        <th className="p-2">Pengguna</th>
                        <th className="p-2">Aksi & Tabel</th>
                        <th className="p-2">Keterangan</th>
                        <th className="p-2">Ringkasan Data</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y bg-white">
                      {filteredLogs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="p-4 text-center text-slate-400">
                            Tidak ada audit log pada tanggal {activeLogDate}.
                          </td>
                        </tr>
                      ) : (
                        filteredLogs.map((log: AuditLogItem) => (
                          <tr key={log.id} className="align-top hover:bg-slate-50/70">
                            <td className="p-2 whitespace-nowrap text-slate-700">{log.waktu_wita}</td>
                            <td className="p-2 font-medium text-slate-800">{formatActor(log.changed_by)}</td>
                            <td className="p-2 font-bold text-slate-900 whitespace-nowrap">
                              {formatActionLabel(log.action_type, log.table_name, log.new_values ?? log.old_values)}
                            </td>
                            <td className="p-2 text-slate-700">{log.reason || '-'}</td>
                            <td className="p-2 text-[11px] text-slate-700 break-words">
                              {log.new_values ? (
                                <div>{formatSummary(log.new_values)}</div>
                              ) : log.old_values ? (
                                <div>{formatSummary(log.old_values)}</div>
                              ) : (
                                '-'
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </section>
      </div>
            </div>
      </div>
    </main>
  );
}
