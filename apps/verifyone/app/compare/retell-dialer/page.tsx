import Link from 'next/link';
import { COMPARE } from '../../../lib/data/compare';

// Every Retell statement on this page comes from Retell's own documentation, read on the date below.
// Re-read the source and update CHECKED_ON before changing any Retell row.
const SOURCE_URL = 'https://docs.retellai.com/dialer/compliance-checks';
const CHECKED_ON = 'December 3, 2026';

export const metadata = {
  title: 'VerifyOne vs Retell Dialer compliance checks | Per-call gate vs launch-time screening',
  description:
    'Retell Dialer screens a campaign list once, at launch. VerifyOne checks every call right before it is dialed, fails closed, and keeps a tamper-evident record. A sourced comparison.',
  alternates: { canonical: 'https://app.verifyone.io/compare/retell-dialer' },
};

type Row = { topic: string; retell: string; verifyone: string };

const ROWS: Row[] = [
  {
    topic: 'When checks run',
    retell:
      'At launch (or when a campaign is scheduled), and when an Auto-enroll contact joins. Only the internal DNC list is checked again before each attempt.',
    verifyone: 'On every call, at the moment you ask whether you may dial. Nothing is reused from an earlier screen.',
  },
  {
    topic: 'Freshness of DNC, litigator, reassigned and line-type results',
    retell:
      'A snapshot from when the contact was checked. Retell says it does not refresh them, so for a scheduled campaign results "can be days or weeks old at the first call".',
    verifyone:
      'Checked per call. Your uploaded federal DNC list for an area code is refused once it is older than 31 days (DENY dnc_data_stale).',
  },
  {
    topic: 'When a check cannot decide',
    retell: 'If the screening provider cannot tell whether a number matches a check, "the number passes that check".',
    verifyone:
      'Fails closed: a missing area code, stale list, or unreachable data source returns DENY or REVIEW, never a silent ALLOW.',
  },
  {
    topic: 'Calling hours',
    retell:
      'Retell "doesn\'t enforce TCPA calling hours". It dials inside the window you set; a requested callback can go out at its time even outside the window.',
    verifyone: 'Enforced per call: federal 8 a.m.–9 p.m. and state windows by area code. An unknown time zone goes to REVIEW.',
  },
  {
    topic: 'Call frequency limits',
    retell: 'Not described on Retell\'s compliance-checks page.',
    verifyone: 'State frequency caps plus an optional cap you set. Never overridable.',
  },
  {
    topic: 'Consent',
    retell: 'Retell "doesn\'t verify that you have consent"; you tick a confirmation box before launch.',
    verifyone:
      'You declare the consent type on each call. AI voice to mobile or VoIP needs prior express written consent or the call is blocked. An optional TrustedForm certificate is checked against the source.',
  },
  {
    topic: 'Federal and state DNC',
    retell: 'Checked under your own FTC Org ID and SAN, verified by the FTC before launch.',
    verifyone:
      'Checked against the FTC files you download under your own SAN and upload to your account. An area code you have not loaded is blocked.',
  },
  {
    topic: 'Numbers outside the US',
    retell:
      'Non-US numbers, including other +1 regions such as Puerto Rico and Jamaica, skip the checks and "enroll as if they passed". Canada\'s DNCL is not checked.',
    verifyone:
      'Canada\'s DNCL is not checked either. In production, a +1 number whose DNC status cannot be checked is blocked rather than allowed.',
  },
  {
    topic: 'Campaigns created through the API',
    retell: 'Have no checks unless you set them.',
    verifyone: 'The same checks run whether you call the API, the dashboard, or a bulk upload.',
  },
  {
    topic: 'Evidence',
    retell: 'Failed contacts show one reason on the campaign\'s Contacts tab.',
    verifyone:
      'Every decision gets an evidence id in a hash-chained log, with the checks that ran and the data sources behind them.',
  },
  {
    topic: 'Where it works',
    retell: 'Inside Retell Dialer campaigns.',
    verifyone: 'A REST API you call before any dialer places a call (Vapi, Retell, Bland, n8n, Make, your own code).',
  },
  {
    topic: 'Price model',
    retell: 'Screening is billed per number checked; the dashboard shows a cost estimate. Internal DNC alone is free.',
    verifyone: 'Credits on a monthly plan: 1 credit per shield check, 5 per full-stack check.',
  },
];

const RETELL_STRENGTHS = [
  'Built into the dialer: no extra integration if you already run campaigns in Retell.',
  'Offers a litigator list check and a reassigned-number check with a consent lookback period.',
  'Opt-outs by voice or SMS STOP mark the contact do-not-call across the whole workspace.',
  'The FTC verifies your SAN inside Retell before a DNC campaign can launch.',
];

