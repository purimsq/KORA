import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Volume2, VolumeX, Trash2 } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { FontSelector } from "@/components/FontSelector";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { usePreferences, useUpdatePreferences } from "@/hooks/usePreferences";
import { queryClient } from "@/lib/queryClient";
import { ANATOMY_MODULES } from "@/anatomy/modules";

export default function SettingsPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { data, isLoading } = usePreferences();
  const updatePreferences = useUpdatePreferences();

  const [theme, setTheme] = useState<"default" | "glass">("default");
  const [fontFamily, setFontFamily] = useState("sans");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (data?.preferences) {
      setTheme(data.preferences.theme as "default" | "glass");
      setFontFamily(data.preferences.fontFamily);
      setSoundEnabled(data.preferences.soundEnabled !== 0);
    }
  }, [data]);

  const handleThemeToggle = (isGlass: boolean) => {
    const newTheme = isGlass ? "glass" : "default";
    setTheme(newTheme);
    updatePreferences.mutate(
      { theme: newTheme, fontFamily, soundEnabled: soundEnabled ? 1 : 0 },
      {
        onSuccess: () => {
          toast({
            title: "Theme Updated",
            description: `Switched to ${isGlass ? "Obsidian Dark" : "Clinical Light"} mode.`,
          });
        },
      }
    );
  };

  const handleFontChange = (font: string) => {
    setFontFamily(font);
    updatePreferences.mutate(
      { theme, fontFamily: font, soundEnabled: soundEnabled ? 1 : 0 },
      {
        onSuccess: () => {
          toast({ title: "Font Updated" });
        },
      }
    );
  };

  const handleSoundToggle = (checked: boolean) => {
    setSoundEnabled(checked);
    try {
      localStorage.setItem("kora.sound.on", JSON.stringify(checked));
    } catch {
      // ignore
    }
    updatePreferences.mutate(
      { theme, fontFamily, soundEnabled: checked ? 1 : 0 },
      {
        onSuccess: () => {
          toast({
            title: checked ? "Audio Feedback On" : "Audio Feedback Muted",
          });
        },
      }
    );
  };

  const handleResetAllProgress = async () => {
    setResetting(true);
    try {
      await Promise.all(
        ANATOMY_MODULES.map((m) =>
          fetch(`/api/progress/${encodeURIComponent(m.id)}`, { method: "DELETE" })
        )
      );
      for (const m of ANATOMY_MODULES) {
        try {
          localStorage.removeItem(`kora.progress.${m.id}`);
        } catch {
          // ignore
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/progress/summary"] });
      toast({
        title: "Study Progress Reset",
        description: "All spaced-repetition memory and quiz scores have been cleared.",
      });
    } catch {
      toast({
        title: "Reset Failed",
        description: "Unable to clear local database right now.",
        variant: "destructive",
      });
    } finally {
      setResetting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <main className="min-h-[calc(100vh-3.5rem)] bg-background">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocation("/")}
            className="mb-3 -ml-2 gap-1.5 text-muted-foreground"
            data-testid="button-back"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Systems
          </Button>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Preferences
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Appearance, study audio, local progress, and 3D model licenses.
          </p>
        </div>

        <Separator />

        <section className="space-y-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
            Appearance
          </h2>
          <ThemeToggle isGlass={theme === "glass"} onToggle={handleThemeToggle} />
        </section>

        <Separator />

        <section className="space-y-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
            Typography
          </h2>
          <FontSelector selectedFont={fontFamily} onFontChange={handleFontChange} />
        </section>

        <Separator />

        <section className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-medium text-sm text-foreground">
              {soundEnabled ? <Volume2 className="w-4 h-4 text-primary" /> : <VolumeX className="w-4 h-4 text-muted-foreground" />}
              <span>Study Sound Effects</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Subtle chimes on correct answers, streaks, and completions.
            </p>
          </div>
          <Switch checked={soundEnabled} onCheckedChange={handleSoundToggle} />
        </section>

        <Separator />

        <section className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="font-medium text-sm text-foreground">Reset All Learning Data</div>
            <p className="text-xs text-muted-foreground">
              Clear FSRS spaced-repetition intervals and scores stored in local SQLite.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={resetting}
            onClick={handleResetAllProgress}
            className="gap-1.5 text-destructive border-destructive/30 hover:bg-destructive/10"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {resetting ? "Clearing..." : "Reset All"}
          </Button>
        </section>

        <Separator />

        <section className="space-y-2 text-xs text-muted-foreground leading-relaxed pb-8">
          <h2 className="text-xs font-mono uppercase tracking-wider text-foreground">
            Open Licenses & 3D Model Credits
          </h2>
          <p>
            Interactive 3D anatomical models originate from{" "}
            <a href="https://github.com/Z-Anatomy/The-blend" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
              Z-Anatomy
            </a>{" "}
            based on{" "}
            <a href="https://dbarchive.biosciencedbc.jp/en/bodyparts3d/desc.html" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
              BodyParts3D
            </a>{" "}
            © The Database Center for Life Science (CC BY-SA 4.0). Female pelvic organ models in Visceral Organs originate from the{" "}
            <a href="https://humanatlas.io/3d-reference-library" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
              HuBMAP Human Reference Atlas 3D Reference Object Library
            </a>{" "}
            (CC BY 4.0).
          </p>
          <p>
            Interactive 3D engine architecture adapted under MIT License (originally created by SampleSize_1), powered locally by Three.js (MIT) and ts-fsrs (MIT).
          </p>
        </section>
      </div>
    </main>
  );
}
