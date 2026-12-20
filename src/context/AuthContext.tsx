"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { syncUserInDb, loginUser, signupUser, logoutUser, setSellerSessionCookie, getSessionUser } from "@/actions/auth";
import { toast } from "sonner";
import { useUser, useAuth as useClerkAuth } from "@clerk/nextjs";

export type Role = "BUYER" | "SELLER" | "ADMIN" | "WORKER";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  sellerStatus?: "PENDING" | "APPROVED" | "REJECTED";
  sellerId?: string;
  badges?: string[];
  phone?: string | null;
  mobileNumber?: string | null;
  mobileNumberCountryCode?: string | null;
  mobileNumberSubmitted?: boolean;
  buyerOnboardingCompleted?: boolean;
  buyerVerifiedAt?: Date | string | null;
  gstStatus?: string;
  gstin?: string | null;
  gstBusinessName?: string | null;
  isNewUser?: boolean;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password?: string) => Promise<boolean>;
  signup: (name: string, email: string, role: Role, password?: string, phone?: string) => Promise<boolean>;
  logout: () => void;
  switchRole: (role: Role) => void | Promise<void>;
  updateSellerStatus: (status: "PENDING" | "APPROVED" | "REJECTED", badges?: string[]) => void;
  updateUser: (data: Partial<User>) => void;
  setAuthenticatedUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Initial demo user is a Buyer
