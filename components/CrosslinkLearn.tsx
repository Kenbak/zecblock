import Link from 'next/link';
import { Card, CardBody } from '@/components/ui/Card';
import { CROSSLINK_LATEST_RELEASE_URL, CROSSLINK_SOURCE_URL } from '@/lib/crosslink-links';
import crosslinkNetwork from '@/lib/crosslink-network.json';

const fmt = (n: number) => n.toLocaleString('en-US');
const PERIOD = fmt(crosslinkNetwork.stakingPeriod);
const WINDOW = fmt(crosslinkNetwork.stakingWindow);
const ROSTER_LIMIT = crosslinkNetwork.activeRosterLimit;
/** From this height a bond can be withdrawn only once the block that unbonded it is final. */
const WITHDRAW_AFTER_FINALITY_HEIGHT = 213_000;

const Icons = {
  Shield: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  ),
  Layers: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
    </svg>
  ),
  Users: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  ),
  Zap: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  ),
  ExternalLink: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
    </svg>
  ),
  ChevronRight: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  ),
  Info: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  Book: ({ className = "w-4 h-4" }: { className?: string }) => (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    </svg>
  ),
};

function GlossaryItem({ term, definition }: { term: string; definition: string }) {
  return (
    <div className="py-3 border-b border-cipher-border last:border-0">
      <span className="font-mono text-sm font-semibold text-cipher-gold">{term}</span>
      <p className="text-sm text-secondary leading-relaxed mt-1">{definition}</p>
    </div>
  );
}

