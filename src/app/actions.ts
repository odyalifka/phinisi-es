'use server';

import { writeAuditLog } from '@/lib/audit';
import {
  clearSessionCookie,
  createSessionCookie,
  getSession,
  verifyCredentials,
} from '@/lib/auth';
import { pool } from '@/lib/db';
import { uploadReceiptToSupabase } from '@/lib/supabaseStorage';
import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

const SIZES = ['5kg', '10kg', '20kg'] as const;
const MANDATORY_RECEIPT_CATEGORIES = new Set(['perawatan_kendaraan', 'material_operasional']);
function getTodayWita(now: Date = new Date()): string {
  // WITA = UTC + 8 jam, dikurangi 3 jam 30 menit (reset pukul 03:30 WITA) = UTC + 4 jam 30 menit
  const shifted = new Date(now.getTime() + 270 * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function redirectWith(type: 'error' | 'success', message: string): never {
  revalidatePath('/');
  redirect(`/?${type}=${encodeURIComponent(message)}`);
}

async function resolveActorId(sessionId: string): Promise<string> {
  try {
    if (sessionId) {
      const profExact = await pool.query(`SELECT id::text AS id FROM profiles WHERE id::text = $1 LIMIT 1`, [sessionId]);
      if (profExact.rows[0]?.id) return profExact.rows[0].id;
    }
    const profAny = await pool.query(`SELECT id::text AS id FROM profiles ORDER BY created_at ASC NULLS LAST LIMIT 1`);
    if (profAny.rows[0]?.id) return profAny.rows[0].id;
  } catch {
    // abaikan jika tabel profiles belum siap
  }
  return sessionId;
}

export async function loginAction(formData: FormData) {
  const username = String(formData.get('username') || '');
  const password = String(formData.get('password') || '');

  const session = verifyCredentials(username, password);
  if (!session) {
    redirectWith('error', 'Username atau password salah.');
  }

  await createSessionCookie(session);
  redirectWith('success', `Berhasil masuk sebagai ${session.name}.`);
  
}

export async function logoutAction() {
  await clearSessionCookie();
  redirect('/');
}

export async function tambahProduksiBatch(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');

  const event_date = String(formData.get('event_date'));
  const notes = String(formData.get('notes') || '').trim();
  const actorId = await resolveActorId(session.id);
  const batchId = crypto.randomUUID();

  const wacRes = await pool.query(`SELECT size, weighted_avg_cost FROM plastic_inventory_state`);
  const wacMap = new Map<string, number>();
  for (const r of wacRes.rows) {
    wacMap.set(r.size, Number(r.weighted_avg_cost || 0));
  }

  const entries: Array<{
    size: string;
    gross_qty: number;
    damaged_product_qty: number;
    good_qty: number;
    damaged_plastic_qty: number;
    plastic_unit_cost: number;
    plastic_total_cost: number;
  }> = [];

  for (const size of SIZES) {
    const gross_qty = Number(formData.get(`gross_${size}`) || 0);
    const damaged_product_qty = 0;
    const damaged_plastic_qty = Number(formData.get(`damaged_plastic_${size}`) || 0);

    if (gross_qty < 0 || damaged_plastic_qty < 0) {
      redirectWith('error', `Angka produksi ukuran ${size} tidak boleh negatif.`);
    }

    if (gross_qty > 0 || damaged_plastic_qty > 0) {
      const good_qty = gross_qty;
      const plastic_unit_cost = wacMap.get(size) || 0;
      const plastic_total_cost = (gross_qty + damaged_plastic_qty) * plastic_unit_cost;
      entries.push({
        size,
        gross_qty,
        damaged_product_qty,
        good_qty,
        damaged_plastic_qty,
        plastic_unit_cost,
        plastic_total_cost,
      });
    }
  }

  if (entries.length === 0) {
    redirectWith('error', 'Isi minimal satu ukuran kemasan (Produksi atau Plastik Rusak > 0).');
  }

  for (const item of entries) {
    const ins = await pool.query(
      `INSERT INTO productions (
        batch_id, event_date, size, gross_qty, damaged_product_qty, good_qty,
        damaged_plastic_qty, plastic_unit_cost_snapshot, plastic_total_cost, notes, created_by
      ) VALUES ($1, $2, $3::product_size, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING id`,
      [
        batchId,
        event_date,
        item.size,
        item.gross_qty,
        item.damaged_product_qty,
        item.good_qty,
        item.damaged_plastic_qty,
        item.plastic_unit_cost,
        item.plastic_total_cost,
        notes,
        actorId,
      ]
    );

    await writeAuditLog({
      tableName: 'productions',
      recordId: ins.rows[0].id,
      actionType: 'INSERT',
      oldValues: null,
      newValues: { event_date, ...item, notes },
      session,
      reason: 'Pencatatan produksi harian',
    });
  }

  redirectWith('success', `Produksi (${entries.length} ukuran) pada ${event_date} berhasil disimpan.`);
}
export async function voidProduksi(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang berhak membatalkan (Void) data produksi.');
  }
  const production_id = String(formData.get('production_id') || '');
  const void_reason = String(formData.get('void_reason') || '').trim();
  if (!void_reason) redirectWith('error', 'Alasan pembatalan (Void) wajib diisi.');

  const oldRes = await pool.query(`SELECT * FROM productions WHERE id = $1`, [production_id]);
  const oldRow = oldRes.rows[0];
  if (!oldRow || oldRow.is_voided) redirectWith('error', 'Data produksi tidak ditemukan atau sudah di-Void.');

  await pool.query(
    `UPDATE productions
     SET is_voided = TRUE,
         void_reason = $2,
         notes = TRIM(BOTH ' ' FROM COALESCE(notes, '') || ' [VOID: ' || $2 || ']')
     WHERE id = $1`,
    [production_id, void_reason]
  );

  await writeAuditLog({
    tableName: 'productions',
    recordId: production_id,
    actionType: 'VOID',
    oldValues: {
      size: oldRow.size,
      gross_qty: oldRow.gross_qty,
      damaged_product_qty: oldRow.damaged_product_qty,
      good_qty: oldRow.good_qty,
      damaged_plastic_qty: oldRow.damaged_plastic_qty,
      is_voided: false,
    },
    newValues: { is_voided: true, void_reason },
    session,
    reason: void_reason,
  });

  redirectWith('success', 'Data produksi berhasil di-Void dan stok es/plastik diperbarui.');
}

export async function tambahPengambilanLangsung(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');

  const event_date = String(formData.get('event_date'));
  const payment_method = String(formData.get('payment_method'));
  const notes = String(formData.get('notes') || '').trim();

  if (payment_method !== 'cash' && payment_method !== 'transfer') {
    redirectWith('error', 'Pengambilan langsung harus lunas menggunakan Tunai (Cash) atau Transfer.');
  }
  const items: Array<{ size: string; qty: number }> = [];
  for (const size of SIZES) {
    const qty = Number(formData.get(`qty_${size}`) || 0);
    if (qty < 0) redirectWith('error', `Jumlah ${size} tidak boleh negatif.`);
    if (qty > 0) items.push({ size, qty });
  }

  if (items.length === 0) {
    redirectWith('error', 'Isi minimal satu ukuran kemasan (jumlah > 0) untuk pengambilan langsung.');
  }
  
  const prodRes = await pool.query(`SELECT * FROM products`);
  const prodMap = new Map(prodRes.rows.map((r) => [r.size, r]));
  const actorId = await resolveActorId(session.id);
  const batchId = crypto.randomUUID();

  for (const item of items) {
    const product = prodMap.get(item.size);
    if (!product) redirectWith('error', `Master harga untuk ukuran ${item.size} belum diatur.`);

    const unitPrice = Number(product.pickup_price);
    const ins = await pool.query(
      `INSERT INTO distributions (
        batch_id, event_date, dist_type, driver_name, customer_id, size, qty, payment_method,
        unit_price_snapshot, owner_share_snapshot, driver_bonus_snapshot, bonus_status, bonus_paid_date, notes, created_by
      ) VALUES ($1, $2, 'pickup'::distribution_type, NULL, NULL, $3::product_size, $4, $5::payment_method, $6, $7, 0, 'paid'::bonus_status, $2::date, $8, $9)
      RETURNING id, total_amount`,
      [
        batchId,
        event_date,
        item.size,
        item.qty,
        payment_method,
        unitPrice,
        Number(product.owner_share),
        notes,
        actorId,
      ]
    );

    await writeAuditLog({
      tableName: 'distributions',
      recordId: ins.rows[0].id,
      actionType: 'INSERT',
      oldValues: null,
      newValues: { dist_type: 'pickup', event_date, size: item.size, qty: item.qty, payment_method, notes },
      session,
      reason: 'Pencatatan pengambilan langsung',
    });
  }

  redirectWith('success', `Pengambilan langsung (${items.length} ukuran) berhasil dicatat lunas.`);
}

export async function tambahPengantaran(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');

  const event_date = String(formData.get('event_date'));
  const driver_name = String(formData.get('driver_name') || '').trim();
  const payment_method = String(formData.get('payment_method'));
  const existing_customer_id = String(formData.get('existing_customer_id') || '').trim();
  const customer_name = String(formData.get('customer_name') || '').trim();
  const customer_phone = String(formData.get('customer_phone') || '').trim();
  const notes = String(formData.get('notes') || '').trim();

  if (!driver_name) {
    redirectWith('error', 'Nama Driver wajib diisi untuk transaksi pengantaran.');
  }

  if (payment_method === 'receivable' && !existing_customer_id && !customer_name) {
    redirectWith('error', 'Transaksi piutang wajib memilih pelanggan terdaftar atau mengisi nama pelanggan baru.');
  }

  const items: Array<{ size: string; qty: number }> = [];
  for (const size of SIZES) {
    const qty = Number(formData.get(`qty_${size}`) || 0);
    if (qty < 0) redirectWith('error', `Jumlah ${size} tidak boleh negatif.`);
    if (qty > 0) items.push({ size, qty });
  }

  if (items.length === 0) {
    redirectWith('error', 'Isi minimal satu ukuran kemasan (jumlah > 0) untuk pengantaran.');
  }

  const prodRes = await pool.query(`SELECT * FROM products`);
  const prodMap = new Map(prodRes.rows.map((r) => [r.size, r]));
  const actorId = await resolveActorId(session.id);
  const batchId = crypto.randomUUID();

  let customerId: string | null = null;
  if (payment_method === 'receivable') {
    if (existing_customer_id) {
      customerId = existing_customer_id;
    } else {
      const dupCheck = await pool.query(
        `SELECT id FROM factory_customers WHERE LOWER(TRIM(name)) = LOWER(TRIM($1)) LIMIT 1`,
        [customer_name]
      );
      if (dupCheck.rows[0]?.id) {
        customerId = dupCheck.rows[0].id;
      } else {
        const custRes = await pool.query(
          `INSERT INTO factory_customers (name, phone) VALUES ($1, $2) RETURNING id`,
          [customer_name, customer_phone]
        );
        customerId = custRes.rows[0].id;
      }
    }
  }

  for (const item of items) {
    const product = prodMap.get(item.size);
    if (!product) redirectWith('error', `Master harga untuk ukuran ${item.size} belum diatur.`);

    const unitPrice = Number(product.delivery_price);
    const driverBonus = Number(product.driver_bonus);

    const distRes = await pool.query(
      `INSERT INTO distributions (
        batch_id, event_date, dist_type, driver_name, customer_id, size, qty, payment_method,
        unit_price_snapshot, owner_share_snapshot, driver_bonus_snapshot, bonus_status, bonus_paid_date, notes, created_by
      ) VALUES ($1, $2, 'delivery'::distribution_type, $3, $4, $5::product_size, $6, $7::payment_method, $8, $9, $10, 'paid'::bonus_status, $2::date, $11, $12)
      RETURNING id, total_amount`,
      [
        batchId,
        event_date,
        driver_name,
        customerId,
        item.size,
        item.qty,
        payment_method,
        unitPrice,
        Number(product.owner_share),
        driverBonus,
        notes,
        actorId,
      ]
    );

    if (payment_method === 'receivable' && customerId) {
      const billedAmount = Number(distRes.rows[0].total_amount || 0);
      await pool.query(
        `INSERT INTO receivables (distribution_id, customer_id, event_date, total_billed, total_paid, remaining_balance, status)
         VALUES ($1, $2, $3, $4, 0, $4, 'unpaid'::receivable_status)`,
        [distRes.rows[0].id, customerId, event_date, billedAmount]
      );
    }

    await writeAuditLog({
      tableName: 'distributions',
      recordId: distRes.rows[0].id,
      actionType: 'INSERT',
      oldValues: null,
      newValues: {
        dist_type: 'delivery',
        driver_name,
        customer_id: customerId,
        event_date,
        size: item.size,
        qty: item.qty,
        payment_method,
        notes,
      },
      session,
      reason: 'Pencatatan pengantaran driver',
    });
  }

  redirectWith('success', `Pengantaran oleh ${driver_name} (${items.length} ukuran) berhasil dicatat.`);
}

export async function voidDistribusi(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang berhak membatalkan (Void) transaksi distribusi.');
  }
  const distribution_id = String(formData.get('distribution_id') || '');
  const void_reason = String(formData.get('void_reason') || '').trim();
  if (!void_reason) redirectWith('error', 'Alasan pembatalan (Void) wajib diisi.');

  const oldRes = await pool.query(`SELECT * FROM distributions WHERE id = $1`, [distribution_id]);
  const oldRow = oldRes.rows[0];
  if (!oldRow || oldRow.is_voided) redirectWith('error', 'Transaksi tidak ditemukan atau sudah di-Void.');

  const recCheck = await pool.query(
    `SELECT id, total_billed, remaining_balance, status FROM receivables WHERE distribution_id = $1`,
    [distribution_id]
  );

  if (recCheck.rows.length > 0) {
    const rec = recCheck.rows[0];
    if (Number(rec.remaining_balance) < Number(rec.total_billed)) {
      redirectWith('error', 'Piutang yang sudah memiliki riwayat pembayaran tidak dapat di-Void langsung.');
    }
    await pool.query(
      `UPDATE receivables SET status = 'voided'::receivable_status, remaining_balance = 0 WHERE id = $1`,
      [rec.id]
    );
  }

  await pool.query(
    `UPDATE distributions
     SET is_voided = TRUE,
         void_reason = $2,
         notes = TRIM(BOTH ' ' FROM COALESCE(notes, '') || ' [VOID: ' || $2 || ']')
     WHERE id = $1`,
    [distribution_id, void_reason]
  );

  await writeAuditLog({
    tableName: 'distributions',
    recordId: distribution_id,
    actionType: 'VOID',
    oldValues: {
      size: oldRow.size,
      qty: oldRow.qty,
      payment_method: oldRow.payment_method,
      total_amount: oldRow.total_amount,
      is_voided: false,
    },
    newValues: { is_voided: true, void_reason },
    session,
    reason: void_reason,
  });

  redirectWith('success', 'Transaksi distribusi berhasil di-Void (histori audit tersimpan).');
}

