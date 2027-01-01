import { Switch, Route, Redirect, useLocation } from "wouter";
import { apiRequest, queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider } from "@/hooks/use-auth";
import { SelectedChannelProvider } from "@/hooks/use-selected-channel";
import { ThemeProvider } from "@/hooks/use-theme";
import { ProtectedRoute } from "./lib/protected-route";
import { AdminRouteGuard, ApiAccessRouteGuard } from "@/components/admin-route-guard";
import NotFound from "@/pages/not-found";
import HomePage from "@/pages/home-page";
import ArticlePage from "@/pages/article-page";
import { Analytics } from "@vercel/analytics/react";
import { HelmetProvider } from "react-helmet-async";
import { lazy, Suspense, useEffect } from "react";
import { PostHogProvider, usePostHog } from "@/lib/posthog";
import { useAuth } from "@/hooks/use-auth";
import { ScrollManager } from "@/lib/scroll-restoration";
import { useMyReactionsSync } from "@/lib/feed";
import { SearchLauncher } from "@/components/search/search-launcher";
import { MetaHead } from "@/components/meta-head";
import { APP_PAGES, appPageJsonLd } from "@/content/app-pages";

/** A route component that loads its page on demand (ProtectedRoute expects a plain component). */
function lazyPage(load: () => Promise<{ default: () => JSX.Element | null }>) {
  const Page = lazy(load);
  return function LazyPage() {
    return <Page />;
  };
}

// Writer and admin screens (TipTap editor, tables, docs) load on demand, so readers
// do not download them with every article.
const CreateArticle = lazyPage(() => import("@/pages/create-article"));
const CreateChannel = lazyPage(() => import("@/pages/create-channel"));
const EditArticle = lazyPage(() => import("@/pages/edit-article"));
const ManageSubscribersPage = lazyPage(() => import("@/pages/manage-subscribers"));
const AdminPage = lazyPage(() => import("@/pages/admin-page"));
const ApiKeysPage = lazyPage(() => import("@/pages/api-keys-page"));
const ApiDocsPage = lazyPage(() => import("@/pages/api-docs-page"));

// Reader pages other than home and article also load on demand (round 2: the main
// bundle carries only what the first screen of / and /articles/:id needs).
const AuthPage = lazyPage(() => import("@/pages/auth-page"));
const ChannelPage = lazyPage(() => import("@/pages/channel-page"));
const ChannelsPage = lazyPage(() => import("@/pages/channels-page"));
const AuthCallback = lazyPage(() => import("@/pages/auth-callback"));
const ProfilePage = lazyPage(() => import("@/pages/profile-page"));
const PrivacyPage = lazyPage(() => import("@/pages/privacy-page"));
const TermsPage = lazyPage(() => import("@/pages/terms-page"));
const AdvertisePage = lazyPage(() => import("@/pages/advertise-page"));
const PricingPage = lazyPage(() => import("@/pages/pricing-page"));
const MarketingRoutePage = lazy(() => import("@/pages/marketing-page"));
const TopicPage = lazyPage(() => import("@/pages/topic-page"));
const TopicsPage = lazyPage(() => import("@/pages/topics-page"));
const SearchPage = lazyPage(() => import("@/pages/search-page"));

/** Route factory for the prerendered marketing pages (content in content/marketing.ts). */
function marketingRoute(path: string) {
  return function MarketingRoute() {
    return <MarketingRoutePage path={path} />;
  };
}

/** Route component of a prerendered app page: the head tags of its static HTML, then the page. */
function prerenderedPage(path: string, Page: () => JSX.Element) {
  const page = APP_PAGES.find((p) => p.path === path)!;
  return function PrerenderedPage() {
    return (
      <>
        <MetaHead title={page.title} description={page.description} url={path} type="website" imageUrl="/og-share.jpg" jsonLd={appPageJsonLd(page)} />
        <Page />
      </>
    );
  };
}
const ApiDocsRoute = prerenderedPage("/api-docs", ApiDocsPage);
const PrivacyRoute = prerenderedPage("/privacy", PrivacyPage);
const TermsRoute = prerenderedPage("/terms", TermsPage);
const AdvertiseRoute = prerenderedPage("/advertise", AdvertisePage);
const PricingRoute = prerenderedPage("/pricing", PricingPage);

function RouteFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" aria-busy="true">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
    </div>
  );
}

// Check if we're running in production (Vercel) or development
const isProduction = process.env.NODE_ENV === "production";
console.log("Environment:", process.env.NODE_ENV);

