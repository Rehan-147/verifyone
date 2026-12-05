// Per-owner FTC National Do Not Call Registry lists in Postgres.
// Each organization uploads its own area-code lists downloaded under its own
// FTC Subscription Account Number (SAN). Lists must be refreshed every 31 days.
import { prisma, dbEnabled } from './db';
import { parsePhoneToken } from './compliance-cache';
import { NPA } from './data/npa';
import { CANADA_PROVINCES } from './data/canada';

export type DncRegistry = 'ftc' | 'crtc_dncl';

/** Canadian area codes are covered by the CRTC National DNCL; all others by the US FTC registry. */
export function dncRegistryForAreaCode(areaCode: string): DncRegistry {
  const entry = NPA[areaCode];
  return entry && CANADA_PROVINCES.has(entry.state) ? 'crtc_dncl' : 'ftc';
}

export function dncUploadSource(registry: DncRegistry): string {
  return registry === 'crtc_dncl'
    ? 'Your CRTC National DNCL subscription (lnnte-dncl.gc.ca)'
    : 'Your FTC subscription (telemarketing.donotcall.gov)';
}

export const DNC_STALE_DAYS = 31;
export const DNC_WARN_DAYS = 25;
export const DNC_CHUNK_MAX = 50_000;

export class DncError extends Error {
  constructor(
    public code: string,
    public status: number,
    public detail?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export function parseAreaCode(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{3}$/.test(s)) {
    throw new DncError('invalid_area_code', 400, { message: 'area_code must be a 3-digit NANP area code.' });
  }
  return s;
}

export function parseFileDate(raw?: unknown): Date {
  if (raw === undefined || raw === null || raw === '') return new Date();
  if (typeof raw !== 'string') {
    throw new DncError('invalid_file_date', 400, { message: 'file_date must be an ISO date string.' });
  }
  const d = new Date(raw.trim());
  if (Number.isNaN(d.getTime())) {
    throw new DncError('invalid_file_date', 400, { message: 'file_date is not a valid date.' });
  }
  if (d.getTime() > Date.now() + 60_000) {
    throw new DncError('file_date_in_future', 400, { message: 'file_date cannot be in the future.' });
  }
  return d;
}

export function serializeDncList(row: {
  id: string;
  areaCode: string;
  status: string;
  fileDate: Date;
  expectedCount: number | null;
  recordCount: number;
  createdAt: Date;
  activatedAt: Date | null;
}) {
  const ageMs = Math.max(0, Date.now() - row.fileDate.getTime());
  const ageDays = Math.floor(ageMs / 86_400_000);
  const stale = ageMs > DNC_STALE_DAYS * 86_400_000;
  return {
    id: row.id,
    area_code: row.areaCode,
    registry: dncRegistryForAreaCode(row.areaCode),
    status: row.status,
    file_date: row.fileDate.toISOString(),
    expected_count: row.expectedCount,
    record_count: row.recordCount,
    age_days: ageDays,
    stale,
    created_at: row.createdAt.toISOString(),
    activated_at: row.activatedAt ? row.activatedAt.toISOString() : null,
  };
}

export async function startDncUpload(input: {
  ownerKey: string;
  areaCode: unknown;
  fileDate?: unknown;
  expectedCount?: unknown;
  createdBy?: string | null;
}) {
  if (!dbEnabled()) throw new DncError('persistence_unavailable', 503);
  const areaCode = parseAreaCode(input.areaCode);
  const fileDate = parseFileDate(input.fileDate);
  let expectedCount: number | null = null;
  if (input.expectedCount !== undefined && input.expectedCount !== null) {
    if (typeof input.expectedCount !== 'number' || !Number.isInteger(input.expectedCount) || input.expectedCount < 0) {
      throw new DncError('invalid_expected_count', 400, { message: 'expected_count must be a non-negative integer.' });
    }
    expectedCount = input.expectedCount;
  }

  const created = await prisma.dncList.create({
    data: {
      ownerKey: input.ownerKey,
      areaCode,
      status: 'loading',
      fileDate,
      expectedCount,
      recordCount: 0,
      createdBy: input.createdBy ?? null,
    },
  });
  return serializeDncList(created);
}

export async function appendDncChunk(input: {
  ownerKey: string;
  listId: string;
  numbers: unknown;
}) {
  if (!dbEnabled()) throw new DncError('persistence_unavailable', 503);
  if (!Array.isArray(input.numbers)) {
    throw new DncError('numbers_required', 400, { message: 'Send { numbers: string[] }.' });
  }
  if (input.numbers.length === 0) {
    throw new DncError('empty_chunk', 400, { message: 'numbers array cannot be empty.' });
  }
  if (input.numbers.length > DNC_CHUNK_MAX) {
    throw new DncError('chunk_too_large', 400, { max: DNC_CHUNK_MAX, received: input.numbers.length });
  }

  const list = await prisma.dncList.findFirst({
    where: { id: input.listId, ownerKey: input.ownerKey },
    select: { id: true, areaCode: true, status: true },
  });
  if (!list) throw new DncError('list_not_found', 404);
  if (list.status !== 'loading') {
    throw new DncError('list_not_loading', 409, { status: list.status });
  }

  const unique = new Set<bigint>();
  for (let i = 0; i < input.numbers.length; i += 1) {
    const raw = input.numbers[i];
    const token = typeof raw === 'string' || typeof raw === 'number' ? parsePhoneToken(String(raw)) : null;
    if (!token || token.length !== 10) {
      throw new DncError('invalid_number', 400, { index: i, message: `Invalid 10-digit NANP number at index ${i}.` });
    }
    if (token.slice(0, 3) !== list.areaCode) {
      throw new DncError('area_code_mismatch', 400, {
        index: i,
        expected_area_code: list.areaCode,
        actual_area_code: token.slice(0, 3),
        message: `Number at index ${i} belongs to area code ${token.slice(0, 3)}, expected ${list.areaCode}.`,
      });
    }
    unique.add(BigInt(token));
  }

  const data = Array.from(unique, (num) => ({ listId: list.id, number: num }));
  const inserted = await prisma.dncNumber.createMany({ data, skipDuplicates: true });
  const totalCount = await prisma.dncNumber.count({ where: { listId: list.id } });
  await prisma.dncList.update({ where: { id: list.id }, data: { recordCount: totalCount } });

  return {
    list_id: list.id,
    inserted: inserted.count,
    record_count: totalCount,
  };
}

export async function commitDncUpload(input: { ownerKey: string; listId: string }) {
  if (!dbEnabled()) throw new DncError('persistence_unavailable', 503);
  const list = await prisma.dncList.findFirst({
    where: { id: input.listId, ownerKey: input.ownerKey },
  });
  if (!list) throw new DncError('list_not_found', 404);
  if (list.status !== 'loading') {
    throw new DncError('list_not_loading', 409, { status: list.status });
  }

  const actualCount = await prisma.dncNumber.count({ where: { listId: list.id } });
  if (list.expectedCount !== null && actualCount !== list.expectedCount) {
    await prisma.dncList.update({
      where: { id: list.id },
      data: { status: 'failed', recordCount: actualCount },
    });
    throw new DncError('expected_count_mismatch', 400, {
      expected_count: list.expectedCount,
      actual_count: actualCount,
      message: `Expected ${list.expectedCount} records, found ${actualCount}.`,
    });
  }

  const { activated, replacedIds } = await prisma.$transaction(async (tx) => {
    // Serialize commits for the same owner + area code so two uploads finishing together
    // can never leave two active lists.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dnc:${input.ownerKey}:${list.areaCode}`}, 0))`;
    const fresh = await tx.dncList.findUnique({ where: { id: list.id }, select: { status: true } });
    if (fresh?.status !== 'loading') {
      throw new DncError('list_not_loading', 409, { status: fresh?.status ?? null });
    }
    const prev = await tx.dncList.findMany({
      where: {
        ownerKey: input.ownerKey,
        areaCode: list.areaCode,
        status: 'active',
        id: { not: list.id },
      },
      select: { id: true },
    });
    const prevIds = prev.map((p) => p.id);
    if (prevIds.length > 0) {
      await tx.dncList.updateMany({
        where: { id: { in: prevIds } },
        data: { status: 'replaced' },
      });
    }
    const act = await tx.dncList.update({
      where: { id: list.id },
      data: { status: 'active', activatedAt: new Date(), recordCount: actualCount },
    });
    return { activated: act, replacedIds: prevIds };
  });

  if (replacedIds.length > 0) {
    await prisma.dncNumber.deleteMany({ where: { listId: { in: replacedIds } } });
  }

  return serializeDncList(activated);
}

export async function listOwnerDncLists(ownerKey: string) {
  if (!dbEnabled()) throw new DncError('persistence_unavailable', 503);
  const rows = await prisma.dncList.findMany({
    where: { ownerKey, status: 'active' },
    orderBy: [{ areaCode: 'asc' }, { activatedAt: 'desc' }],
  });
  return rows.map(serializeDncList);
}

export async function deleteOwnerDncAreaCode(input: { ownerKey: string; areaCode: unknown }) {
  if (!dbEnabled()) throw new DncError('persistence_unavailable', 503);
  const areaCode = parseAreaCode(input.areaCode);
  const active = await prisma.dncList.findMany({
    where: { ownerKey: input.ownerKey, areaCode, status: 'active' },
    select: { id: true },
  });
  if (active.length === 0) {
    throw new DncError('area_code_not_found', 404, { area_code: areaCode });
  }
  const ids = active.map((a) => a.id);
  await prisma.dncList.updateMany({ where: { id: { in: ids } }, data: { status: 'replaced' } });
  await prisma.dncNumber.deleteMany({ where: { listId: { in: ids } } });
  return { ok: true, area_code: areaCode, removed_lists: ids.length };
}

export async function ownerHasAnyDncList(ownerKey: string): Promise<boolean> {
  if (!dbEnabled()) return false;
  const row = await prisma.dncList.findFirst({
    where: { ownerKey },
    select: { id: true },
  });
  return !!row;
}

export async function checkOwnerDnc(
  ownerKey: string,
  phone10: string,
): Promise<
  | { status: 'checked'; listed: boolean; areaCode: string }
  | { status: 'area_code_not_loaded'; areaCode: string }
  | { status: 'stale'; areaCode: string; fileDate: Date }
> {
  const areaCode = phone10.slice(0, 3);
  const list = await prisma.dncList.findFirst({
    where: { ownerKey, areaCode, status: 'active' },
    orderBy: { activatedAt: 'desc' },
    select: { id: true, fileDate: true },
  });
  if (!list) {
    return { status: 'area_code_not_loaded', areaCode };
  }
  if (Date.now() - list.fileDate.getTime() > DNC_STALE_DAYS * 86_400_000) {
    return { status: 'stale', areaCode, fileDate: list.fileDate };
  }
  const match = await prisma.dncNumber.findUnique({
    where: { listId_number: { listId: list.id, number: BigInt(phone10) } },
    select: { number: true },
  });
  return { status: 'checked', listed: !!match, areaCode };
}

export async function backdateDncListForTest(ownerKey: string, areaCodeRaw: string, days: number): Promise<number> {
  if (!dbEnabled()) return 0;
  const areaCode = parseAreaCode(areaCodeRaw);
  const newDate = new Date(Date.now() - days * 86_400_000);
  const res = await prisma.dncList.updateMany({
    where: { ownerKey, areaCode, status: 'active' },
    data: { fileDate: newDate },
  });
  return res.count;
}

// ── Storage cleanup ─────────────────────────────────────────────────────────
// Upload sessions that never commit stay 'loading' forever with their numbers, and a
// failed upload keeps its numbers. Commit deletes a replaced list's numbers right away,
// but that delete runs after the swap and can be cut off (timeout, crash) on a large
// list. None of these rows is read by the gate again, so: abandoned 'loading' lists
// (older than DNC_LOADING_ABANDON_HOURS) become 'failed', and any number rows left on
// 'failed'/'replaced' lists are deleted. The list rows themselves stay (area code,
// dates, counts) as an audit record.
export const DNC_LOADING_ABANDON_HOURS = 24;
const PURGE_BATCH = 50_000;

export async function cleanupDncStorage(opts: { budgetMs?: number } = {}) {
  if (!dbEnabled()) throw new DncError('persistence_unavailable', 503);
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 20_000;
  const cutoff = new Date(Date.now() - DNC_LOADING_ABANDON_HOURS * 3_600_000);
  // WHERE status = 'loading' is re-checked under the row lock, so a commit that wins the
  // race keeps its list active and a commit that loses gets list_not_loading (409).
  const abandoned = await prisma.dncList.updateMany({
    where: { status: 'loading', createdAt: { lt: cutoff } },
    data: { status: 'failed' },
  });

  const dead = await prisma.dncList.findMany({
    where: { status: { in: ['failed', 'replaced'] }, numbers: { some: {} } },
    select: { id: true },
    take: 500,
  });
  let numbersDeleted = 0;
  let listsPurged = 0;
  let complete = true;
  outer: for (const list of dead) {
    for (;;) {
      if (Date.now() - started > budgetMs) { complete = false; break outer; }
      const n = await prisma.$executeRaw`
        DELETE FROM "DncNumber" WHERE ctid IN (
          SELECT ctid FROM "DncNumber" WHERE "listId" = ${list.id} LIMIT ${PURGE_BATCH}
        )`;
      numbersDeleted += n;
      if (n < PURGE_BATCH) break;
    }
    listsPurged += 1;
  }
  if (dead.length === 500) complete = false;
  return {
    abandoned_marked_failed: abandoned.count,
    lists_purged: listsPurged,
    numbers_deleted: numbersDeleted,
    complete,
  };
}

/** Test hook: age this owner's 'loading' lists so the abandon cutoff applies. */
export async function ageLoadingDncListsForTest(ownerKey: string, hours: number): Promise<number> {
  if (!dbEnabled()) return 0;
  const res = await prisma.dncList.updateMany({
    where: { ownerKey, status: 'loading' },
    data: { createdAt: new Date(Date.now() - hours * 3_600_000) },
  });
  return res.count;
}

/** Test hook: how many number rows a list still holds. */
export async function countDncNumbersForTest(listId: string): Promise<number> {
  if (!dbEnabled()) return 0;
  return prisma.dncNumber.count({ where: { listId } });
}
