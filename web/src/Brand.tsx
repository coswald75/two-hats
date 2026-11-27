// Board v2 pieces shared across pages: the sidebar lockup (the way home), a parent back link for
// sub-views, and a man's avatar (a face for the demo church only, his initials everywhere else).
import "./board-v2.css";

export const MARK_SRC = "/brand/two-hats-mark-192.png";

/** The cap mark and wordmark, one link to This Week on every board route. Already there, it goes to the top. */
export function BrandLockup({ church, go }: { church: string | null; go: (path: string) => void }) {
  return (
    <a
      class="brand brand-lockup"
      href="/this-week"
      aria-label="Two Hats, go to This Week"
      onClick={(event) => {
        event.preventDefault();
        go("/this-week");
      }}
    >
      <img class="brand-mark" src={MARK_SRC} alt="" width="48" height="48" />
      <span class="brand-text">
        <span class="wordmark">Two Hats</span>
        {church && <span class="church">{church}</span>}
      </span>
    </a>
  );
}

/** "‹ Team", "‹ Bots" and the like: the local way back to a sub-view's parent. */
export function BackLink({ to, label, go }: { to: string; label: string; go: (path: string) => void }) {
  return (
    <a class="back-link" href={to} onClick={(event) => { event.preventDefault(); go(to); }}>
      <span class="back-chev" aria-hidden="true">‹</span>{label}
    </a>
  );
}

const initialsOf = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]![0] : "")).toUpperCase();
};

/** A round face when one is on file (demo church only), else a tint circle with his initials. */
export function ManAvatar({ name, photo, size }: { name: string; photo?: string | null; size: 20 | 32 | 48 }) {
  if (photo) {
    const big = photo.replace(/-96\.png$/, "-192.png");
    return <img class={`th-avatar th-avatar-${size}`} src={photo} srcset={`${photo} 96w, ${big} 192w`} sizes={`${size}px`} alt="" width={size} height={size} />;
  }
  return <span class={`th-avatar th-avatar-fallback th-avatar-${size}`} aria-hidden="true">{initialsOf(name)}</span>;
}
