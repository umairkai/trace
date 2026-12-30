import { Background, BackgroundVariant } from '@xyflow/react';

export function TraceGraphGrid({ id }: { readonly id: string }) {
  return (
    <>
      <Background id={`${id}-fine`} variant={BackgroundVariant.Lines} gap={24} size={1} color="var(--color-grid)" />
      <Background id={`${id}-major`} variant={BackgroundVariant.Lines} gap={120} size={1} color="var(--color-grid-major)" />
    </>
  );
}