const VERIFYONE_GAPS = [
  'VerifyOne does not dial. You keep your voice platform and call VerifyOne before each dial.',
  'Litigator screening is not live yet; the gate reports it as not checked.',
  'You download your FTC DNC files under your own SAN and upload them yourself (the FTC does not allow us to share one list across customers).',
  'Canada\'s DNCL is not checked.',
];

export default function RetellDialerComparePage() {
  return (
    <div className="min-h-screen bg-ground text-ink">
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-16">
        <nav className="flex items-center gap-2 text-xs text-ink-secondary mb-6">
          <Link href="/" className="hover:text-ink transition-colors">Home</Link>
          <span>/</span>
          <span className="text-ink-secondary">Compare</span>
          <span>/</span>
          <span className="text-accent font-medium">vs Retell Dialer</span>
        </nav>

        <header className="text-center mb-10">
          <span className="inline-block rounded-full bg-accent/10 border border-accent/20 px-3.5 py-1 text-xs font-semibold text-accent uppercase tracking-wider mb-4">
            Sourced comparison
          </span>
          <h1 className="text-3xl sm:text-5xl font-extrabold text-ink font-display tracking-tight mb-4">
            VerifyOne vs Retell Dialer compliance checks
          </h1>
          <p className="text-ink-secondary text-base sm:text-lg max-w-2xl mx-auto">
            Retell screens your list once, when the campaign launches. VerifyOne checks every call right before it is
            dialed, fails closed when it cannot decide, and keeps a record you can show later.
          </p>
        </header>

        <p className="text-xs text-ink-secondary mb-4">
          Retell column summarizes{' '}
          <a href={SOURCE_URL} className="text-accent underline" rel="noopener noreferrer" target="_blank">
            Retell&apos;s Dialer compliance-checks documentation
          </a>
          , read on {CHECKED_ON}. Quoted phrases are Retell&apos;s own words. Retell may have changed since; check
          their page for the current behavior.
        </p>

        <div className="dp-card overflow-x-auto shadow-sm mb-12">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-ground-muted border-b border-rule">
                <th className="py-4 px-5 text-ink-secondary font-semibold text-xs uppercase tracking-wider w-1/5">Topic</th>
                <th className="py-4 px-5 text-ink font-semibold text-sm">Retell Dialer</th>
                <th className="py-4 px-5 text-accent font-bold text-sm">VerifyOne</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {ROWS.map((r) => (
                <tr key={r.topic} className="align-top">
                  <td className="py-4 px-5 text-ink font-medium">{r.topic}</td>
                  <td className="py-4 px-5 text-ink-secondary leading-relaxed">{r.retell}</td>
                  <td className="py-4 px-5 text-ink leading-relaxed">{r.verifyone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-12">
          <div className="dp-card p-6">
            <h2 className="font-bold text-ink text-base mb-3 font-display">Where Retell Dialer is strong</h2>
            <ul className="list-disc pl-5 space-y-2 text-sm text-ink-secondary leading-relaxed">
              {RETELL_STRENGTHS.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
          <div className="dp-card p-6">
            <h2 className="font-bold text-ink text-base mb-3 font-display">What VerifyOne does not do</h2>
            <ul className="list-disc pl-5 space-y-2 text-sm text-ink-secondary leading-relaxed">
              {VERIFYONE_GAPS.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </div>
        </div>

        <section className="rounded-panel border-2 border-accent/30 bg-accent/5 p-6 shadow-sm mb-12">
          <h2 className="font-bold text-ink text-base mb-2 font-display">Using both</h2>
          <p className="text-sm text-ink-secondary leading-relaxed mb-4">
            If you run campaigns in Retell, keep its launch screening and add VerifyOne as a per-call check: call the
            gate (or the dial proxy) right before each call and only dial on ALLOW. That covers what a launch-time
            snapshot cannot, such as a number added to a DNC list after launch, calling hours, and frequency caps.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/scan" className="text-sm px-4 py-2 rounded-lg bg-accent text-white font-semibold">
              Scan a list free
            </Link>
            <Link href="/docs" className="text-sm px-4 py-2 rounded-lg border border-rule bg-panel text-ink">
              Read the API docs
            </Link>
          </div>
        </section>

        <p className="text-xs text-ink-secondary mb-10">
          This page compares product behavior. It is not legal advice; confirm which rules apply to your calls with
          your counsel.
        </p>

        <section className="border-t border-rule pt-10">
          <h3 className="text-xs font-bold uppercase tracking-wider text-ink-secondary mb-4 font-display">
            Compare other alternatives
          </h3>
          <div className="flex flex-wrap gap-2">
            {COMPARE.map((c) => (
              <Link
                key={c.slug}
                href={`/compare/${c.slug}`}
                className="text-xs px-3.5 py-2 rounded-lg border border-rule bg-panel text-ink-secondary hover:text-ink transition-all duration-160"
              >
                vs {c.competitor}
              </Link>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
