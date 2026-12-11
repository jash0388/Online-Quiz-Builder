const crypto = require("node:crypto");
const net = require("node:net");

const PROJECT_ID = "sphntestonline";
const HEAD_ADMIN = "jashwanth038@gmail.com";
const CODE_RE = /^[A-Z0-9]{6}$/;
const CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const locationRate = new Map();
let firebaseCerts;
let firebaseCertExpiry = 0;

function reply(res, status, payload) {
  res.status(status).setHeader("Cache-Control", "no-store").json(payload);
}

async function supabase(path, options = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error("Server database credentials are not configured.");
  const response = await fetch(`${base.replace(/\/$/, "")}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Accept-Profile": "public",
      "Content-Profile": "public",
      ...(options.headers || {}),
    },
  });
  const body = await response.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  if (!response.ok) {
    const error = new Error(data?.message || `Database request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function decodePart(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

async function getFirebaseCerts() {
  if (firebaseCerts && Date.now() < firebaseCertExpiry) return firebaseCerts;
  const response = await fetch("https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com");
  if (!response.ok) throw new Error("Firebase token verification is unavailable.");
  firebaseCerts = await response.json();
  const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 300);
  firebaseCertExpiry = Date.now() + maxAge * 1000;
  return firebaseCerts;
}

async function authenticatedUser(req, allowUnverified = false) {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const header = decodePart(parts[0]);
  const claims = decodePart(parts[1]);
  if (header.alg !== "RS256" || !header.kid) return null;
  const certs = await getFirebaseCerts();
  if (!certs[header.kid]) return null;
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  if (!verifier.verify(certs[header.kid], Buffer.from(parts[2], "base64url"))) return null;
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== `https://securetoken.google.com/${PROJECT_ID}` ||
      claims.aud !== PROJECT_ID || claims.exp <= now || claims.iat > now ||
      claims.auth_time > now || typeof claims.sub !== "string" || !claims.sub ||
      (!allowUnverified && !claims.email_verified) || typeof claims.email !== "string") return null;
  return { uid: claims.sub, email: claims.email.toLowerCase() };
}

async function requireAdmin(user) {
  const rows = await supabase(`admins?select=email,is_super,college,college_location&email=eq.${encodeURIComponent(user.email)}&limit=1`);
  if (!rows?.length) return null;
  return rows[0];
}

function newCode() {
  const bytes = crypto.randomBytes(6);
  let result = "";
  for (const byte of bytes) result += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return result;
}

function requestIp(req) {
  const forwarded = req.headers["x-vercel-forwarded-for"] || req.headers["x-real-ip"] || req.headers["x-forwarded-for"];
  let candidate = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  candidate = typeof candidate === "string" && candidate.trim() ? candidate.split(",")[0].trim() : req.socket?.remoteAddress;
  if (typeof candidate !== "string") return null;
  if (candidate.startsWith("[") && candidate.includes("]")) candidate = candidate.slice(1, candidate.indexOf("]"));
  if (net.isIP(candidate)) return candidate;
  const ipv4WithPort = candidate.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/)?.[1];
  return ipv4WithPort && net.isIP(ipv4WithPort) === 4 ? ipv4WithPort : null;
}

