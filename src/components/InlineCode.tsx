import { Fragment } from 'react';

/** Shows text with every part in `backticks` as code. */
export function InlineCode({ text }: { text: string }) {
  return text.split(/(`[^`]+`)/g).map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}
