import { getSession } from '@/lib/auth';
import { pool } from '@/lib/db';
import { NextRequest, NextResponse } from 'next/server';

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

function parseIsoDateParts(isoDate: string) {
  const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const utcDate = new Date(Date.UTC(year, monthIdx, day));
  return {
    year,
    monthIdx,
    day,
    bulan: MONTH_NAMES_ID[monthIdx] || '',
    hari: DAY_NAMES_ID[utcDate.getUTCDay()] || '',
    utcDate,
  };
}

function mapExpenseCategoryToSheet(cat: string): string {
  const raw = String(cat || '').trim();
  const c = raw.toLowerCase();
  if (!c) return 'Material & Perlengkapan';
  if (c.includes('bbm') || c.includes('transport') || c.includes('bensin') || c.includes('ongkir')) {
    return 'BBM & Transportasi';
  }
  if (c.includes('listrik') || c.includes('pln') || c.includes('utilitas') || c.includes('air') || c.includes('pdam') || c.includes('wifi') || c.includes('internet')) {
    return 'Listrik & Utilitas';
  }
  if (c.includes('perawatan') || c.includes('servis') || c.includes('bengkel') || c.includes('kendaraan') || c.includes('ban') || c.includes('oli') || c.includes('plat')) {
    return 'Perawatan Kendaraan';
  }
  if (c.includes('material') || c.includes('perlengkapan') || c.includes('plastik') || c.includes('operasional') || c.includes('gaji') || c.includes('upah') || c.includes('atk') || c.includes('konsumsi')) {
    return 'Material & Perlengkapan';
  }
  return 'Material & Perlengkapan';
}

