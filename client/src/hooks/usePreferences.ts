import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { UserPreferences, InsertUserPreferences } from "@shared/schema";
import { useEffect } from "react";

export function usePreferences() {
  const query = useQuery<{ preferences: UserPreferences }>({
    queryKey: ["/api/preferences"],
  });

  useEffect(() => {
    // Keep clinical light studio theme cleanly active across the app
    document.documentElement.classList.remove("glass-theme");

    const prefs = query.data?.preferences;
    if (prefs) {
      const soundOn = prefs.soundEnabled !== 0;
      try {
        localStorage.setItem("kora.sound.on", JSON.stringify(soundOn));
      } catch {
        // ignore storage restrictions
      }
      if ((window as { SiteSound?: { setOn: (on: boolean) => void } }).SiteSound?.setOn) {
        (window as { SiteSound?: { setOn: (on: boolean) => void } }).SiteSound!.setOn(soundOn);
      }
    }
  }, [query.data]);

  return query;
}

export function useUpdatePreferences() {
  return useMutation({
    mutationFn: async (data: Partial<InsertUserPreferences>) => {
      return apiRequest("POST", "/api/preferences", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/preferences"] });
    },
  });
}
