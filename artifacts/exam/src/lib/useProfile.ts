import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/lib/useAuth";
import { secureRequest } from "@/lib/secureApi";

export interface StudentProfile {
  uid: string;
  email: string;
  name: string;
  roll_number: string;
  phone: string;
  father_name: string;
  father_phone: string;
  college: string;
  is_approved: boolean;
  requested_role: "student" | "admin";
  college_location: string | null;
  completed_at?: string;
  updated_at?: string;
}

export interface ProfileState {
  loading: boolean;
  profile: StudentProfile | null;
  refresh: () => Promise<void>;
}

export function useProfile(): ProfileState {
  const { loading: authLoading, user } = useAuth();
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!user) {
      setProfile(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { profile: data } = await secureRequest<{ profile: StudentProfile | null }>("get-profile");
      setProfile(data);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn("profile lookup failed:", error instanceof Error ? error.message : error);
      setProfile(null);
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    if (authLoading) return;
    refresh();
  }, [authLoading, refresh]);

  return { loading: authLoading || loading, profile, refresh };
}

export async function saveProfile(p: StudentProfile) {
  try {
    await secureRequest("save-profile", { profile: p });
    return { error: null };
  } catch (error) {
    return { error: { message: error instanceof Error ? error.message : "Unable to save profile." } };
  }
}
