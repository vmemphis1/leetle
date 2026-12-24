import type { Complexity, Explanation } from '../types';
import { InlineCode } from './InlineCode';

function ComplexityItem({ label, complexity }: { label: string; complexity: Complexity }) {
  return (
    <div className="complexity">
      <dt className="complexity__head">
        <span>{label}</span>
        <span className="complexity__order">{complexity.order}</span>
      </dt>
      <dd>
        <InlineCode text={complexity.reason} />
      </dd>
    </div>
  );
}

export function ExplanationPanel({ explanation }: { explanation: Explanation }) {
  return (
    <div className="explanation">
      <h2 className="explanation__approach">{explanation.approach}</h2>
      <ol className="explanation__steps">
        {explanation.steps.map((step) => (
          <li key={step}>
            <InlineCode text={step} />
          </li>
        ))}
      </ol>
      <dl className="explanation__complexity">
        <ComplexityItem label="Time complexity" complexity={explanation.time} />
        <ComplexityItem label="Space complexity" complexity={explanation.space} />
      </dl>
    </div>
  );
}