export async function bayarPiutangBertahap(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');
  
  const receivable_id = String(formData.get('receivable_id') || '');
  const payment_date = String(formData.get('payment_date') || '');
  const amount = Number(formData.get('amount') || 0);
  const method = String(formData.get('method') || 'cash');
  const notes = String(formData.get('notes') || 'Pembayaran piutang').trim();

  if (amount <= 0) {
    redirectWith('error', 'Nominal pembayaran piutang harus lebih dari Rp 0.');
  }
  const recRes = await pool.query(
    `SELECT id, total_billed, remaining_balance, status FROM receivables WHERE id = $1`,
    [receivable_id]
  );
  const rec = recRes.rows[0];
  if (!rec || rec.status === 'paid' || rec.status === 'voided') {
    redirectWith('error', 'Piutang tidak ditemukan atau sudah lunas.');
  }

  const sisaSebelum = Number(rec.remaining_balance);
  if (amount > sisaSebelum) {
    redirectWith('error', `Nominal bayar (Rp ${amount}) melebihi sisa tagihan (Rp ${sisaSebelum}).`);
  }
  const actorId = await resolveActorId(session.id);

  const payIns = await pool.query(
    `INSERT INTO receivable_payments (receivable_id, payment_date, amount, method, notes, created_by)
     VALUES ($1, $2, $3, $4::payment_method, $5, $6)
     RETURNING id`,
    [receivable_id, payment_date, amount, method, notes, actorId]
  );

  const afterRes = await pool.query(
    `SELECT remaining_balance, status FROM receivables WHERE id = $1`,
    [receivable_id]
  );
  const sisaSesudahDB = Number(afterRes.rows[0]?.remaining_balance ?? sisaSebelum);
  if (sisaSesudahDB === sisaSebelum) {
    const sisaBaru = sisaSebelum - amount;
    const statusBaru = sisaBaru <= 0 ? 'paid' : 'partial';
    await pool.query(
      `UPDATE receivables SET remaining_balance = $1, status = $2::receivable_status WHERE id = $3`,
      [sisaBaru, statusBaru, receivable_id]
    );
  }

  await writeAuditLog({
    tableName: 'receivables',
    recordId: receivable_id,
    actionType: 'PAYMENT',
    oldValues: { remaining_balance: sisaSebelum, status: rec.status },
    newValues: {
      payment_id: payIns.rows[0].id,
      payment_date,
      paid_amount: amount,
      method,
      remaining_balance: sisaSebelum - amount,
    },
    session,
    reason: notes,
  });

  redirectWith('success', `Pembayaran piutang sebesar Rp ${amount.toLocaleString('id-ID')} berhasil dicatat.`);
}

