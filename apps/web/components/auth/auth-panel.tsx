import { Link } from "@freight/ui/navigation";
import type { ReactNode, Ref } from "react";

export function AuthPanel({
  title,
  description,
  children,
  headingRef,
  compactHeading = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  compactHeading?: boolean;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="movaro-auth">
      <div className="movaro-auth-content">
        <Link href="/" className="movaro-auth-brand">
          <svg
            aria-hidden="true"
            viewBox="0 0 64 40"
            fill="none"
            className="h-9 w-14"
          >
            <path
              d="M7 32 21 9 35 32"
              stroke="#9185ff"
              strokeWidth="13"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M29 32 43 9 57 32"
              stroke="#6255ed"
              strokeWidth="13"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>MOVARO</span>
        </Link>
        <div
          className={
            compactHeading
              ? "movaro-auth-heading movaro-auth-heading-compact"
              : "movaro-auth-heading"
          }
        >
          <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {title}
          </h1>
          {description && <p>{description}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}
