"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FolderOpen,
  GraduationCap,
  Loader2,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import { useAuth } from "../lib/AuthProvider";
import { coreTrainingDraftKey, readCoreTrainingDraft, resumeCoreTrainingAttempt } from "../lib/coreTrainingDraft.mjs";

const LEVEL_ORDER = ["Basics", "Early Career", "Mid Level", "Senior Level", "Additional NSW Reporting & Biodiversity Pathways", "Business Operations"];
const displayTime = (value) => value ? new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) : "Not yet saved";

function ScoreSummary({ result }) {
  if (!result || typeof result.score !== "number") return null;
  return (
    <div className={`ctq-result ${result.passed ? "passed" : "review"}`} role="status" aria-live="polite">
      {result.passed ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
      <div><strong>{result.passed ? "Knowledge threshold met" : "Further learning required"}</strong><span>{result.score}/{result.total} correct · threshold {result.passMark}/{result.total}</span></div>
    </div>
  );
}

export default function CoreTrainingQuizzes({ onBack }) {
  const { session } = useAuth();
  const ownerId = session?.user?.id || "";
  const [catalogue, setCatalogue] = useState([]);
  const [submissions, setSubmissions] = useState({});
  const [level, setLevel] = useState("");
  const [quiz, setQuiz] = useState(null);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [previousResult, setPreviousResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [autosave, setAutosave] = useState("Answers autosave as you work");
  const [error, setError] = useState("");
  const timer = useRef(null);
  const saves = useRef(Promise.resolve());
  const attempt = useRef(0);
  const currentOwner = useRef(ownerId);
  currentOwner.current = ownerId;

  const headers = useCallback(() => ({ "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` }), [session?.access_token]);
  const draftKey = coreTrainingDraftKey(ownerId, quiz?.quizId);

  useEffect(() => {
    window.clearTimeout(timer.current);
    attempt.current += 1;
    setQuiz(null); setAnswers({}); setResult(null); setPreviousResult(null);
    setCatalogue([]); setSubmissions({}); setLevel(""); setError(""); setBusy(false);
    setAutosave("Answers autosave as you work");
    return () => { window.clearTimeout(timer.current); attempt.current += 1; };
  }, [ownerId]);

  const loadCatalogue = useCallback(async () => {
    if (!session?.access_token || !ownerId) return;
    setLoading(true);
    try {
      const response = await fetch("/api/core-training-quizzes", { headers: headers(), cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (currentOwner.current !== ownerId) return;
      if (!response.ok) throw new Error(body.error || "Could not load Core Training modules.");
      setCatalogue(body.careerLevels || []);
      setSubmissions(body.latestSubmissions || {});
    } catch (caught) {
      if (currentOwner.current === ownerId) setError(caught.message || "Could not load Core Training modules.");
    } finally { if (currentOwner.current === ownerId) setLoading(false); }
  }, [headers, ownerId, session?.access_token]);

  useEffect(() => { loadCatalogue(); }, [loadCatalogue]);

  const openQuiz = async (quizId) => {
    if (!ownerId || busy) return;
    window.clearTimeout(timer.current);
    const context = ++attempt.current;
    setBusy(true); setError(""); setResult(null); setPreviousResult(null); setAnswers({});
    try {
      const response = await fetch(`/api/core-training-quizzes?quizId=${encodeURIComponent(quizId)}`, { headers: headers(), cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (context !== attempt.current || currentOwner.current !== ownerId) return;
      if (!response.ok) throw new Error(body.error || "Could not open this quiz.");
      // Ownerless legacy keys are deliberately never read or imported.
      const savedLocally = readCoreTrainingDraft(window.localStorage, ownerId, quizId);
      const resumed = resumeCoreTrainingAttempt(savedLocally, body.draft, body.submission);
      setQuiz(body.quiz);
      setResult(resumed.result);
      setPreviousResult(resumed.previousResult);
      setAnswers(resumed.answers);
      setAutosave(resumed.updatedAt ? `Saved ${displayTime(resumed.updatedAt)}` : resumed.result ? "Submitted and marked" : "Answers autosave as you work");
    } catch (caught) { if (context === attempt.current && currentOwner.current === ownerId) setError(caught.message || "Could not open this quiz."); }
    finally { if (context === attempt.current && currentOwner.current === ownerId) setBusy(false); }
  };

  const persist = useCallback((snapshot, activeQuiz, context) => {
    if (!activeQuiz || !ownerId) return Promise.resolve();
    const key = coreTrainingDraftKey(ownerId, activeQuiz.quizId);
    const requestHeaders = headers();
    // Serialise autosaves. Submission waits for this queue before deleting drafts.
    saves.current = saves.current.catch(() => {}).then(async () => {
      if (context !== attempt.current || currentOwner.current !== ownerId) return;
      setAutosave("Saving…");
      try {
        const response = await fetch("/api/core-training-quizzes", { method: "PATCH", headers: requestHeaders, body: JSON.stringify({ quizId: activeQuiz.quizId, answers: snapshot.answers }) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Could not autosave.");
        if (context !== attempt.current || currentOwner.current !== ownerId) return;
        const local = readCoreTrainingDraft(window.localStorage, ownerId, activeQuiz.quizId);
        // Do not remove answers selected while this older snapshot was saving.
        if (local?.updatedAt === snapshot.updatedAt && JSON.stringify(local.answers) === JSON.stringify(snapshot.answers)) {
          window.localStorage.removeItem(key);
        }
        setAutosave(`Saved ${displayTime(body.autosavedAt)}`);
      } catch {
        if (context === attempt.current && currentOwner.current === ownerId) setAutosave("Answers retained — browser storage or autosave may be unavailable; please retry before leaving");
      }
    });
    return saves.current;
  }, [headers, ownerId]);

  const selectAnswer = (number, answer) => {
    if (!quiz || result || busy || !ownerId) return;
    const next = { ...answers, [String(number)]: answer };
    const snapshot = { ownerId, quizId: quiz.quizId, answers: next, updatedAt: new Date().toISOString() };
    setAnswers(next);
    try { window.localStorage.setItem(draftKey, JSON.stringify(snapshot)); } catch { /* local resilience layer only */ }
    window.clearTimeout(timer.current);
    const context = attempt.current;
    timer.current = window.setTimeout(() => persist(snapshot, quiz, context), 650);
  };

  const submit = async () => {
    if (!quiz || result || busy || !ownerId) return;
    const missing = quiz.questions.filter((question) => !answers[String(question.number)]);
    if (missing.length) {
      setError(`Please answer all ${missing.length} remaining question${missing.length === 1 ? "" : "s"} before submitting.`);
      const first = document.getElementById(`ctq-question-${missing[0].number}`);
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
      first?.querySelector('input[type="radio"]')?.focus();
      return;
    }
    window.clearTimeout(timer.current);
    const context = attempt.current;
    setBusy(true); setError("");
    try {
      await saves.current;
      if (context !== attempt.current || currentOwner.current !== ownerId) return;
      const response = await fetch("/api/core-training-quizzes", { method: "POST", headers: headers(), body: JSON.stringify({ quizId: quiz.quizId, answers }) });
      const body = await response.json().catch(() => ({}));
      if (context !== attempt.current || currentOwner.current !== ownerId) return;
      if (!response.ok) throw new Error(body.error || "Could not submit this quiz.");
      setResult(body); setPreviousResult(body);
      setSubmissions((current) => ({ ...current, [quiz.quizId]: { quiz_id: quiz.quizId, submitted_at: body.submission.submittedAt, result: body.submission.summary } }));
      try { window.localStorage.removeItem(draftKey); } catch { /* submission is already saved */ }
      setAutosave("Submitted and marked");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (caught) { if (context === attempt.current && currentOwner.current === ownerId) setError(caught.message || "Could not submit this quiz."); }
    finally { if (context === attempt.current && currentOwner.current === ownerId) setBusy(false); }
  };

  const startRetake = async () => {
    if (!quiz || busy || !ownerId) return;
    window.clearTimeout(timer.current);
    const oldContext = attempt.current;
    setBusy(true); setError("");
    await saves.current;
    if (oldContext !== attempt.current || currentOwner.current !== ownerId) return;
    const context = ++attempt.current;
    const snapshot = { ownerId, quizId: quiz.quizId, answers: {}, updatedAt: new Date().toISOString() };
    try { window.localStorage.setItem(draftKey, JSON.stringify(snapshot)); } catch { /* server autosave also persists this attempt */ }
    setPreviousResult(result); setResult(null); setAnswers({}); setAutosave("Ready to retake");
    await persist(snapshot, quiz, context);
    if (context === attempt.current && currentOwner.current === ownerId) setBusy(false);
  };

  const levels = useMemo(() => [...catalogue].sort((a, b) => LEVEL_ORDER.indexOf(a.careerLevel) - LEVEL_ORDER.indexOf(b.careerLevel)), [catalogue]);
  const quizzes = catalogue.find((item) => item.careerLevel === level)?.quizzes || [];
  const closeQuiz = () => { window.clearTimeout(timer.current); attempt.current += 1; setQuiz(null); setResult(null); setPreviousResult(null); setAnswers({}); setError(""); setBusy(false); };

  if (quiz) {
    const answered = Object.keys(answers).length;
    return <section className="ctq-shell" aria-labelledby="core-quiz-heading">
      <div className="ctq-topbar"><button type="button" className="ctq-back" onClick={closeQuiz} disabled={busy}><ArrowLeft size={16} /> Core Training modules</button><span className="ctq-save-state" role="status" aria-live="polite"><Clock3 size={14} /> {autosave}</span></div>
      <header className="ctq-hero"><span>{quiz.careerLevel} · {quiz.code}</span><h2 id="core-quiz-heading">{quiz.title}</h2><p>For every question, select the most defensible response under the stated facts — not the response that should be rejected. This assessment supports learning and does not confer delegated authority or signatory approval.</p><div className="ctq-progress"><span style={{ width: `${Math.round((answered / quiz.questionCount) * 100)}%` }} /></div><small>{answered} of {quiz.questionCount} questions answered · Knowledge threshold {quiz.threshold.passMark}/{quiz.questionCount}</small></header>
      {error ? <p className="ctq-alert error" role="alert"><AlertCircle size={16} /> {error}</p> : null}<ScoreSummary result={result} />
      {!result && previousResult ? <p className="ctq-alert">Previous attempt: {previousResult.score}/{previousResult.total} correct. Your current attempt remains editable.</p> : null}
      <div className="ctq-question-list">{quiz.questions.map((question) => {
        const feedback = result?.results?.find((item) => String(item.questionId) === String(question.number));
        return <article key={question.number} id={`ctq-question-${question.number}`} className={`ctq-question${feedback ? (feedback.correct ? " is-correct" : " is-incorrect") : ""}`}><div className="ctq-question-number">{question.number}</div><div className="ctq-question-content"><h3 id={`ctq-prompt-${question.number}`}>{question.prompt}</h3><div className="ctq-options" role="radiogroup" aria-labelledby={`ctq-prompt-${question.number}`}>{question.options.map((option) => {
          const selected = answers[String(question.number)] === option.key;
          const isCorrect = feedback?.correctAnswer === option.key;
          const incorrectChoice = Boolean(feedback && selected && !feedback.correct);
          return <label key={option.key} className={`ctq-option${selected ? " chosen" : ""}${feedback && isCorrect ? " answer-correct" : ""}${incorrectChoice ? " answer-incorrect" : ""}`}><input type="radio" name={`quiz-${question.number}`} checked={selected} disabled={Boolean(result) || busy} onChange={() => selectAnswer(question.number, option.key)} /><span className="ctq-option-key">{option.key}</span><span>{option.text}</span>{feedback && isCorrect ? <CheckCircle2 className="ctq-answer-icon" size={18} /> : null}{feedback && incorrectChoice ? <XCircle className="ctq-answer-icon" size={18} /> : null}</label>;
        })}</div>{feedback ? <div className={`ctq-feedback ${feedback.correct ? "correct" : "incorrect"}`}><strong>{feedback.correct ? "Correct" : `Not quite — most defensible response: ${feedback.correctAnswer} — ${question.options.find((option) => option.key === feedback.correctAnswer)?.text || "Review the highlighted response."}`}</strong><p>{feedback.rationale}</p></div> : null}</div></article>;
      })}</div>
      {!result ? <button type="button" className="ctq-submit" disabled={busy} onClick={submit}>{busy ? <><Loader2 size={17} className="spin" /> Marking your quiz…</> : <><Send size={17} /> Submit and receive feedback</>}</button> : <div className="ctq-finished-actions"><button type="button" className="ctq-back" onClick={closeQuiz} disabled={busy}><ArrowLeft size={16} /> Return to Core Training modules</button><button type="button" className="ctq-retake" onClick={startRetake} disabled={busy}><RotateCcw size={16} /> Start a new attempt</button></div>}
    </section>;
  }

  if (level) return <section className="ctq-shell" aria-labelledby="core-level-heading"><div className="ctq-topbar"><button type="button" className="ctq-back" onClick={() => setLevel("")}><ArrowLeft size={16} /> Career levels</button></div><header className="ctq-hero compact"><span>01 Core Training Modules</span><h2 id="core-level-heading">{level}</h2><p>Choose a module to begin or continue its interactive knowledge check.</p></header>{error ? <p className="ctq-alert error" role="alert"><AlertCircle size={16} /> {error}</p> : null}<div className="ctq-module-grid">{quizzes.map((item) => <button key={item.quizId} type="button" className="ctq-module-card" onClick={() => openQuiz(item.quizId)} disabled={busy}><span className="ctq-module-code">{item.code}</span><strong>{item.title}</strong><small>{item.questionCount} questions · threshold {item.threshold.passMark}/{item.questionCount}</small>{submissions[item.quizId] ? <em><CheckCircle2 size={14} /> {submissions[item.quizId].result || "Previously submitted"}</em> : <span className="ctq-start">Open quiz <ChevronRight size={15} /></span>}</button>)}</div>{busy ? <p className="ctq-alert"><Loader2 size={16} className="spin" /> Opening your quiz…</p> : null}</section>;

  return <section className="ctq-shell" aria-labelledby="core-training-heading"><div className="ctq-topbar"><button type="button" className="ctq-back" onClick={onBack}><ArrowLeft size={16} /> My Learning</button></div><header className="ctq-hero compact"><span>01 Core Training Modules</span><h2 id="core-training-heading"><GraduationCap size={24} /> Career levels &amp; assessments</h2><p>Choose your career level, then select the relevant module or topic. Answers autosave as you work and are marked only after you submit.</p></header>{error ? <p className="ctq-alert error" role="alert"><AlertCircle size={16} /> {error}</p> : null}{loading ? <p className="ctq-alert"><Loader2 size={16} className="spin" /> Loading Core Training modules…</p> : <div className="ctq-level-grid">{levels.map((item) => <button key={item.careerLevel} type="button" className="ctq-level-card" onClick={() => setLevel(item.careerLevel)}><FolderOpen size={22} /><span><strong>{item.careerLevel}</strong><small>{item.quizzes.length} interactive module{item.quizzes.length === 1 ? "" : "s"}</small></span><ChevronRight size={18} /></button>)}</div>}<p className="ctq-footnote"><AlertCircle size={15} /> Each assessment is marked against the supplied controlled marker key only after you submit. If a question raises a live technical or authority issue, follow the current approved procedure and seek the allocated reviewer’s direction.</p></section>;
}