export async function tambahPengeluaran(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');
  
  const expense_date = String(formData.get('expense_date'));
  const category = String(formData.get('category'));
  const description = String(formData.get('description') || '').trim();
  const amount = Number(formData.get('amount') || 0);
  const requestedSource = String(formData.get('source') || 'factory_cash');
  const receiptFile = formData.get('receipt') as File | null;

  const source = session.role === 'owner' ? requestedSource : 'factory_cash';

  const MANDATORY_DESCRIPTION_CATEGORIES = new Set([
    'perawatan_kendaraan',
    'material_operasional',
    'konsumsi',
    'lainnya',
  ]);
  const isDescriptionMandatory = MANDATORY_DESCRIPTION_CATEGORIES.has(category);

  if (amount <= 0) {
    redirectWith('error', 'Nominal pengeluaran wajib diisi lebih dari Rp 0.');
  }
  if (isDescriptionMandatory && !description) {
    redirectWith('error', 'Keterangan wajib diisi untuk kategori Perawatan Kendaraan, Pembelian Material Pabrik, Konsumsi Harian, atau Lain-lain.');
  }

  const defaultCategoryDesc: Record<string, string> = {
    bbm: 'BBM Operasional',
    bonus_driver: 'Bonus Driver',
    uang_makan_driver: 'Uang Makan Driver',
    bonus_pengantaran_om_agung: 'Bonus Pengantaran Om Agung',
    bonus_produksi_om_agung: 'Bonus Produksi Om Agung',
  };
  const finalDescription = description || defaultCategoryDesc[category] || category.replace(/_/g, ' ');

  const isReceiptMandatory = MANDATORY_RECEIPT_CATEGORIES.has(category);
  const hasFile = Boolean(receiptFile && receiptFile.size > 0);

  if (isReceiptMandatory && !hasFile) {
    redirectWith(
      'error',
      `Kategori "${category.toUpperCase()}" WAJIB melampirkan foto bukti nota/struk.`
    );
  }

  let receiptUrl: string | null = null;
  if (hasFile && receiptFile) {
    try {
      receiptUrl = await uploadReceiptToSupabase(receiptFile, expense_date);
    } catch (err) {
    const digest = typeof err === 'object' && err !== null && 'digest' in err
      ? String((err as { digest?: unknown }).digest || '')
      : '';
    if (digest.startsWith('NEXT_REDIRECT')) {
      throw err;
    }
      redirectWith('error', err instanceof Error ? err.message : 'Gagal mengunggah bukti nota.');
    }
  }

  const actorId = await resolveActorId(session.id);

  const ins = await pool.query(
    `INSERT INTO expenses (expense_date, category, description, amount, source, receipt_url, created_by)
     VALUES ($1, $2, $3, $4, $5::payment_source, $6, $7)
     RETURNING id`,
    [expense_date, category, finalDescription, amount, source, receiptUrl, actorId]
  );

  await writeAuditLog({
    tableName: 'expenses',
    recordId: ins.rows[0].id,
    actionType: 'INSERT',
    oldValues: null,
    newValues: { expense_date, category, description: finalDescription, amount, source, receipt_url: receiptUrl },
    session,
    reason: 'Pencatatan pengeluaran operasional',
  });

  redirectWith('success', `Pengeluaran "${finalDescription}" berhasil disimpan.`);
}

export async function voidPengeluaran(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang berhak membatalkan (Void) pengeluaran.');
  }
  const expense_id = String(formData.get('expense_id') || '');
  const void_reason = String(formData.get('void_reason') || '').trim();
  if (!void_reason) redirectWith('error', 'Alasan pembatalan (Void) wajib diisi.');

  const oldRes = await pool.query(`SELECT * FROM expenses WHERE id = $1`, [expense_id]);
  const oldRow = oldRes.rows[0];
  if (!oldRow || oldRow.is_voided) redirectWith('error', 'Pengeluaran tidak ditemukan atau sudah di-Void.');

  await pool.query(
    `UPDATE expenses
     SET is_voided = TRUE,
         void_reason = $2,
         description = description || ' [VOID: ' || $2 || ']'
     WHERE id = $1`,
    [expense_id, void_reason]
  );

  await writeAuditLog({
    tableName: 'expenses',
    recordId: expense_id,
    actionType: 'VOID',
    oldValues: { category: oldRow.category, description: oldRow.description, amount: oldRow.amount, is_voided: false },
    newValues: { is_voided: true, void_reason },
    session,
    reason: void_reason,
  });

  redirectWith('success', 'Pengeluaran berhasil di-Void dan saldo kas diperbarui.');
}
export async function simpanBonusProduksiOmAgung(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');

  const expenseDate = String(formData.get('expense_date') || getTodayWita()).trim();
  const kantong = Math.max(0, Math.floor(Number(formData.get('kantong') || 0)));
  const customNote = String(formData.get('description') || '').trim();

  if (!expenseDate || kantong <= 0) {
    redirectWith('error', 'Tanggal dan jumlah kantong bonus produksi Om Agung harus lebih dari 0.');
  }

  const amount = kantong * 500;
  const description = customNote || `Bonus Produksi Om Agung (${kantong} kantong x Rp 500)`;
  const actorId = await resolveActorId(session.id);

  const ins = await pool.query(
    `INSERT INTO expenses (expense_date, category, description, amount, source, receipt_url, created_by)
     VALUES ($1, $2, $3, $4, 'factory_cash'::payment_source, NULL, $5)
     RETURNING id`,
    [expenseDate, 'bonus_produksi_om_agung', description, amount, actorId]
  );

  await writeAuditLog({
    tableName: 'expenses',
    recordId: ins.rows[0].id,
    actionType: 'INSERT',
    oldValues: null,
    newValues: {
      expense_date: expenseDate,
      category: 'bonus_produksi_om_agung',
      description: description,
      amount,
      source: 'factory_cash',
      kantong,
    },
    session,
    reason: 'Pencatatan bonus produksi Om Agung via kalkulator (Rp 500/kantong)',
  });

  revalidatePath('/');
  redirectWith('success', `Bonus Produksi Om Agung (${kantong} kantong = Rp ${amount.toLocaleString('id-ID')}) berhasil disimpan.`);
}

