import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import SphnHeader from "@/components/SphnHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { secureRequest } from "@/lib/secureApi";
import { useAuth } from "@/lib/useAuth";
import { signOut } from "@/lib/firebase";

interface CodeDetails {
  examId: string;
  examTitle: string;
  college: string;
  collegeLocation: string | null;
}

interface CodeDraft { code: string; details: CodeDetails; }
const CODE_DRAFT_KEY = "quiz:code-draft";
function readCodeDraft(): CodeDraft | null {
  try {
    const raw = sessionStorage.getItem(CODE_DRAFT_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw) as CodeDraft;
    if (!/^[A-Z0-9]{6}$/.test(draft.code) || !draft.details?.examId || !draft.details?.examTitle || !draft.details?.college) { sessionStorage.removeItem(CODE_DRAFT_KEY); return null; }
    return draft;
  } catch { return null; }
}

interface LocationCapture {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: string;
}

function getLocation(): Promise<LocationCapture> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser cannot provide location. Please use a browser with location support."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        capturedAt: new Date(position.timestamp).toISOString(),
      }),
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          reject(new Error("Location permission is required. Allow location for this site in your browser settings, then try again."));
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          reject(new Error("Your device could not determine its location. Turn on Location Services and try again."));
        } else {
          reject(new Error("Location took too long. Check Location Services and try again."));
        }
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

export default function CodeEntry() {
  const [, navigate] = useLocation();
  const { user, isAdmin } = useAuth();
  const [code, setCode] = useState(() => readCodeDraft()?.code ?? "");
  const [details, setDetails] = useState<CodeDetails | null>(() => readCodeDraft()?.details ?? null);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!details || !navigator.permissions) return;
    let cancelled = false;
    navigator.permissions.query({ name: "geolocation" as PermissionName }).then((p) => { if (!cancelled) setPermissionGranted(p.state === "granted"); }).catch(() => {});
    return () => { cancelled = true; };
  }, [details]);

  async function checkCode(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const normalizedCode = code.trim().toUpperCase();
      const result = await secureRequest<CodeDetails>("validate-code", { code: normalizedCode });
      setDetails(result);
      sessionStorage.setItem(CODE_DRAFT_KEY, JSON.stringify({ code: normalizedCode, details: result }));
      try {
        const permission = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
        setPermissionGranted(permission?.state === "granted");
      } catch {
        setPermissionGranted(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to check that code.");
    } finally {
      setBusy(false);
    }
  }

  async function continueWithLocation() {
    if (!details) return;
    setError(null);
    setBusy(true);
    try {
      const location = await getLocation();
      sessionStorage.setItem("quiz:access", JSON.stringify({ ...details, code: code.trim().toUpperCase(), location }));
      sessionStorage.removeItem(CODE_DRAFT_KEY);
      let deviceToken = localStorage.getItem("quiz:device-token");
      if (!deviceToken) {
        deviceToken = crypto.randomUUID();
        localStorage.setItem("quiz:device-token", deviceToken);
      }
      if (user) navigate("/exams");
      else navigate("/login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Location is required to continue.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f0f4f8]">
      <SphnHeader
        subtitle="Exam Access"
        rightSlot={
          user ? (
            <div className="flex items-center gap-2">
              {isAdmin && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs bg-white/10 border-white/20 text-white hover:bg-white/20"
                  onClick={() => navigate("/admin")}
                >
                  Admin
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs bg-white/10 border-white/20 text-white hover:bg-white/20"
                onClick={() => navigate("/complete-profile")}
              >
                Profile
              </Button>
              <button
                type="button"
                onClick={() => signOut()}
                className="text-[11px] text-white/80 hover:text-white underline"
              >
                Sign out
              </button>
            </div>
          ) : undefined
        }
      />
      <main className="flex-1 px-4 py-10 max-w-lg w-full mx-auto">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6 sm:p-8">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-800 flex items-center justify-center text-xl mb-4">⌑</div>
          <h1 className="text-xl font-bold text-slate-900">Enter your exam code</h1>
          <p className="text-sm text-slate-500 mt-1 mb-6">Use the 6-character code provided by your college.</p>

          {!details ? (
            <form onSubmit={checkCode} className="space-y-4">
              <label htmlFor="exam-code" className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">Exam code</label>
              <Input
                id="exam-code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase())}
                placeholder="J4GAN2"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                maxLength={6}
                required
                className="h-14 text-center font-mono text-2xl tracking-[0.35em] uppercase"
                data-testid="input-exam-code"
              />
              {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>}
              <Button type="submit" disabled={busy || code.length !== 6} className="w-full h-12 bg-[#1e3a8a] text-white font-semibold">
                {busy ? "Checking code…" : "Continue"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => navigate("/login")} className="w-full text-sm">
                Sign in or register
              </Button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4 space-y-2">
                <div><div className="text-[11px] text-slate-500 uppercase">Exam</div><div className="font-semibold text-slate-900">{details.examTitle}</div></div>
                <div><div className="text-[11px] text-slate-500 uppercase">College</div><div className="font-medium text-slate-800">{details.college}</div></div>
                {details.collegeLocation && <div><div className="text-[11px] text-slate-500 uppercase">College location</div><div className="text-sm text-slate-700">{details.collegeLocation}</div></div>}
              </div>
              <p className="text-sm text-slate-600">
                {permissionGranted
                  ? "Confirm your current location to continue."
                  : "Location permission is required before this exam can open. Your coordinates and browser-reported accuracy will be saved with your result and visible only to the head admin."}
              </p>
              {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>}
              <Button onClick={continueWithLocation} disabled={busy} className="w-full h-12 bg-[#1e3a8a] text-white font-semibold">
                {busy ? "Getting location…" : permissionGranted ? "Continue" : "Allow location & continue"}
              </Button>
              <Button variant="ghost" onClick={() => { sessionStorage.removeItem(CODE_DRAFT_KEY); setDetails(null); setError(null); }} className="w-full">Use a different code</Button>
            </div>
          )}
          <div className="mt-6 pt-4 border-t text-[11px] leading-relaxed text-slate-400">
            This page needs device location permission. If you block it, enable location for this site in your browser settings and retry. The browser cannot turn on device Location Services for you.
          </div>
        </div>
      </main>
    </div>
  );
}
