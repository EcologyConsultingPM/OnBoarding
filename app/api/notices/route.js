import { requireSession, serverError } from "../../../lib/serverAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLUMNS = "id, title, body, category, status, created_by, approved_by, approved_at, published_at, admin_note, created_at, updated_at";

function opt(v) { const t = typeof v === "string" ? v.trim() : ""; return t || null; }
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
function privateResponse(response) { response.headers.set("Cache-Control", "private, no-store"); return response; }

export async function GET(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return privateResponse(access.error);

    // This service-role client bypasses RLS; constrain staff visibility here.
    let query = access.admin.from("notices").select(COLUMNS).order("updated_at", { ascending: false });
    if (!access.isAdmin) query = query.or(`status.eq.published,created_by.eq.${access.user.id}`);
    const { data, error } = await query;
    if (error) return Response.json({ error: error.message }, { status: 400, headers: PRIVATE_HEADERS });
    const notices = data || [];

    // Attach author emails + (for admin) read-receipt counts.
    const { data: usersData } = await access.admin.auth.admin.listUsers();
    const emailById = new Map((usersData?.users || []).map((u) => [u.id, u.email]));

    let receiptCounts = new Map();
    const ownReceipts = new Set();
    const publishedIds = notices.filter((n) => n.status === "published").map((n) => n.id);
    if (publishedIds.length) {
      let receiptQuery = access.admin.from("notice_receipts").select("notice_id, staff_user_id").in("notice_id", publishedIds);
      if (!access.isAdmin) receiptQuery = receiptQuery.eq("staff_user_id", access.user.id);
      const { data: receipts, error: receiptError } = await receiptQuery;
      if (receiptError) return Response.json({ error: receiptError.message }, { status: 400, headers: PRIVATE_HEADERS });
      for (const r of receipts || []) {
        receiptCounts.set(r.notice_id, (receiptCounts.get(r.notice_id) || 0) + 1);
        if (r.staff_user_id === access.user.id) ownReceipts.add(r.notice_id);
      }
    }

    const enriched = notices.map((n) => ({
      ...n,
      admin_note: access.isAdmin || n.created_by === access.user.id ? n.admin_note : null,
      author_email: emailById.get(n.created_by) || null,
      read_count: access.isAdmin ? (receiptCounts.get(n.id) || 0) : undefined,
      has_receipt: ownReceipts.has(n.id),
    }));

    return Response.json({ notices: enriched, isAdmin: access.isAdmin, userId: access.user.id }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return privateResponse(serverError(error));
  }
}

// Create a notice. `submit: true` sends it straight for admin review.
export async function POST(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return privateResponse(access.error);
    const body = await request.json();
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (title.length < 2) return Response.json({ error: "A title is required." }, { status: 400, headers: PRIVATE_HEADERS });

    const { data, error } = await access.admin
      .from("notices")
      .insert({
        created_by: access.user.id,
        title,
        body: opt(body.body),
        category: opt(body.category),
        status: body.submit ? "submitted" : "draft",
      })
      .select(COLUMNS)
      .single();
    if (error) return Response.json({ error: error.message }, { status: 400, headers: PRIVATE_HEADERS });
    return Response.json({ notice: data }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) {
    return privateResponse(serverError(error));
  }
}
