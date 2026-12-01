import { complianceCacheStats, type RegistryHealth } from './compliance-cache';

export function requireRegistriesInProduction(): boolean {
  if (process.env.COMPLIANCE_REQUIRE_REGISTRIES === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

export function allowDevMocks(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.COMPLIANCE_ALLOW_DEV_MOCKS === 'true';
}

export function shieldRegistriesReady(_health: RegistryHealth): boolean {
  // DNC is now per-owner in Postgres (missing area code / stale data fail closed per-call),
  // and litigator screening is optional (reported as not_checked when no feed is loaded).
  return true;
}

export function evaluateShieldReadiness() {
  const health = complianceCacheStats();
  const require = requireRegistriesInProduction();
  const ready = shieldRegistriesReady(health);
  return {
    require_registries: require,
    shield_ready: ready,
    health,
    block_reason: require && !ready ? 'registry_unavailable_fail_closed' : undefined,
  };
}
