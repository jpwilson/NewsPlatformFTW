import { useState } from "react";
import { Redirect } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { NavigationBar } from "@/components/navigation-bar";
import { useAuth } from "@/hooks/use-auth";
import { returnPath } from "@/lib/return-path";
import { supabase } from "@/lib/supabase";

export default function AuthPage() {
  const { user } = useAuth();
  const [error, setError] = useState("");

  // Already signed in: back to the page they came from.
  if (user) return <Redirect to={returnPath()} replace />;

  const handleGoogleSignIn = async () => {
    try {
      // Add debug logs to see what's happening
      console.log("Initiating Google sign-in from:", window.location.origin);

      // Use a consistent path for both environments
      const redirectTo = `${window.location.origin}/auth-callback`;

      console.log("Setting redirect URL to:", redirectTo);

      // Proceed with OAuth sign-in
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          scopes: "email profile",
          queryParams: {
            prompt: "select_account",
            access_type: "offline",
          },
        },
      });

      if (error) {
        console.error("Error signing in with Google:", error);
        setError(error.message);
      } else {
        console.log("OAuth initiated successfully");
      }
    } catch (err) {
      console.error("Unexpected error during Google sign-in:", err);
      setError("An unexpected error occurred");
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <NavigationBar />
      <div className="grid lg:grid-cols-2 h-[calc(100vh-64px)]">
        <div className="flex items-center justify-center p-4">
          <Card className="w-full max-w-md">
            <CardContent className="space-y-4 pt-6 text-center">
              <h2 className="text-xl font-semibold">Sign in or join free</h2>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="w-full flex items-center justify-center gap-2 bg-white border border-gray-300 text-gray-700 py-3 px-4 rounded-md hover:bg-gray-50 shadow-sm"
              >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                width="20"
                height="20"
              >
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
                Continue with Google
              </button>
              {error && <p className="text-sm text-red-500">{error}</p>}
              <p className="text-sm text-muted-foreground">
                New here? This makes your account too.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="hidden lg:block bg-muted">
          <div className="h-full flex flex-col justify-center p-8">
            <h1 className="text-4xl font-bold mb-4">Welcome to NewsPlatform</h1>
            <p className="text-xl text-muted-foreground">
              Create channels, publish articles, and engage with a community of
              readers and writers. Share your stories with the world.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
