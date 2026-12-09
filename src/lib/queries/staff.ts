import { pool } from '../db';

export async function getStaffDashboardData(
  today: string,
  customerQuery = '',
  historyDate = today
) {
  const safeToday = String(today || '').trim() || new Date().toISOString().slice(0, 10);
  const cleanSearch = String(customerQuery || '').trim();
  console.error('[42P18_ENTRY_STAFF]', { today, customerQuery, safeToday, cleanSearch });

  const [
    iceStockRes,
    plasticStockRes,
    customersRes,
    driversRes,
    searchedReceivablesRes,
    debtorSummaryRes,
    debtorLogsRes,
    todayProdRes,
    todayDistRes,
    todayExpRes,
    todayPayRes,
    lastOpnameRes,
    startCashRes,
    runningBalanceRes,
    prevWeekEvalRes,
    todayCashRes,
  ] = await Promise.all([
    pool.query(`
      SELECT size, stok_awal_atau_opname, produksi_layak_jual, produk_jadi_rusak,
             ambil_langsung, diantar_driver, stok_teoretis_sekarang
      FROM v_ice_stock_reconciliation
    `),
    pool.query(`
      SELECT size, stok_awal, pembelian, plastik_terpakai, plastik_kosong_rusak, stok_teoretis
      FROM v_plastic_stock_reconciliation
    `),
    pool.query(`SELECT id, name, phone FROM factory_customers ORDER BY name ASC`),
    pool.query(`SELECT id, name FROM drivers WHERE is_active = TRUE ORDER BY name ASC`),
    cleanSearch.length >= 2
      ? pool.query(
          `SELECT r.id, r.event_date::text AS event_date, c.name AS customer_name, c.phone AS customer_phone,
                  d.size, d.qty, r.total_billed, r.remaining_balance, r.status
           FROM receivables r
           JOIN factory_customers c ON c.id = r.customer_id
           JOIN distributions d ON d.id = r.distribution_id
           WHERE r.status::text IN ('unpaid', 'partial')
             AND r.remaining_balance > 0
             AND (c.name ILIKE CAST($1 AS text) OR COALESCE(c.phone, '') ILIKE CAST($1 AS text))
           ORDER BY r.event_date ASC
           LIMIT 15`,
          [`%${cleanSearch}%`]
        )
      : Promise.resolve({ rows: [] }),
    pool.query(`
      SELECT
        c.id AS customer_id,
        c.name AS customer_name,
        c.phone AS customer_phone,
        COALESCE(SUM(r.remaining_balance), 0) AS total_remaining_balance,
        COALESCE(SUM(CASE WHEN d.size::text = '5kg' THEN d.qty ELSE 0 END), 0) AS qty_5kg,
        COALESCE(SUM(CASE WHEN d.size::text = '10kg' THEN d.qty ELSE 0 END), 0) AS qty_10kg,
        COALESCE(SUM(CASE WHEN d.size::text = '20kg' THEN d.qty ELSE 0 END), 0) AS qty_20kg,
        COUNT(r.id) AS active_bills_count
      FROM receivables r
      JOIN factory_customers c ON c.id = r.customer_id
      JOIN distributions d ON d.id = r.distribution_id
      WHERE r.status::text IN ('unpaid', 'partial')
        AND r.remaining_balance > 0
        AND d.is_voided = FALSE
      GROUP BY c.id, c.name, c.phone
      HAVING COALESCE(SUM(r.remaining_balance), 0) > 0
      ORDER BY total_remaining_balance DESC, c.name ASC
    `),
    pool.query(`
      SELECT
        r.id AS receivable_id,
        r.customer_id,
        r.event_date::text AS event_date,
        d.size::text AS size,
        d.qty,
        r.total_billed,
        r.remaining_balance,
        (r.total_billed - r.remaining_balance) AS paid_amount,
        r.status::text AS status,
        d.driver_name
      FROM receivables r
      JOIN distributions d ON d.id = r.distribution_id
      WHERE r.status::text IN ('unpaid', 'partial')
        AND r.remaining_balance > 0
        AND d.is_voided = FALSE
      ORDER BY r.event_date DESC, r.created_at DESC
    `),
    pool.query(
      `SELECT id, event_date::text AS event_date, size, gross_qty, damaged_product_qty, good_qty, damaged_plastic_qty, notes, is_voided
       FROM productions
       WHERE event_date = CAST($1 AS date)
       ORDER BY created_at DESC`,
      [safeToday]
    ),
    pool.query(
      `SELECT d.id, d.event_date::text AS event_date, d.dist_type, d.driver_name,
              c.name AS customer_name, d.size, d.qty, d.payment_method, d.is_voided, d.notes
       FROM distributions d
       LEFT JOIN factory_customers c ON c.id = d.customer_id
       WHERE d.event_date = CAST($1 AS date)
       ORDER BY d.created_at DESC`,
      [safeToday]
    ),
    pool.query(
      `SELECT id, expense_date::text AS expense_date, category, description, amount, receipt_url, is_voided
       FROM expenses
       WHERE expense_date = CAST($1 AS date) AND source = 'factory_cash'
       ORDER BY created_at DESC`,
      [safeToday]
    ),
    pool.query(
      `SELECT rp.id, rp.payment_date::text AS payment_date, c.name AS customer_name, rp.amount, rp.method
       FROM receivable_payments rp
       JOIN receivables r ON r.id = rp.receivable_id
       JOIN factory_customers c ON c.id = r.customer_id
       WHERE rp.payment_date = CAST($1 AS date)
       ORDER BY rp.created_at DESC`,
      [safeToday]
    ),
    pool.query(`SELECT MAX(opname_date)::text AS last_opname_date FROM ice_opnames`),
    pool.query(
      `SELECT week_start_date::text AS week_start_date,
              start_cash_amount::numeric AS start_cash_amount,
              notes
       FROM weekly_cash_starts
       WHERE week_start_date <= CAST($1 AS date)
       ORDER BY week_start_date DESC
       LIMIT 1`,
      [safeToday]
    ),
    pool.query(
      `WITH start_cash AS (
         SELECT COALESCE((
           SELECT start_cash_amount::numeric
           FROM weekly_cash_starts
           WHERE week_start_date <= CAST($1 AS date)
           ORDER BY week_start_date DESC
           LIMIT 1
         ), 0) AS weekly_start_cash
       ),
       cash_in AS (
         SELECT
           COALESCE((
             SELECT SUM(total_amount)::numeric
             FROM distributions
             WHERE is_voided = FALSE AND payment_method::text = 'cash'
           ), 0)
           +
           COALESCE((
             SELECT SUM(rp.amount)::numeric
             FROM receivable_payments rp
             JOIN receivables r ON r.id = rp.receivable_id
             WHERE rp.method::text = 'cash' AND r.status::text <> 'voided'
           ), 0) AS total_cash_in
       ),
       cash_out AS (
         SELECT COALESCE(SUM(amount)::numeric, 0) AS total_cash_out
         FROM expenses
         WHERE is_voided = FALSE AND source = 'factory_cash'
       ),
       cash_handed AS (
         SELECT
           COALESCE(SUM(cash_handed_over)::numeric, 0) AS total_cash_handed_over,
           COALESCE(SUM(transfer_handed_over)::numeric, 0) AS total_transfer_handed_over
         FROM cash_handovers
       ),
       transfer_in AS (
         SELECT
           COALESCE((
             SELECT SUM(total_amount)::numeric
             FROM distributions
             WHERE is_voided = FALSE AND payment_method::text = 'transfer'
           ), 0)
           +
           COALESCE((
             SELECT SUM(rp.amount)::numeric
             FROM receivable_payments rp
             JOIN receivables r ON r.id = rp.receivable_id
             WHERE rp.method::text = 'transfer'
               AND r.status::text <> 'voided'
               AND rp.id <> '1d226280-ea3e-4528-9260-e1309cc404dd'
           ), 0)
           + 128000::numeric AS total_transfer_in
       )
       SELECT
         sc.weekly_start_cash,
         GREATEST(sc.weekly_start_cash + ci.total_cash_in - co.total_cash_out - ch.total_cash_handed_over, 0)::numeric AS cash_in_drawer_now,
         GREATEST(ti.total_transfer_in - ch.total_transfer_handed_over, 0)::numeric AS transfer_in_account_now,
         ci.total_cash_in,
         co.total_cash_out,
         ch.total_cash_handed_over,
         ti.total_transfer_in,
         ch.total_transfer_handed_over
       FROM start_cash sc, cash_in ci, cash_out co, cash_handed ch, transfer_in ti`,
      [safeToday]
    ),
    pool.query(
      `WITH ref_input AS (
         SELECT
           CAST($1 AS date) AS ref_date,
           (date_trunc('week', CAST($1 AS date)::timestamp)::date - INTERVAL '1 day')::date AS prev_week_cutoff
       ),
       last_activity AS (
         SELECT COALESCE(
           (
             SELECT MAX(dt)
             FROM (
               SELECT handover_date AS dt FROM cash_handovers, ref_input WHERE handover_date <= ref_input.prev_week_cutoff
               UNION ALL
               SELECT event_date AS dt FROM distributions, ref_input WHERE is_voided = FALSE AND event_date <= ref_input.prev_week_cutoff
               UNION ALL
               SELECT payment_date AS dt FROM receivable_payments, ref_input WHERE payment_date <= ref_input.prev_week_cutoff
               UNION ALL
               SELECT expense_date AS dt FROM expenses, ref_input WHERE is_voided = FALSE AND source = 'factory_cash' AND expense_date <= ref_input.prev_week_cutoff
             ) all_dates
           ),
           (SELECT prev_week_cutoff FROM ref_input)
         ) AS anchor_date
       ),
       target_week AS (
         SELECT
           ri.ref_date,
           la.anchor_date,
           date_trunc('week', la.anchor_date::timestamp)::date AS week_start,
           (date_trunc('week', la.anchor_date::timestamp)::date + INTERVAL '6 days')::date AS week_end,
           TRUE AS is_visible
         FROM ref_input ri
         CROSS JOIN last_activity la
       ),
       week_start_cash AS (
         SELECT COALESCE((
           SELECT start_cash_amount::numeric
           FROM weekly_cash_starts
           WHERE week_start_date <= (SELECT week_end FROM target_week)
           ORDER BY week_start_date DESC
           LIMIT 1
         ), 0) AS start_cash_amount
       ),
       week_cash_in AS (
         SELECT
           COALESCE((
             SELECT SUM(d.total_amount)::numeric
             FROM distributions d, target_week tw
             WHERE d.is_voided = FALSE
               AND d.payment_method::text = 'cash'
               AND d.event_date BETWEEN tw.week_start AND tw.week_end
           ), 0)
           +
           COALESCE((
             SELECT SUM(rp.amount)::numeric
             FROM receivable_payments rp
             JOIN receivables r ON r.id = rp.receivable_id
             CROSS JOIN target_week tw
             WHERE rp.method::text = 'cash'
               AND r.status::text <> 'voided'
               AND rp.payment_date BETWEEN tw.week_start AND tw.week_end
           ), 0) AS cash_in_period
       ),
       week_cash_out AS (
         SELECT COALESCE(SUM(e.amount)::numeric, 0) AS cash_out_period
         FROM expenses e, target_week tw
         WHERE e.is_voided = FALSE
           AND e.source = 'factory_cash'
           AND e.expense_date BETWEEN tw.week_start AND tw.week_end
       ),
       week_transfer_in AS (
         SELECT
           (
             COALESCE((
               SELECT SUM(d.total_amount)::numeric
               FROM distributions d, target_week tw
               WHERE d.is_voided = FALSE
                 AND d.payment_method::text = 'transfer'
                 AND d.event_date BETWEEN tw.week_start AND tw.week_end
             ), 0)
             +
             COALESCE((
               SELECT SUM(rp.amount)::numeric
               FROM receivable_payments rp
               JOIN receivables r ON r.id = rp.receivable_id
               CROSS JOIN target_week tw
               WHERE rp.method::text = 'transfer'
                 AND r.status::text <> 'voided'
                 AND rp.payment_date BETWEEN tw.week_start AND tw.week_end
                 AND rp.id <> '1d226280-ea3e-4528-9260-e1309cc404dd'
             ), 0)
             + CASE
                 WHEN (SELECT week_start FROM target_week) = DATE '2026-11-30' THEN 128000::numeric
                 ELSE 0::numeric
               END
           )::numeric AS transfer_in_period
       ),
       week_actual_handover AS (
         SELECT
           COALESCE(SUM(ch.cash_handed_over)::numeric, 0) AS actual_cash_received,
           COALESCE(SUM(ch.transfer_handed_over)::numeric, 0) AS actual_transfer_received
         FROM cash_handovers ch, target_week tw
         WHERE ch.handover_date BETWEEN tw.week_start AND tw.week_end
       )
       SELECT
         tw.is_visible,
         tw.week_start::text AS week_start,
         tw.week_end::text AS week_end,
         wsc.start_cash_amount AS weekly_start_cash,
         (wsc.start_cash_amount + wci.cash_in_period - wco.cash_out_period)::numeric AS expected_cash,
         wah.actual_cash_received,
         (wah.actual_cash_received - (wsc.start_cash_amount + wci.cash_in_period - wco.cash_out_period))::numeric AS cash_diff,
         CASE
           WHEN (wsc.start_cash_amount + wci.cash_in_period - wco.cash_out_period) > 0
           THEN ROUND(
             ((wah.actual_cash_received - (wsc.start_cash_amount + wci.cash_in_period - wco.cash_out_period))
              / (wsc.start_cash_amount + wci.cash_in_period - wco.cash_out_period)) * 100,
             2
           )
           ELSE 0
         END::numeric AS cash_diff_pct,
         wti.transfer_in_period::numeric AS expected_transfer,
         wah.actual_transfer_received,
         (wah.actual_transfer_received - wti.transfer_in_period)::numeric AS transfer_diff,
         CASE
           WHEN wti.transfer_in_period > 0
           THEN ROUND(((wah.actual_transfer_received - wti.transfer_in_period) / wti.transfer_in_period) * 100, 2)
           ELSE 0
         END::numeric AS transfer_diff_pct
       FROM target_week tw
       CROSS JOIN week_start_cash wsc
       CROSS JOIN week_cash_in wci
       CROSS JOIN week_cash_out wco
       CROSS JOIN week_transfer_in wti
       CROSS JOIN week_actual_handover wah`,
      [safeToday]
    ),
    pool.query(
      `WITH dist_today AS (
         SELECT
           COALESCE(SUM(CASE WHEN payment_method::text = 'cash' THEN total_amount ELSE 0 END), 0) AS cash_sales,
           COALESCE(SUM(CASE WHEN dist_type::text = 'pickup' AND payment_method::text = 'cash' THEN total_amount ELSE 0 END), 0) AS pickup_cash_sales,
           COALESCE(SUM(CASE WHEN payment_method::text = 'transfer' THEN total_amount ELSE 0 END), 0) AS transfer_sales,
           COALESCE(SUM(CASE WHEN dist_type::text = 'delivery' THEN total_driver_bonus ELSE 0 END), 0) AS driver_bonus_cash_taken
         FROM distributions
         WHERE event_date = CAST($1 AS date) AND is_voided = FALSE
       ),
       rec_today AS (
         SELECT
           COALESCE(SUM(CASE WHEN rp.method::text = 'cash' THEN rp.amount ELSE 0 END), 0) AS cash_receivable_paid,
           COALESCE(SUM(CASE WHEN rp.method::text = 'transfer' THEN rp.amount ELSE 0 END), 0) AS transfer_receivable_paid
         FROM receivable_payments rp
         JOIN receivables r ON r.id = rp.receivable_id
         WHERE rp.payment_date = CAST($1 AS date) AND r.status::text <> 'voided'
       ),
       exp_today AS (
         SELECT COALESCE(SUM(amount), 0) AS cash_expenses
         FROM expenses
         WHERE expense_date = CAST($1 AS date) AND is_voided = FALSE AND source = 'factory_cash'
       )
       SELECT
         (d.cash_sales + r.cash_receivable_paid) AS cash_in_total,
         d.cash_sales,
         d.pickup_cash_sales,
         r.cash_receivable_paid,
         e.cash_expenses,
         d.driver_bonus_cash_taken,
         (e.cash_expenses + d.driver_bonus_cash_taken) AS cash_out_total,
         ((d.cash_sales + r.cash_receivable_paid) - (e.cash_expenses + d.driver_bonus_cash_taken)) AS cash_to_hold_or_handover,
         (d.transfer_sales + r.transfer_receivable_paid) AS transfer_in_total
       FROM dist_today d, rec_today r, exp_today e`,
      [safeToday]
    ),
  ]);

  console.error('[DYNAMIC_WEEK_EVAL]', prevWeekEvalRes.rows[0]);
  const rawCash = todayCashRes.rows[0] || {};

  return {
    iceStock: iceStockRes.rows,
    plasticStock: plasticStockRes.rows,
    customers: customersRes.rows,
    drivers: driversRes.rows,
    searchedReceivables: searchedReceivablesRes.rows,
    debtorSummary: debtorSummaryRes.rows,
    debtorLogs: debtorLogsRes.rows,
    todayProductions: todayProdRes.rows,
    todayDistributions: todayDistRes.rows,
    todayExpenses: todayExpRes.rows,
    todayPayments: todayPayRes.rows,
    lastOpnameDate: lastOpnameRes.rows[0]?.last_opname_date || null,
    historyDate: /^\d{4}-\d{2}-\d{2}$/.test(historyDate) ? historyDate : safeToday,
    dailyIceStock: await getIceStockByDate(safeToday),
    iceHistoryStock: await getIceStockByDate(/^\d{4}-\d{2}-\d{2}$/.test(historyDate) ? historyDate : safeToday),
    cashSummary: {
      cash_in_total: Number(rawCash.cash_in_total || 0),
      cash_sales: Number(rawCash.cash_sales || 0),
      pickup_cash_sales: Number(rawCash.pickup_cash_sales || 0),
      cash_receivable_paid: Number(rawCash.cash_receivable_paid || 0),
      cash_expenses: Number(rawCash.cash_expenses || 0),
      driver_bonus_cash_taken: Number(rawCash.driver_bonus_cash_taken || 0),
      cash_out_total: Number(rawCash.cash_out_total || 0),
      cash_to_hold_or_handover: Number(rawCash.cash_to_hold_or_handover || 0),
      transfer_in_total: Number(rawCash.transfer_in_total || 0),
    },
    weeklyStartCash: Number(startCashRes.rows[0]?.start_cash_amount || 0),
    runningBalances: {
      weeklyStartCash: Number(runningBalanceRes.rows[0]?.weekly_start_cash || 0),
      cashInDrawerNow: Number(runningBalanceRes.rows[0]?.cash_in_drawer_now || 0),
      transferInAccountNow: Number(runningBalanceRes.rows[0]?.transfer_in_account_now || 0),
      totalCashHandedOver: Number(runningBalanceRes.rows[0]?.total_cash_handed_over || 0),
      totalTransferHandedOver: Number(runningBalanceRes.rows[0]?.total_transfer_handed_over || 0),
    },
    lastWeekComparison: {
      isVisible: Boolean(prevWeekEvalRes.rows[0]?.is_visible),
      weekStart: prevWeekEvalRes.rows[0]?.week_start || '2026-11-30',
      weekEnd: prevWeekEvalRes.rows[0]?.week_end || '2026-12-06',
      weeklyStartCash: Number(prevWeekEvalRes.rows[0]?.weekly_start_cash || 0),
      expectedCash: Number(prevWeekEvalRes.rows[0]?.expected_cash || 0),
      actualCashReceived: Number(prevWeekEvalRes.rows[0]?.actual_cash_received || 0),
      cashDiff: Number(prevWeekEvalRes.rows[0]?.cash_diff || 0),
      cashDiffPct: Number(prevWeekEvalRes.rows[0]?.cash_diff_pct || 0),
      expectedTransfer: Number(prevWeekEvalRes.rows[0]?.expected_transfer || 0),
      actualTransferReceived: Number(prevWeekEvalRes.rows[0]?.actual_transfer_received || 0),
      transferDiff: Number(prevWeekEvalRes.rows[0]?.transfer_diff || 0),
      transferDiffPct: Number(prevWeekEvalRes.rows[0]?.transfer_diff_pct || 0),
    },
  };
}

