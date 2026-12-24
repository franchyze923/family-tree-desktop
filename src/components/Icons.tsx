/**
 * One drawn icon set, 1.75px strokes on a 24-unit grid, so buttons look the same on
 * Windows and macOS instead of each system's emoji. Icons inherit the text color.
 */
import type { SVGProps } from "react";

type Name =
  | "people" | "tree" | "search" | "backup" | "back" | "help" | "plus" | "edit"
  | "folder" | "camera" | "close" | "person" | "photo" | "file" | "import" | "check" | "print" | "book" | "export" | "link" | "family" | "home" | "zoom-in" | "zoom-out" | "pin";

const PATHS: Record<Name, React.ReactNode> = {
  people: (
    <>
      <circle cx="9" cy="8" r="3.4" />
      <path d="M2.8 19.5c0-3.3 2.8-5.5 6.2-5.5s6.2 2.2 6.2 5.5" />
      <circle cx="17" cy="9" r="2.6" />
      <path d="M16.2 14.2c2.9.2 5 2.1 5 5.3" />
    </>
  ),
  tree: (
    <>
      <path d="M12 3.5c-2.6 0-4.6 1.9-4.8 4.3C5.3 8.3 4 9.9 4 11.8 4 14.1 5.9 16 8.2 16h7.6c2.3 0 4.2-1.9 4.2-4.2 0-1.9-1.3-3.5-3.2-4C16.6 5.4 14.6 3.5 12 3.5z" />
      <path d="M12 16v5M9.5 21h5" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5.5 5.5" />
    </>
  ),
  backup: (
    <>
      <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
      <path d="M12 4v11" />
      <path d="M8 11l4 4 4-4" />
    </>
  ),
  back: <path d="M15 5l-7 7 7 7" />,
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1.1.9-1.1 1.7" />
      <circle cx="12" cy="17" r=".6" fill="currentColor" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  edit: (
    <>
      <path d="M4 20h4l10.5-10.5a2 2 0 0 0 0-2.8l-1.2-1.2a2 2 0 0 0-2.8 0L4 16z" />
      <path d="M13 7l4 4" />
    </>
  ),
  folder: (
    <>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v1" />
      <path d="M3 7.5V18a1.5 1.5 0 0 0 1.5 1.5h13.3a1.5 1.5 0 0 0 1.4-1l2-6.5a1 1 0 0 0-1-1.3H7.2a1.5 1.5 0 0 0-1.4 1L3 18" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.3-2h5.4L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
      <circle cx="12" cy="13" r="3.3" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  person: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6" />
    </>
  ),
  photo: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M20.5 15.5l-4.8-4.8-7.2 7.3" />
    </>
  ),
  file: (
    <>
      <path d="M6 3.5h7.5L19 9v10a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1-1.5z" />
      <path d="M13.5 3.5V9H19" />
    </>
  ),
  import: (
    <>
      <path d="M12 4v11M8 11l4 4 4-4" />
      <path d="M5 19.5h14" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  book: (
    <>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v14a1.5 1.5 0 0 0-1.5-1.5H4z" />
      <path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v14a1.5 1.5 0 0 1 1.5-1.5H20z" />
    </>
  ),
  export: (
    <>
      <path d="M12 15V4M8 8l4-4 4 4" />
      <path d="M5 19.5h14" />
    </>
  ),
  "zoom-in": (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5 21 21" />
      <path d="M10.5 7.8v5.4M7.8 10.5h5.4" />
    </>
  ),
  "zoom-out": (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5 21 21" />
      <path d="M7.8 10.5h5.4" />
    </>
  ),
  home: (
    <>
      <path d="M3.5 11 12 4l8.5 7" />
      <path d="M6 9.8V20h12V9.8" />
      <path d="M10 20v-5.5h4V20" />
    </>
  ),
  family: (
    <>
      <circle cx="7.5" cy="7" r="2.6" />
      <circle cx="16.5" cy="7" r="2.6" />
      <path d="M2.5 20v-3.5a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4V20" />
      <path d="M11.5 20v-3.5a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4V20" />
      <circle cx="12" cy="13.5" r="1.9" />
      <path d="M9.6 20v-1.6a2.4 2.4 0 0 1 4.8 0V20" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21.5s-6.5-5.6-6.5-11.3a6.5 6.5 0 0 1 13 0C18.5 15.9 12 21.5 12 21.5z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
    </>
  ),
  print: (
    <>
      <path d="M7 9V4.5h10V9" />
      <rect x="4" y="9" width="16" height="7.5" rx="1.5" />
      <path d="M7 14h10v5.5H7z" />
    </>
  ),
};

export function Icon({ name, size, ...rest }: { name: Name; size?: number | string } & Omit<SVGProps<SVGSVGElement>, "name">) {
  const dim = size ?? "1.2em";
  return (
    <svg
      className="ico"
      width={dim}
      height={dim}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
