import type { ExamQuestion } from "@/lib/types";

interface Props {
  question: ExamQuestion;
  userAnswer?: string;
}

function optionLetter(question: ExamQuestion, text: string): string {
  const idx = (question.options ?? []).indexOf(text);
  return idx >= 0 ? String.fromCharCode(65 + idx) : "";
}

function buildSimpleSteps(question: ExamQuestion): string[] {
  const explicit = (question as ExamQuestion & { explanation?: string | null }).explanation;
  if (explicit && explicit.trim()) {
    return explicit
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  const qText = question.question.trim();
  const ans = question.correct_answer;
  const letter = optionLetter(question, ans);
  const subject = (question.subject ?? "").trim();
  const options = question.options ?? [];

  const steps: string[] = [];

  if (subject) {
    steps.push(`Step 1 (Topic): This question is from ${subject}.`);
  } else {
    steps.push("Step 1 (Understand): Read what the question is asking carefully.");
  }

  // Helpful pattern-based hints for common math / aptitude / science MCQs
  const lower = qText.toLowerCase();
  if (lower.includes("neither prime nor composite")) {
    steps.push("Step 2 (Rule): A prime number has exactly 2 factors (1 and itself). A composite number has more than 2 factors.");
    steps.push("Step 3 (Check): The number 1 has only 1 factor (itself), so 1 is neither prime nor composite.");
  } else if (lower.includes("rational") && lower.includes("irrational")) {
    steps.push("Step 2 (Rule): Rational + Irrational is always Irrational, whereas Rational × Irrational can be 0 (rational) if the rational number is 0.");
    steps.push(`Step 3 (Result): Therefore, "${ans}" must always be irrational.`);
  } else if (lower.includes("%") || lower.includes("percent")) {
    steps.push("Step 2 (Formula): Percentage = (Part / Whole) × 100, and x% of y = (x / 100) × y.");
    steps.push(`Step 3 (Result): Applying the formula gives ${ans}.`);
  } else if (lower.includes("ratio") || lower.includes("proportion")) {
    steps.push("Step 2 (Method): Express the given quantities in the same unit and simplify by dividing by their HCF (or cross-multiply a:b = c:d → a×d = b×c).");
    steps.push(`Step 3 (Result): Simplifying gives ${ans}.`);
  } else if (lower.includes("direction") || lower.includes("north") || lower.includes("south") || lower.includes("east") || lower.includes("west")) {
    steps.push("Step 2 (Diagram): Draw N (up), S (down), E (right), W (left). Track each turn (Left = 90° anti-clockwise, Right = 90° clockwise) and combine horizontal/vertical distances.");
    steps.push(`Step 3 (Result): The final position/direction matches "${ans}".`);
  } else {
    const others = options.filter((o) => o !== ans).slice(0, 2);
    if (others.length > 0) {
      steps.push(
        `Step 2 (Eliminate): Compare the choices — options like ${others.map((o) => `"${o}"`).join(" and ")} do not satisfy the condition in the question.`,
      );
    } else {
      steps.push("Step 2 (Verify): Apply the core definition or formula from this topic to check each option.");
    }
    steps.push(
      `Step 3 (Answer): Option ${letter ? `${letter} (${ans})` : ans} satisfies the question completely.`,
    );
  }

  return steps;
}

export default function AnswerExplanation({ question, userAnswer }: Props) {
  const ans = userAnswer ?? "";
  const isAttempted = ans.length > 0;
  const isCorrect = isAttempted && ans === question.correct_answer;
  const correctLetter = optionLetter(question, question.correct_answer);
  const userLetter = isAttempted ? optionLetter(question, ans) : "";
  const steps = buildSimpleSteps(question);

  return (
    <div
      className={`mt-4 rounded-xl border p-4 text-sm ${
        isCorrect
          ? "border-green-300 bg-green-50/70"
          : isAttempted
            ? "border-red-300 bg-red-50/70"
            : "border-slate-300 bg-slate-50"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-black/10">
        <div className="flex items-center gap-2">
          <span
            className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
              isCorrect
                ? "bg-green-600 text-white"
                : isAttempted
                  ? "bg-red-600 text-white"
                  : "bg-slate-600 text-white"
            }`}
          >
            {isCorrect
              ? `✓ Correct (+${question.marks})`
              : isAttempted
                ? "✗ Incorrect (0)"
                : "— Not Attempted"}
          </span>
          {isAttempted && !isCorrect && (
            <span className="text-xs text-red-700 font-medium">
              Your answer: {userLetter ? `${userLetter}. ` : ""}{ans}
            </span>
          )}
        </div>
        <div className="text-xs font-bold text-green-800">
          Correct Answer: {correctLetter ? `${correctLetter}. ` : ""}{question.correct_answer}
        </div>
      </div>

      <div className="space-y-1.5 text-xs md:text-sm text-slate-800 leading-relaxed">
        <div className="font-semibold text-slate-900">Simple Explanation:</div>
        {steps.map((step, i) => (
          <p key={i} className="text-slate-700">
            {step}
          </p>
        ))}
      </div>
    </div>
  );
}