export async function beliPlastik(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat mencatat pembelian persediaan plastik.');
  }

  const purchase_date = String(formData.get('purchase_date'));
  const size = String(formData.get('size'));
  const qty = Number(formData.get('qty') || 0);
  const unit_price = Number(formData.get('unit_price') || 0);
  const supplier_name = String(formData.get('supplier_name') || '').trim();
  const notes = String(formData.get('notes') || '').trim();

  if (qty <= 0 || unit_price < 0) {
    redirectWith('error', 'Jumlah pembelian plastik harus > 0 dan harga satuan tidak boleh negatif.');
  }

  const [stockRes, wacRes] = await Promise.all([
    pool.query(`SELECT stok_teoretis FROM v_plastic_stock_reconciliation WHERE size = $1::product_size`, [size]),
    pool.query(`SELECT weighted_avg_cost FROM plastic_inventory_state WHERE size = $1::product_size`, [size]),
  ]);

  const currentStock = Math.max(0, Number(stockRes.rows[0]?.stok_teoretis || 0));
  const oldWac = Number(wacRes.rows[0]?.weighted_avg_cost || 0);
  const totalCost = qty * unit_price;
  const newStock = currentStock + qty;
  const newWac = newStock > 0 ? ((currentStock * oldWac) + totalCost) / newStock : unit_price;

  const actorId = await resolveActorId(session.id);

  await pool.query(
    `UPDATE plastic_inventory_state
     SET weighted_avg_cost = $1, updated_at = NOW()
     WHERE size = $2::product_size`,
    [newWac, size]
  );

  const ins = await pool.query(
    `INSERT INTO plastic_purchases (purchase_date, size, qty, unit_price, total_cost, wac_after, supplier_name, notes, created_by)
     VALUES ($1, $2::product_size, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [purchase_date, size, qty, unit_price, totalCost, newWac, supplier_name, notes, actorId]
  );

  await writeAuditLog({
    tableName: 'plastic_purchases',
    recordId: ins.rows[0].id,
    actionType: 'INSERT',
    oldValues: { stock_before: currentStock, wac_before: oldWac },
    newValues: { size, qty, unit_price, total_cost: totalCost, stock_after: newStock, wac_after: newWac },
    session,
    reason: `Pembelian plastik ${size}${supplier_name ? ` dari ${supplier_name}` : ''}`,
  });

  redirectWith(
    'success',
    `Pembelian ${qty} lbr plastik ${size} dicatat. Harga rata-rata tertimbang baru: Rp ${Math.round(newWac).toLocaleString('id-ID')}/lbr.`
  );
}

export async function simpanOpnamePlastik(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat menyimpan Stock Opname Plastik.');
  }

  const opname_date = String(formData.get('opname_date'));
  const size = String(formData.get('size'));
  const actual_qty = Number(formData.get('actual_qty') || 0);
  const notes = String(formData.get('notes') || '').trim();

  const theoRes = await pool.query(
    `SELECT stok_teoretis FROM v_plastic_stock_reconciliation WHERE size = $1::product_size`,
    [size]
  );
  const theoretical_qty = Number(theoRes.rows[0]?.stok_teoretis ?? 0);
  const variance = actual_qty - theoretical_qty;

  if (variance !== 0 && !notes) {
    redirectWith('error', `Terdapat selisih ${variance} lembar pada plastik ${size}. Keterangan wajib diisi.`);
  }

  const actorId = await resolveActorId(session.id);

  const ins = await pool.query(
    `INSERT INTO plastic_opnames (opname_date, size, theoretical_qty, actual_qty, notes, created_by)
     VALUES ($1, $2::product_size, $3, $4, $5, $6)
     RETURNING id`,
    [opname_date, size, theoretical_qty, actual_qty, notes || 'Sesuai stok teoretis', actorId]
  );

  await writeAuditLog({
    tableName: 'plastic_opnames',
    recordId: ins.rows[0].id,
    actionType: 'OPNAME',
    oldValues: { size, theoretical_qty },
    newValues: { size, actual_qty, variance },
    session,
    reason: notes || 'Stock opname plastik',
  });

  redirectWith('success', `Stock opname plastik ${size} berhasil disimpan (Selisih: ${variance} lbr).`);
}

export async function simpanOpnameColdStorage(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat melakukan Stock Opname Cold Storage.');
  }
  
  const opname_date = String(formData.get('opname_date'));
  const notes = String(formData.get('notes') || '').trim();
  const actorId = await resolveActorId(session.id);

  const theoRes = await pool.query(`SELECT size, stok_teoretis_sekarang FROM v_ice_stock_reconciliation`);
  const theoMap = new Map<string, number>();
  for (const r of theoRes.rows) {
    theoMap.set(r.size, Number(r.stok_teoretis_sekarang || 0));
  }

  let hasVariance = false;
  const rowsToSave: Array<{ size: string; theoretical_qty: number; actual_qty: number; variance: number }> = [];

  for (const size of SIZES) {
    const rawVal = formData.get(`actual_${size}`);
    if (rawVal === null || String(rawVal).trim() === '') continue;
    const actual_qty = Number(rawVal);
    if (actual_qty < 0) redirectWith('error', `Stok fisik ${size} tidak boleh negatif.`);
    const theoretical_qty = theoMap.get(size) ?? 0;
    const variance = actual_qty - theoretical_qty;
    if (variance !== 0) hasVariance = true;
    rowsToSave.push({ size, theoretical_qty, actual_qty, variance });
  }
  if (rowsToSave.length === 0) {
    redirectWith('error', 'Isi minimal satu ukuran stok fisik aktual Cold Storage.');
  }

  if (hasVariance && !notes) {
    redirectWith(
      'error',
      'Terdapat selisih antara stok teoretis dan stok aktual Cold Storage. Wajib mengisi keterangan penyebab selisih.'
    );
  }
  for (const item of rowsToSave) {
    const ins = await pool.query(
      `INSERT INTO ice_opnames (opname_date, size, theoretical_qty, actual_qty, notes, created_by)
       VALUES ($1, $2::product_size, $3, $4, $5, $6)
       RETURNING id`,
      [opname_date, item.size, item.theoretical_qty, item.actual_qty, notes || 'Stock opname mingguan sesuai', actorId]
    );

    await writeAuditLog({
      tableName: 'ice_opnames',
      recordId: ins.rows[0].id,
      actionType: 'OPNAME',
      oldValues: { size: item.size, theoretical_qty: item.theoretical_qty },
      newValues: { size: item.size, actual_qty: item.actual_qty, variance: item.variance },
      session,
      reason: notes || 'Stock opname Cold Storage',
    });
  }

  redirectWith('success', `Stock Opname Cold Storage (${rowsToSave.length} ukuran) berhasil disimpan.`);
  }
export async function bayarBonusDriver(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat mencairkan bonus driver.');
  }

  const driver_name = String(formData.get('driver_name') || '').trim();
  const dateRes = await pool.query(`SELECT CURRENT_DATE::text AS today`);
  const paid_date = dateRes.rows[0].today;

  if (driver_name && driver_name !== '__ALL__') {
    const sumRes = await pool.query(
      `SELECT COALESCE(SUM(total_driver_bonus), 0) AS total
       FROM distributions
       WHERE is_voided = FALSE AND dist_type = 'delivery' AND bonus_status = 'unpaid' AND driver_name = $1`,
      [driver_name]
    );
    await pool.query(
      `UPDATE distributions
       SET bonus_status = 'paid'::bonus_status, bonus_paid_date = $1
       WHERE is_voided = FALSE AND dist_type = 'delivery' AND bonus_status = 'unpaid' AND driver_name = $2`,
      [paid_date, driver_name]
    );
    await writeAuditLog({
      tableName: 'distributions',
      recordId: driver_name,
      actionType: 'PAYMENT',
      oldValues: { bonus_status: 'unpaid', unpaid_amount: Number(sumRes.rows[0]?.total || 0) },
      newValues: { bonus_status: 'paid', bonus_paid_date: paid_date },
      session,
      reason: `Pembayaran bonus driver ${driver_name}`,
    });
    redirectWith('success', `Bonus driver ${driver_name} telah ditandai dibayar.`);
  } else {
    await pool.query(
      `UPDATE distributions
       SET bonus_status = 'paid'::bonus_status, bonus_paid_date = $1
       WHERE is_voided = FALSE AND dist_type = 'delivery' AND bonus_status = 'unpaid'`,
      [paid_date]
    );
    await writeAuditLog({
      tableName: 'distributions',
      recordId: 'ALL_DRIVERS',
      actionType: 'PAYMENT',
      oldValues: { bonus_status: 'unpaid' },
      newValues: { bonus_status: 'paid', bonus_paid_date: paid_date },
      session,
      reason: 'Pembayaran seluruh kewajiban bonus driver',
    });
    redirectWith('success', 'Seluruh kewajiban bonus driver telah ditandai dibayar.');
  }
}

export async function simpanSerahKasOwner(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat mencatat serah terima kas.');
  }

  const handover_date = String(formData.get('handover_date'));
  const cash_handed_over = Math.max(0, Number(formData.get('cash_handed_over') || 0));
  const transfer_handed_over = Math.max(0, Number(formData.get('transfer_handed_over') || 0));
  const amount_handed_over = cash_handed_over + transfer_handed_over;
  const notes = String(formData.get('notes') || 'Setoran kas ke owner').trim();

  if (amount_handed_over <= 0) {
    redirectWith('error', 'Nominal serah terima (cash atau transfer) harus lebih dari 0.');
  }
  const actorId = await resolveActorId(session.id);

  const [cashRes, colRes] = await Promise.all([
    pool.query(`SELECT * FROM v_factory_cash_summary`),
    pool.query(
      `SELECT column_name, data_type, is_nullable, column_default, is_generated
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'cash_handovers'`
    ),
  ]);

  const cash = cashRes.rows[0] || {};
  const balance_before = Number(cash.saldo_kas_pabrik_sekarang ?? 0);
  const balance_after = balance_before - amount_handed_over;

  const cols: string[] = [];
  const vals: unknown[] = [];

  for (const col of colRes.rows) {
    const name: string = col.column_name;
    if (name === 'id' || col.is_generated !== 'NEVER') continue;

    if (name === 'handover_date') {
      cols.push(name);
      vals.push(handover_date);
    } else if (name === 'cash_handed_over') {
      cols.push(name);
      vals.push(cash_handed_over);
    } else if (name === 'transfer_handed_over') {
      cols.push(name);
      vals.push(transfer_handed_over);
    } else if (name === 'amount_handed_over') {
      cols.push(name);
      vals.push(amount_handed_over);
    } else if (name === 'balance_before') {
      cols.push(name);
      vals.push(balance_before);
    } else if (name === 'balance_after') {
      cols.push(name);
      vals.push(balance_after);
    } else if (name === 'notes') {
      cols.push(name);
      vals.push(notes);
    } else if (col.data_type === 'uuid') {
      cols.push(name);
      vals.push(actorId);
    } else if (col.is_nullable === 'NO' && col.column_default === null) {
      cols.push(name);
      if (name.includes('bonus')) {
        vals.push(Number(cash.kewajiban_bonus_driver_belum_dibayar ?? 0));
      } else if (name.includes('safe') || name.includes('aman')) {
        vals.push(Number(cash.aman_diserahkan_ke_owner ?? 0));
      } else if (name.includes('after')) {
        vals.push(balance_after);
      } else {
        vals.push(balance_before);
      }
    }
  } // Penutup for
  const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
  const ins = await pool.query(
    `INSERT INTO cash_handovers (${cols.join(', ')}) VALUES (${placeholders}) RETURNING id`,
    vals
  );

  await writeAuditLog({
    tableName: 'cash_handovers',
    recordId: ins.rows[0].id,
    actionType: 'INSERT',
    oldValues: { saldo_kas_sebelum: balance_before },
    newValues: { handover_date, amount_handed_over, saldo_kas_sesudah: balance_after },
    session,
    reason: notes,
  });

  redirectWith('success', 'Serah terima kas ke Owner berhasil dicatat.');
}
export async function batalkanSerahKasOwner(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat membatalkan serah terima kas.');
  }

  const id = String(formData.get('id') || '').trim();
  const reasonInput = String(formData.get('reason') || '').trim();
  const reason = reasonInput || 'Pembatalan serah terima oleh owner';

  if (!id) {
    redirectWith('error', 'ID serah terima tidak valid.');
  }

  const client = await pool.connect();
  let deletedRow: Record<string, unknown> | null = null;

  try {
    await client.query('BEGIN');
    const delRes = await client.query(
      `DELETE FROM cash_handovers WHERE id = $1 RETURNING *`,
      [id]
    );
    if (delRes.rowCount === 0) {
      await client.query('ROLLBACK');
      redirectWith('error', 'Catatan serah terima tidak ditemukan atau sudah dihapus.');
    }
    deletedRow = delRes.rows[0] as Record<string, unknown>;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await writeAuditLog({
    tableName: 'cash_handovers',
    recordId: String(deletedRow!.id),
    actionType: 'DELETE',
    oldValues: deletedRow,
    newValues: null,
    session,
    reason,
  });

  redirectWith('success', 'Catatan serah terima kas berhasil dibatalkan.');
}

export async function tambahDriver(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat menambah data driver.');
  }
  const name = String(formData.get('driver_name') || '').trim();
  if (!name) redirectWith('error', 'Nama driver baru wajib diisi.');

  const existing = await pool.query(`SELECT id FROM drivers WHERE LOWER(TRIM(name)) = LOWER(TRIM($1))`, [name]);
  if (existing.rows.length > 0) {
    await pool.query(`UPDATE drivers SET name = $1, is_active = TRUE WHERE id = $2`, [name, existing.rows[0].id]);
    redirectWith('success', `Driver "${name}" diaktifkan kembali.`);
  }
  const ins = await pool.query(`INSERT INTO drivers (name, is_active) VALUES ($1, TRUE) RETURNING id`, [name]);
  await writeAuditLog({
    tableName: 'drivers',
    recordId: ins.rows[0].id,
    actionType: 'INSERT',
    oldValues: null,
    newValues: { name, is_active: true },
    session,
    reason: 'Menambah driver baru',
  });
  redirectWith('success', `Driver "${name}" berhasil ditambahkan.`);
}

export async function ubahDriver(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat mengubah nama driver.');
  }
  const driver_id = String(formData.get('driver_id') || '');
  const new_name = String(formData.get('new_name') || '').trim();
  if (!driver_id || !new_name) redirectWith('error', 'Nama baru driver tidak boleh kosong.');

  const oldRes = await pool.query(`SELECT name FROM drivers WHERE id = $1`, [driver_id]);
  const oldName = oldRes.rows[0]?.name || '';

  await pool.query(`UPDATE drivers SET name = $1 WHERE id = $2`, [new_name, driver_id]);
  await writeAuditLog({
    tableName: 'drivers',
    recordId: driver_id,
    actionType: 'UPDATE',
    oldValues: { name: oldName },
    newValues: { name: new_name },
    session,
    reason: 'Edit nama driver',
  });
  redirectWith('success', `Nama driver berhasil diubah menjadi "${new_name}".`);
  }

export async function hapusDriver(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat menghapus/menonaktifkan driver.');
  }
  const driver_id = String(formData.get('driver_id') || '');
  const oldRes = await pool.query(`SELECT name FROM drivers WHERE id = $1`, [driver_id]);
  const oldName = oldRes.rows[0]?.name || '';

  await pool.query(`DELETE FROM drivers WHERE id = $1`, [driver_id]);
  await writeAuditLog({
    tableName: 'drivers',
    recordId: driver_id,
    actionType: 'VOID',
    oldValues: { name: oldName },
    newValues: null,
    session,
    reason: 'Menghapus driver yang keluar',
  });
  redirectWith('success', `Driver "${oldName}" telah dihapus dari daftar pilihan.`);
  }

  export async function editProduksiHariIni(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi login tidak valid.');
  const id = String(formData.get('id') || '').trim();
  const grossQty = Math.max(0, Math.floor(Number(formData.get('gross_qty') || 0)));
  const damagedPlasticQty = Math.max(0, Math.floor(Number(formData.get('damaged_plastic_qty') || 0)));
  const notes = String(formData.get('notes') || '').trim() || null;
  if (!id) redirectWith('error', 'ID produksi tidak ditemukan.');
  const todayWita = getTodayWita();
  try {
    const existingRes = await pool.query(
      'SELECT id, event_date::text AS event_date, size, gross_qty, damaged_product_qty, good_qty, damaged_plastic_qty, is_voided FROM productions WHERE id = $1::uuid LIMIT 1',
      [id]
    );
    const row = existingRes.rows[0];
    if (!row) throw new Error('Data produksi tidak ditemukan.');
    if (row.is_voided) throw new Error('Data produksi yang sudah dibatalkan (void) tidak dapat diedit.');
    if (session.role !== 'owner' && row.event_date !== todayWita) throw new Error('Staff hanya dapat mengedit input produksi pada tanggal hari ini.');
    const rawProdDate = String(formData.get('event_date') || '').trim();
    const fallbackProdDate = String(row.event_date || todayWita).slice(0, 10);
    const nextProdDate = /^\d{4}-\d{2}-\d{2}$/.test(rawProdDate) ? rawProdDate : fallbackProdDate;
    await pool.query(
      'UPDATE productions SET gross_qty = $1, damaged_product_qty = 0, good_qty = $2, damaged_plastic_qty = $3, notes = COALESCE($4, notes), event_date = $5::date WHERE id = $6::uuid',
      [grossQty, grossQty, damagedPlasticQty, notes, nextProdDate, id]
    );
    await writeAuditLog({
      tableName: 'productions',
      recordId: id,
      actionType: 'UPDATE',
      oldValues: {
        gross_qty: row.gross_qty,
        good_qty: row.good_qty,
        damaged_plastic_qty: row.damaged_plastic_qty,
      },
      newValues: {
        gross_qty: grossQty,
        good_qty: grossQty,
        damaged_plastic_qty: damagedPlasticQty,
        notes,
      },
      session,
      reason: 'Edit input produksi hari ini',
    });
  } catch (err) {
    const digest = typeof err === 'object' && err !== null && 'digest' in err
      ? String((err as { digest?: unknown }).digest || '')
      : '';
    if (digest.startsWith('NEXT_REDIRECT')) {
      throw err;
    }
    redirectWith('error', err instanceof Error ? err.message : 'Gagal mengedit data produksi.');
  }
  revalidatePath('/');
  redirectWith('success', 'Perubahan input produksi hari ini berhasil disimpan.');
}

export async function editDistribusiHariIni(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi login tidak valid.');
  const id = String(formData.get('id') || '').trim();
  const qty = Math.max(1, Math.floor(Number(formData.get('qty') || 0)));
  const paymentMethod = String(formData.get('payment_method') || 'cash').trim();
  const driverNameRaw = String(formData.get('driver_name') || '').trim();
  if (!id) redirectWith('error', 'ID distribusi tidak ditemukan.');
  const todayWita = getTodayWita();
  try {
    const existingRes = await pool.query(
      `SELECT
         d.id,
         d.event_date::text AS event_date,
         d.dist_type::text AS dist_type,
         d.driver_name,
         d.size::text AS size,
         d.qty,
         d.unit_price_snapshot,
         d.driver_bonus_snapshot,
         d.payment_method::text AS payment_method,
         d.is_voided,
         r.id AS receivable_id,
         r.total_billed,
         r.remaining_balance
       FROM distributions d
       LEFT JOIN receivables r ON r.distribution_id = d.id
       WHERE d.id = $1::uuid
       LIMIT 1`,
      [id]
    );
    const row = existingRes.rows[0];
    if (!row) throw new Error('Data distribusi tidak ditemukan.');
    if (row.is_voided) throw new Error('Data distribusi yang sudah dibatalkan (void) tidak dapat diedit.');
    if (session.role !== 'owner' && row.event_date !== todayWita) {
      throw new Error('Staff hanya dapat mengedit input distribusi pada tanggal hari ini.');
    }
    if (row.dist_type === 'pickup' && paymentMethod === 'receivable') {
      throw new Error('Pengambilan langsung di pabrik tidak boleh menggunakan metode piutang.');
    }
    if (row.dist_type === 'delivery' && !driverNameRaw) {
      throw new Error('Nama driver wajib dipilih untuk pengantaran.');
    }

    const totalAmount = Math.round(qty * Number(row.unit_price_snapshot || 0));
    const nextDriverName = row.dist_type === 'delivery' ? driverNameRaw : null;

    if (row.receivable_id) {
      const paidAlready = Number(row.total_billed || 0) - Number(row.remaining_balance || 0);
      if (paidAlready > 0 && (paymentMethod !== 'receivable' || totalAmount < paidAlready)) {
        throw new Error('Piutang pada transaksi ini sudah pernah dicicil/dibayar; batalkan (void) atau hubungi Owner.');
      }
    }

    const rawDistDate = String(formData.get('event_date') || '').trim();
    const fallbackDistDate = String(row.event_date || todayWita).slice(0, 10);
    const nextDistDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDistDate) ? rawDistDate : fallbackDistDate;

    await pool.query(
      `UPDATE distributions
       SET qty = $1,
           payment_method = $2::payment_method,
           driver_name = $3,
           event_date = $4::date
       WHERE id = $5::uuid`,
      [qty, paymentMethod, nextDriverName, nextDistDate, id]
    );

    if (row.receivable_id) {
      const paidAlready = Number(row.total_billed || 0) - Number(row.remaining_balance || 0);
      if (paymentMethod === 'receivable') {
        const nextRemaining = Math.max(0, totalAmount - paidAlready);
        const nextStatus = nextRemaining <= 0 ? 'paid' : paidAlready > 0 ? 'partial' : 'unpaid';
        await pool.query(
          `UPDATE receivables
           SET event_date = $1::date,
               total_billed = $2,
               remaining_balance = $3,
               status = $4::receivable_status
           WHERE id = $5::uuid`,
          [nextDistDate, totalAmount, nextRemaining, nextStatus, row.receivable_id]
        );
      } else {
        await pool.query(
          `UPDATE receivables
           SET event_date = $1::date,
               total_billed = $2,
               remaining_balance = 0,
               status = 'paid'::receivable_status
           WHERE id = $3::uuid`,
          [nextDistDate, totalAmount, row.receivable_id]
        );
      }
    }

    await writeAuditLog({
      tableName: 'distributions',
      recordId: id,
      actionType: 'UPDATE',
      oldValues: {
        event_date: row.event_date,
        qty: row.qty,
        payment_method: row.payment_method,
        driver_name: row.driver_name,
      },
      newValues: {
        event_date: nextDistDate,
        qty,
        payment_method: paymentMethod,
        driver_name: nextDriverName,
      },
      session,
      reason: 'Edit input distribusi hari ini',
    });
  } catch (err) {
    const digest = typeof err === 'object' && err !== null && 'digest' in err
      ? String((err as { digest?: unknown }).digest || '')
      : '';
    if (digest.startsWith('NEXT_REDIRECT')) {
      throw err;
    }
    redirectWith('error', err instanceof Error ? err.message : 'Gagal mengedit data distribusi.');
  }
  revalidatePath('/');
  redirectWith('success', 'Perubahan input distribusi hari ini berhasil disimpan.');
}
export async function editPembayaranPiutangHariIni(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi login tidak valid.');

  const id = String(formData.get('id') || '').trim();
  const methodRaw = String(formData.get('method') || '').trim().toLowerCase();
  const method = methodRaw === 'transfer' ? 'transfer' : methodRaw === 'cash' ? 'cash' : '';
  const notes = String(formData.get('notes') || '').trim();
  const newAmount = Math.round(Number(formData.get('amount') || 0));

  if (!id || !method || !Number.isFinite(newAmount) || newAmount <= 0) {
    redirectWith('error', 'Data pembayaran piutang, metode pembayaran, atau nominal (> 0) tidak valid.');
  }

  const todayWita = getTodayWita();
  const actorId = await resolveActorId(session.id);

  let newRemaining = 0;

  try {
    await pool.query('BEGIN');

    const payRes = await pool.query(
      `SELECT id, receivable_id, payment_date::text AS payment_date, amount, method, notes
       FROM receivable_payments
       WHERE id = $1::uuid`,
      [id]
    );
    const payRow = payRes.rows[0];
    if (!payRow) {
      throw new Error('Data pembayaran piutang tidak ditemukan.');
    }

    const [y, m, d] = todayWita.split('-').map(Number);
    const utcDate = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = utcDate.getUTCDay(); // 0 = Minggu, 1 = Senin, ...
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const mondayUtc = new Date(utcDate.getTime() - diffToMonday * 86400000);
    const weekStartWita = `${mondayUtc.getUTCFullYear()}-${String(mondayUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(mondayUtc.getUTCDate()).padStart(2, '0')}`;
    const payDateStr = String(payRow.payment_date || '').slice(0, 10);

    if (session.role !== 'owner' && (payDateStr < weekStartWita || payDateStr > todayWita)) {
      throw new Error(`Staff hanya dapat mengedit pembayaran piutang pada minggu berjalan (${weekStartWita} s.d. ${todayWita}).`);
    }

    const recRes = await pool.query(
      `SELECT id, total_billed, remaining_balance, status
       FROM receivables
       WHERE id = $1
       FOR UPDATE`,
      [payRow.receivable_id]
    );
    const recRow = recRes.rows[0];
    if (!recRow || recRow.status === 'voided') {
      throw new Error('Data piutang induk tidak ditemukan atau sudah dibatalkan (void).');
    }

    const oldAmount = Math.round(Number(payRow.amount || 0));
    const oldRemaining = Math.round(Number(recRow.remaining_balance || 0));
    const maxAllowedAmount = oldRemaining + oldAmount;

    if (newAmount > maxAllowedAmount) {
      throw new Error(
        `Nominal baru (Rp ${newAmount.toLocaleString('id-ID')}) melebihi batas maksimal sisa tagihan (Rp ${maxAllowedAmount.toLocaleString('id-ID')}).`
      );
    }

    const deltaAmount = newAmount - oldAmount;
    newRemaining = Math.max(0, oldRemaining - deltaAmount);
    const newStatus =
      newRemaining <= 0
        ? 'paid'
        : recRow.status === 'paid'
          ? 'partial'
          : String(recRow.status);

    const updatedNotes = notes || String(payRow.notes || '');

    const rawPaymentDate = String(formData.get('payment_date') || '').trim();
    const fallbackDate = String(payRow.payment_date || todayWita).slice(0, 10);
    const nextPaymentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawPaymentDate) ? rawPaymentDate : fallbackDate;
    if (session.role !== 'owner' && (nextPaymentDate < weekStartWita || nextPaymentDate > todayWita)) {
      throw new Error(`Staff hanya dapat mengoreksi tanggal pembayaran piutang pada minggu berjalan (${weekStartWita} s.d. ${todayWita}).`);
    }

    await pool.query(
      `UPDATE receivable_payments
       SET amount = $1,
           method = $2::payment_method,
           notes = $3,
           payment_date = $4::date
       WHERE id = $5::uuid`,
      [newAmount, method, updatedNotes, nextPaymentDate, id]
    );

    await pool.query(
      `UPDATE receivables
       SET remaining_balance = $1,
           status = $2
       WHERE id = $3`,
      [newRemaining, newStatus, payRow.receivable_id]
    );

    await writeAuditLog({
      tableName: 'receivable_payments',
      recordId: id,
      actionType: 'UPDATE',
      oldValues: {
        receivable_id: payRow.receivable_id,
        payment_date: payRow.payment_date,
        amount: oldAmount,
        method: payRow.method,
        notes: payRow.notes,
        remaining_balance: oldRemaining,
        status: recRow.status,
      },
      newValues: {
        receivable_id: payRow.receivable_id,
        payment_date: nextPaymentDate,
        amount: newAmount,
        method,
        notes: updatedNotes,
        remaining_balance: newRemaining,
        status: newStatus,
      },
      session,
      reason: 'Koreksi nominal dan/atau metode pembayaran piutang hari ini dengan rekonsiliasi saldo',
    });

    await pool.query('COMMIT');
    void actorId;
    revalidatePath('/');
  } catch (err: unknown) {
    try { await pool.query('ROLLBACK'); } catch {}
    const digest = typeof err === 'object' && err !== null && 'digest' in err
      ? String((err as { digest?: unknown }).digest || '')
      : '';
    if (digest.startsWith('NEXT_REDIRECT')) {
      throw err;
    }
    await pool.query('ROLLBACK').catch(() => {});
    const msg = err instanceof Error ? err.message : 'Gagal mengedit pembayaran piutang.';
    redirectWith('error', msg);
  }

  redirectWith(
    'success',
    `Pembayaran piutang diperbarui menjadi Rp ${newAmount.toLocaleString('id-ID')} (${method.toUpperCase()}). Sisa piutang kini Rp ${newRemaining.toLocaleString('id-ID')}.`
  );
}

export async function editPengeluaranHariIni(formData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi login tidak valid.');

  const id = String(formData.get('id') || '').trim();
  const category = String(formData.get('category') || '').trim();
  const description = String(formData.get('description') || '').trim();
  const amount = Math.round(Number(formData.get('amount') || 0));

  if (!id || !category || amount <= 0) {
    redirectWith('error', 'Kategori dan nominal pengeluaran (> 0) wajib diisi.');
  }

  const todayWita = getTodayWita();
  const actorId = await resolveActorId(session.id);

  let newRemaining = 0;

  try {
    await pool.query('BEGIN');

    const res = await pool.query(
      `SELECT id, expense_date, category, description, amount, is_voided
       FROM expenses
       WHERE id = $1::uuid`,
      [id]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error('Data pengeluaran tidak ditemukan.');
    }
    if (row.is_voided) {
      throw new Error('Pengeluaran yang sudah di-Void tidak dapat diedit.');
    }
    const formatWitaYmd = (val: unknown): string => {
      if (!val) return '';
      if (val instanceof Date && !Number.isNaN(val.getTime())) {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(val);
      }
      const str = String(val).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
      const parsed = Date.parse(str);
      if (!Number.isNaN(parsed)) {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Makassar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(parsed));
      }
      return str.slice(0, 10);
    };
    const existingExpDate = formatWitaYmd(row.expense_date);
    if (session.role !== 'owner' && existingExpDate && existingExpDate !== todayWita) {
      throw new Error('Staff hanya dapat mengedit pengeluaran pada tanggal hari ini.');
    }

    const rawExpDate = String(formData.get('expense_date') || '').trim();
    const nextExpDate = /^\d{4}-\d{2}-\d{2}$/.test(rawExpDate) ? rawExpDate : (existingExpDate || todayWita);
    const finalDescription = description;
    await pool.query(
      `UPDATE expenses
       SET category = $1,
           description = $2,
           amount = $3,
           expense_date = $4::date
       WHERE id = $5::uuid`,
      [category, finalDescription, amount, nextExpDate, id]
    );

    await writeAuditLog({
      tableName: 'expenses',
      recordId: id,
      actionType: 'UPDATE',
      oldValues: {
        expense_date: row.expense_date,
        category: row.category,
        description: row.description,
        amount: Number(row.amount),
      },
      newValues: {
        expense_date: nextExpDate,
        category,
        description,
        amount,
      },
      session,
      reason: 'Koreksi pengeluaran operasional hari ini',
    });

    await pool.query('COMMIT');
    void actorId;
    revalidatePath('/');
  } catch (err: unknown) {
    const digest = typeof err === 'object' && err !== null && 'digest' in err
      ? String((err as { digest?: unknown }).digest || '')
      : '';
    if (digest.startsWith('NEXT_REDIRECT')) {
      throw err;
    }
    await pool.query('ROLLBACK').catch(() => {});
    const msg = err instanceof Error ? err.message : 'Gagal mengedit pengeluaran.';
    redirectWith('error', msg);
  }

  redirectWith('success', 'Pengeluaran operasional hari ini berhasil diperbarui.');
}

export async function simpanUangStartAwalMingguan(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== 'owner') {
    redirectWith('error', 'Hanya Owner yang dapat mengatur Uang Start Awal Mingguan.');
  }

  const weekStartDate = String(formData.get('week_start_date') || getTodayWita()).trim();
  const startCashAmount = Math.max(0, Number(formData.get('start_cash_amount') || 0));
  const notes = String(formData.get('notes') || 'Uang start awal mingguan (cash)').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStartDate)) {
    redirectWith('error', 'Tanggal awal minggu tidak valid.');
  }

  const actorId = await resolveActorId(session.id);

  await pool.query(
    `INSERT INTO weekly_cash_starts (week_start_date, start_cash_amount, notes, updated_by, updated_at)
     VALUES ($1::date, $2, $3, $4::uuid, now())
     ON CONFLICT (week_start_date)
     DO UPDATE SET
       start_cash_amount = EXCLUDED.start_cash_amount,
       notes = EXCLUDED.notes,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [weekStartDate, startCashAmount, notes, actorId]
  );

  await writeAuditLog({
    tableName: 'weekly_cash_starts',
    recordId: weekStartDate,
    actionType: 'UPDATE',
    oldValues: null,
    newValues: { week_start_date: weekStartDate, start_cash_amount: startCashAmount, notes },
    session,
    reason: notes,
  });

  redirectWith('success', 'Uang start awal mingguan berhasil disimpan.');
}

