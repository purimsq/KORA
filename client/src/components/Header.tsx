import { Link, useLocation } from "wouter";
import { Brain, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OnlineStatus } from "./OnlineStatus";

export function Header() {
  const [location] = useLocation();

  if (location.startsWith("/study/")) {
    return null;
  }

  return (
    <header className="sticky top-0 z-50 h-16 bg-background/90 backdrop-blur-md border-b border-border/50">
      <div className="max-w-7xl mx-auto px-6 lg:px-10 h-full flex items-center justify-between gap-4">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-foreground hover:opacity-85 transition-opacity"
          data-testid="link-home"
        >
          <div className="w-8 h-8 rounded-xl bg-primary/10 flex items-center justify-center">
            <Brain className="w-5 h-5 text-primary" data-testid="icon-logo" />
          </div>
          <span className="text-xl font-bold tracking-tight text-foreground">KORA</span>
        </Link>

        <div className="flex items-center gap-3 sm:gap-4">
          <OnlineStatus compact={false} showWhenOnline />

          <Link href="/settings" data-testid="link-settings">
            <Button
              variant={location === "/settings" ? "secondary" : "ghost"}
              size="sm"
              className="gap-1.5 rounded-full h-8 px-3.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" data-testid="icon-settings" />
              <span>Preferences</span>
            </Button>
          </Link>
        </div>
      </div>
    </header>
  );
}
