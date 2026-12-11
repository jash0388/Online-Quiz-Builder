import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import SphnHeader from "@/components/SphnHeader";
import { useAuth } from "@/lib/useAuth";
import { useProfile, saveProfile } from "@/lib/useProfile";
import { signOut } from "@/lib/firebase";

export default function CompleteProfile() {
  const [, navigate] = useLocation();
  const { loading: authLoading, user, isAdmin } = useAuth();
  const { loading: profileLoading, profile, refresh } = useProfile();
  const [name, setName] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [fatherPhone, setFatherPhone] = useState("");
  const [college, setCollege] = useState("");
  const [collegeLocation, setCollegeLocation] = useState("");
  const [requestedRole, setRequestedRole] = useState<"student" | "admin">("student");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  let codeCollege: string | null = null;
  try { codeCollege = JSON.parse(sessionStorage.getItem("quiz:access") || "null")?.college ?? null; } catch { codeCollege = null; }

  useEffect(() => {
    if (authLoading) return;
    if (!user) { navigate("/"); return; }
  }, [authLoading, user, navigate]);

  useEffect(() => {
    if (profileLoading) return;
    if (profile) {
      setName(profile.name);
      setRollNumber(profile.roll_number);
      setPhone(profile.phone);
      setFatherName(profile.father_name);
      setFatherPhone(profile.father_phone);
      setCollege(profile.college);
      setCollegeLocation(profile.college_location ?? "");
      setRequestedRole(profile.requested_role ?? "student");
    } else if (user?.displayName) {
      setName(user.displayName);
      try {
        const access = JSON.parse(sessionStorage.getItem("quiz:access") || "null");
        if (access?.college) setCollege(access.college);
      } catch { /* ignore an empty or stale code session */ }
    }
  }, [profileLoading, profile, user]);

  function validatePhone(p: string): boolean {
    return /^\+?\d{7,15}$/.test(p.replace(/[\s-]/g, ""));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!user) { navigate("/"); return; }
    if (!name.trim() || !rollNumber.trim() || !phone.trim() || !fatherName.trim() || !fatherPhone.trim() || !college.trim() || (requestedRole === "admin" && !collegeLocation.trim())) {
      setError("Please fill in all fields.");
      return;
    }
    if (!validatePhone(phone) || !validatePhone(fatherPhone)) {
      setError("Phone numbers must be 7–15 digits.");
      return;
    }
    setBusy(true);
    setSubmitted(false);
    const { error: err } = await saveProfile({
      uid: user.uid,
      email: user.email ?? "",
      name: name.trim(),
      roll_number: rollNumber.trim(),
      phone: phone.trim(),
      father_name: fatherName.trim(),
      father_phone: fatherPhone.trim(),
      college: college.trim(),
      college_location: collegeLocation.trim() || null,
      requested_role: requestedRole,
      is_approved: profile?.is_approved ?? false,
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    await refresh();
    if (sessionStorage.getItem("quiz:access")) navigate("/exams");
    else setSubmitted(true);
  }

  if (authLoading || profileLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f0f4f8]">
        <div className="text-sm text-slate-500">Loading…</div>
      </div>
    );
  }

  const isFirstTime = !profile;

  return (
    <div className="min-h-screen flex flex-col bg-[#f0f4f8]">
      <SphnHeader
        subtitle={isFirstTime ? "Complete Your Profile" : "Edit Your Profile"}
        rightSlot={
          isAdmin ? (
            <Button size="sm" variant="outline" className="h-8 text-xs bg-white/10 border-white/20 text-white hover:bg-white/20" onClick={() => navigate("/admin")}>
              Admin
            </Button>
          ) : undefined
        }
      />

      <main className="flex-1 px-4 py-5 max-w-xl w-full mx-auto">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 px-5 py-6">
          <div className="mb-5">
            <h1 className="text-lg font-bold text-slate-900">
              {isFirstTime ? "Complete Your Profile" : "Edit Your Details"}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              {isFirstTime
                ? "Fill in your details to start taking tests. This is a one-time setup."
                : "Update any details that have changed."}
            </p>
            <p className="text-[11px] text-slate-400 mt-1.5">
              Signed in as <span className="font-medium text-slate-600">{user?.email}</span>
            </p>
            {user && !user.emailVerified && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mt-3">
                Verify your email using the link we sent. You can finish your profile now, but verified email and head-admin approval are required before using exam codes.
              </p>
            )}
          </div>

          {submitted ? (
            <div className="rounded-xl border border-green-200 bg-green-50 p-4 space-y-3" role="status">
              <p className="font-semibold text-green-900">
                {profile?.is_approved ? "Your profile has been updated." : "Your registration has been saved."}
              </p>
              <p className="text-sm text-green-800">
                {profile?.is_approved
                  ? "Enter your 6-character exam code on the home page to begin an exam."
                  : "The head admin will review your request. After approval, sign in, enter your 6-character exam code, and continue."}
              </p>
              <div className="flex gap-2">
                <Button type="button" onClick={() => navigate("/")} className="flex-1">Go to exam code</Button>
                {isAdmin && (
                  <Button type="button" variant="outline" onClick={() => navigate("/admin")} className="flex-1">Go to Admin</Button>
                )}
              </div>
            </div>
          ) : <form onSubmit={handleSubmit} className="space-y-4">
            {isFirstTime && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-700 mb-2">I am registering as</div>
                <div className="flex gap-2">
                  {(["student", "admin"] as const).map((role) => (
                    <button key={role} type="button" onClick={() => setRequestedRole(role)}
                      className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium capitalize ${requestedRole === role ? "border-blue-700 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-600"}`}>
                      {role === "student" ? "Student / user" : "College admin"}
                    </button>
                  ))}
                </div>
                {requestedRole === "admin" && <p className="text-xs text-slate-500 mt-2">Your request needs head-admin approval before you can create exam codes.</p>}
              </div>
            )}
            <Field label="Full Name" htmlFor="name" required>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your full name"
                className="h-12 rounded-xl text-base"
                data-testid="input-name"
              />
            </Field>

            <Field label="Roll Number / Username" htmlFor="roll" required>
              <Input
                id="roll"
                value={rollNumber}
                onChange={(e) => setRollNumber(e.target.value)}
                placeholder="e.g. 22B81A0501"
                className="h-12 rounded-xl text-base"
                data-testid="input-roll"
              />
            </Field>

            <Field label="Your Phone Number" htmlFor="phone" required>
              <Input
                id="phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="h-12 rounded-xl text-base"
                data-testid="input-phone"
              />
            </Field>

            <Field label="Father's / Guardian's Name" htmlFor="father-name" required>
              <Input
                id="father-name"
                value={fatherName}
                onChange={(e) => setFatherName(e.target.value)}
                placeholder="Full name"
                className="h-12 rounded-xl text-base"
                data-testid="input-father-name"
              />
            </Field>

            <Field label="Father's / Guardian's Phone" htmlFor="father-phone" required>
              <Input
                id="father-phone"
                type="tel"
                inputMode="tel"
                value={fatherPhone}
                onChange={(e) => setFatherPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="h-12 rounded-xl text-base"
                data-testid="input-father-phone"
              />
            </Field>

            <Field label="College" htmlFor="college" required>
              <Input id="college" value={college} onChange={(event) => setCollege(event.target.value)} placeholder="Your college name" className="h-12 rounded-xl text-base" readOnly={isFirstTime && requestedRole === "student" && !!codeCollege} />
            </Field>

            {(requestedRole === "admin" || !isFirstTime) && (
              <Field label="College address / location" htmlFor="college-location" required={requestedRole === "admin"}>
                <Input id="college-location" value={collegeLocation} onChange={(event) => setCollegeLocation(event.target.value)} placeholder="Campus address, town, district" className="h-12 rounded-xl text-base" />
              </Field>
            )}

            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                {error}
              </div>
            )}

            <div className="pt-1 space-y-2">
              <Button
                type="submit"
                disabled={busy}
                className="w-full h-12 rounded-xl bg-[#1e3a8a] hover:bg-[#1e40af] text-white font-bold text-base shadow-md"
                data-testid="button-save-profile"
              >
                {busy ? "Saving…" : isFirstTime ? "Save & Continue →" : "Save Changes"}
              </Button>
              {!isFirstTime && (
                <Button type="button" variant="outline" className="w-full h-12 rounded-xl" onClick={() => navigate("/exams")}>
                  Cancel
                </Button>
              )}
            </div>

            <button
              type="button"
              onClick={async () => { await signOut(); navigate("/"); }}
              className="text-xs text-slate-400 hover:text-slate-600 underline w-full text-center pt-1"
            >
              Sign out
            </button>
          </form>}
        </div>
      </main>
    </div>
  );
}

function Field({ label, htmlFor, required, children }: {
  label: string; htmlFor: string; required?: boolean; children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
        {label} {required && <span className="text-red-500">*</span>}
      </Label>
      {children}
    </div>
  );
}
