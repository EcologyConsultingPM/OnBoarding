import { createClient } from "@supabase/supabase-js";
import { completeVerifiedPasswordChange } from "../../../lib/server/passwordCompletion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Password updates remain with Supabase Auth, including its password policy and
// reauthentication requirements. This endpoint only completes the verified
// caller's account when private backend evidence proves that update succeeded.
// It never accepts an identity, timestamp, passwordSaved assertion or flag value
// from the client. Missing backend support fails closed; there is no unsafe
// updateUserById fallback.
export async function POST(request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceKey) {
    return Response.json({ error: "Not configured on the server." }, { status: 503 });
  }

  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return Response.json({ error: "Not authenticated." }, { status: 401 });

  try {
    const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: userData, error: userErr } = await anon.auth.getUser(token);
    const caller = userData?.user;
    if (userErr || !caller?.id) {
      return Response.json({ error: "Invalid session." }, { status: 401 });
    }

    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const result = await completeVerifiedPasswordChange(admin, caller.id);
    return Response.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false, code: "PASSWORD_COMPLETION_FAILED", error: "Could not confirm account completion. Retry completion." }, { status: 500 });
  }
}
