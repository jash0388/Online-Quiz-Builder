import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { supabase } from "@/lib/supabase";
import type { ExamQuestion, ExamSession, QStatus } from "@/lib/types";
import Timer from "@/components/Timer";
import QuestionPalette from "@/components/QuestionPalette";
import SphnWatermark from "@/components/SphnWatermark";
import { Button } from "@/components/ui/button";
import sphnLogo from "@assets/image_1777100399723.png";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import AnswerExplanation from "@/components/AnswerExplanation";
import { secureRequest } from "@/lib/secureApi";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerClose,
} from "@/components/ui/drawer";

function letterFor(idx: number) {
  return String.fromCharCode(65 + idx);
}

function formatSubmitError(err: unknown): string {
  if (!err) return "Unknown error.";
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    const e = err as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof e.message === "string" && e.message.trim()) parts.push(e.message.trim());
    if (typeof e.details === "string" && e.details.trim()) parts.push(e.details.trim());
    if (typeof e.hint === "string" && e.hint.trim()) parts.push("Hint: " + e.hint.trim());
    if (typeof e.code === "string" && e.code.trim()) parts.push("(code " + e.code.trim() + ")");
    if (parts.length > 0) return parts.join(" — ");
    try {
      const json = JSON.stringify(err);
      if (json && json !== "{}") return json;
    } catch {
      // ignore
    }
  }
  return String(err);
}

