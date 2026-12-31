"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  authApi,
  clearAccessToken,
  getAccessToken,
  registerAuthFailureHandler,
  type OrganizationSummary,
  type User,
} from "./api";

const ACTIVE_ORG_STORAGE_KEY = "opspilot.activeOrgId";

export interface AuthContextValue {
  user: User | null;
  organizations: OrganizationSummary[];
  activeOrg: OrganizationSummary | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  canManage: boolean;
  isOwner: boolean;
  setActiveOrgId: (orgId: string) => void;
  login: (payload: { email: string; password: string }) => Promise<void>;
  register: (payload: {
    email: string;
    password: string;
    full_name: string;
    organization_name?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  addOrganization: (org: OrganizationSummary) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function pickActiveOrgId(orgs: OrganizationSummary[], preferredId?: string | null): string | null {
  if (orgs.length === 0) return null;
  if (preferredId && orgs.some((o) => o.id === preferredId)) {
    return preferredId;
  }
  if (typeof window !== "undefined") {
    const stored = window.sessionStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
    if (stored && orgs.some((o) => o.id === stored)) {
      return stored;
    }
  }
  return orgs[0].id;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const resetSession = useCallback(() => {
    clearAccessToken();
    setUser(null);
    setOrganizations([]);
    setActiveOrgIdState(null);
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(ACTIVE_ORG_STORAGE_KEY);
    }
    queryClient.clear();
  }, [queryClient]);

  const setActiveOrgId = useCallback((orgId: string) => {
    setActiveOrgIdState(orgId);
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(ACTIVE_ORG_STORAGE_KEY, orgId);
    }
  }, []);

  const hydrateFromMe = useCallback(async () => {
    const me = await authApi.me();
    setUser(me.user);
    setOrganizations(me.organizations);
    setActiveOrgIdState((current) => pickActiveOrgId(me.organizations, current));
  }, []);

  useEffect(() => {
    registerAuthFailureHandler(resetSession);
    return () => registerAuthFailureHandler(null);
  }, [resetSession]);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      try {
        if (!getAccessToken()) {
          const token = await authApi.refresh();
          if (!token) {
            if (active) setIsLoading(false);
            return;
          }
        }
        const me = await authApi.me();
        if (!active) return;
        setUser(me.user);
        setOrganizations(me.organizations);
        setActiveOrgIdState(pickActiveOrgId(me.organizations));
      } catch {
        if (active) resetSession();
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, [resetSession]);

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      const result = await authApi.login(payload);
      setUser(result.user);
      setOrganizations(result.organizations);
      const nextOrgId = pickActiveOrgId(result.organizations);
      setActiveOrgIdState(nextOrgId);
      if (nextOrgId && typeof window !== "undefined") {
        window.sessionStorage.setItem(ACTIVE_ORG_STORAGE_KEY, nextOrgId);
      }
      queryClient.clear();
    },
    [queryClient]
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      full_name: string;
      organization_name?: string;
    }) => {
      const result = await authApi.register(payload);
      setUser(result.user);
      setOrganizations(result.organizations);
      const nextOrgId = pickActiveOrgId(result.organizations);
      setActiveOrgIdState(nextOrgId);
      if (nextOrgId && typeof window !== "undefined") {
        window.sessionStorage.setItem(ACTIVE_ORG_STORAGE_KEY, nextOrgId);
      }
      queryClient.clear();
    },
    [queryClient]
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      resetSession();
    }
  }, [resetSession]);

  const addOrganization = useCallback(
    (org: OrganizationSummary) => {
      setOrganizations((prev) => [...prev, org]);
      setActiveOrgId(org.id);
    },
    [setActiveOrgId]
  );

  const activeOrg = useMemo(
    () => organizations.find((o) => o.id === activeOrgId) ?? organizations[0] ?? null,
    [organizations, activeOrgId]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      organizations,
      activeOrg,
      isLoading,
      isAuthenticated: Boolean(user),
      canManage: activeOrg?.role === "owner" || activeOrg?.role === "admin",
      isOwner: activeOrg?.role === "owner",
      setActiveOrgId,
      login,
      register,
      logout,
      refreshSession: hydrateFromMe,
      addOrganization,
    }),
    [
      user,
      organizations,
      activeOrg,
      isLoading,
      setActiveOrgId,
      login,
      register,
      logout,
      hydrateFromMe,
      addOrganization,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
