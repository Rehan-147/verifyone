import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { authenticate, hasKeyHeader } from './auth';
import { clerkConfigured } from './clerk';
import { dbEnabled } from './db';
import { getOrCreateOrganization } from './orgs';
import { persistenceUnavailableResponse } from './persistence-response';
import { DncError } from './dnc';

export async function requireOrgApiAccount(req: NextRequest) {
  let acc;
  try {
    acc = await authenticate(req);
  } catch {
    return { error: persistenceUnavailableResponse() };
  }
  if (!acc) {
    return {
      error: NextResponse.json(
        { error: hasKeyHeader(req) ? 'invalid_api_key' : 'api_key_required' },
        { status: 401 },
      ),
    };
  }
  if (!acc.orgId || !dbEnabled()) {
    return {
      error: NextResponse.json(
        { error: 'org_account_required', message: 'Per-owner DNC lists require an organization account with Postgres enabled.' },
        { status: 400 },
      ),
    };
  }
  return { acc, orgId: acc.orgId, ownerKey: `org:${acc.orgId}` };
}

export async function requireDashboardOrg(opts?: { admin?: boolean }) {
  if (!clerkConfigured()) return { error: NextResponse.json({ error: 'auth_not_configured' }, { status: 503 }) };
  if (!dbEnabled()) return { error: NextResponse.json({ error: 'persistence_unavailable' }, { status: 503 }) };

  const { userId, orgId, orgSlug, orgRole } = auth();
  if (!userId) return { error: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) };
  if (!orgId) return { error: NextResponse.json({ error: 'organization_required' }, { status: 400 }) };
  if (opts?.admin && orgRole !== 'org:admin') {
    return { error: NextResponse.json({ error: 'admin_required' }, { status: 403 }) };
  }

  const org = await getOrCreateOrganization(orgId, orgSlug || undefined);
  if (org.disabledAt) return { error: NextResponse.json({ error: 'org_disabled' }, { status: 403 }) };
  return { userId, org, ownerKey: `org:${org.id}` };
}

export function dncErrorResponse(err: unknown) {
  if (err instanceof DncError) {
    return NextResponse.json({ error: err.code, ...(err.detail ?? {}) }, { status: err.status });
  }
  console.error('[dnc] unexpected error', err instanceof Error ? err.message : err);
  return persistenceUnavailableResponse();
}
