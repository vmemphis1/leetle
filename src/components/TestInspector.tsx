import { Check, Clock, Eye, Lock, Minus, Terminal, X } from 'lucide-react';
import type { AttemptRecord, TestCase, TestRunResult } from '../types';

interface TestInspectorProps {
  tests: [TestCase, TestCase, TestCase, TestCase, TestCase];
  selectedIdx: number;
  onSelect: (index: number) => void;
  latestResults: TestRunResult[] | null;
  latestIsSampleRun: boolean;
  compileError: string | null;
  attempts: AttemptRecord[];
  status: 'playing' | 'won' | 'lost';
}

const SHORT_TAB_LABELS = ['Sample 1', 'Sample 2', 'Edge', 'Tricky', 'Stress'];

export function TestInspector({
  tests,
  selectedIdx,
  onSelect,
  latestResults,
  latestIsSampleRun,
  compileError,
  attempts,
  status,
}: TestInspectorProps) {
  const activeTest = tests[selectedIdx];
  const activeResult = latestResults?.find((r) => r.testId === activeTest.id) ?? null;

  // Fog of War reveal logic for hidden tests:
  // 0 misses while playing -> fully locked
  // 1 miss -> clue + failure category unlocked
  // 2+ misses OR passed OR game over -> full input & expected unlocked
  let missCount = 0;
  let everPassed = false;
  for (const att of attempts) {
    const r = att.results[selectedIdx];
    if (!r) continue;
    if (r.state === 'pass') everPassed = true;
    else missCount++;
  }

  const revealLevel: 'full' | 'clue' | 'locked' =
    !activeTest.hidden || status !== 'playing' || everPassed || missCount >= 2
      ? 'full'
      : missCount === 1
        ? 'clue'
        : 'locked';

  return (
    <section className="inspector" aria-label="Test case output">
      <div className="inspector__tabs" role="tablist" aria-label="Test cases">
        {tests.map((tc, idx) => {
          const res = latestResults?.find((r) => r.testId === tc.id);
          const isSelected = idx === selectedIdx;
          return (
            <button
              key={tc.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`inspector-tab ${isSelected ? 'is-selected' : ''} ${res ? `is-${res.state}` : ''}`}
              onClick={() => onSelect(idx)}
            >
              <span className="inspector-tab__badge" aria-hidden="true">
                {res?.state === 'pass' ? (
                  <Check size={12} strokeWidth={3} />
                ) : res?.state === 'close' ? (
                  <Minus size={12} strokeWidth={3} />
                ) : res?.state === 'fail' ? (
                  <X size={12} strokeWidth={3} />
                ) : tc.hidden ? (
                  <Lock size={11} />
                ) : (
                  idx + 1
                )}
              </span>
              <span>{SHORT_TAB_LABELS[idx] ?? tc.label}</span>
            </button>
          );
        })}
      </div>

      <div className="inspector__panel" role="tabpanel">
        {compileError ? (
          <div className="inspector__error" role="alert">
            <strong>Syntax / Runtime Error</strong>
            <pre>
              <code>{compileError}</code>
            </pre>
          </div>
        ) : (
          <>
            <div className="inspector__meta">
              <div className="inspector__meta-left">
                <span className="inspector__case-title">{activeTest.label}</span>
                {latestIsSampleRun && activeTest.hidden && !activeResult && (
                  <span className="pill pill--muted">Not run during Sample Test</span>
                )}
                {activeResult && (
                  <span className={`pill pill--${activeResult.state}`}>
                    {activeResult.state === 'pass'
                      ? 'Passed'
                      : activeResult.state === 'close'
                        ? 'Close!'
                        : 'Failed'}
                  </span>
                )}
                {activeResult?.reason && (
                  <span className="inspector__reason">{activeResult.reason}</span>
                )}
              </div>
              {activeResult && (
                <span className="inspector__time">
                  <Clock size={12} aria-hidden="true" />
                  {activeResult.elapsedMs < 0.1
                    ? '<0.1ms'
                    : `${activeResult.elapsedMs.toFixed(1)}ms`}
                </span>
              )}
            </div>

            {revealLevel === 'locked' && (
              <div className="inspector__locked">
                <Lock size={15} aria-hidden="true" />
                <span>
                  Hidden test case. Hit <strong>Submit Attempt</strong> to probe it — each miss
                  reveals a stronger clue.
                </span>
              </div>
            )}

            {revealLevel === 'clue' && (
              <div className="inspector__clue-box">
                <div className="inspector__clue-row">
                  <Eye size={14} aria-hidden="true" />
                  <strong>Clue Unlocked:</strong> <span>{activeTest.clue}</span>
                </div>
                {activeResult && (
                  <div className="inspector__kv">
                    <span className="inspector__k">Your Output</span>
                    <code className="inspector__v">{activeResult.actualDisplay}</code>
                  </div>
                )}
                <p className="inspector__clue-note">
                  One more miss on this test unlocks the exact input &amp; expected output.
                </p>
              </div>
            )}

            {revealLevel === 'full' && (
              <div className="inspector__grid">
                <div className="inspector__kv">
                  <span className="inspector__k">Input</span>
                  <code className="inspector__v">{activeTest.inputDisplay}</code>
                </div>
                <div className="inspector__kv">
                  <span className="inspector__k">Expected</span>
                  <code className="inspector__v inspector__v--expected">
                    {activeTest.expectedDisplay}
                  </code>
                </div>
                {activeResult && (
                  <div className="inspector__kv">
                    <span className="inspector__k">Your Output</span>
                    <code className={`inspector__v inspector__v--${activeResult.state}`}>
                      {activeResult.actualDisplay}
                    </code>
                  </div>
                )}
              </div>
            )}

            {activeResult && activeResult.logs.length > 0 && (
              <div className="inspector__logs">
                <div className="inspector__logs-title">
                  <Terminal size={12} aria-hidden="true" />
                  <span>Console Output</span>
                </div>
                <pre>
                  <code>{activeResult.logs.join('\n')}</code>
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