function createPRNG(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  }
  return function () {
    let t = (h += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleArray<T>(array: T[], prng: () => number): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(prng() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function shuffleOptions(q: ExamQuestion, prng: () => number): ExamQuestion {
  if (!q.options || q.options.length === 0) return q;
  const indices = Array.from({ length: q.options.length }, (_, i) => i);
  const shuffledIndices = shuffleArray(indices, prng);
  const newOptions = shuffledIndices.map((i) => q.options![i]!);
  const newOptionsTe = q.options_te
    ? shuffledIndices.map((i) => q.options_te![i]!)
    : undefined;
  return { ...q, options: newOptions, options_te: newOptionsTe };
}

export default function Exam() {
  const [, navigate] = useLocation();
  const [session, setSession] = useState<ExamSession | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [currentQId, setCurrentQId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [statusMap, setStatusMap] = useState<Record<string, QStatus>>({});
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number>(Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isFinished, setIsFinished] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  });
  const submitGuard = useRef(false);
  const sessionRef = useRef<ExamSession | null>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem("exam:session");
    if (!raw) { navigate("/"); return; }
    let s: ExamSession;
    try {
      s = JSON.parse(raw) as ExamSession;
      if (!s?.examId || !s?.userId) throw new Error("Invalid session");
    } catch {
      sessionStorage.removeItem("exam:session");
      navigate("/");
      return;
    }
    setSession(s);
    sessionRef.current = s;

    (async () => {
      const { data } = await supabase
        .from("exam_questions")
        .select("*")
        .eq("exam_id", s.examId)
        .order("sort_order");
      const qs = (data ?? []) as ExamQuestion[];
      const prng = createPRNG(s.userId);
      let shuffledQs = qs.map((q) => {
        const normalized = {
          ...q,
          options: Array.isArray(q.options) ? q.options : [],
          options_te: Array.isArray(q.options_te) ? q.options_te : undefined,
        };
        return shuffleOptions(normalized as ExamQuestion, prng);
      });

      const groups: Record<string, ExamQuestion[]> = {};
      const subjectOrder: string[] = [];
      shuffledQs.forEach((q) => {
        const sub = q.subject || "General";
        if (!groups[sub]) { groups[sub] = []; subjectOrder.push(sub); }
        groups[sub].push(q);
      });
      subjectOrder.forEach((sub) => { groups[sub] = shuffleArray(groups[sub]!, prng); });
      const finalQs: ExamQuestion[] = [];
      subjectOrder.forEach((sub) => { finalQs.push(...groups[sub]!); });
      setQuestions(finalQs);

      const saveKey = `exam:state:${s.examId}:${s.userId}`;
      const saved = localStorage.getItem(saveKey);
      let restored = false;
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.answers) setAnswers(parsed.answers);
          if (parsed.statusMap) setStatusMap(parsed.statusMap);
          if (parsed.endsAt) setEndsAt(parsed.endsAt);
          if (parsed.currentQId) setCurrentQId(parsed.currentQId);
          if (parsed.startedAt) setStartedAt(parsed.startedAt);
          restored = true;
        } catch { /* fall through */ }
      }
      if (!restored) {
        setEndsAt(Date.now() + s.duration * 60 * 1000);
        setStartedAt(Date.now());
        if (finalQs.length > 0) {
          setCurrentQId(finalQs[0]!.id);
          setStatusMap({ [finalQs[0]!.id]: "not-answered" });
        }
      }
    })();
  }, [navigate]);

  useEffect(() => {
    if (!session || !endsAt) return;
    const t = setTimeout(() => {
      localStorage.setItem(
        `exam:state:${session.examId}:${session.userId}`,
        JSON.stringify({ answers, statusMap, endsAt, currentQId, startedAt }),
      );
    }, 300);
    return () => clearTimeout(t);
  }, [answers, statusMap, endsAt, currentQId, startedAt, session]);

  useEffect(() => {
    const block = (e: Event) => e.preventDefault();
    document.addEventListener("contextmenu", block);
    document.addEventListener("copy", block);
    return () => {
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("copy", block);
    };
  }, []);

  const fsSupported = useMemo(() => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    return !!(el.requestFullscreen || el.webkitRequestFullscreen);
  }, []);

  const requestExamFullscreen = useCallback(() => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      try { el.webkitRequestFullscreen(); } catch { /* ignore */ }
    }
  }, []);

  useEffect(() => {
    if (!session || isFinished) return;
    const checkFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(!!(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    checkFs();
    requestExamFullscreen();
    document.addEventListener("fullscreenchange", checkFs);
    document.addEventListener("webkitfullscreenchange", checkFs);
    return () => {
      document.removeEventListener("fullscreenchange", checkFs);
      document.removeEventListener("webkitfullscreenchange", checkFs);
    };
  }, [session, isFinished, requestExamFullscreen]);

  useEffect(() => {
    const doc = document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
    if (isFinished && (doc.fullscreenElement || doc.webkitFullscreenElement)) {
      if (doc.exitFullscreen) doc.exitFullscreen().catch(() => {});
      else if (doc.webkitExitFullscreen) try { doc.webkitExitFullscreen(); } catch { /* ignore */ }
    }
  }, [isFinished]);

  const currentQuestion = useMemo(
    () => questions.find((q) => q.id === currentQId) ?? null,
    [questions, currentQId],
  );

  const currentIndex = useMemo(
    () => (currentQuestion ? questions.findIndex((q) => q.id === currentQuestion.id) : -1),
    [questions, currentQuestion],
  );

  const subjects = useMemo(() => {
    const seen = new Set<string>();
    const order: string[] = [];
    for (const q of questions) {
      const s = (q.subject ?? "").trim();
      if (!s) continue;
      if (!seen.has(s)) { seen.add(s); order.push(s); }
    }
    return order;
  }, [questions]);

  const [activeSubject, setActiveSubject] = useState<string | null>(null);

  useEffect(() => {
    if (subjects.length === 0) { setActiveSubject(null); return; }
    const subjectOfCurrent = (currentQuestion?.subject ?? "").trim();
    if (subjectOfCurrent && subjects.includes(subjectOfCurrent)) {
      setActiveSubject(subjectOfCurrent);
    } else if (!activeSubject) {
      setActiveSubject(subjects[0]!);
    }
  }, [subjects, currentQuestion, activeSubject]);

  const subjectCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of subjects) map[s] = 0;
    for (const q of questions) {
      const s = (q.subject ?? "").trim();
      if (s && map[s] !== undefined) map[s]!++;
    }
    return map;
  }, [questions, subjects]);

  const visibleQuestions = useMemo(() => {
    if (!activeSubject) return questions;
    return questions.filter((q) => (q.subject ?? "").trim() === activeSubject);
  }, [questions, activeSubject]);

  function switchSubject(subject: string) {
    setActiveSubject(subject);
    const first = questions.find((q) => (q.subject ?? "").trim() === subject);
    if (first) jumpTo(first.id);
  }

  function setSelected(opt: string) {
    if (!currentQuestion) return;
    setAnswers((a) => ({ ...a, [currentQuestion.id]: opt }));
  }

  function markVisited(qId: string) {
    setStatusMap((m) => (m[qId] ? m : { ...m, [qId]: "not-answered" }));
  }

  function jumpTo(qId: string) {
    setCurrentQId(qId);
    markVisited(qId);
    setPaletteOpen(false);
  }

  function nextQuestion(): string | null {
    if (!currentQuestion) return null;
    const scope = visibleQuestions.length > 0 ? visibleQuestions : questions;
    const idx = scope.findIndex((q) => q.id === currentQuestion.id);
    if (idx < 0) return null;
    if (idx < scope.length - 1) return scope[idx + 1]!.id;
    return null;
  }

  function handleSaveAndNext() {
    if (!currentQuestion) return;
    const selected = answers[currentQuestion.id];
    setStatusMap((m) => ({
      ...m,
      [currentQuestion.id]: selected ? "answered" : "not-answered",
    }));
    const next = nextQuestion();
    if (next) jumpTo(next);
  }

  function handleMarkForReview() {
    if (!currentQuestion) return;
    const selected = answers[currentQuestion.id];
    setStatusMap((m) => ({
      ...m,
      [currentQuestion.id]: selected ? "answered-marked" : "marked",
    }));
    const next = nextQuestion();
    if (next) jumpTo(next);
  }

  function handleClearResponse() {
    if (!currentQuestion) return;
    setAnswers((a) => {
      const copy = { ...a };
      delete copy[currentQuestion.id];
      return copy;
    });
    setStatusMap((m) => ({ ...m, [currentQuestion.id]: "not-answered" }));
  }

  const [resultStats, setResultStats] = useState<{
    score: number; total: number; attempted: number;
    correct: number; wrong: number; notAttempted: number;
  } | null>(null);

  const handleSubmit = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || submitGuard.current) return;
    submitGuard.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      let attempted = 0;
      for (const q of questions) {
        const ans = answers[q.id];
        if (ans !== undefined && ans !== "") attempted++;
      }
      const timeUsed = Math.floor((Date.now() - startedAt) / 1000);
      const result = await secureRequest<{ score: number; total: number; correct: number; attempted: number }>("submit-exam", {
        examId: s.examId,
        code: s.code,
        location: s.location,
        deviceToken: localStorage.getItem("quiz:device-token"),
        answers,
        timeUsedSeconds: timeUsed,
        violations: 0,
      });
      attempted = result.attempted;
      const wrong = attempted - result.correct;
      const notAttempted = questions.length - attempted;

      localStorage.removeItem(`exam:state:${s.examId}:${s.userId}`);
      const stats = { score: result.score, total: result.total, attempted, correct: result.correct, wrong, notAttempted };
      setResultStats(stats);
      sessionStorage.setItem("exam:lastResult", JSON.stringify(stats));
      setIsFinished(true);
      setSubmitting(false);
    } catch (err) {
      const msg = formatSubmitError(err);
      console.error("Exam submission failed:", err);
      setSubmitError(msg);
      submitGuard.current = false;
      setSubmitting(false);
    }
  }, [answers, questions, startedAt, navigate]);

  const counts = useMemo(() => {
    const c = { answered: 0, notAnswered: 0, notVisited: 0, marked: 0, answeredMarked: 0 };
    for (const q of visibleQuestions) {
      const s = statusMap[q.id] ?? "not-visited";
      if (s === "answered") c.answered++;
      else if (s === "not-answered") c.notAnswered++;
      else if (s === "marked") c.marked++;
      else if (s === "answered-marked") c.answeredMarked++;
      else c.notVisited++;
    }
    return c;
  }, [visibleQuestions, statusMap]);

  function prevQuestion(): string | null {
    if (!currentQuestion) return null;
    const scope = visibleQuestions.length > 0 ? visibleQuestions : questions;
    const idx = scope.findIndex((q) => q.id === currentQuestion.id);
    if (idx > 0) return scope[idx - 1]!.id;
    return null;
  }

  if (!session || !endsAt || !currentQuestion) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#e8eef5]">
        <div className="text-sm text-muted-foreground">
          {questions.length === 0 && session ? "No questions found for this test." : "Loading test..."}
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <div className="h-screen flex flex-col bg-[#eef2f6] overflow-hidden select-none">
        {fsSupported && !isFinished && !isFullscreen && (
          <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-full bg-blue-100 text-[#1e3a8a] flex items-center justify-center">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                </svg>
              </div>
              <h2 className="text-lg font-bold text-slate-900">Full-Screen Mode Required</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                This examination must be taken in full-screen mode. Click the button below to enter full screen and continue your test.
              </p>
              <Button
                type="button"
                onClick={requestExamFullscreen}
                className="w-full h-11 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-bold"
              >
                Enter Full Screen →
              </Button>
            </div>
          </div>
        )}

        {/* ── TOP HEADER (TCS iON / EAPCET style) ── */}
        <header className="bg-[#1e3a8a] text-white shrink-0 shadow-md border-b-2 border-[#0ea5e9]">
          <div className="px-3 md:px-5 py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 md:w-9 md:h-9 rounded bg-white flex items-center justify-center shrink-0 overflow-hidden p-0.5">
                <img src={sphnLogo} alt="SPHN" className="w-full h-full object-contain" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-xs md:text-sm leading-tight truncate">
                  {session.examTitle || "TG EAPCET Online Examination"}
                </div>
                <div className="text-[10px] md:text-xs text-white/75 truncate">
                  Sphoorthy Engineering College · {session.candidate.student_name} ({session.candidate.roll_number})
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!isFinished && <Timer endsAt={endsAt} onExpire={() => handleSubmit()} />}
              {isFinished && (
                <span className="text-xs font-bold text-[#4ade80] bg-[#4ade80]/20 px-2.5 py-1 rounded-full">
                  ✓ Submitted
                </span>
              )}
            </div>
          </div>
        </header>

        {/* ── RESULT BANNER ── */}
        {isFinished && resultStats && (
          <div className="bg-gradient-to-r from-[#0f172a] to-[#1e3a8a] text-white px-4 py-2.5 shrink-0">
            <div className="max-w-3xl mx-auto grid grid-cols-3 gap-2 text-center">
              <div>
                <div className="text-[10px] text-white/60 uppercase tracking-wider">Score</div>
                <div className="font-bold text-white text-sm">{resultStats.score}/{resultStats.total}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#4ade80] uppercase tracking-wider">Correct</div>
                <div className="font-bold text-[#4ade80] text-sm">{resultStats.correct}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#f87171] uppercase tracking-wider">Wrong</div>
                <div className="font-bold text-[#f87171] text-sm">{resultStats.wrong}</div>
              </div>
            </div>
          </div>
        )}

        {/* ── MAIN WORKSPACE: Left Question Area + Right TCS iON Sidebar (Desktop) ── */}
        <div className="flex-1 flex min-h-0 overflow-hidden">

          {/* LEFT COLUMN: Section Tabs + Question + Bottom Controls */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">

            {/* ── SUBJECT / SECTION TABS ── */}
            {subjects.length > 0 && (
              <div className="bg-[#e8eef5] border-b border-slate-300 px-2 md:px-3 pt-1.5 flex items-end gap-1 overflow-x-auto no-scrollbar shrink-0">
                <span className="hidden md:inline-block text-[11px] font-semibold text-slate-500 px-2 pb-2 shrink-0">
                  Sections:
                </span>
                {subjects.map((s) => {
                  const isActive = activeSubject === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => switchSubject(s)}
                      className={`px-3 py-1.5 md:py-2 text-xs font-semibold rounded-t border border-b-0 transition-colors whitespace-nowrap ${
                        isActive
                          ? "bg-[#2563eb] text-white border-[#1d4ed8]"
                          : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      {s}{" "}
                      <span className={`ml-1 text-[10px] ${isActive ? "text-white/85" : "text-slate-400"}`}>
                        ({subjectCounts[s] ?? 0})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* ── MOBILE QUESTION NUMBER BAR (hidden on desktop where sidebar shows full palette) ── */}
            {!isFinished && (
              <div className="md:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
                <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider shrink-0">Q:</div>
                <div className="flex gap-1 py-0.5">
                  {visibleQuestions.map((q) => {
                    const status = statusMap[q.id] ?? "not-visited";
                    const isCurrent = q.id === currentQId;
                    const displayIdx = questions.findIndex((x) => x.id === q.id) + 1;
                    let bg = "bg-white border-slate-300 text-slate-600";
                    if (status === "answered") bg = "bg-[#16a34a] border-[#16a34a] text-white";
                    else if (status === "not-answered") bg = "bg-[#ef4444] border-[#ef4444] text-white";
                    else if (status === "marked" || status === "answered-marked") bg = "bg-[#7c3aed] border-[#7c3aed] text-white";
                    return (
                      <button
                        key={q.id}
                        onClick={() => jumpTo(q.id)}
                        className={`w-7 h-7 shrink-0 rounded text-xs font-bold border transition-all flex items-center justify-center ${bg} ${isCurrent ? "ring-2 ring-[#0ea5e9] ring-offset-1 scale-110 shadow-md" : ""}`}
                      >
                        {displayIdx}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ── QUESTION SUB-HEADER ── */}
            <div className="bg-[#f8fafc] border-b border-slate-200 px-4 py-2 flex items-center justify-between shrink-0">
              <div className="text-sm font-bold text-slate-800 flex items-center gap-2">
                {isFinished && (
                  <span className="bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase">
                    Review
                  </span>
                )}
                <span>Question No. {currentIndex + 1}</span>
                <span className="text-slate-400 font-normal text-xs">/ {questions.length}</span>
                {activeSubject && (
                  <span className="hidden sm:inline-block text-xs text-slate-500 font-medium border-l border-slate-300 pl-2">
                    {activeSubject}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-[#15803d] bg-green-50 border border-green-200 px-2 py-0.5 rounded">
                  Marks: +{currentQuestion.marks}
                </span>
                <span className="hidden sm:inline-block font-medium text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                  Negative: 0
                </span>
              </div>
            </div>

            {/* ── MAIN QUESTION CONTENT ── */}
            <main className="flex-1 overflow-y-auto min-h-0">
              <div className="relative px-4 md:px-6 py-4 md:py-5">
                <SphnWatermark />
                <div className="relative z-10 max-w-4xl">
                  <div className="text-sm md:text-base font-medium leading-relaxed mb-4 whitespace-pre-wrap text-slate-900">
                    {currentQuestion.question}
                  </div>
                  {currentQuestion.question_image && (
                    <div className="mb-4">
                      <img
                        src={currentQuestion.question_image}
                        alt="Question diagram"
                        className="max-w-full max-h-64 object-contain rounded border border-slate-200 bg-white p-1.5 shadow-sm"
                      />
                    </div>
                  )}
                  {currentQuestion.question_te && (
                    <div className="text-sm leading-relaxed mb-5 whitespace-pre-wrap text-slate-700 border-t border-slate-200 pt-3">
                      {currentQuestion.question_te}
                    </div>
                  )}
                  {!currentQuestion.question_te && <div className="mb-3" />}

                  {/* Options */}
                  <div className="space-y-2.5 pb-4">
                    {(currentQuestion.options ?? []).map((opt, idx) => {
                      const userSelected = answers[currentQuestion.id] === opt;
                      const isCorrect = currentQuestion.correct_answer === opt;
                      const optTe = currentQuestion.options_te?.[idx];

                      let borderColor = "border-slate-200 hover:border-slate-300";
                      let bgColor = "bg-white hover:bg-slate-50/70";
                      let ringColor = "";

                      if (isFinished) {
                        if (isCorrect) {
                          borderColor = "border-green-500";
                          bgColor = "bg-green-50";
                        } else if (userSelected) {
                          borderColor = "border-red-400";
                          bgColor = "bg-red-50";
                        }
                      } else if (userSelected) {
                        borderColor = "border-[#2563eb]";
                        bgColor = "bg-[#eff6ff]";
                        ringColor = "ring-1 ring-[#2563eb]/30";
                      }

                      return (
                        <label
                          key={idx}
                          className={`flex items-start gap-3 px-3.5 py-3 border rounded-lg cursor-pointer transition-colors ${borderColor} ${bgColor} ${ringColor}`}
                        >
                          <input
                            type="radio"
                            name={`q-${currentQuestion.id}`}
                            checked={userSelected}
                            onChange={() => !isFinished && setSelected(opt)}
                            disabled={isFinished}
                            className="w-4 h-4 mt-1 accent-[#2563eb] shrink-0"
                          />
                          <span className="text-sm leading-relaxed flex-1">
                            <span className="font-bold mr-2 text-slate-700">{letterFor(idx)}.</span>
                            <span className="text-slate-900">{opt}</span>
                            {optTe && (
                              <div className="mt-1 text-slate-500 text-xs whitespace-pre-wrap">{optTe}</div>
                            )}
                            {currentQuestion.option_images?.[String(idx)] && (
                              <img
                                src={currentQuestion.option_images[String(idx)]}
                                alt={`Option ${letterFor(idx)}`}
                                className="max-w-full max-h-28 object-contain mt-2 rounded border border-slate-200 bg-white p-1"
                              />
                            )}
                            {isFinished && isCorrect && (
                              <span className="ml-2 text-xs font-bold text-green-700">✓ Correct</span>
                            )}
                            {isFinished && userSelected && !isCorrect && (
                              <span className="ml-2 text-xs font-bold text-red-700">✗ Your choice</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  {isFinished && (
                    <AnswerExplanation
                      question={currentQuestion}
                      userAnswer={answers[currentQuestion.id]}
                    />
                  )}
                </div>
              </div>
            </main>

            {/* ── BOTTOM ACTION BAR (TCS iON style on desktop, stacked on mobile) ── */}
            <div className="bg-[#f8fafc] border-t border-slate-300 px-3 md:px-5 py-2.5 shrink-0">
              {!isFinished ? (
                <div className="flex flex-col gap-2">
                  {submitError && (
                    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center justify-between gap-2">
                      <span className="truncate">Submission failed: {submitError}</span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={submitting}
                        onClick={() => handleSubmit()}
                        className="h-7 shrink-0 bg-red-700 hover:bg-red-800 text-white text-xs"
                      >
                        {submitting ? "Submitting…" : "Retry Submit"}
                      </Button>
                    </div>
                  )}
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleMarkForReview}
                        className="flex-1 md:flex-none px-3.5 py-2 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                      >
                        Mark for Review &amp; Next
                      </button>
                      <button
                        type="button"
                        onClick={handleClearResponse}
                        className="flex-1 md:flex-none px-3.5 py-2 text-xs font-semibold rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 active:bg-slate-200 transition-colors"
                      >
                        Clear Response
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaletteOpen(true)}
                        className="md:hidden px-3 py-2 text-xs font-semibold rounded border border-[#0ea5e9] text-[#0284c7] bg-white active:bg-[#f0f9ff] transition-colors"
                      >
                        Palette
                      </button>
                    </div>
                    <div className="flex gap-2">
                      {prevQuestion() && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => { const p = prevQuestion(); if (p) jumpTo(p); }}
                          className="hidden md:inline-flex h-10 px-4 text-xs font-semibold rounded border-slate-300"
                        >
                          ← Previous
                        </Button>
                      )}
                      <Button
                        type="button"
                        onClick={handleSaveAndNext}
                        className="flex-1 md:flex-none h-10 md:px-6 text-sm font-bold rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white shadow-sm"
                      >
                        Save &amp; Next →
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    onClick={() => {
                      if (currentIndex > 0) jumpTo(questions[currentIndex - 1]!.id);
                    }}
                    variant="outline"
                    disabled={currentIndex === 0}
                    className="flex-1 md:flex-none md:px-6 h-10 rounded text-sm font-semibold"
                  >
                    ← Previous
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      if (currentIndex < questions.length - 1) jumpTo(questions[currentIndex + 1]!.id);
                    }}
                    className="flex-1 md:flex-none md:px-6 h-10 rounded text-sm font-semibold bg-[#2563eb] hover:bg-[#1d4ed8]"
                    disabled={currentIndex === questions.length - 1}
                  >
                    Next →
                  </Button>
                  <Button
                    type="button"
                    onClick={() => { sessionStorage.clear(); navigate("/"); }}
                    className="md:ml-auto h-10 px-5 rounded text-sm font-bold bg-[#dc2626] hover:bg-[#b91c1c] text-white"
                  >
                    Exit
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT SIDEBAR: Authentic EAPCET / TCS iON Question Palette (Desktop) */}
          <aside className="hidden md:flex md:w-72 lg:w-80 shrink-0 flex-col border-l border-slate-300 bg-[#f1f5f9] min-h-0">
            {/* Candidate card */}
            <div className="bg-white border-b border-slate-300 px-3.5 py-2.5 flex items-center gap-3 shrink-0">
              <div className="w-10 h-10 rounded bg-[#1e3a8a] text-white font-bold flex items-center justify-center text-sm shrink-0">
                {session.candidate.student_name.trim().charAt(0).toUpperCase() || "C"}
              </div>
              <div className="min-w-0">
                <div className="font-bold text-xs text-slate-900 truncate">{session.candidate.student_name}</div>
                <div className="text-[11px] text-slate-500 font-mono truncate">{session.candidate.roll_number}</div>
              </div>
            </div>

            {/* Status Legend (TCS iON 5-state grid) */}
            <div className="bg-white border-b border-slate-300 px-3 py-2.5 shrink-0">
              <div className="grid grid-cols-2 gap-x-2 gap-y-2 text-[11px] text-slate-700">
                <div className="flex items-center gap-1.5">
                  <span className="legend-chip qp-answered shrink-0 text-[10px] font-bold text-white flex items-center justify-center">{counts.answered}</span>
                  <span>Answered</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="legend-chip qp-not-answered shrink-0 text-[10px] font-bold text-white flex items-center justify-center">{counts.notAnswered}</span>
                  <span>Not Answered</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="legend-chip qp-not-visited shrink-0 text-[10px] font-bold flex items-center justify-center">{counts.notVisited}</span>
                  <span>Not Visited</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="legend-chip qp-marked shrink-0 text-[10px] font-bold text-white flex items-center justify-center">{counts.marked}</span>
                  <span>Marked for Review</span>
                </div>
                <div className="col-span-2 flex items-center gap-1.5">
                  <span className="legend-chip qp-answered-marked shrink-0 text-[10px] font-bold text-white flex items-center justify-center">{counts.answeredMarked}</span>
                  <span>Answered &amp; Marked for Review</span>
                </div>
              </div>
            </div>

            {/* Section title banner */}
            <div className="bg-[#2563eb] text-white px-3.5 py-2 text-xs font-bold shrink-0 flex items-center justify-between">
              <span className="truncate">{activeSubject || "All Questions"}</span>
              <span className="text-[10px] text-white/80 font-normal shrink-0">Choose a Question</span>
            </div>

            {/* Scrollable Question Palette */}
            <div className="flex-1 overflow-y-auto p-3 bg-[#e8f0fe]/60 min-h-0">
              <QuestionPalette
                questions={visibleQuestions}
                allQuestions={questions}
                currentId={currentQuestion.id}
                statusMap={statusMap}
                onJump={jumpTo}
                isFinished={isFinished}
                answers={answers}
              />
            </div>

            {/* Bottom info strip */}
            <div className="bg-white border-t border-slate-300 px-3 py-2 text-[11px] text-slate-500 text-center shrink-0">
              {isFinished ? "Review Mode · Answers locked" : "Exam auto-submits when timer ends"}
            </div>
          </aside>

        </div>

        {/* ── QUESTION PALETTE DRAWER ── */}
        <Drawer open={paletteOpen} onOpenChange={setPaletteOpen}>
          <DrawerContent className="max-h-[80vh]">
            <DrawerHeader className="pb-2">
              <div className="flex items-center justify-between">
                <DrawerTitle className="text-base font-bold text-slate-800">Question Palette</DrawerTitle>
                <DrawerClose asChild>
                  <button className="text-slate-400 hover:text-slate-700 p-1 rounded-full">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M18 6 6 18M6 6l12 12"/>
                    </svg>
                  </button>
                </DrawerClose>
              </div>
              {/* Legend */}
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-xs">
                <span className="flex items-center gap-1.5"><span className="legend-chip qp-answered" />Answered ({counts.answered})</span>
                <span className="flex items-center gap-1.5"><span className="legend-chip qp-not-answered" />Not Answered ({counts.notAnswered})</span>
                <span className="flex items-center gap-1.5"><span className="legend-chip qp-not-visited" />Not Visited ({counts.notVisited})</span>
                <span className="flex items-center gap-1.5"><span className="legend-chip qp-marked" />Marked ({counts.marked})</span>
              </div>
              {/* Subject tabs in drawer */}
              {subjects.length > 0 && (
                <div className="flex gap-1.5 mt-3 overflow-x-auto no-scrollbar pb-1">
                  {subjects.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => switchSubject(s)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                        activeSubject === s
                          ? "bg-[#1e3a8a] text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {s} ({subjectCounts[s] ?? 0})
                    </button>
                  ))}
                </div>
              )}
            </DrawerHeader>
            <div className="overflow-y-auto px-4 pb-6">
              <QuestionPalette
                questions={visibleQuestions}
                allQuestions={questions}
                currentId={currentQuestion.id}
                statusMap={statusMap}
                onJump={jumpTo}
                isFinished={isFinished}
                answers={answers}
              />
            </div>
          </DrawerContent>
        </Drawer>

      </div>
    </ErrorBoundary>
  );
}