export async function simpanSemuaInputHarian(bundle: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi habis. Silakan login kembali.');

  const hasSection = (prefix: string) => bundle.get(`has_${prefix}`) === '1';

  const pickFormData = (prefix: string): FormData => {
    const fd = new FormData();
    const token = `${prefix}__`;
    for (const [key, val] of bundle.entries()) {
      if (key.startsWith(token)) {
        fd.append(key.slice(token.length), val);
      }
    }
    return fd;
  };

  const isNextRedirect = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const digest = 'digest' in err ? String((err as { digest?: unknown }).digest || '') : '';
    const message = 'message' in err ? String((err as { message?: unknown }).message || '') : '';
    return digest.startsWith('NEXT_REDIRECT') || message.includes('NEXT_REDIRECT');
  };

  const runSubAction = async (label: string, fn: (fd: FormData) => Promise<void>, fd: FormData) => {
    try {
      await fn(fd);
    } catch (err) {
      if (isNextRedirect(err)) {
        return { ok: true as const, label };
      }
      return {
        ok: false as const,
        label,
        error: err instanceof Error ? err.message : 'Gagal menyimpan data.',
      };
    }
    return { ok: true as const, label };
  };

  const tasks: Array<Promise<{ ok: boolean; label: string; error?: string }>> = [];

  if (hasSection('produksi')) {
    tasks.push(runSubAction('Produksi', tambahProduksiBatch, pickFormData('produksi')));
  }
  if (hasSection('pickup')) {
    tasks.push(runSubAction('Pengambilan Langsung', tambahPengambilanLangsung, pickFormData('pickup')));
  }
  if (hasSection('delivery')) {
    tasks.push(runSubAction('Pengantaran Driver', tambahPengantaran, pickFormData('delivery')));
  }
  if (hasSection('expense')) {
    tasks.push(runSubAction('Pengeluaran', tambahPengeluaran, pickFormData('expense')));
  }

  if (tasks.length === 0) {
    redirectWith('error', 'Tidak ada input yang diisi pada form harian.');
  }

  const results: Array<{ ok: boolean; label: string; error?: string }> = [];
  for (const t of tasks) {
    results.push(await t);
  }

  const succeeded = results.filter((r) => r.ok).map((r) => r.label);
  const failed = results.filter((r) => !r.ok);

  if (failed.length === 0) {
    redirectWith('success', `Semua input berhasil disimpan (${succeeded.join(', ')}).`);
  }

  const errDetail = failed.map((f) => `${f.label}: ${f.error || 'gagal'}`).join(' | ');
  if (succeeded.length > 0) {
    redirectWith('error', `Sebagian tersimpan (${succeeded.join(', ')}). Gagal -> ${errDetail}`);
  }
  redirectWith('error', errDetail);
}