// Component to handle redirecting old date-based article URLs to ID-based URLs
function ArticleRedirect() {
  const [location, setLocation] = useLocation();

  useEffect(() => {
    async function fetchArticleId() {
      try {
        // Extract the slug from the URL
        const slug = location.split("/articles/")[1];
        if (!slug) return;

        // Fetch the article ID from the API using the slug
        // apiRequest sends the session, so a writer's own draft is found too
        const response = await apiRequest(
          "GET",
          `/api/articles/by-slug/${encodeURIComponent(slug)}`
        );
        if (response.ok) {
          const data = await response.json();
          // Redirect to the new ID-based URL format
          setLocation(`/articles/${data.id}/${slug}`);
        }
      } catch (error) {
        console.error("Error redirecting article:", error);
      }
    }

    fetchArticleId();
  }, [location, setLocation]);

  return <div>Redirecting...</div>;
}

/** Loads the signed-in reader's reactions once per session (overlaid on every card). */
function MyReactionsSync() {
  useMyReactionsSync();
  return null;
}

// PageViewTracker component to track pageviews on route changes
function PageViewTracker() {
  const [location] = useLocation();
  const { trackEvent, identify, posthog } = usePostHog();
  const { user } = useAuth();

  // Track pageviews on route changes
  useEffect(() => {
    if (posthog) {
      posthog.capture("$pageview");
    }
  }, [location, posthog]);

  // Identify user when logged in
  useEffect(() => {
    if (user && posthog) {
      identify(user.id, {
        username: user.username,
      });
    }
  }, [user, identify, posthog]);

  return null;
}

function Router() {
  return (
    <>
      <PageViewTracker />
      <ScrollManager />
      <MyReactionsSync />
      <SearchLauncher />
      <Suspense fallback={<RouteFallback />}>
      <Switch>
        <Route path="/" component={HomePage} />
        <ProtectedRoute
          path="/channels/:id/articles/new"
          component={CreateArticle}
        />
        <ProtectedRoute path="/channels/new" component={CreateChannel} />
        <ProtectedRoute
          path="/channels/:id/subscribers"
          component={ManageSubscribersPage}
        />
        <Route path="/channels/:id" component={ChannelPage} />
        <Route path="/channels" component={ChannelsPage} />
        <Route path="/topics/:slug" component={TopicPage} />
        <Route path="/topics" component={TopicsPage} />
        <Route path="/search" component={SearchPage} />
        <ProtectedRoute path="/articles/new" component={CreateArticle} />
        <ProtectedRoute path="/articles/:id/edit" component={EditArticle} />
        <Route path="/articles/:id/:slug?" component={ArticlePage} />
        <Route path="/articles/:slug" component={ArticleRedirect} />
        <Route path="/auth" component={AuthPage} />
        <Route path="/auth-callback" component={AuthCallback} />
        <Route path="/profile" component={ProfilePage} />
        <Route path="/users/:username" component={ProfilePage} />
        <Route path="/api-docs" component={ApiDocsRoute} />
        {/* Prerendered marketing pages — content lives in
            client/src/content/marketing.ts and is also emitted as static HTML
            at build time by scripts/prerender.ts. */}
        <Route path="/about" component={marketingRoute("/about")} />
        <Route path="/how-it-works" component={marketingRoute("/how-it-works")} />
        <Route path="/for-writers" component={marketingRoute("/for-writers")} />
        <Route path="/faq" component={marketingRoute("/faq")} />
        <Route path="/compare" component={marketingRoute("/compare")} />
        <Route path="/compare/substack" component={marketingRoute("/compare/substack")} />
        <Route path="/compare/medium" component={marketingRoute("/compare/medium")} />
        <Route path="/compare/ghost" component={marketingRoute("/compare/ghost")} />
        <Route path="/alternatives" component={marketingRoute("/alternatives")} />
        <Route path="/privacy" component={PrivacyRoute} />
        <Route path="/terms" component={TermsRoute} />
        <Route path="/advertise" component={AdvertiseRoute} />
        <Route path="/pricing" component={PricingRoute} />
        <Route path="/api-keys">
          <ApiAccessRouteGuard>
            <ApiKeysPage />
          </ApiAccessRouteGuard>
        </Route>
        <Route path="/admin">
          <AdminRouteGuard>
            <AdminPage />
          </AdminRouteGuard>
        </Route>
        <Route component={NotFound} />
      </Switch>
      </Suspense>
    </>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <HelmetProvider>
        <AuthProvider>
          <PostHogProvider>
            <SelectedChannelProvider>
              <ThemeProvider defaultTheme="light">
                <Router />
                <Analytics />
                <Toaster />
              </ThemeProvider>
            </SelectedChannelProvider>
          </PostHogProvider>
        </AuthProvider>
      </HelmetProvider>
    </QueryClientProvider>
  );
}

export default App;