function limited(key) {
  const now = Date.now();
  const entry = locationRate.get(key);
  if (!entry || now - entry.start > 60_000) {
    locationRate.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  if (locationRate.size > 10_000) {
    for (const [candidate, value] of locationRate) {
      if (now - value.start > 60_000) locationRate.delete(candidate);
    }
  }
  return entry.count > 30;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return reply(res, 405, { error: "Use POST." });
  const body = req.body || {};
  const action = body.action;

  try {
    if (action === "validate-code") {
      const ip = String(requestIp(req) || "unknown");
      if (limited(ip)) return reply(res, 429, { error: "Too many code attempts. Wait a minute and try again." });
      const code = String(body.code || "").trim().toUpperCase();
      if (!CODE_RE.test(code)) return reply(res, 400, { error: "Enter a 6-character code using A–Z and 0–9." });
      const rows = await supabase(`exam_access_codes?select=code,exam_id,created_by_admin_email,college_snapshot,college_location_snapshot,is_active,used_by,exam:exams!inner(id,title,is_active)&code=eq.${code}&limit=1`);
      const row = rows?.[0];
      if (!row || !row.is_active || !row.exam?.is_active) return reply(res, 404, { error: "That code is invalid or the exam is closed." });
      return reply(res, 200, {
        examId: row.exam_id,
        examTitle: row.exam.title,
        college: row.college_snapshot,
        collegeLocation: row.college_location_snapshot,
      });
    }

    const user = await authenticatedUser(req, action === "save-profile" || action === "get-profile");
    if (!user) return reply(res, 401, { error: "Sign in with your verified account to continue." });

    if (action === "get-profile") {
      const profiles = await supabase(`student_profiles?select=uid,email,name,roll_number,phone,father_name,father_phone,college,college_location,requested_role,is_approved,updated_at&uid=eq.${encodeURIComponent(user.uid)}&limit=1`);
      return reply(res, 200, { profile: profiles?.[0] || null });
    }

    if (action === "save-profile") {
      const profile = body.profile && typeof body.profile === "object" ? body.profile : {};
      if (String(profile.email || "").toLowerCase() !== user.email) return reply(res, 403, { error: "The profile email must match your signed-in account." });
      const saved = await supabase("rpc/save_exam_profile", {
        method: "POST",
        body: JSON.stringify({ p_uid: user.uid, p_email: user.email, p_profile: profile }),
      });
      const savedProfile = Array.isArray(saved) ? saved[0] : saved;
      const college = String(savedProfile?.college || profile.college || "").trim();
      const collegeLocation = String(savedProfile?.college_location || profile.college_location || "").trim();
      if (college || collegeLocation) {
        const existingAdmin = await requireAdmin(user);
        if (existingAdmin) {
          await supabase(`admins?email=eq.${encodeURIComponent(user.email)}`, {
            method: "PATCH",
            body: JSON.stringify({
              ...(college ? { college } : {}),
              ...(collegeLocation ? { college_location: collegeLocation } : {}),
            }),
          });
        }
      }
      return reply(res, 200, { profile: savedProfile });
    }

    if (action === "claim-code") {
      const code = String(body.code || "").trim().toUpperCase();
      if (!CODE_RE.test(code)) return reply(res, 400, { error: "Invalid code." });
      const profiles = await supabase(`student_profiles?select=uid,is_approved&uid=eq.${encodeURIComponent(user.uid)}&limit=1`);
      if (!profiles?.[0]?.is_approved) return reply(res, 403, { error: "Your account is waiting for head-admin approval." });
      const eligible = await supabase(`exam_access_codes?select=code,is_active,exam:exams!inner(is_active)&code=eq.${code}&limit=1`);
      if (!eligible?.[0]?.is_active || !eligible[0].exam?.is_active) return reply(res, 409, { error: "This code has already been used or the exam is closed." });
      const claimed = await supabase(`exam_access_codes?code=eq.${code}&is_active=eq.true&used_by=is.null`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ used_by: user.uid, used_at: new Date().toISOString() }),
      });
      if (claimed?.length) return reply(res, 200, { claimed: true });
      const existing = await supabase(`exam_access_codes?select=used_by,is_active,exam:exams!inner(is_active)&code=eq.${code}&limit=1`);
      if (existing?.[0]?.used_by === user.uid && existing[0].is_active && existing[0].exam?.is_active) {
        return reply(res, 200, { claimed: true, resumed: true });
      }
      return reply(res, 409, { error: "This code has already been used or the exam is closed." });
    }

    if (action === "create-codes") {
      const admin = await requireAdmin(user);
      if (!admin) return reply(res, 403, { error: "Approved admins only." });
      const examId = String(body.examId || "");
      const quantity = Number(body.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) {
        return reply(res, 400, { error: "Choose a quantity between 1 and 10,000." });
      }
      let college = admin.college;
      let collegeLocation = admin.college_location;
      if (!college || !collegeLocation) {
        const profiles = await supabase(`student_profiles?select=college,college_location&uid=eq.${encodeURIComponent(user.uid)}&limit=1`);
        const prof = profiles?.[0];
        if (prof) {
          college = college || prof.college || null;
          collegeLocation = collegeLocation || prof.college_location || null;
          if (college || collegeLocation) {
            await supabase(`admins?email=eq.${encodeURIComponent(user.email)}`, {
              method: "PATCH",
              body: JSON.stringify({
                ...(college ? { college } : {}),
                ...(collegeLocation ? { college_location: collegeLocation } : {}),
              }),
            });
          }
        }
      }
      if (!college || !collegeLocation) {
        return reply(res, 400, { error: "Your admin profile needs a college name and location before codes can be created." });
      }
      const exams = await supabase(`exams?select=id,title,is_active,created_by&id=eq.${encodeURIComponent(examId)}&limit=1`);
      const exam = exams?.[0];
      if (!exam || !exam.is_active) return reply(res, 409, { error: "Select an active exam." });
      if (user.email !== HEAD_ADMIN && exam.created_by?.toLowerCase() !== user.email) {
        return reply(res, 403, { error: "You can create codes only for exams you own." });
      }
      const generated = new Set();
      const createdCodes = new Set();
      for (let attempt = 0; attempt < 6 && createdCodes.size < quantity; attempt += 1) {
        const values = [];
        while (values.length < quantity - createdCodes.size) {
          const code = newCode();
          if (!generated.has(code)) {
            generated.add(code);
            values.push({ code, exam_id: exam.id, created_by_admin_email: user.email, college_snapshot: college, college_location_snapshot: collegeLocation });
          }
        }
        for (let start = 0; start < values.length; start += 500) {
          const created = await supabase("exam_access_codes?on_conflict=code", {
            method: "POST",
            headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
            body: JSON.stringify(values.slice(start, start + 500)),
          });
          for (const item of created || []) createdCodes.add(item.code);
        }
      }
      if (createdCodes.size !== quantity) throw new Error("Could not create the requested number of unique codes. Please try again.");
      return reply(res, 200, { codes: [...createdCodes], count: createdCodes.size });
    }

    if (action === "approve-profile") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can approve registrations." });
      const uid = String(body.uid || "");
      const role = body.role === "admin" ? "admin" : "student";
      if (!uid) return reply(res, 400, { error: "Missing account id." });
      await supabase("rpc/approve_exam_registration", {
        method: "POST",
        body: JSON.stringify({ p_uid: uid, p_role: role, p_head_email: user.email }),
      });
      return reply(res, 200, { approved: true, role });
    }

    if (action === "admin-students") {
      const admin = await requireAdmin(user);
      if (!admin) return reply(res, 403, { error: "Approved admins only." });
      const select = user.email === HEAD_ADMIN
        ? "uid,email,name,roll_number,college,is_approved,requested_role,college_location"
        : "uid,email,name,roll_number,college,is_approved,requested_role";
      const rows = await supabase(`student_profiles?select=${select}&order=name.asc`);
      return reply(res, 200, { students: (rows || []).filter((row) => user.email === HEAD_ADMIN || row.college === admin.college) });
    }

    if (action === "delete-profile") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can delete profiles." });
      const uid = String(body.uid || "");
      if (!uid) return reply(res, 400, { error: "Missing account id." });
      await supabase(`student_profiles?uid=eq.${encodeURIComponent(uid)}`, { method: "DELETE" });
      return reply(res, 200, { deleted: true });
    }

    if (action === "admin-list") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can manage admins." });
      const rows = await supabase("admins?select=email,is_super,college,college_location,created_at,added_by&order=created_at.asc");
      return reply(res, 200, { admins: rows || [] });
    }

    if (action === "add-admin") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can manage admins." });
      const email = String(body.email || "").trim().toLowerCase();
      const college = String(body.college || "").trim();
      const collegeLocation = String(body.collegeLocation || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !college || !collegeLocation) return reply(res, 400, { error: "Enter a valid email, college name, and college location." });
      await supabase("admins", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ email, is_super: false, college, college_location: collegeLocation, added_by: user.email }) });
      return reply(res, 200, { saved: true });
    }

    if (action === "remove-admin" || action === "set-admin-super" || action === "set-admin-location") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can manage admins." });
      const email = String(body.email || "").trim().toLowerCase();
      if (!email) return reply(res, 400, { error: "Missing admin email." });
      if (email === HEAD_ADMIN && action !== "set-admin-location") {
        return reply(res, 400, { error: "The head admin account cannot be changed here." });
      }
      const target = `admins?email=eq.${encodeURIComponent(email)}`;
      if (action === "remove-admin") await supabase(target, { method: "DELETE" });
      else if (action === "set-admin-super") await supabase(target, { method: "PATCH", body: JSON.stringify({ is_super: body.isSuper === true }) });
      else await supabase(target, { method: "PATCH", body: JSON.stringify({ college_location: String(body.collegeLocation || "").trim() || null }) });
      return reply(res, 200, { saved: true });
    }

    if (action === "submit-exam") {
      const code = String(body.code || "").trim().toUpperCase();
      if (!CODE_RE.test(code)) return reply(res, 400, { error: "Invalid exam code." });
      const profiles = await supabase(`student_profiles?select=uid,email,name,roll_number,phone,father_name,father_phone,college,is_approved&uid=eq.${encodeURIComponent(user.uid)}&limit=1`);
      const profile = profiles?.[0];
      if (!profile?.is_approved) return reply(res, 403, { error: "Your account is not approved." });
      const codes = await supabase(`exam_access_codes?select=code,exam_id,used_by,is_active,college_snapshot,exam:exams!inner(id,title,is_active)&code=eq.${code}&limit=1`);
      const access = codes?.[0];
      if (!access || !access.is_active || !access.exam?.is_active || access.used_by !== user.uid) {
        return reply(res, 403, { error: "This code is not active for your account." });
      }
      if (String(body.examId) !== access.exam_id) return reply(res, 403, { error: "The code does not match this exam." });
      const location = body.location || {};
      const lat = Number(location.latitude);
      const lon = Number(location.longitude);
      const accuracy = Number(location.accuracy);
      const capturedAt = new Date(location.capturedAt);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180 ||
          !Number.isFinite(accuracy) || accuracy < 0 || Number.isNaN(capturedAt.getTime())) {
        return reply(res, 400, { error: "Valid location permission and coordinates are required to submit." });
      }
      const questions = await supabase(`exam_questions?select=id,correct_answer,marks&exam_id=eq.${encodeURIComponent(access.exam_id)}&order=sort_order.asc`);
      const rawAnswers = body.answers && typeof body.answers === "object" ? body.answers : {};
      const questionIds = new Set((questions || []).map((question) => question.id));
      const answers = Object.fromEntries(Object.entries(rawAnswers).filter(([key, value]) => questionIds.has(key) && typeof value === "string"));
      let score = 0;
      let total = 0;
      let correct = 0;
      let attempted = 0;
      for (const question of questions || []) {
        const marks = Number(question.marks) || 0;
        total += marks;
        if (answers[question.id] !== undefined && answers[question.id] !== "") {
          attempted += 1;
          if (answers[question.id] === question.correct_answer) { score += marks; correct += 1; }
        }
      }
      const candidate = {
        student_name: profile.name,
        roll_number: profile.roll_number,
        student_phone: profile.phone,
        father_name: profile.father_name,
        father_phone: profile.father_phone,
        college: access.college_snapshot || profile.college,
      };
      const attemptedAnswers = answers;
      const violations = Math.max(0, Math.min(1000, Number(body.violations) || 0));
      const timeUsed = Math.max(0, Math.min(86_400, Number(body.timeUsedSeconds) || 0));
      const submission = {
        exam_id: access.exam_id,
        user_id: user.uid,
        ...candidate,
        answers: attemptedAnswers,
        student_answers: { __candidate__: candidate, ...attemptedAnswers },
        score,
        total_marks: total,
        violations,
        time_used_seconds: timeUsed,
        status: "completed",
        submitted_at: new Date().toISOString(),
        exam_title: access.exam.title,
        exam_code: code,
      };
      const result = await supabase("rpc/submit_exam_with_location", {
        method: "POST",
        body: JSON.stringify({
          p_submission: submission,
          p_location: { latitude: lat, longitude: lon, accuracy, capturedAt: capturedAt.toISOString() },
          p_ip_address: requestIp(req),
          p_device_token: typeof body.deviceToken === "string" ? body.deviceToken.slice(0, 128) : null,
        }),
      });
      const saved = Array.isArray(result) ? result[0] : result;
      return reply(res, 200, { submission: saved, score, total, correct, attempted });
    }

    if (action === "get-location") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can view exam locations." });
      const submissionId = String(body.submissionId || "");
      if (!submissionId) return reply(res, 400, { error: "Missing submission id." });
      const rows = await supabase(`exam_locations?select=submission_id,latitude,longitude,accuracy_m,captured_at,ip_address,device_token,exam_id&submission_id=eq.${encodeURIComponent(submissionId)}&limit=1`);
      return reply(res, 200, { location: rows?.[0] || null });
    }

    if (action === "admin-exam-submissions") {
      const admin = await requireAdmin(user);
      if (!admin) return reply(res, 403, { error: "Approved admins only." });
      const examId = String(body.examId || "");
      const exams = await supabase(`exams?select=id,created_by&id=eq.${encodeURIComponent(examId)}&limit=1`);
      const exam = exams?.[0];
      if (!exam) return reply(res, 404, { error: "Exam not found." });
      if (user.email !== HEAD_ADMIN && exam.created_by?.toLowerCase() !== user.email) {
        return reply(res, 403, { error: "You can view submissions only for exams you own." });
      }
      const codes = await supabase(`exam_access_codes?select=code,created_by_admin_email&exam_id=eq.${encodeURIComponent(examId)}`);
      const owners = [...new Set((codes || []).map((row) => String(row.created_by_admin_email || "").toLowerCase()).filter(Boolean))].sort();
      const ownerEmail = user.email === HEAD_ADMIN
        ? String(body.ownerEmail || "").trim().toLowerCase()
        : user.email;
      if (ownerEmail && !owners.includes(ownerEmail)) return reply(res, 200, { submissions: [], ownerEmails: owners });
      const codeOwners = new Map((codes || [])
        .filter((row) => !ownerEmail || String(row.created_by_admin_email || "").toLowerCase() === ownerEmail)
        .map((row) => [row.code, String(row.created_by_admin_email || "").toLowerCase()]));
      const submissions = [];
      let offset = 0;
      for (let page = 0; page < 20; page += 1) {
        const batch = await supabase(`exam_submissions?select=*&exam_id=eq.${encodeURIComponent(examId)}&order=submitted_at.desc`, {
          headers: { Range: `${offset}-${offset + 999}` },
        });
        for (const row of batch || []) {
          const owner = row.exam_code ? codeOwners.get(row.exam_code) : null;
          if (owner) {
            submissions.push({ ...row, code_owner_email: owner });
          } else if (user.email === HEAD_ADMIN && !ownerEmail && !row.exam_code) {
            submissions.push({ ...row, code_owner_email: null });
          }
        }
        if (!batch || batch.length < 1000) break;
        offset += batch.length;
      }
      return reply(res, 200, { submissions, ownerEmails: user.email === HEAD_ADMIN ? owners : [user.email] });
    }

    if (action === "delete-exam-submissions") {
      if (user.email !== HEAD_ADMIN) return reply(res, 403, { error: "Only the head admin can delete exam submissions." });
      if (body.submissionId) {
        await supabase(`exam_submissions?id=eq.${encodeURIComponent(String(body.submissionId))}`, { method: "DELETE" });
      } else if (body.examId) {
        await supabase(`exam_submissions?exam_id=eq.${encodeURIComponent(String(body.examId))}`, { method: "DELETE" });
      } else {
        return reply(res, 400, { error: "Choose a submission or exam." });
      }
      return reply(res, 200, { deleted: true });
    }

    return reply(res, 400, { error: "Unknown action." });
  } catch (error) {
    const status = Number(error.status) || 500;
    console.error("secure API error", action, error.message);
    return reply(res, status >= 400 && status < 600 ? status : 500, {
      error: status === 500 ? "The request could not be completed." : error.message,
    });
  }
};
