import { requireSession } from "../../../../../lib/serverAuth";
import { listDirectoryUsers, directoryById } from "../../../../../lib/staffDirectory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store", Vary: "Authorization" };
const PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_IN_NAME = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const json = (body, status = 200) => Response.json(body, { status, headers: HEADERS });

function safeName(person) {
  const name = String(person?.name || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  // The directory helper falls back to email. Never expose that fallback or IDs.
  return !name || name.includes("@") || UUID_IN_NAME.test(name) ? null : name.slice(0, 120);
}

export async function GET(request, { params }) {
  try {
    const access = await requireSession(request);
    if (access.error) {
      for (const [key, value] of Object.entries(HEADERS)) access.error.headers.set(key, value);
      return access.error;
    }
    // The service-role client bypasses RLS. No staff/owner exception is allowed.
    if (!access.isAdmin) return json({ error: "Only administrators can view notice readers." }, 403);
    const { noticeId } = await params;
    if (!UUID.test(noticeId || "")) return json({ error: "Published notice not found." }, 404);
    const rawOffset = new URL(request.url).searchParams.get("offset") || "0";
    if (!/^\d{1,5}$/.test(rawOffset) || Number(rawOffset) > 10000) return json({ error: "Invalid reader page." }, 400);
    const offset = Number(rawOffset);
    const { data: notice, error: noticeError } = await access.admin.from("notices")
      .select("id, status").eq("id", noticeId).eq("status", "published").limit(1).maybeSingle();
    if (noticeError) return json({ error: "Could not load this published notice. Please retry." }, 503);
    if (!notice || notice.id !== noticeId || notice.status !== "published") return json({ error: "Published notice not found." }, 404);

    const { data: receipts, error } = await access.admin.from("notice_receipts")
      .select("staff_user_id, read_at").eq("notice_id", noticeId)
      .order("read_at", { ascending: false, nullsFirst: false }).order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE);
    if (error || !Array.isArray(receipts)) return json({ error: "Could not load notice readers. Please retry." }, 503);
    const page = receipts.slice(0, PAGE_SIZE);
    let people = new Map(), namesUnavailable = false;
    if (page.length) {
      try { people = directoryById(await listDirectoryUsers(access.admin)); }
      catch { namesUnavailable = true; }
    }
    const readers = page.map((receipt) => ({
      name: safeName(people.get(receipt.staff_user_id)),
      read_at: receipt.read_at && Number.isFinite(Date.parse(receipt.read_at)) ? receipt.read_at : null,
    }));
    const hasMore = receipts.length > PAGE_SIZE;
    return json({ readers, namesUnavailable, hasMore, nextOffset: hasMore && offset + PAGE_SIZE <= 10000 ? offset + PAGE_SIZE : null });
  } catch {
    // Do not disclose provider details, raw directory values or receipt IDs.
    return json({ error: "Could not load notice readers. Please retry." }, 503);
  }
}
