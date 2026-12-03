"use client";

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useRef,
} from "react";
import { Link, useRouter } from "../navigation";

type Target = Omit<ComponentProps<typeof Link>, "href"> & { href: string };
type Blocker = (navigate: () => void) => void;

type NavigationGuard = {
  register: (blocker: Blocker) => () => void;
  request: (target: Target) => boolean;
};

const GuardContext = createContext<NavigationGuard | null>(null);

export function useNavigationGuard() {
  return useContext(GuardContext);
}

export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const blocker = useRef<Blocker | null>(null);
  const register = useCallback((next: Blocker) => {
    blocker.current = next;
    return () => {
      if (blocker.current === next) blocker.current = null;
    };
  }, []);
  const request = useCallback(
    (target: Target) => {
      if (!blocker.current) return false;
      blocker.current(() => {
        const options = {
          ...(target.scroll !== undefined ? { scroll: target.scroll } : {}),
          ...(target.locale !== undefined ? { locale: target.locale } : {}),
        };
        if (target.replace) {
          router.replace(target.href, options);
        } else {
          router.push(target.href, options);
        }
      });
      return true;
    },
    [router],
  );
  return (
    <GuardContext.Provider value={{ register, request }}>
      {children}
    </GuardContext.Provider>
  );
}

export function GuardedLink(props: Target) {
  const guard = useNavigationGuard();
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        if (guard?.request(props)) {
          event.preventDefault();
        } else {
          props.onNavigate?.(event);
        }
      }}
    />
  );
}
