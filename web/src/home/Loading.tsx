// A loading block that says what is loading (Nov 27 QA): a grey shimmer alone read as a blank page.
export function Loading({ label }: { label: string }) {
  return (
    <div class="hb-loading" role="status" aria-live="polite" aria-busy="true">
      <div class="hb-skeleton" aria-hidden="true" />
      <p class="hb-muted small">{label}</p>
    </div>
  );
}