export async function simpanPengeluaranBatch(batchFormData: FormData) {
  const session = await getSession();
  if (!session) redirectWith('error', 'Sesi login tidak valid.');

  const count = Math.max(0, Math.floor(Number(batchFormData.get('batch_count') || 0)));
  if (count <= 0) {
    redirectWith('error', 'Belum ada item pengeluaran yang ditambahkan.');
  }

  const MANDATORY_DESC = new Set([
    'perawatan_kendaraan',
    'material_operasional',
    'konsumsi',
    'lainnya',
  ]);
  const defaultCategoryDesc: Record<string, string> = {
    bbm: 'BBM Operasional',
    bonus_driver: 'Bonus Driver',
    uang_makan_driver: 'Uang Makan Driver',
    bonus_pengantaran_om_agung: 'Bonus Pengantaran Om Agung',
    bonus_produksi_om_agung: 'Bonus Produksi Om Agung',
  };

  const actorId = await resolveActorId(session.id);
  const todayWita = getTodayWita();
  const insertedDescs: string[] = [];
  const errors: string[] = [];

  for (let i = 0; i < count; i++) {
    const expense_date = String(batchFormData.get(`item_${i}_expense_date`) || todayWita).trim();
    const category = String(batchFormData.get(`item_${i}_category`) || 'bbm').trim();
    const description = String(batchFormData.get(`item_${i}_description`) || '').trim();
    const amount = Math.round(Number(batchFormData.get(`item_${i}_amount`) || 0));
    const requestedSource = String(batchFormData.get(`item_${i}_source`) || 'factory_cash').trim();
    const source = session.role === 'owner' ? requestedSource : 'factory_cash';
    const receiptFile = batchFormData.get(`receipt_${i}`) as File | null;

    if (amount <= 0) {
      errors.push(`Item #${i + 1}: nominal harus > Rp 0`);
      continue;
    }
    if (MANDATORY_DESC.has(category) && !description) {
      errors.push(`Item #${i + 1}: keterangan wajib diisi untuk kategori ${category}`);
      continue;
    }

    const isReceiptMandatory = MANDATORY_RECEIPT_CATEGORIES.has(category);
    const hasFile = Boolean(receiptFile && receiptFile.size > 0);
    if (isReceiptMandatory && !hasFile) {
      errors.push(`Item #${i + 1}: wajib melampirkan foto bukti nota untuk ${category}`);
      continue;
    }

    let receiptUrl: string | null = null;
    if (hasFile && receiptFile) {
      try {
        receiptUrl = await uploadReceiptToSupabase(receiptFile, expense_date);
      } catch (err) {
        errors.push(`Item #${i + 1}: ${err instanceof Error ? err.message : 'gagal upload nota'}`);
        continue;
      }
    }

    const finalDescription = description || defaultCategoryDesc[category] || category.replace(/_/g, ' ');

    try {
      const ins = await pool.query(
        `INSERT INTO expenses (expense_date, category, description, amount, source, receipt_url, created_by)
         VALUES ($1, $2, $3, $4, $5::payment_source, $6, $7)
         RETURNING id`,
        [expense_date, category, finalDescription, amount, source, receiptUrl, actorId]
      );

      await writeAuditLog({
        tableName: 'expenses',
        recordId: ins.rows[0].id,
        actionType: 'INSERT',
        oldValues: null,
        newValues: { expense_date, category, description: finalDescription, amount, source, receipt_url: receiptUrl },
        session,
        reason: 'Pencatatan pengeluaran operasional (batch)',
      });

      insertedDescs.push(`${finalDescription} (${amount.toLocaleString('id-ID')})`);
    } catch (err) {
      errors.push(`Item #${i + 1}: ${err instanceof Error ? err.message : 'gagal simpan'}`);
    }
  }

  if (errors.length === 0) {
    redirectWith('success', `${insertedDescs.length} pengeluaran berhasil disimpan: ${insertedDescs.join(', ')}.`);
  }
  if (insertedDescs.length > 0) {
    redirectWith('error', `${insertedDescs.length} pengeluaran tersimpan, namun ada kendala: ${errors.join(' | ')}`);
  }
  redirectWith('error', errors.join(' | '));
}