const DEMO_USERS: Record<Role, User> = {
  BUYER: {
    id: "buyer-1",
    name: "Alex conscious",
    email: "buyer@earthcentric.com",
    role: "BUYER",
  },
  SELLER: {
    id: "user_3KopVGVdy94cAVqZ4lzQjtWRCMK",
    name: "AR ECO INDIA",
    email: "ar.eco.india2026@gmail.com",
    role: "SELLER",
    sellerStatus: "APPROVED",
    sellerId: "cmvcbbtm80001txgw8dd0r3lk",
    badges: ["Verified Business", "Verified Sustainable Manufacturer", "Eco Certified"],
  },
  ADMIN: {
    id: "admin-1",
    name: "EarthCentric Admin",
    email: "admin@earthcentric.com",
    role: "ADMIN",
  },
  WORKER: {
    id: "worker-1",
    name: "Customer Feedback Executive",
    email: "bluegamer355@gmail.com",
    role: "WORKER",
  },
};

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  const { user: clerkUser, isLoaded: clerkLoaded, isSignedIn } = useUser();
  const { signOut } = useClerkAuth();

  // Immediately hydrate from any active server-side session cookie (supports manual email/password login)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (isSignedIn) return;
      try {
        const sessionRes = await getSessionUser();
        if (cancelled) return;
        if (sessionRes.success && sessionRes.user) {
          setUser(sessionRes.user);
          if (typeof window !== "undefined") {
            localStorage.setItem("earthcentric_user", JSON.stringify(sessionRes.user));
          }
          setIsLoading(false);
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  // Keep Clerk identity, the database profile, and the role session in sync.
  useEffect(() => {
    if (!clerkLoaded) return;

    let cancelled = false;

    const syncClerkSession = async () => {
      await Promise.resolve();
      if (cancelled) return;

      if (!isSignedIn || !clerkUser) {
        // Check active server-side session cookie (e.g. from manual email/password login)
        try {
          const sessionRes = await getSessionUser();
          if (cancelled) return;
          if (sessionRes.success && sessionRes.user) {
            setUser(sessionRes.user);
            if (typeof window !== "undefined") {
              localStorage.setItem("earthcentric_user", JSON.stringify(sessionRes.user));
            }
            setIsLoading(false);
            return;
          }
        } catch (err) {
          console.error("Error checking server session:", err);
        }

        // Preserve cached local session only if server check failed transiently? No — if server says no session, clear state.
        setUser(null);
        setIsLoading(false);
        if (typeof window !== "undefined") {
          localStorage.removeItem("earthcentric_user");
        }
        return;
      }

      const email =
        clerkUser.primaryEmailAddress?.emailAddress?.trim().toLowerCase() ||
        clerkUser.emailAddresses?.[0]?.emailAddress?.trim().toLowerCase();
      if (!email) {
        setUser(null);
        setIsLoading(false);
        toast.error("Your Clerk account needs a verified primary email address.");
        return;
      }

      setIsLoading(true);
      try {
        const syncResult = await syncUserInDb({
          id: clerkUser.id,
          email,
        });
        if (cancelled) return;
        if (!syncResult.success) {
          setUser(null);
          setIsLoading(false);
          localStorage.removeItem("earthcentric_user");
          toast.error(syncResult.error);
          return;
        }

        const finalUser: User = syncResult.user;

        setUser(finalUser);
        localStorage.setItem("earthcentric_user", JSON.stringify(finalUser));
        setIsLoading(false);

        const currentPath = window.location.pathname;
        const isAuthLanding =
          currentPath === "/" ||
          currentPath.startsWith("/auth/") ||
          currentPath.startsWith("/sign-in") ||
          currentPath.startsWith("/sign-up");

        if (finalUser.role === "WORKER" && isAuthLanding) {
          router.replace("/worker/dashboard");
        } else if (finalUser.role === "ADMIN" && isAuthLanding) {
          router.replace("/admin/dashboard");
        } else if (finalUser.role === "SELLER" && isAuthLanding) {
          router.replace(
            finalUser.sellerStatus === "APPROVED"
              ? "/seller/dashboard"
              : "/seller/verification"
          );
        } else if (isAuthLanding && currentPath !== "/") {
          // Only auto-redirect out of auth page if worker or buyer has completed onboarding
          if (finalUser.role === "WORKER") {
            router.replace("/worker/dashboard");
          } else if (finalUser.role === "ADMIN" || finalUser.role === "SELLER" || finalUser.buyerOnboardingCompleted) {
            const searchParams = new URLSearchParams(window.location.search);
            const redirectTarget = searchParams.get("redirect_url") || "/marketplace";
            router.replace(redirectTarget);
          }
        }
      } catch (err) {
        if (cancelled) return;
        console.error("Error syncing Clerk user:", err);
        setUser(null);
        setIsLoading(false);
        localStorage.removeItem("earthcentric_user");
        toast.error(
          err instanceof Error
            ? err.message
            : "We couldn't load your account. Please try again or contact support."
        );
      }
    };

    void syncClerkSession();

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, clerkUser, clerkLoaded, router]);

  const login = async (email: string, password?: string) => {
    setIsLoading(true);
    const res = await loginUser(email, password);
    
    if (!res.success) {
      toast.error(res.error || "Login failed");
      setIsLoading(false);
      return false;
    }

    const finalUser = res.user;
    setUser(finalUser);
    localStorage.setItem("earthcentric_user", JSON.stringify(finalUser));
    setIsLoading(false);
    
    toast.success("Successfully logged in!");

    // Redirect based on role
    if (finalUser.role === "WORKER") {
      router.push("/worker/dashboard");
    } else if (finalUser.role === "ADMIN") {
      router.push("/admin/dashboard");
    } else if (finalUser.role === "SELLER") {
      if (finalUser.sellerStatus === "APPROVED") {
        router.push("/seller/dashboard");
      } else {
        router.push("/seller/verification");
      }
    } else {
      router.push("/");
    }
    
    return true;
  };

  const signup = async (name: string, email: string, role: Role, password?: string, phone?: string) => {
    setIsLoading(true);
    const res = await signupUser(name, email, role, password, phone);

    if (!res.success) {
      toast.error(res.error || "Registration failed");
      setIsLoading(false);
      return false;
    }

    const finalUser = res.user;
    setUser(finalUser);
    localStorage.setItem("earthcentric_user", JSON.stringify(finalUser));
    setIsLoading(false);
    
    toast.success("Successfully registered!");

    if (finalUser.role === "SELLER") {
      router.push("/seller/verification");
    } else {
      router.push("/account?tab=profile&onboarding=true");
    }
    
    return true;
  };

  const logout = async () => {
    setUser(null);
    localStorage.removeItem("earthcentric_user");
    await logoutUser();
    await signOut();
    router.push("/");
  };

  const switchRole = async (role: Role) => {
    if (process.env.NODE_ENV === "production") {
      toast.error("Demo role switching is disabled in production.");
      return;
    }

    setIsLoading(true);
    const updated = { ...DEMO_USERS[role] };
    const syncResult = await syncUserInDb({
      id: updated.id,
      email: updated.email,
    });

    if (!syncResult.success) {
      setIsLoading(false);
      toast.error(syncResult.error || "Demo role switching requires a verified account.");
      return;
    }

    const finalUser = syncResult.user;
    setUser(finalUser);
    localStorage.setItem("earthcentric_user", JSON.stringify(finalUser));
    setIsLoading(false);
    
    if (role === "ADMIN") {
      router.push("/admin/dashboard");
    } else if (role === "SELLER") {
      router.push("/seller/dashboard");
    } else {
      router.push("/marketplace");
    }
  };

  const updateSellerStatus = async (status: "PENDING" | "APPROVED" | "REJECTED", badges?: string[]) => {
    if (!user) return;
    
    const updatedUser: User = {
      ...user,
      role: (status === "APPROVED" || status === "PENDING") ? ("SELLER" as Role) : user.role,
      sellerStatus: status,
      badges: status === "APPROVED" ? (badges || ["Verified Business"]) : [],
    };
    setUser(updatedUser);
    localStorage.setItem("earthcentric_user", JSON.stringify(updatedUser));
    await setSellerSessionCookie(user.id, updatedUser.role, status).catch(console.error);
  };

  const updateUser = (data: Partial<User>) => {
    setUser((prev) => {
      if (!prev) return null;
      const updated = { ...prev, ...data };
      try {
        localStorage.setItem("earthcentric_user", JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  const setAuthenticatedUser = (nextUser: User | null) => {
    setUser(nextUser);
    setIsLoading(false);
    if (typeof window !== "undefined") {
      try {
        if (nextUser) {
          localStorage.setItem("earthcentric_user", JSON.stringify(nextUser));
        } else {
          localStorage.removeItem("earthcentric_user");
        }
      } catch {}
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        signup,
        logout,
        switchRole,
        updateSellerStatus,
        updateUser,
        setAuthenticatedUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
