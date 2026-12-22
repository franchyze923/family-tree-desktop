/** The app emblem: a round-canopy tree. Used on the welcome screen, the toolbar and the app icon. */
export function TreeLogo({ size = 48, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="50" cy="91" rx="24" ry="4" fill="#c9b48a" />
      <path d="M45 58 L45 90 L55 90 L55 58 Z" fill="#7a5230" />
      <path d="M46 72 Q37 66 30 58 L34 54 Q41 62 48 67 Z" fill="#7a5230" />
      <path d="M54 72 Q63 66 70 58 L66 54 Q59 62 52 67 Z" fill="#7a5230" />
      <circle cx="50" cy="40" r="27" fill="#3f6b3a" />
      <circle cx="29" cy="49" r="17" fill="#4f8146" />
      <circle cx="71" cy="49" r="17" fill="#4f8146" />
      <circle cx="50" cy="31" r="17" fill="#6a9d58" />
      <circle cx="38" cy="36" r="9" fill="#7fb06a" />
    </svg>
  );
}
