import { getSession } from '@/lib/auth';
import { pool } from '@/lib/db';
import { getOwnerReportPeriodData, PeriodMode, resolveDateRange } from '@/lib/queries/owner';
import { NextRequest, NextResponse } from 'next/server';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import * as XLSX from 'xlsx';

function rp(val: unknown): string {
  return `Rp ${Math.round(Number(val || 0)).toLocaleString('id-ID')}`;
}

function formatExpenseCategory(cat: string): string {
  return String(cat || 'LAINNYA')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatExpenseSource(src: string): string {
  if (src === 'factory_cash') return 'Kas Pabrik';
  if (src === 'owner_direct') return 'Bayar Langsung Owner';
  if (src === 'transfer' || src === 'other_transfer') return 'Transfer Rekening';
  return src || '-';
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    return new NextResponse('Forbidden: Hanya Owner yang dapat mengunduh laporan.', { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const format = (searchParams.get('format') || 'xlsx').toLowerCase();
  const modeParam = (searchParams.get('mode') || 'daily') as PeriodMode;
  const mode: PeriodMode = ['daily', 'weekly', 'monthly'].includes(modeParam) ? modeParam : 'daily';

  const dateRes = await pool.query(`SELECT CURRENT_DATE::text AS today`);
  const today = dateRes.rows[0]?.today || '2026-11-25';
  const refDate = searchParams.get('date') || today;

  const range = resolveDateRange(mode, refDate);
  const [report, cashRes] = await Promise.all([
    getOwnerReportPeriodData(range.start, range.end),
    pool.query(`SELECT * FROM v_factory_cash_summary`),
  ]);
  const cash = cashRes.rows[0] || {};
  const m = report.metrics;

  // Hitung pembayaran piutang periode lalu (receivable_date < range.start) yang dibayar pada periode ini
  let bayarPiutangPeriodeLaluTunai = 0;
  let bayarPiutangPeriodeLaluTransfer = 0;
  for (const p of report.payments) {
    if (String(p.receivable_date) < range.start) {
      const amt = Number(p.amount || 0);
      if (p.method === 'cash') bayarPiutangPeriodeLaluTunai += amt;
      else bayarPiutangPeriodeLaluTransfer += amt;
    }
  }

  // Hitung total terjual per ukuran dari distribusi periode ini
  const soldQtyBySize = new Map<string, number>();
  let totalCashBks = 0;
  let totalCashOmzet = 0;
  let totalTransferBks = 0;
  let totalTransferOmzet = 0;
  let totalReceivableBks = 0;
  let totalReceivableOmzet = 0;

  for (const d of report.distributions) {
    const qty = Number(d.total_qty || 0);
    const omzet = Number(d.total_omzet || 0);
    soldQtyBySize.set(d.size, (soldQtyBySize.get(d.size) || 0) + qty);

    if (d.payment_method === 'cash') {
      totalCashBks += qty;
      totalCashOmzet += omzet;
    } else if (d.payment_method === 'transfer') {
      totalTransferBks += qty;
      totalTransferOmzet += omzet;
    } else if (d.payment_method === 'receivable') {
      totalReceivableBks += qty;
      totalReceivableOmzet += omzet;
    }
  }

  // Kelompokkan piutang baru terbentuk per pelanggan
  type RecItem = {
    id: string;
    event_date: string;
    customer_name: string;
    size: string;
    qty: number;
    total_billed: number;
    remaining_balance: number;
    status: string;
  };
  type CustomerRecGroup = {
    customer_name: string;
    total_billed: number;
    total_paid: number;
    total_remaining: number;
    items: RecItem[];
  };

  const customerRecMap = new Map<string, CustomerRecGroup>();

  for (const r of report.receivables) {
    const billed = Number(r.total_billed || 0);
    const remaining = Number(r.remaining_balance || 0);
    const paid = Math.max(billed - remaining, 0);
    const key = r.customer_name || 'Tanpa Nama';
    const existing: CustomerRecGroup = customerRecMap.get(key) || {
      customer_name: key,
      total_billed: 0,
      total_paid: 0,
      total_remaining: 0,
      items: [] as RecItem[],
    };
    existing.total_billed += billed;
    existing.total_paid += paid;
    existing.total_remaining += remaining;
    existing.items.push({
      id: r.id,
      event_date: r.event_date,
      customer_name: key,
      size: r.size,
      qty: Number(r.qty || 0),
      total_billed: billed,
      remaining_balance: remaining,
      status: r.status,
    });
    customerRecMap.set(key, existing);
  }
  const groupedReceivables = Array.from(customerRecMap.values()).sort((a, b) => b.total_billed - a.total_billed);

  // Hitung ringkasan pembayaran piutang diterima (lunas vs belum lunas)
  let paidPaymentsAmount = 0;
  let paidPaymentsCount = 0;
  let partialPaymentsAmount = 0;
  let partialPaymentsCount = 0;
  for (const p of report.payments) {
    const amt = Number(p.amount || 0);
    const isPaid = String(p.receivable_status) === 'paid' || Number(p.remaining_balance ?? 0) <= 0;
    if (isPaid) {
      paidPaymentsAmount += amt;
      paidPaymentsCount += 1;
    } else {
      partialPaymentsAmount += amt;
      partialPaymentsCount += 1;
    }
  }

  // Kelompokkan pengeluaran per kategori
  const expenseGroupsMap = new Map<
    string,
    {
      category: string;
      label: string;
      subtotal: number;
      items: typeof report.expenses;
    }
  >();
  for (const e of report.expenses) {
    const catKey = String(e.category || 'LAINNYA');
    const grp = expenseGroupsMap.get(catKey) || {
      category: catKey,
      label: formatExpenseCategory(catKey),
      subtotal: 0,
      items: [],
    };
    grp.subtotal += Number(e.amount || 0);
    grp.items.push(e);
    expenseGroupsMap.set(catKey, grp);
  }
  const groupedExpenses = Array.from(expenseGroupsMap.values());

  if (format === 'xlsx') {
    const wb = XLSX.utils.book_new();

    const ringkasanRows = [
      ['LAPORAN KEUNTUNGAN & ARUS KAS PHINISI ES KRISTAL'],
      ['Periode', range.label],
      [],
      ['A. LAPORAN KEUNTUNGAN (LABA RUGI AKRUAL)', 'Nominal (Rp)'],
      ['Pendapatan Penjualan Tunai', m.penjualanTunai],
      ['Pendapatan Penjualan Transfer', m.penjualanTransfer],
      ['Pendapatan Penjualan Piutang', m.penjualanPiutang],
      ['TOTAL PENDAPATAN PENJUALAN', m.pendapatanPenjualan],
      ['Dikurangi: HPP Plastik Terpakai (Rata-Rata Tertimbang)', -m.hppPlastik],
      ['Dikurangi: Pengeluaran Operasional Kas Pabrik', -m.pengeluaranKasPabrik],
      ['Dikurangi: Biaya Dibayar Langsung Owner', -m.biayaDibayarOwner],
      ['KEUNTUNGAN BERSIH (NET PROFIT)', m.keuntunganBersih],
      [],
      ['B. LAPORAN ARUS KAS & PENYERAHAN KE OWNER', 'Nominal (Rp)'],
      ['Penerimaan Tunai dari Penjualan Baru', m.penjualanTunai],
      ['Penerimaan Tunai dari Pembayaran Piutang Periode Lalu', bayarPiutangPeriodeLaluTunai],
      ['Penerimaan Tunai dari Pembayaran Piutang Periode Ini', Math.max(m.bayarPiutangTunai - bayarPiutangPeriodeLaluTunai, 0)],
      ['TOTAL PENERIMAAN TUNAI PERIODE INI', m.penerimaanTunaiTotal],
      ['Penerimaan Transfer dari Penjualan Baru', m.penjualanTransfer],
      ['Penerimaan Transfer dari Pembayaran Piutang Periode Lalu', bayarPiutangPeriodeLaluTransfer],
      ['Penerimaan Transfer dari Pembayaran Piutang Periode Ini', Math.max(m.bayarPiutangTransfer - bayarPiutangPeriodeLaluTransfer, 0)],
      ['TOTAL PENERIMAAN TRANSFER PERIODE INI', m.penerimaanTransferTotal],
      ['Pengeluaran Operasional Kas Pabrik', m.pengeluaranKasPabrik],
      ['Penyerahan Uang ke Owner (Bukan Biaya Operasional)', m.penyerahanKeOwner],
      ['Cash di Kas Pabrik Seharusnya (Periode)', Number(m.cashSeharusnyaPeriode || 0)],
      ['Cash Telah Diterima Owner (Periode)', Number(m.cashTelahDiterimaPeriode || 0)],
      ['Saldo Transfer di Staff Seharusnya (Periode)', Number(m.transferSeharusnyaPeriode ?? m.penerimaanTransferTotal ?? 0)],
      ['Transfer Telah Diterima Owner (Periode)', Number(m.transferTelahDiterimaPeriode || 0)],
      [],
      ['C. POSISI SALDO KAS PABRIK SAAT INI (KUMULATIF)', 'Nominal (Rp)'],
      ['Saldo Kas Pabrik Sekarang', Number(cash.saldo_kas_pabrik_sekarang || 0)],
      ['Kewajiban Bonus Driver Belum Dibayar', Number(cash.kewajiban_bonus_driver_belum_dibayar || 0)],
      ['Aman Diserahkan ke Owner', Number(cash.aman_diserahkan_ke_owner || 0)],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ringkasanRows), 'Laba Rugi & Arus Kas');

    const prodSheet = XLSX.utils.json_to_sheet(
      report.productions.map((r) => ({
        Ukuran: r.size,
        'Produksi Bruto (Bks)': Number(r.gross_qty),
        'Terjual (Bks)': soldQtyBySize.get(r.size) || 0,
        'Plastik Kosong Rusak (Lbr)': Number(r.damaged_plastic_qty),
        'HPP Plastik (Rp)': Number(r.plastic_cost),
      }))
    );
    XLSX.utils.book_append_sheet(wb, prodSheet, 'Rekap Produksi');

    const distRows = report.distributions.map((r) => ({
      Metode: r.dist_type === 'pickup' ? 'Ambil Langsung' : 'Diantar Driver',
      Pembayaran: r.payment_method,
      Ukuran: r.size,
      'Jumlah (Bks)': Number(r.total_qty),
      'Omzet Penjualan (Rp)': Number(r.total_omzet),
      'Bonus Driver (Rp)': Number(r.total_bonus),
    }));
    distRows.push(
      {
        Metode: 'TOTAL CASH',
        Pembayaran: 'cash',
        Ukuran: '-',
        'Jumlah (Bks)': totalCashBks,
        'Omzet Penjualan (Rp)': totalCashOmzet,
        'Bonus Driver (Rp)': 0,
      },
      {
        Metode: 'TOTAL TRANSFER',
        Pembayaran: 'transfer',
        Ukuran: '-',
        'Jumlah (Bks)': totalTransferBks,
        'Omzet Penjualan (Rp)': totalTransferOmzet,
        'Bonus Driver (Rp)': 0,
      },
      {
        Metode: 'TOTAL PIUTANG',
        Pembayaran: 'receivable',
        Ukuran: '-',
        'Jumlah (Bks)': totalReceivableBks,
        'Omzet Penjualan (Rp)': totalReceivableOmzet,
        'Bonus Driver (Rp)': 0,
      }
    );
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(distRows), 'Rekap Distribusi');

    const recSheet = XLSX.utils.json_to_sheet(
      report.receivables.map((r) => {
        const billed = Number(r.total_billed || 0);
        const rem = Number(r.remaining_balance || 0);
        return {
          Tanggal: r.event_date,
          Pelanggan: r.customer_name,
          Ukuran: r.size,
          Jumlah: Number(r.qty),
          'Total Tagihan (Rp)': billed,
          'Sudah Dilunasi (Rp)': Math.max(billed - rem, 0),
          'Belum Dilunasi (Rp)': rem,
          Status: rem <= 0 || r.status === 'paid' ? 'Lunas' : 'Belum Lunas',
        };
      })
    );
    XLSX.utils.book_append_sheet(wb, recSheet, 'Rekap Piutang');

    const paySheet = XLSX.utils.json_to_sheet(
      report.payments.map((r) => {
        const rem = Number(r.remaining_balance ?? 0);
        const isPaid = String(r.receivable_status) === 'paid' || rem <= 0;
        return {
          'Tanggal Uang Diterima': r.payment_date,
          'Tanggal Piutang Asal': r.receivable_date,
          Pelanggan: r.customer_name,
          'Nominal Diterima (Rp)': Number(r.amount),
          Metode: r.method,
          'Status Piutang': isPaid ? 'Sudah Lunas' : `Belum Lunas (Sisa ${rp(rem)})`,
          Catatan: r.notes || '',
        };
      })
    );
    XLSX.utils.book_append_sheet(wb, paySheet, 'Pembayaran Piutang');

    const expSheet = XLSX.utils.json_to_sheet(
      report.expenses.map((r) => ({
        Tanggal: r.expense_date,
        Kategori: formatExpenseCategory(r.category),
        Keterangan: r.description,
        'Nominal (Rp)': Number(r.amount),
        'Sumber Dana': formatExpenseSource(r.source),
        'Link Bukti Nota': r.receipt_url || '-',
      }))
    );
    XLSX.utils.book_append_sheet(wb, expSheet, 'Rekap Pengeluaran');

    const bonusSheet = XLSX.utils.json_to_sheet(
      (report.bonuses || []).map((r) => ({
        Driver: r.driver_name,
        'Jumlah Antar': Number(r.trip_count),
        'Total Bonus (Rp)': Number(r.total_bonus),
        'Sudah Dibayar (Rp)': Number(r.paid_bonus),
        'Kewajiban Belum Dibayar (Rp)': Number(r.unpaid_bonus),
      }))
    );
    XLSX.utils.book_append_sheet(wb, bonusSheet, 'Bonus Driver');

    const handoverSheet = XLSX.utils.json_to_sheet(
      report.handovers.map((r) => ({
        Tanggal: r.handover_date,
        'Cash (Rp)': Number(r.cash_handed_over || 0),
        'Transfer (Rp)': Number(r.transfer_handed_over || 0),
        'Nominal Diserahkan (Rp)': Number(r.amount_handed_over),
        'Saldo Kas Sebelum (Rp)': Number(r.balance_before),
        'Saldo Kas Sesudah (Rp)': Number(r.balance_after),
        Catatan: r.notes || '',
      }))
    );
    XLSX.utils.book_append_sheet(wb, handoverSheet, 'Penyerahan ke Owner');

    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    return new NextResponse(new Uint8Array(xlsxBuf), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Laporan-Phinisi-Es-${range.start}-sd-${range.end}.xlsx"`,
      },
    });
  }

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let page = pdfDoc.addPage([595.28, 841.89]);
  let y = 795;

  const ensureSpace = (needed = 24) => {
    if (y - needed < 50) {
      page = pdfDoc.addPage([595.28, 841.89]);
      y = 795;
    }
  };

  const drawHeading = (text: string) => {
    ensureSpace(30);
    y -= 8;
    page.drawText(text, { x: 42, y, size: 11, font: fontBold, color: rgb(0.08, 0.2, 0.45) });
    y -= 14;
  };

  const drawRow = (label: string, value: string, bold = false, indent = 46) => {
    ensureSpace(16);
    page.drawText(label.slice(0, 68), {
      x: indent,
      y,
      size: 9.2,
      font: bold ? fontBold : fontRegular,
      color: rgb(0.15, 0.15, 0.15),
    });
    page.drawText(value, {
      x: 375,
      y,
      size: 9.2,
      font: bold ? fontBold : fontRegular,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= 13.5;
  };

  const drawSubText = (text: string, indent = 56) => {
    const maxSubChars = 84;
    for (let i = 0; i < text.length; i += maxSubChars) {
      ensureSpace(12);
      page.drawText(text.slice(i, i + maxSubChars), {
        x: indent,
        y: y + 2,
        size: 8,
        font: fontRegular,
        color: rgb(0.38, 0.42, 0.48),
      });
      y -= 11;
    }
  };

  page.drawText('LAPORAN OPERASIONAL & KEUANGAN PHINISI ES KRISTAL', {
    x: 42,
    y,
    size: 14,
    font: fontBold,
    color: rgb(0.05, 0.15, 0.38),
  });
  y -= 16;
  page.drawText(`Periode Laporan: ${range.label}`, {
    x: 42,
    y,
    size: 10,
    font: fontRegular,
    color: rgb(0.3, 0.3, 0.3),
  });
  y -= 18;

  // 1. LAPORAN KEUNTUNGAN
  drawHeading('1. LAPORAN KEUNTUNGAN (LABA RUGI AKRUAL)');
  drawRow('Pendapatan Penjualan Tunai', rp(m.penjualanTunai));
  drawRow('Pendapatan Penjualan Transfer', rp(m.penjualanTransfer));
  drawRow('Pendapatan Penjualan Piutang', rp(m.penjualanPiutang));
  drawRow('Total Pendapatan Penjualan', rp(m.pendapatanPenjualan), true);
  drawRow('HPP Plastik Terpakai (Rata-Rata Tertimbang)', `- ${rp(m.hppPlastik)}`);
  drawRow('Pengeluaran Operasional Kas Pabrik', `- ${rp(m.pengeluaranKasPabrik)}`);
  drawRow('Biaya Dibayar Langsung Owner', `- ${rp(m.biayaDibayarOwner)}`);
  drawRow('KEUNTUNGAN BERSIH (NET PROFIT)', rp(m.keuntunganBersih), true);

  // 2. ARUS KAS & PENYERAHAN UANG KE OWNER
  drawHeading('2. ARUS KAS & PENYERAHAN UANG KE OWNER');
  drawRow('Penerimaan Tunai (Penjualan Tunai + Bayar Piutang Tunai)', rp(m.penerimaanTunaiTotal));
  drawRow('  - Pembayaran Piutang Periode Lalu (Tunai/Cash)', rp(bayarPiutangPeriodeLaluTunai), false, 52);
  drawRow('Penerimaan Transfer (Penjualan + Bayar Piutang Transfer)', rp(m.penerimaanTransferTotal));
  drawRow('  - Pembayaran Piutang Periode Lalu (Transfer)', rp(bayarPiutangPeriodeLaluTransfer), false, 52);
  drawRow('Pengeluaran Operasional Kas Pabrik', rp(m.pengeluaranKasPabrik));
  drawRow('Penyerahan Uang ke Owner (Non-Biaya Operasional)', rp(m.penyerahanKeOwner), true);
  drawRow('Saldo Kas Pabrik Kumulatif Saat Ini', rp(cash.saldo_kas_pabrik_sekarang), true);
  drawRow('Aman Diserahkan ke Owner (Setelah Potong Kewajiban Bonus)', rp(cash.aman_diserahkan_ke_owner), true);

  // 3. REKAP PRODUKSI
  drawHeading('3. REKAP PRODUKSI');
  if (report.productions.length === 0) {
    drawRow('Tidak ada catatan produksi pada periode ini.', '-');
  } else {
    for (const p of report.productions) {
      const terjualBks = soldQtyBySize.get(p.size) || 0;
      drawRow(
        `Ukuran ${p.size}: Bruto ${p.gross_qty} bks | Terjual ${terjualBks} bks | Plastik Rusak ${p.damaged_plastic_qty} lbr`,
        `HPP ${rp(p.plastic_cost)}`
      );
    }
  }

  // 4. REKAP DISTRIBUSI
  drawHeading('4. REKAP DISTRIBUSI');
  if (report.distributions.length === 0) {
    drawRow('Tidak ada distribusi pada periode ini.', '-');
  } else {
    for (const d of report.distributions) {
      drawRow(
        `${d.dist_type === 'pickup' ? 'Ambil' : 'Antar'} ${d.size} (${d.payment_method}) - ${d.total_qty} bks`,
        rp(d.total_omzet)
      );
    }
    y -= 2;
    drawRow(`Total Penjualan Cash (${totalCashBks} bks)`, rp(totalCashOmzet), true);
    drawRow(`Total Penjualan Transfer (${totalTransferBks} bks)`, rp(totalTransferOmzet), true);
    drawRow(`Total Penjualan Piutang (${totalReceivableBks} bks)`, rp(totalReceivableOmzet), true);
  }

  // 5. REKAP PIUTANG & PEMBAYARAN DITERIMA
  drawHeading('5. REKAP PIUTANG & PEMBAYARAN DITERIMA');
  drawRow(`Piutang Baru Terbentuk (${report.receivables.length} transaksi)`, rp(m.penjualanPiutang), true);
  if (groupedReceivables.length === 0) {
    drawSubText('Tidak ada piutang baru terbentuk pada periode ini.');
  } else {
    for (const cust of groupedReceivables) {
      const statusLabel =
        cust.total_remaining <= 0
          ? `Lunas (${rp(cust.total_paid)})`
          : `Lunas ${rp(cust.total_paid)} | Sisa ${rp(cust.total_remaining)}`;
      drawRow(`  ? ${cust.customer_name} (Total Utang: ${rp(cust.total_billed)})`, statusLabel, false, 50);
      const itemDetails = cust.items
        .map((it) => `${it.event_date}: ${it.size} x${it.qty} (${rp(it.total_billed)})`)
        .join('; ');
      drawSubText(`Rincian: ${itemDetails}`, 62);
    }
  }

  y -= 4;
  drawRow(
    `Pembayaran Piutang Diterima (${report.payments.length} transaksi)`,
    rp(m.bayarPiutangTunai + m.bayarPiutangTransfer),
    true
  );
  if (report.payments.length === 0) {
    drawSubText('Tidak ada pembayaran piutang diterima pada periode ini.');
  } else {
    drawRow(`  ? Dari Piutang Sudah Lunas (${paidPaymentsCount} transaksi)`, rp(paidPaymentsAmount), false, 50);
    drawRow(`  ? Dari Piutang Belum Lunas / Cicilan (${partialPaymentsCount} transaksi)`, rp(partialPaymentsAmount), false, 50);
    for (const p of report.payments) {
      const rem = Number(p.remaining_balance ?? 0);
      const isPaid = String(p.receivable_status) === 'paid' || rem <= 0;
      const ketStatus = isPaid ? 'LUNAS' : `BELUM LUNAS (Sisa ${rp(rem)})`;
      drawSubText(
        `${p.payment_date} | ${p.customer_name} | ${rp(p.amount)} (${p.method}) - ${ketStatus} [Piutang tgl ${p.receivable_date}]`,
        62
      );
    }
  }

  // 6. REKAP PENGELUARAN
  drawHeading('6. REKAP PENGELUARAN');
  if (report.expenses.length === 0) {
    drawRow('Tidak ada pengeluaran pada periode ini.', '-');
  } else {
    let totalExpensesPeriod = 0;
    for (const grp of groupedExpenses) {
      totalExpensesPeriod += grp.subtotal;
      ensureSpace(22);
      drawRow(`Kategori: ${grp.label} (${grp.items.length} item)`, `Subtotal: ${rp(grp.subtotal)}`, true, 46);
      for (const e of grp.items) {
        const amt = Number(e.amount || 0);
        drawRow(`  ? ${e.expense_date} - ${e.description || '-'}`, rp(amt), false, 54);
        drawSubText(`Sumber Dana: ${formatExpenseSource(e.source)}`, 64);
      }
      y -= 3;
    }
    drawRow('TOTAL PENGELUARAN PERIODE', rp(totalExpensesPeriod), true);
  }

  const pdfBytes = await pdfDoc.save();

  return new NextResponse(new Uint8Array(pdfBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="Laporan-Phinisi-Es-${range.start}-sd-${range.end}.pdf"`,
    },
  });
}