function mapExpenseSourceToJenis(src: string): string {
  const s = String(src || '').trim().toLowerCase();
  if (s === 'owner_direct' || s === 'other_transfer' || s === 'transfer' || s.includes('non')) {
    return 'Non-Operasional';
  }
  return 'Operasional';
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    return NextResponse.json(
      { ok: false, error: 'Forbidden: Hanya Owner yang dapat sinkronisasi ke Google Sheets.' },
      { status: 403 }
    );
  }

  const scriptUrl = process.env.GOOGLE_APPS_SCRIPT_URL;
  const syncSecret = process.env.SHEETS_SYNC_SECRET;
  if (!scriptUrl || !syncSecret) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Konfigurasi GOOGLE_APPS_SCRIPT_URL atau SHEETS_SYNC_SECRET belum diatur di environment.',
      },
      { status: 400 }
    );
  }

  let bodyReq: { start?: string; end?: string; all?: boolean } = {};
  try {
    bodyReq = await req.json();
  } catch {
    bodyReq = {};
  }

  const useAll = Boolean(bodyReq.all);
  const hasRange = Boolean(bodyReq.start && bodyReq.end);

  const [expRes, distRes, prodRes, recRes, purchRes, opnameRes, startCashRes, handoverRes] = await Promise.all([
    useAll || !hasRange
      ? pool.query(
          `SELECT id, expense_date::text AS expense_date, category, description, amount, source
           FROM expenses
           WHERE is_voided = FALSE
           ORDER BY expense_date ASC, created_at ASC`
        )
      : pool.query(
          `SELECT id, expense_date::text AS expense_date, category, description, amount, source
           FROM expenses
           WHERE is_voided = FALSE AND expense_date BETWEEN CAST($1 AS date) AND CAST($2 AS date)
           ORDER BY expense_date ASC, created_at ASC`,
          [bodyReq.start, bodyReq.end]
        ),
    useAll || !hasRange
      ? pool.query(
          `SELECT event_date::text AS event_date, size, payment_method,
                  COALESCE(SUM(qty), 0)::integer AS qty,
                  COALESCE(SUM(total_amount), 0)::numeric AS omzet,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(notes, '')) LIKE '%garuda%' THEN qty ELSE 0 END), 0)::integer AS garuda_qty
           FROM distributions
           WHERE is_voided = FALSE
           GROUP BY event_date, size, payment_method
           ORDER BY event_date ASC`
        )
      : pool.query(
          `SELECT event_date::text AS event_date, size, payment_method,
                  COALESCE(SUM(qty), 0)::integer AS qty,
                  COALESCE(SUM(total_amount), 0)::numeric AS omzet,
                  COALESCE(SUM(CASE WHEN LOWER(COALESCE(notes, '')) LIKE '%garuda%' THEN qty ELSE 0 END), 0)::integer AS garuda_qty
           FROM distributions
           WHERE is_voided = FALSE AND event_date BETWEEN CAST($1 AS date) AND CAST($2 AS date)
           GROUP BY event_date, size, payment_method
           ORDER BY event_date ASC`,
          [bodyReq.start, bodyReq.end]
        ),
    useAll || !hasRange
      ? pool.query(
          `SELECT event_date::text AS event_date, size,
                  COALESCE(SUM(gross_qty), 0)::integer AS gross_qty,
                  COALESCE(SUM(damaged_product_qty), 0)::integer AS damaged_product_qty,
                  COALESCE(SUM(good_qty), 0)::integer AS good_qty,
                  COALESCE(SUM(damaged_plastic_qty), 0)::integer AS damaged_plastic_qty,
                  STRING_AGG(NULLIF(TRIM(COALESCE(notes, '')), ''), ' | ') AS notes
           FROM productions
           WHERE is_voided = FALSE
           GROUP BY event_date, size
           ORDER BY event_date ASC`
        )
      : pool.query(
          `SELECT event_date::text AS event_date, size,
                  COALESCE(SUM(gross_qty), 0)::integer AS gross_qty,
                  COALESCE(SUM(damaged_product_qty), 0)::integer AS damaged_product_qty,
                  COALESCE(SUM(good_qty), 0)::integer AS good_qty,
                  COALESCE(SUM(damaged_plastic_qty), 0)::integer AS damaged_plastic_qty,
                  STRING_AGG(NULLIF(TRIM(COALESCE(notes, '')), ''), ' | ') AS notes
           FROM productions
           WHERE is_voided = FALSE AND event_date BETWEEN CAST($1 AS date) AND CAST($2 AS date)
           GROUP BY event_date, size
           ORDER BY event_date ASC`,
          [bodyReq.start, bodyReq.end]
        ),
    useAll || !hasRange
      ? pool.query(
          `SELECT event_date::text AS event_date, COALESCE(SUM(total_billed), 0)::numeric AS piutang
           FROM receivables
           WHERE status::text <> 'voided'
           GROUP BY event_date
           ORDER BY event_date ASC`
        )
      : pool.query(
          `SELECT event_date::text AS event_date, COALESCE(SUM(total_billed), 0)::numeric AS piutang
           FROM receivables
           WHERE status::text <> 'voided' AND event_date BETWEEN CAST($1 AS date) AND CAST($2 AS date)
           GROUP BY event_date
           ORDER BY event_date ASC`,
          [bodyReq.start, bodyReq.end]
        ),
    pool.query(
      `SELECT purchase_date::text AS purchase_date, size, COALESCE(SUM(qty), 0)::integer AS qty,
              STRING_AGG(NULLIF(TRIM(COALESCE(notes, '')), ''), ' | ') AS notes
       FROM plastic_purchases
       WHERE COALESCE(is_voided, FALSE) = FALSE
       GROUP BY purchase_date, size
       ORDER BY purchase_date ASC`
    ),
    pool.query(
      `SELECT opname_date::text AS opname_date, size, actual_qty, notes, created_at
       FROM plastic_opnames
       ORDER BY opname_date ASC, created_at ASC`
    ),
    pool.query(
      `SELECT week_start_date::text AS week_start_date, start_cash_amount::numeric AS start_cash_amount
       FROM weekly_cash_starts
       ORDER BY week_start_date ASC`
    ),
    pool.query(
      `SELECT handover_date::text AS handover_date,
              COALESCE(cash_handed_over, 0)::numeric AS cash_handed_over,
              COALESCE(transfer_handed_over, 0)::numeric AS transfer_handed_over,
              COALESCE(amount_handed_over, 0)::numeric AS amount_handed_over
       FROM cash_handovers
       ORDER BY handover_date ASC`
    ),
  ]);

  const expenses = expRes.rows.map((r) => {
    const dt = parseIsoDateParts(r.expense_date);
    return {
      id: r.id,
      bulan: dt?.bulan || '',
      tanggal: r.expense_date,
      keterangan: r.description || '-',
      jumlah: Number(r.amount || 0),
      kategori: mapExpenseCategoryToSheet(r.category),
      jenis: mapExpenseSourceToJenis(r.source),
    };
  });

  const allDatesSet = new Set<string>();
  for (const d of distRes.rows) allDatesSet.add(d.event_date);
  for (const p of prodRes.rows) allDatesSet.add(p.event_date);
  for (const e of expRes.rows) allDatesSet.add(e.expense_date);
  const sortedDates = Array.from(allDatesSet).sort();

  const distByDate = new Map<
    string,
    {
      qty5: number;
      qty10: number;
      qty20: number;
      pemasukan: number;
      garudaQty: number;
    }
  >();
  for (const d of distRes.rows) {
    const curr = distByDate.get(d.event_date) || {
      qty5: 0,
      qty10: 0,
      qty20: 0,
      pemasukan: 0,
      garudaQty: 0,
    };
    const qty = Number(d.qty || 0);
    if (d.size === '5kg') curr.qty5 += qty;
    else if (d.size === '10kg') curr.qty10 += qty;
    else if (d.size === '20kg') curr.qty20 += qty;
    curr.pemasukan += Number(d.omzet || 0);
    curr.garudaQty += Number(d.garuda_qty || 0);
    distByDate.set(d.event_date, curr);
  }

  const prodByDate = new Map<
    string,
    {
      prod5: number;
      prod10: number;
      prod20: number;
      rusak5: number;
      rusak10: number;
      rusak20: number;
      notes: string[];
    }
  >();
  for (const p of prodRes.rows) {
    const curr = prodByDate.get(p.event_date) || {
      prod5: 0,
      prod10: 0,
      prod20: 0,
      rusak5: 0,
      rusak10: 0,
      rusak20: 0,
      notes: [],
    };
    const gross = Number(p.gross_qty || 0);
    const dmg = Number(p.damaged_product_qty || 0) + Number(p.damaged_plastic_qty || 0);
    if (p.size === '5kg') {
      curr.prod5 += gross;
      curr.rusak5 += dmg;
    } else if (p.size === '10kg') {
      curr.prod10 += gross;
      curr.rusak10 += dmg;
    } else if (p.size === '20kg') {
      curr.prod20 += gross;
      curr.rusak20 += dmg;
    }
    if (p.notes) curr.notes.push(String(p.notes));
    prodByDate.set(p.event_date, curr);
  }

  const penjualanProduk = sortedDates.map((tgl) => {
    const dt = parseIsoDateParts(tgl);
    const dist = distByDate.get(tgl) || { qty5: 0, qty10: 0, qty20: 0, pemasukan: 0, garudaQty: 0 };
    return {
      hari: dt?.hari || '',
      tanggal: tgl,
      qty5: dist.qty5,
      qty10: dist.qty10,
      qty20: dist.qty20,
    };
  });

  const bukuBesar = sortedDates.map((tgl) => {
    const dt = parseIsoDateParts(tgl);
    const dist = distByDate.get(tgl) || { qty5: 0, qty10: 0, qty20: 0, pemasukan: 0, garudaQty: 0 };
    return {
      bulan: dt?.bulan || '',
      tanggal: tgl,
      hari: dt?.hari || '',
      pemasukan: dist.pemasukan,
    };
  });

  const runningStock = { '5kg': 0, '10kg': 0, '20kg': 0 };
  const produksiHarian = sortedDates.map((tgl) => {
    const dist = distByDate.get(tgl) || { qty5: 0, qty10: 0, qty20: 0, pemasukan: 0, garudaQty: 0 };
    const prod = prodByDate.get(tgl) || {
      prod5: 0,
      prod10: 0,
      prod20: 0,
      rusak5: 0,
      rusak10: 0,
      rusak20: 0,
      notes: [],
    };

    runningStock['5kg'] = Math.max(runningStock['5kg'] + prod.prod5 - prod.rusak5 - dist.qty5, 0);
    runningStock['10kg'] = Math.max(runningStock['10kg'] + prod.prod10 - prod.rusak10 - dist.qty10, 0);
    runningStock['20kg'] = Math.max(runningStock['20kg'] + prod.prod20 - prod.rusak20 - dist.qty20, 0);

    return {
      tanggal: tgl,
      prod5: prod.prod5,
      prod10: prod.prod10,
      prod20: prod.prod20,
      rusak5: prod.rusak5,
      rusak10: prod.rusak10,
      rusak20: prod.rusak20,
      terjual5: dist.qty5,
      terjual10: dist.qty10,
      terjual20: dist.qty20,
      sisa5: runningStock['5kg'],
      sisa10: runningStock['10kg'],
      sisa20: runningStock['20kg'],
      catatan: prod.notes.join(' | '),
    };
  });

  const sizesList = ['5kg', '10kg', '20kg'];
  const kontrolMap = new Map<
    string,
    {
      tanggal: string;
      size: string;
      stokAwal: number | null;
      pembelian: number;
      terpakai: number;
      rusak: number;
      stokAktual: number | null;
      catatan: string;
    }
  >();

  const getKontrolEntry = (tgl: string, sz: string) => {
    const key = `${tgl}|${sz}`;
    if (!kontrolMap.has(key)) {
      kontrolMap.set(key, {
        tanggal: tgl,
        size: sz,
        stokAwal: null,
        pembelian: 0,
        terpakai: 0,
        rusak: 0,
        stokAktual: null,
        catatan: '',
      });
    }
    return kontrolMap.get(key)!;
  };

  for (const pu of purchRes.rows) {
    if (!sizesList.includes(pu.size)) continue;
    const entry = getKontrolEntry(pu.purchase_date, pu.size);
    entry.pembelian += Number(pu.qty || 0);
    if (pu.notes) entry.catatan = entry.catatan ? `${entry.catatan} | ${pu.notes}` : String(pu.notes);
  }

  for (const pr of prodRes.rows) {
    if (!sizesList.includes(pr.size)) continue;
    const entry = getKontrolEntry(pr.event_date, pr.size);
    entry.terpakai += Number(pr.gross_qty || 0);
    entry.rusak += Number(pr.damaged_plastic_qty || 0);
  }

  for (const op of opnameRes.rows) {
    if (!sizesList.includes(op.size)) continue;
    const entry = getKontrolEntry(op.opname_date, op.size);
    entry.stokAktual = Number(op.actual_qty || 0);
    if (op.notes) entry.catatan = entry.catatan ? `${entry.catatan} | ${op.notes}` : String(op.notes);
  }

  const kontrolPlastik = Array.from(kontrolMap.values()).sort((a, b) =>
    a.tanggal === b.tanggal ? a.size.localeCompare(b.size) : a.tanggal.localeCompare(b.tanggal)
  );

  const getSundayKey = (isoDate: string) => {
    const parts = parseIsoDateParts(isoDate);
    if (!parts) return isoDate;
    const diffToSunday = parts.utcDate.getUTCDay();
    const sun = new Date(parts.utcDate.getTime() - diffToSunday * 86400000);
    const y = sun.getUTCFullYear();
    const m = String(sun.getUTCMonth() + 1).padStart(2, '0');
    const d = String(sun.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const weekMap = new Map<
    string,
    {
      tanggal: string;
      pendapatanMingguan: number;
      pengeluaranMingguan: number;
      piutangMingguan: number;
      kantongGaruda: number;
      uangStart: number;
      qrisTf: number;
      pengambilanCash: number;
    }
  >();

  const getWeekEntry = (isoDate: string) => {
    const sun = getSundayKey(isoDate);
    if (!weekMap.has(sun)) {
      weekMap.set(sun, {
        tanggal: sun,
        pendapatanMingguan: 0,
        pengeluaranMingguan: 0,
        piutangMingguan: 0,
        kantongGaruda: 0,
        uangStart: 0,
        qrisTf: 0,
        pengambilanCash: 0,
      });
    }
    return weekMap.get(sun)!;
  };

  for (const d of distRes.rows) {
    const w = getWeekEntry(d.event_date);
    w.pendapatanMingguan += Number(d.omzet || 0);
    w.kantongGaruda += Number(d.garuda_qty || 0);
  }
  for (const e of expRes.rows) {
    if (e.source === 'factory_cash') {
      const w = getWeekEntry(e.expense_date);
      w.pengeluaranMingguan += Number(e.amount || 0);
    }
  }
  for (const r of recRes.rows) {
    const w = getWeekEntry(r.event_date);
    w.piutangMingguan += Number(r.piutang || 0);
  }
  for (const sc of startCashRes.rows) {
    const w = getWeekEntry(sc.week_start_date);
    w.uangStart = Number(sc.start_cash_amount || 0);
  }
  for (const h of handoverRes.rows) {
    const w = getWeekEntry(h.handover_date);
    w.qrisTf += Number(h.transfer_handed_over || 0);
    w.pengambilanCash += Number(h.cash_handed_over || 0);
  }

  const kasOwner = Array.from(weekMap.values()).sort((a, b) => a.tanggal.localeCompare(b.tanggal));

  const gsRes = await fetch(scriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: syncSecret,
      expenses,
      penjualanProduk,
      bukuBesar,
      produksiHarian,
      kontrolPlastik,
      kasOwner,
    }),
  });

  const gsData = await gsRes.json().catch(() => ({ ok: false, error: 'Respon Google Apps Script bukan JSON valid.' }));
  if (!gsRes.ok || !gsData.ok) {
    return NextResponse.json(
      { ok: false, error: gsData.error || 'Gagal mengirim data ke Google Apps Script.' },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    summary: gsData.summary,
  });
}
