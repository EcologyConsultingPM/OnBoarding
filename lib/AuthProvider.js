"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "./supabaseClient";
import { PRIMARY_ADMIN_EMAILS } from "./portalVisibility";

const AuthContext = createContext(null);

const ALLOWED_DOMAIN = "@ecologyconsulting.au";

export function AuthProvider({ children }) {
  const requestedPortal = useSearchParams()?.get("portal");
  const lastPortalRequest = useRef(requestedPortal);
  const [session, setSession] = useState(undefined); // undefined = not checked yet, null = signed out
  const sessionUserIdRef = useRef(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);
  // Which portal the person entered through at login: "staff" | "admin".
  // Held in sessionStorage so it survives the login -> app redirect but clears
  // when the browser closes. Being an admin does NOT force the admin portal —
  // an admin can work inside the staff portal. Only a genuine admin can ever
  // hold portal === "admin" (enforced at login and re-checked in setPortal).
  // null = not chosen yet on this device; the app routes to the picker rather
  // than silently assuming staff (which was landing admins in the staff portal).
  // localStorage so an admin's choice survives a browser restart.
  const [portal, setPortalState] = useState(() => {
    if (typeof window === "undefined") return null;
    try {
      const requested = new URLSearchParams(window.location.search).get("portal");
      if (requested === "admin" || requested === "staff") return requested;
      return window.localStorage.getItem("ec_portal") || null;
    } catch { return null; }
  });

  // Next keeps this provider mounted across Link/router navigation. Apply a new
  // query before rendering children, otherwise their persistence effect could
  // replace an incoming Staff URL with the previous Admin workspace (or vice versa).
  if (lastPortalRequest.current !== requestedPortal) {
    lastPortalRequest.current = requestedPortal;
    if (requestedPortal === "admin" || requestedPortal === "staff") setPortalState(requestedPortal);
  }

  const setPortal = useCallback((next) => {
    const value = next === "admin" && !(adminChecked && session && !isAdmin) ? "admin" : "staff";
    setPortalState(value);
    try {
      if (typeof window !== "undefined") window.localStorage.setItem("ec_portal", value);
    } catch {}
  }, [adminChecked, session, isAdmin]);

  const checkAdmin = useCallback(async (currentSession) => {
    if (!currentSession) {
      setIsAdmin(false);
      setAdminChecked(true);
      return;
    }
    try {
      const { data, error } = await supabase
        .from("admin_emails")
        .select("email")
        .ilike("email", currentSession.user.email)
        .maybeSingle();
      if (error) console.error("Admin lookup failed:", error);
      const email = String(currentSession.user.email || "").trim().toLowerCase();
      const protectedPrimary = PRIMARY_ADMIN_EMAILS.includes(email);
      setIsAdmin(protectedPrimary || (!error && !!data));
    } catch (error) {
      console.error("Admin lookup threw:", error);
      setIsAdmin(false);
    } finally {
      setAdminChecked(true);
    }
  }, []);

  // Re-read the persisted portal from storage on session init/change. The login
  // page writes ec_portal synchronously before redirect; re-reading here ensures
  // the provider always reflects the latest choice even if it mounted earlier.
  const syncPortalFromStorage = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const requested = new URLSearchParams(window.location.search).get("portal");
      const stored = window.localStorage.getItem("ec_portal");
      const chosen = requested === "admin" || requested === "staff" ? requested : stored;
      if (chosen === "admin" || chosen === "staff") setPortalState(chosen);
    } catch {}
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      // Seed the ref before any auth event arrives, otherwise the first
      // TOKEN_REFRESHED looks like a new user and re-gates the tree anyway.
      sessionUserIdRef.current = data.session?.user?.id || null;
      setSession(data.session);
      syncPortalFromStorage();
      checkAdmin(data.session);
    }).catch((error) => {
      console.error("Session bootstrap failed:", error);
      setSession(null);
      setIsAdmin(false);
      setAdminChecked(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      // Auth broadcasts can arrive when this tab regains focus, when another
      // tab refreshes the session, and when Supabase replays INITIAL_SESSION.
      // If the identity is unchanged, these are credential updates rather than
      // a portal transition. Re-gating would briefly set `loading` true and
      // unmount the entire portal, losing the active domain and any nested
      // sub-domain state. Update the token in place and preserve the mounted
      // workspace for every same-user event.
      const sameUser = newSession?.user?.id && newSession.user.id === sessionUserIdRef.current;
      if (sameUser) {
        setSession(newSession);
        return;
      }
      sessionUserIdRef.current = newSession?.user?.id || null;
      setSession(newSession);
      setAdminChecked(false);
      syncPortalFromStorage();
      checkAdmin(newSession);
    });
    return () => listener.subscription.unsubscribe();
  }, [checkAdmin, syncPortalFromStorage]);

// Supabase can return a genuinely unhelpful message (e.g. literally "{}")
// when the server-side email send itself fails, such as a broken SMTP
// integration — catch that case specifically rather than showing it raw.
function readableAuthError(error, fallback) {
  const msg = (error?.message || "").trim();
  if (!msg || msg === "{}" || msg === "[object Object]") {
    return "Couldn't send the email — this usually means the SMTP provider (e.g. Resend) isn't fully set up yet. Check Supabase's Auth logs for the real reason.";
  }
  return msg || fallback;
}

