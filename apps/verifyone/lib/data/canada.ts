/**
 * Canadian provinces and territories as they appear in NPA[...].state (lib/data/npa.ts).
 * Note: 'CA' there means California, not Canada.
 */
export const CANADA_PROVINCES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);

/**
 * CRTC Unsolicited Telecommunications Rules, Part III (Telemarketing Rules): telemarketing
 * calls only 9:00–21:30 on weekdays and 10:00–18:00 on Saturdays and Sundays, recipient's
 * local time. Provincial rules and holidays are not modeled; counsel should confirm.
 */
export const CANADA_CALLING_RULE = {
  weekday: { start: '09:00', end: '21:30' },
  weekend: { start: '10:00', end: '18:00' },
  citation: 'CRTC Unsolicited Telecommunications Rules, Part III (Telemarketing Rules)',
  last_reviewed: '2026-12-05',
  needs_counsel_review: true as const,
};
