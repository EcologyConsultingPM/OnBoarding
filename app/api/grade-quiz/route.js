import { requireSession, serverError } from "../../../lib/serverAuth";
import { requirePortalResource } from "../../../lib/portalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Resolve the stored multiple-choice questions before loading the protected key.
// No key feedback is returned until every question has a valid submitted option.
export async function POST(request) {
  try {
    const access = await requireSession(request);
    if (access.error) return access.error;
    const denied = await requirePortalResource(access, "staff.learning");
    if (denied) return denied;

    let body;
    try { body = await request.json(); }
    catch { return Response.json({ error: "Invalid request." }, { status: 400 }); }
    const quizId = typeof body?.quizId === "string" ? body.quizId.trim() : "";
    const submittedAnswers = body?.answers;
    if (!quizId || !submittedAnswers || typeof submittedAnswers !== "object" || Array.isArray(submittedAnswers)) {
      return Response.json({ error: "Choose a quiz and answer every question." }, { status: 400 });
    }

    const { data: folders, error: resourceError } = await access.admin
      .from("resource_folders")
      .select("quizzes")
      .contains("quizzes", [{ id: quizId }])
      .limit(2);
    if (resourceError) return Response.json({ error: "Could not load this quiz." }, { status: 500 });
    const matches = (folders || []).flatMap((folder) => (Array.isArray(folder.quizzes) ? folder.quizzes : []).filter((quiz) => quiz?.id === quizId));
    if (matches.length !== 1) return Response.json({ error: "This quiz is not available." }, { status: 404 });
    const quiz = matches[0];
    if (quiz.type && quiz.type !== "mc") return Response.json({ error: "Only multiple-choice quizzes can be marked here." }, { status: 400 });
    const questions = Array.isArray(quiz.questions) ? quiz.questions : [];
    const questionIds = new Set(questions.map((question) => question?.id));
    if (!questions.length || questionIds.size !== questions.length || questions.some((question) => typeof question?.id !== "string" || !question.id || !Array.isArray(question.options) || question.options.length < 2)) {
      return Response.json({ error: "This quiz needs an administrator to check its questions." }, { status: 409 });
    }
    if (Object.keys(submittedAnswers).length !== questions.length || Object.keys(submittedAnswers).some((id) => !questionIds.has(id)) || questions.some((question) => !Object.hasOwn(submittedAnswers, question.id) || !Number.isInteger(submittedAnswers[question.id]) || submittedAnswers[question.id] < 0 || submittedAnswers[question.id] >= question.options.length)) {
      return Response.json({ error: "Answer every question with a valid option before submitting this quiz." }, { status: 400 });
    }

    const { data: keyRow, error: keyError } = await access.admin
      .from("quiz_answer_keys")
      .select("answers")
      .eq("quiz_id", quizId)
      .maybeSingle();
    if (keyError) return Response.json({ error: "Could not load the marking guide." }, { status: 500 });
    const key = keyRow?.answers;
    if (!key || questions.some((question) => !Object.hasOwn(key, question.id) || !Number.isInteger(key[question.id]) || key[question.id] < 0 || key[question.id] >= question.options.length)) {
      return Response.json({ error: "This quiz needs an administrator to check its marking guide." }, { status: 409 });
    }
    const results = questions.map((question) => {
      const questionId = question.id;
      const correctIndex = key[questionId];
      const submitted = submittedAnswers[questionId];
      return { questionId, correctIndex, submitted, correct: submitted === correctIndex };
    });
    return Response.json({ score: results.filter((result) => result.correct).length, total: results.length, results });
  } catch (error) {
    return serverError(error);
  }
}