const signInWithEmail = useCallback(async (email) => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed.endsWith(ALLOWED_DOMAIN)) {
      return { error: `Only ${ALLOWED_DOMAIN} email addresses can access this application.` };
    }
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: { emailRedirectTo: typeof window !== "undefined" ? window.location.origin : undefined },
      });
      if (error) {
        console.error("signInWithEmail failed:", error);
        return { error: readableAuthError(error, "Couldn't send the sign-in link. Try again in a moment.") };
      }
      return { error: null };
    } catch (err) {
      console.error("signInWithEmail threw:", err);
      return { error: "Couldn't reach the server. Check your connection and try again." };
    }
  }, []);

  // Real password sign-in: each person has their own password, checked by
  // Supabase Auth itself. No custom backend route, no shared secret — this
  // calls Supabase directly, the same way signInWithOtp does above.
  const signInWithPassword = useCallback(async (email, password) => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed.endsWith(ALLOWED_DOMAIN)) {
      return { error: `Only ${ALLOWED_DOMAIN} email addresses can access this application.` };
    }
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: trimmed, password });
      if (error) {
        console.error("signInWithPassword failed:", error);
        return { error: "Incorrect email or password." };
      }
      return { error: null, mustChangePassword: !!data?.user?.app_metadata?.must_change_password };
    } catch (err) {
      console.error("signInWithPassword threw:", err);
      return { error: "Couldn't reach the server. Check your connection and try again." };
    }
  }, []);

  // Sends Supabase's built-in password-reset email with a link back to
  // /reset-password. No custom code touches passwords here at all.
  const sendPasswordReset = useCallback(async (email) => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed.endsWith(ALLOWED_DOMAIN)) {
      return { error: `Only ${ALLOWED_DOMAIN} email addresses can access this application.` };
    }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: typeof window !== "undefined" ? `${window.location.origin}/reset-password` : undefined,
      });
      if (error) {
        console.error("sendPasswordReset failed:", error);
        return { error: readableAuthError(error, "Couldn't send the reset link. Try again in a moment.") };
      }
      return { error: null };
    } catch (err) {
      console.error("sendPasswordReset threw:", err);
      return { error: "Couldn't reach the server. Check your connection and try again." };
    }
  }, []);

  // Sets a new password for the currently-signed-in user (used for both the
  // forced first-login change and the forgot-password recovery flow).
  // Supabase saves the password and its password-specific audit event together.
  // The completion endpoint requires private server evidence from that event;
  // client assertions, JWT timestamps and user_metadata are never proof.
  // Keep completion separate so a failed flag update can be retried without
  // saving the password again or implicitly signing this person out.
  const completePasswordChange = useCallback(async () => {
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      const current = data?.session;
      if (sessionError || !current?.access_token) throw new Error("Your session could not be checked.");
      const response = await fetch("/api/clear-password-flag", {
        method: "POST",
        headers: { Authorization: `Bearer ${current.access_token}` },
      });
      const body = await response.json();
      if (!response.ok || body?.ok !== true) throw new Error("Account completion could not be confirmed.");
      const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError || !refreshed?.session || refreshed.session.user?.app_metadata?.must_change_password !== false) {
        throw new Error("Your updated account could not be confirmed.");
      }
      setSession(refreshed.session);
      return { error: null, passwordSaved: true };
    } catch {
      return { error: "Your password was saved, but account completion could not be confirmed. Retry completion without changing your password again.", passwordSaved: true };
    }
  }, []);

  const setNewPassword = useCallback(async (newPassword) => {
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) return { error: error.message, passwordSaved: false };
    } catch {
      return { error: "Could not save your password. Check your connection and try again.", passwordSaved: false };
    }
    return completePasswordChange();
  }, [completePasswordChange]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const mustChangePassword = !!session?.user?.app_metadata?.must_change_password;

  // Portal resolution (inverted so admins are never stranded in staff):
  //  - Non-admins: always "staff".
  //  - Admins: default to "admin". They only see "staff" if they DELIBERATELY
  //    switched to it (portal === "staff"). A missing/null/other value for an
  //    admin resolves to "admin". This means a stuck or unwritten stored value
  //    can no longer trap an admin in the staff portal — the previous bug.
  const portalChosen = portal === "admin" || portal === "staff";
  const effectivePortal = !isAdmin ? "staff" : (portal === "staff" ? "staff" : "admin");
  useEffect(() => {
    if (adminChecked && portal === "admin" && !isAdmin) setPortal("staff");
  }, [adminChecked, portal, isAdmin, setPortal]);

  const value = {
    session,
    user: session?.user ?? null,
    loading: session === undefined || !adminChecked,
    isAdmin,
    portal: effectivePortal,
    portalChosen,
    setPortal,
    mustChangePassword,
    signInWithEmail,
    signInWithPassword,
    sendPasswordReset,
    setNewPassword,
    completePasswordChange,
    signOut,
    ALLOWED_DOMAIN,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(allowBlankRender = false) {
  const ctx = useContext(AuthContext);
  if (!ctx && !allowBlankRender) throw new Error("useAuth must be used within AuthProvider");
  return ctx || {};
}
