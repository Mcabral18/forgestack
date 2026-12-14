import {
  RATE_LIMIT_POLICY,
  type LimitRule,
  type RateLimitPolicy,
} from '../../src/plugins/rate-limit.js';

const relax = (rules: readonly LimitRule[]): LimitRule[] =>
  rules.map((rule) => ({ ...rule, name: `relaxed-${rule.name}`, max: rule.max * 1000 }));

/**
 * The real policy with 1000× the limits and separate Redis keys, for suites that exercise auth
 * flows many times from one address. The rate-limit suite uses the real policy.
 */
export function relaxedRateLimits(): RateLimitPolicy {
  const p = RATE_LIMIT_POLICY;
  return {
    global: { ...p.global, max: p.global.max * 1000, namespace: 'rl:relaxed-global:' },
    login: relax(p.login),
    register: relax(p.register),
    resendVerification: relax(p.resendVerification),
    passwordResetRequest: relax(p.passwordResetRequest),
    passwordResetConfirm: relax(p.passwordResetConfirm),
    passwordCheck: relax(p.passwordCheck),
    userWrites: relax(p.userWrites),
  };
}
