/** Letterforms built on a square grid so the mark stays crisp at both sizes. */
const LETTERS = [
  ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
];

const letterPaths = LETTERS.map((letter, index) => letter.map((row, y) =>
  [...row].map((pixel, x) => pixel === '1' ? `M${index * 6 + x} ${y}h1v1h-1z` : '').join(''),
).join('')).join('');

export function TraceWordmark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 29 7" fill="currentColor" className="trace-wordmark">
      <path d={letterPaths} />
    </svg>
  );
}