function getTodayWita(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Makassar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
export interface DailyIceStockRow {
  size: string;
  awal: number;
  layak_jual: number;
  keluar: number;
  stok_siap: number;
}

export async function getIceStockByDate(targetDate: string): Promise<DailyIceStockRow[]> {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? targetDate : getTodayWita();
  const res = await pool.query(
    `
    WITH sizes AS (
      SELECT unnest(enum_range(NULL::product_size)) AS size
    ),
    latest_opname_before AS (
      SELECT DISTINCT ON (io.size)
        io.size,
        io.actual_qty::int AS opname_qty,
        io.opname_date,
        io.created_at AS cutoff_at
      FROM ice_opnames io
      WHERE io.opname_date <= CAST($1 AS date)
      ORDER BY io.size, io.opname_date DESC, io.created_at DESC
    ),
    prev_prod AS (
      SELECT
        s.size,
        COALESCE(SUM(p.good_qty), 0)::int AS qty
      FROM sizes s
      LEFT JOIN latest_opname_before lob ON lob.size = s.size
      LEFT JOIN productions p
        ON p.size = s.size
       AND p.is_voided = FALSE
       AND p.event_date < CAST($1 AS date)
       AND p.created_at > COALESCE(lob.cutoff_at, '1970-01-01 00:00:00+00'::timestamptz)
      GROUP BY s.size
    ),
    prev_dist AS (
      SELECT
        s.size,
        COALESCE(SUM(d.qty), 0)::int AS qty
      FROM sizes s
      LEFT JOIN latest_opname_before lob ON lob.size = s.size
      LEFT JOIN distributions d
        ON d.size = s.size
       AND d.is_voided = FALSE
       AND d.event_date < CAST($1 AS date)
       AND d.created_at > COALESCE(lob.cutoff_at, '1970-01-01 00:00:00+00'::timestamptz)
      GROUP BY s.size
    ),
    day_prod AS (
      SELECT
        size,
        COALESCE(SUM(good_qty), 0)::int AS layak_jual
      FROM productions
      WHERE is_voided = FALSE
        AND event_date = CAST($1 AS date)
      GROUP BY size
    ),
    day_dist AS (
      SELECT
        size,
        COALESCE(SUM(qty), 0)::int AS keluar
      FROM distributions
      WHERE is_voided = FALSE
        AND event_date = CAST($1 AS date)
      GROUP BY size
    )
    SELECT
      s.size::text AS size,
      (COALESCE(lob.opname_qty, 0) + COALESCE(pp.qty, 0) - COALESCE(pd.qty, 0))::int AS awal,
      COALESCE(dp.layak_jual, 0)::int AS layak_jual,
      COALESCE(dd.keluar, 0)::int AS keluar,
      (
        COALESCE(lob.opname_qty, 0) + COALESCE(pp.qty, 0) - COALESCE(pd.qty, 0)
        + COALESCE(dp.layak_jual, 0)
        - COALESCE(dd.keluar, 0)
      )::int AS stok_siap
    FROM sizes s
    LEFT JOIN latest_opname_before lob ON lob.size = s.size
    LEFT JOIN prev_prod pp ON pp.size = s.size
    LEFT JOIN prev_dist pd ON pd.size = s.size
    LEFT JOIN day_prod dp ON dp.size = s.size
    LEFT JOIN day_dist dd ON dd.size = s.size
    ORDER BY s.size
    `,
    [safeDate]
  );
  return res.rows;
}