export function CrosslinkLearn() {
  return (
    <div className="min-h-screen">
      {/* HERO */}
      <div className="border-b border-cipher-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            <div>
              <p className="text-xs text-muted font-mono uppercase tracking-widest mb-3">
                <span className="opacity-50">{'>'}</span> LEARN_CROSSLINK
              </p>
              <h1 className="type-page text-primary mb-5">
                What is Crosslink?
              </h1>
              <p className="text-secondary leading-relaxed mb-4">
                Crosslink is an upgrade to Zcash that adds <strong className="text-primary">Proof-of-Stake finality</strong> on
                top of Proof-of-Work. Miners still produce every block; finalizers sign
                {' '}<strong className="text-primary">Trailing Finality Certificates (TFCs)</strong> that make those blocks irreversible.
              </p>
              <p className="text-secondary leading-relaxed mb-6">
                This explorer follows the Crosslink feature net, a test network whose cTAZ coins have no value.
                Staking opened at block {fmt(crosslinkNetwork.stakingActivationHeight)} and Crosslink finality
                activated at block {fmt(crosslinkNetwork.crosslinkActivationHeight)}.
              </p>

              <div className="flex flex-wrap gap-3">
                <Link
                  href="/validators"
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-brand-gold hover:bg-brand-gold/90 text-cipher-bg-dark font-medium rounded-lg transition-colors"
                >
                  <Icons.Shield className="w-3.5 h-3.5" />
                  <span>View Finalizers</span>
                </Link>
                <a
                  href={CROSSLINK_LATEST_RELEASE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm border border-cipher-border hover:border-cipher-gold text-secondary hover:text-primary rounded-lg transition-colors"
                >
                  <Icons.ExternalLink className="w-3.5 h-3.5" />
                  <span>Latest release</span>
                </a>
              </div>
            </div>

            {/* Architecture diagram */}
            <div className="rounded-xl border border-cipher-border bg-cipher-bg-dark overflow-hidden">
              <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-cipher-border-alpha/50 bg-cipher-surface/30">
                <span className="w-2.5 h-2.5 rounded-full bg-danger/60" />
                <span className="w-2.5 h-2.5 rounded-full bg-warning/60" />
                <span className="w-2.5 h-2.5 rounded-full bg-cipher-green/60" />
                <span className="text-caption font-mono text-muted ml-2">crosslink architecture</span>
              </div>
              <div className="p-5 sm:p-6 font-mono text-sm space-y-4">
                <div className="flex items-center gap-3">
                  <span className="w-3 h-3 rounded-full bg-brand-gold" />
                  <span className="text-cipher-gold">PoW Chain</span>
                  <span className="text-muted">miners produce blocks</span>
                </div>
                <div className="ml-1.5 border-l-2 border-cipher-border-alpha/30 h-4" />
                <div className="flex items-center gap-3">
                  <span className="w-3 h-3 rounded-full bg-cipher-purple" />
                  <span className="text-cipher-purple">TFC</span>
                  <span className="text-muted">finalizers sign a certificate</span>
                </div>
                <div className="ml-1.5 border-l-2 border-cipher-border-alpha/30 h-4" />
                <div className="flex items-center gap-3">
                  <span className="w-3 h-3 rounded-full bg-cipher-green" />
                  <span className="text-cipher-green">Finalized Block</span>
                  <span className="text-muted">irreversible, no reorgs</span>
                </div>
                <div className="mt-4 pt-4 border-t border-cipher-border-alpha/30 text-muted text-xs leading-relaxed">
                  Stakers delegate cTAZ to finalizers, who gain voting power.
                  Once finalizers holding 2/3+ of voting stake sign a TFC, the blocks it covers are final.
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ROLES */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <h2 className="text-xs font-mono text-muted lowercase tracking-tight mb-6">{'>'} ROLES</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card variant="glass" className="border-l-2 border-l-cipher-gold/30">
            <CardBody>
              <div className="w-10 h-10 rounded-xl bg-brand-gold/10 flex items-center justify-center mb-4">
                <Icons.Zap className="w-5 h-5 text-cipher-gold" />
              </div>
              <h3 className="font-semibold text-primary mb-2">Miner</h3>
              <p className="text-sm text-secondary leading-relaxed">
                Produce new blocks using Proof-of-Work and earn the block reward. Finality never
                replaces mining: every block is still mined.
              </p>
            </CardBody>
          </Card>

          <Card variant="glass" className="border-l-2 border-l-cipher-purple/30">
            <CardBody>
              <div className="w-10 h-10 rounded-xl bg-cipher-purple/10 flex items-center justify-center mb-4">
                <Icons.Shield className="w-5 h-5 text-cipher-purple" />
              </div>
              <h3 className="font-semibold text-primary mb-2">Finalizer</h3>
              <p className="text-sm text-secondary leading-relaxed">
                Run a node that signs TFCs. Up to {ROSTER_LIMIT} finalizers with the most delegated stake
                form the voting roster; the rest remain candidates. Your node must stay online.
              </p>
              <Link href="/validators" className="inline-flex items-center gap-1 text-sm text-cipher-purple hover:text-primary mt-3 transition-colors">
                <span>View the roster</span>
                <Icons.ChevronRight className="w-3 h-3" />
              </Link>
            </CardBody>
          </Card>

          <Card variant="glass" className="border-l-2 border-l-cipher-gold/30">
            <CardBody>
              <div className="w-10 h-10 rounded-xl bg-brand-gold/10 flex items-center justify-center mb-4">
                <Icons.Users className="w-5 h-5 text-cipher-gold" />
              </div>
              <h3 className="font-semibold text-primary mb-2">Staker</h3>
              <p className="text-sm text-secondary leading-relaxed">
                Lock cTAZ in a delegation bond to a finalizer. Your stake adds to that finalizer&apos;s
                voting power and earns a share of staking rewards.
              </p>
            </CardBody>
          </Card>
        </div>
      </div>

      {/* STAKING PERIOD */}
      <div className="border-t border-cipher-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="flex items-center gap-3 mb-2">
            <Icons.Layers className="w-5 h-5 text-cipher-gold" />
            <h2 className="text-xs font-mono text-muted lowercase tracking-tight">{'>'} STAKING_PERIOD</h2>
          </div>
          <p className="text-secondary mb-8 max-w-2xl">
            Staking actions happen in the staking window of each staking period: the first {WINDOW} blocks
            of every {PERIOD}-block period.
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card variant="compact">
              <CardBody>
                <h3 className="font-semibold text-primary mb-4">How it works</h3>
                <div className="space-y-3 text-sm">
                  <div className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-md bg-cipher-hover flex items-center justify-center flex-shrink-0 mt-0.5 font-mono text-xs text-muted font-semibold">1</span>
                    <div>
                      <div className="font-medium text-primary">Window opens</div>
                      <div className="text-xs text-secondary mt-0.5">Each staking period starts with a {WINDOW}-block staking window.</div>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-md bg-cipher-hover flex items-center justify-center flex-shrink-0 mt-0.5 font-mono text-xs text-muted font-semibold">2</span>
                    <div>
                      <div className="font-medium text-primary">Stake or unstake</div>
                      <div className="text-xs text-secondary mt-0.5">Create a delegation bond, or start unbonding one, while the window is open.</div>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-md bg-cipher-hover flex items-center justify-center flex-shrink-0 mt-0.5 font-mono text-xs text-muted font-semibold">3</span>
                    <div>
                      <div className="font-medium text-primary">Withdraw after finality</div>
                      <div className="text-xs text-secondary mt-0.5">
                        Withdraw in the window of a later staking period, once the block that unbonded the bond is final.
                      </div>
                    </div>
                  </div>
                </div>
              </CardBody>
            </Card>

            <Card variant="compact">
              <CardBody>
                <h3 className="font-semibold text-primary mb-4">Why staking windows?</h3>
                <div className="space-y-3 text-sm text-secondary leading-relaxed">
                  <p>
                    <strong className="text-primary">Privacy protection:</strong> Grouping staking actions into windows
                    makes it harder to link actions to specific users based on timing.
                  </p>
                  <p>
                    <strong className="text-primary">Security:</strong> Structured periods make the system easier to
                    monitor and defend against manipulation.
                  </p>
                  <p>
                    <strong className="text-primary">Withdrawal waits for finality:</strong> From block {fmt(WITHDRAW_AFTER_FINALITY_HEIGHT)},
                    a bond that began unbonding can be withdrawn only once the block that unbonded it is final,
                    and still only in a later staking period.
                  </p>
                </div>
              </CardBody>
            </Card>
          </div>
        </div>
      </div>

      <div className="border-t border-cipher-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <h2 className="text-xs font-mono text-muted lowercase tracking-tight mb-3">{'>'} NETWORK_PARAMETERS</h2>
          <p className="text-secondary leading-relaxed">
            Staking opened at block {fmt(crosslinkNetwork.stakingActivationHeight)}, the first roster formed at
            block {fmt(crosslinkNetwork.rosterHeight)} and Crosslink finality activated at
            block {fmt(crosslinkNetwork.crosslinkActivationHeight)}. Staking periods span {PERIOD} blocks,
            with a {WINDOW}-block staking window, and up to {ROSTER_LIMIT} finalizers vote.
          </p>
          <p className="text-secondary leading-relaxed mt-3">
            Each node release stops at an end-of-support height about two weeks after it ships.
            Keep your node on the{' '}
            <a href={CROSSLINK_LATEST_RELEASE_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4 hover:text-cipher-gold">
              latest release
            </a>.
          </p>
        </div>
      </div>

      {/* GLOSSARY */}
      <div className="border-t border-cipher-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="flex items-center gap-3 mb-2">
            <Icons.Book className="w-5 h-5 text-cipher-gold" />
            <h2 className="text-xs font-mono text-muted lowercase tracking-tight">{'>'} GLOSSARY</h2>
          </div>
          <p className="text-secondary mb-8 max-w-2xl">
            Key terms you&apos;ll see on the Crosslink explorer.
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card variant="compact">
              <CardBody>
                <GlossaryItem term="PoW Tip" definition="The latest block mined by Proof-of-Work miners, before finality." />
                <GlossaryItem term="TFC (Trailing Finality Certificate)" definition="A certificate signed by finalizers holding 2/3+ of voting stake. It makes the PoW blocks it covers final. Earlier releases called these BFT blocks." />
                <GlossaryItem term="Finalized" definition="A block covered by a TFC. It can never be reversed or reorganized." />
                <GlossaryItem term="Finality Gap" definition="The number of blocks between the PoW tip and the last finalized block. A small gap means fast finalization." />
                <GlossaryItem term="Finalizer" definition={`A node that signs TFCs. Up to ${ROSTER_LIMIT} finalizers, chosen by delegated stake, vote at a time.`} />
              </CardBody>
            </Card>

            <Card variant="compact">
              <CardBody>
                <GlossaryItem term="Delegation Bond" definition="cTAZ locked and delegated to a specific finalizer, adding to its voting power." />
                <GlossaryItem term="Staking Period" definition={`A recurring ${PERIOD}-block cycle. Its first ${WINDOW} blocks are the staking window, when stake, unstake and withdraw actions are accepted.`} />
                <GlossaryItem term="cTAZ" definition="Crosslink TAZ: the test currency of the Crosslink feature net, used for mining and staking. It is not mainnet ZEC and has no value." />
                <GlossaryItem term="Retarget" definition="Moving an existing delegation bond to a different finalizer." />
                <GlossaryItem term="Voting Power" definition="A finalizer's weight when signing TFCs, proportional to the cTAZ delegated to it." />
              </CardBody>
            </Card>
          </div>
        </div>
      </div>

      {/* GET STARTED */}
      <div className="border-t border-cipher-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="flex items-center gap-3 mb-2">
            <Icons.Zap className="w-5 h-5 text-cipher-gold" />
            <h2 className="text-xs font-mono text-muted lowercase tracking-tight">{'>'} GET_STARTED</h2>
          </div>
          <p className="text-secondary mb-8 max-w-2xl">
            Join the Crosslink feature net with the latest node release.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <a
              href={CROSSLINK_LATEST_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="card card-compact card-interactive flex items-center gap-3 !p-4"
            >
              <span className="w-10 h-10 rounded-xl bg-brand-gold/10 flex items-center justify-center flex-shrink-0 text-cipher-gold">
                <Icons.ExternalLink className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-medium text-primary">Latest Release</div>
                <div className="text-xs text-muted mt-0.5">Node and desktop app</div>
              </div>
            </a>

            <Link
              href="/validators"
              className="card card-compact card-interactive flex items-center gap-3 !p-4"
            >
              <span className="w-10 h-10 rounded-xl bg-brand-gold/10 flex items-center justify-center flex-shrink-0 text-cipher-gold">
                <Icons.Shield className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-medium text-primary">View Finalizers</div>
                <div className="text-xs text-muted mt-0.5">Roster & voting power</div>
              </div>
            </Link>

            <Link
              href="/chain"
              className="card card-compact card-interactive flex items-center gap-3 !p-4"
            >
              <span className="w-10 h-10 rounded-xl bg-brand-gold/10 flex items-center justify-center flex-shrink-0 text-cipher-gold">
                <Icons.Layers className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-medium text-primary">Chain & TFCs</div>
                <div className="text-xs text-muted mt-0.5">Blocks and their finality</div>
              </div>
            </Link>

            <a
              href={CROSSLINK_SOURCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="card card-compact card-interactive flex items-center gap-3 !p-4"
            >
              <span className="w-10 h-10 rounded-xl bg-cipher-hover flex items-center justify-center flex-shrink-0 text-muted">
                <Icons.ExternalLink className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-medium text-primary">Source Code</div>
                <div className="text-xs text-muted mt-0.5">GitHub repository</div>
              </div>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
