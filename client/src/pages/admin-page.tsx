import React from "react";
import { AdminArticleTable } from "@/components/admin-article-table";
import { AdminChannelTable } from "@/components/admin-channel-table";
import { AdminAnalytics } from "@/components/admin-analytics";
import { Link } from "wouter";
import { ExternalLink, X } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { planDate } from "@/hooks/use-plan";
import { PLANS, type PlanId } from "@shared/plans";

export function ApiKeySection() {
  const [keys, setKeys] = React.useState<any[]>([]);
  const [newKeyName, setNewKeyName] = React.useState("");
  const [createdKey, setCreatedKey] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetchKeys();
  }, []);

  async function fetchKeys() {
    try {
      const res = await apiRequest("GET", "/api/v1/api-keys");
      if (res.ok) setKeys(await res.json());
    } catch (e: any) {
      setError(e.message || "Failed to load API keys");
    }
  }

  async function createKey() {
    if (!newKeyName.trim()) return;
    setLoading(true);
    setError(null);
    setCreatedKey(null);
    try {
      const res = await apiRequest("POST", "/api/v1/api-keys", {
        name: newKeyName.trim(),
      });
      if (res.ok) {
        const data = await res.json();
        setCreatedKey(data.key);
        setNewKeyName("");
        fetchKeys();
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.error || err.message || `Failed to create key (${res.status})`);
      }
    } catch (e: any) {
      setError(e.message || "Failed to create API key");
    }
    setLoading(false);
  }

  async function revokeKey(id: string) {
    setError(null);
    try {
      await apiRequest("DELETE", `/api/v1/api-keys/${id}`);
      fetchKeys();
    } catch (e: any) {
      setError(e.message || "Failed to revoke key");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold mb-2">Generate API Key</h3>
        <div className="flex gap-2">
          <input
            type="text"
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Key name (e.g. Claude Cowork)"
            className="flex-1 px-3 py-2 border rounded-md bg-background text-sm"
            onKeyDown={(e) => e.key === "Enter" && createKey()}
          />
          <Button onClick={createKey} disabled={loading || !newKeyName.trim()} size="sm">
            {loading ? "Creating..." : "Generate Key"}
          </Button>
        </div>
        {error && (
          <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>
        )}
        {createdKey && (
          <div className="mt-3 p-3 bg-green-50 dark:bg-green-950 border border-green-200 dark:border-green-800 rounded-md">
            <p className="text-sm font-medium text-green-800 dark:text-green-200 mb-1">
              API Key created! Copy it now — it won't be shown again:
            </p>
            <code className="text-xs break-all bg-green-100 dark:bg-green-900 p-2 rounded block">
              {createdKey}
            </code>
          </div>
        )}
      </div>

      <div>
        <h3 className="text-lg font-semibold mb-2">Your API Keys</h3>
        {keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No API keys yet.</p>
        ) : (
          <div className="border rounded-md divide-y">
            {keys.map((k: any) => (
              <div key={k.id} className="flex items-center justify-between p-3">
                <div>
                  <span className="font-medium text-sm">{k.name}</span>
                  <span className="text-xs text-muted-foreground ml-2">({k.prefix}...)</span>
                  {k.isRevoked && (
                    <span className="ml-2 text-xs bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300 px-1.5 py-0.5 rounded">
                      Revoked
                    </span>
                  )}
                </div>
                {!k.isRevoked && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-600 hover:text-red-700 text-xs"
                    onClick={() => revokeKey(k.id)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pt-2">
        <Link href="/api-docs">
          <Button variant="outline" size="sm" className="gap-2">
            <ExternalLink className="h-3.5 w-3.5" />
            API Documentation & How To Guide
          </Button>
        </Link>
      </div>
    </div>
  );
}

function ApiAccessManager() {
  const [users, setUsers] = React.useState<any[]>([]);
  const [username, setUsername] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetchUsers();
  }, []);

  async function fetchUsers() {
    try {
      const res = await apiRequest("GET", "/api/v1/api-access-users");
      if (res.ok) setUsers(await res.json());
    } catch {}
  }

  async function grantAccess() {
    if (!username.trim()) return;
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest("POST", "/api/v1/api-access-users", { username: username.trim() });
      if (res.ok) {
        const data = await res.json();
        setSuccess(`Granted API access to ${data.username}`);
        setUsername("");
        fetchUsers();
      } else {
        const err = await res.json();
        setError(err.error || "Failed to grant access");
      }
    } catch (e: any) {
      setError(e.message || "Failed to grant access");
    }
    setLoading(false);
  }

  async function revokeAccess(supabaseUid: string, name: string) {
    try {
      await apiRequest("DELETE", `/api/v1/api-access-users/${supabaseUid}`);
      setSuccess(`Revoked API access for ${name}`);
      fetchUsers();
    } catch {}
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold mb-2">Grant API Access</h3>
        <p className="text-sm text-muted-foreground mb-3">
          Allow a user to generate their own API keys for programmatic article creation
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Enter username"
            className="flex-1 px-3 py-2 border rounded-md bg-background text-sm"
            onKeyDown={(e) => e.key === "Enter" && grantAccess()}
          />
          <Button onClick={grantAccess} disabled={loading || !username.trim()} size="sm">
            {loading ? "Granting..." : "Grant Access"}
          </Button>
        </div>
        {error && (
          <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>
        )}
        {success && (
          <p className="mt-2 text-sm text-green-600 dark:text-green-400">{success}</p>
        )}
      </div>

      <div>
        <h3 className="text-lg font-semibold mb-2">Users with API Access</h3>
        {users.length === 0 ? (
          <p className="text-sm text-muted-foreground">No users have been granted API access yet.</p>
        ) : (
          <div className="border rounded-md divide-y">
            {users.map((u: any) => (
              <div key={u.supabaseUid} className="flex items-center justify-between p-3">
                <div>
                  <span className="font-medium text-sm">{u.username}</span>
                  <span className="text-xs text-muted-foreground ml-2">
                    Granted {new Date(u.grantedAt).toLocaleDateString()}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-red-600 hover:text-red-700 text-xs"
                  onClick={() => revokeAccess(u.supabaseUid, u.username)}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function HomepageSettingsSection() {
  const [settings, setSettings] = React.useState<any>(null);
  // The approved accounts box while it is being edited, else null.
  const [accountsText, setAccountsText] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    (async () => {
      try {
        const res = await apiRequest("GET", "/api/homepage/settings");
        setSettings(await res.json());
      } catch {
        // Couldn't load (e.g. the migration hasn't been run yet) — fall back to
        // defaults so the form still renders and a Save will create the row.
        setSettings({
          heroMode: "recency_most_read",
          heroRecencyHours: 24,
          featuredArticleId: null,
          mostReadWindow: "7d",
          showReadingNow: true,
        });
        setError(
          "Couldn't load saved settings — showing defaults. If this persists, run supabase/migrations/homepage_settings.sql in Supabase."
        );
      }
    })();
  }, []);

  function update(patch: any) {
    setSettings((s: any) => ({ ...(s || {}), ...patch }));
    setSaved(false);
  }

  async function save() {
    if (!settings) return;
    setLoading(true);
    setError(null);
    setSaved(false);
    try {
      const res = await apiRequest("PUT", "/api/homepage/settings", {
        heroMode: settings.heroMode,
        heroRecencyHours: Number(settings.heroRecencyHours) || 24,
        featuredArticleId:
          (settings.heroMode === "manual" ||
            settings.heroMode === "manual_sponsored") &&
          settings.featuredArticleId
            ? Number(settings.featuredArticleId)
            : null,
        mostReadWindow: settings.mostReadWindow,
        showReadingNow: !!settings.showReadingNow,
        // Sent only when changed, so the other settings save before the column exists.
        ...(accountsText !== null
          ? { frontPageUsernames: accountsText.split(/[,\n]/).map((n) => n.trim()).filter(Boolean) }
          : {}),
      });
      if (res.ok) {
        setSettings(await res.json());
        setAccountsText(null);
        setSaved(true);
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.error || err.message || "Failed to save");
      }
    } catch (e: any) {
      setError(e.message || "Failed to save");
    }
    setLoading(false);
  }

  if (!settings) {
    return <p className="text-sm text-muted-foreground">Loading settings…</p>;
  }

  const selectClass =
    "px-3 py-2 border rounded-md bg-background text-sm w-full max-w-xs";

  return (
    <div className="space-y-6 max-w-xl">
      <div>
        <label className="block text-sm font-medium mb-1">
          Lead story (hero)
        </label>
        <p className="text-xs text-muted-foreground mb-2">
          How the top story is chosen.
        </p>
        <select
          className={selectClass}
          value={settings.heroMode}
          onChange={(e) => update({ heroMode: e.target.value })}
        >
          <option value="recency_most_read">
            Most-read of the latest day (recommended)
          </option>
          <option value="newest">Newest story</option>
          <option value="most_read_all_time">Most-read all-time</option>
          <option value="manual">Manual — pick an article</option>
          <option value="manual_sponsored">
            Manual — sponsored placement (labelled)
          </option>
        </select>
      </div>

      {(settings.heroMode === "manual" ||
        settings.heroMode === "manual_sponsored") && (
        <div>
          <label className="block text-sm font-medium mb-1">
            Featured article ID
          </label>
          <p className="text-xs text-muted-foreground mb-2">
            Find the ID in the “Manage Articles” tab. Falls back to most-read if
            the article isn’t currently on the homepage.
          </p>
          <input
            type="number"
            className={selectClass}
            value={settings.featuredArticleId ?? ""}
            onChange={(e) => update({ featuredArticleId: e.target.value })}
            placeholder="e.g. 1234"
          />
        </div>
      )}

      {settings.heroMode === "recency_most_read" && (
        <div>
          <label className="block text-sm font-medium mb-1">
            Hero recency window
          </label>
          <p className="text-xs text-muted-foreground mb-2">
            How far back “the latest day” reaches.
          </p>
          <select
            className={selectClass}
            value={String(settings.heroRecencyHours)}
            onChange={(e) => update({ heroRecencyHours: e.target.value })}
          >
            <option value="24">Last 24 hours</option>
            <option value="48">Last 48 hours</option>
            <option value="72">Last 72 hours</option>
          </select>
        </div>
      )}

      <div>
        <label className="block text-sm font-medium mb-1">
          “Most read” window
        </label>
        <p className="text-xs text-muted-foreground mb-2">
          Time range for the Most-read rail.
        </p>
        <select
          className={selectClass}
          value={settings.mostReadWindow}
          onChange={(e) => update({ mostReadWindow: e.target.value })}
        >
          <option value="24h">Today (24h)</option>
          <option value="7d">This week (7d)</option>
          <option value="30d">This month (30d)</option>
          <option value="all">All time</option>
        </select>
      </div>

      <div className="flex items-center gap-3">
        <input
          id="show-reading-now"
          type="checkbox"
          className="h-4 w-4"
          checked={!!settings.showReadingNow}
          onChange={(e) => update({ showReadingNow: e.target.checked })}
        />
        <label htmlFor="show-reading-now" className="text-sm font-medium">
          Show “reading now” figure on cards
        </label>
      </div>

      <div>
        <label htmlFor="front-page-accounts" className="block text-sm font-medium mb-1">
          Accounts on the front page
        </label>
        <p className="text-xs text-muted-foreground mb-2">
          Usernames, separated by commas. The front page lists only their
          stories; leave it empty to list everyone's. Other stories stay on
          their channel page, in topics, in search and on Latest. A lead story
          you pick above can come from anyone.
        </p>
        <textarea
          id="front-page-accounts"
          rows={3}
          className={selectClass}
          value={accountsText ?? (settings.frontPageUsernames ?? []).join(", ")}
          onChange={(e) => {
            setAccountsText(e.target.value);
            setSaved(false);
          }}
          placeholder="Everyone"
        />
      </div>

      <div className="flex items-center gap-3 pt-2">
        <Button onClick={save} disabled={loading} size="sm">
          {loading ? "Saving…" : "Save changes"}
        </Button>
        {saved && (
          <span className="text-sm text-green-600 dark:text-green-400">
            Saved ✓
          </span>
        )}
        {error && (
          <span className="text-sm text-red-600 dark:text-red-400">{error}</span>
        )}
      </div>
    </div>
  );
}

interface PlanRow {
  userId: number;
  username: string;
  plan: PlanId;
  source: string;
  endsAt: string | null;
  trialStartedAt: string | null;
  note: string | null;
}

/** A plan or trial that ends within this many days is marked. */
const ENDING_SOON_DAYS = 14;

/** Ending soonest first, then those with no end, then those that have ended. */
function planGroup(row: PlanRow) {
  if (!row.endsAt) return 1;
  return Date.parse(row.endsAt) > Date.now() ? 0 : 2;
}
const byEnd = (a: PlanRow, b: PlanRow) =>
  planGroup(a) - planGroup(b) || (a.endsAt ?? "").localeCompare(b.endsAt ?? "") || a.username.localeCompare(b.username);

function PlansSection() {
  const empty = { username: "", plan: "pro" as PlanId, endsOn: "", note: "" };
  const [rows, setRows] = React.useState<PlanRow[] | null>(null);
  const [form, setForm] = React.useState(empty);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  React.useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      const res = await apiRequest("GET", "/api/v1/admin/plans");
      setRows((await res.json()).plans ?? []);
    } catch (e: any) {
      setError(e.message || "Failed to load plans");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await apiRequest("PUT", "/api/v1/admin/plans", {
        username: form.username.trim(),
        plan: form.plan,
        // To the end of that day in US Central time, where the limits start.
        endsAt: form.plan !== "free" && form.endsOn ? new Date(`${form.endsOn}T23:59:00-05:00`).toISOString() : null,
        note: form.note.trim(),
      });
      const { plan: row } = (await res.json()) as { plan: PlanRow };
      setSuccess(
        `${row.username} is on ${PLANS[row.plan].name}${row.endsAt ? ` until ${planDate(row.endsAt)}` : ", with no end date"}`
      );
      setForm(empty);
      load();
    } catch (e: any) {
      setError(e.message || "Failed to set the plan");
    }
    setSaving(false);
  }

  const inputClass = "mt-1 w-full px-3 py-2 border rounded-md bg-background text-sm";
  const soon = Date.now() + ENDING_SOON_DAYS * 24 * 3600 * 1000;

  return (
    <div className="space-y-8">
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-2 max-w-2xl">
        <label className="text-sm font-medium">
          Username
          <input
            required
            className={inputClass}
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
        </label>
        <label className="text-sm font-medium">
          Plan
          <select
            className={inputClass}
            value={form.plan}
            onChange={(e) => setForm({ ...form, plan: e.target.value as PlanId })}
          >
            {Object.entries(PLANS).map(([id, plan]) => (
              <option key={id} value={id}>
                {plan.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Last day (empty for no end)
          <input
            type="date"
            className={inputClass}
            value={form.plan === "free" ? "" : form.endsOn}
            disabled={form.plan === "free"}
            onChange={(e) => setForm({ ...form, endsOn: e.target.value })}
          />
        </label>
        <label className="text-sm font-medium">
          Note (only admins see it)
          <input
            className={inputClass}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="e.g. paid by invoice"
          />
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" disabled={saving || !form.username.trim()}>
            {saving ? "Setting..." : "Set plan"}
          </Button>
          {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
          {success && <p role="status" className="mt-2 text-sm text-green-600 dark:text-green-400">{success}</p>}
        </div>
      </form>

      {!rows ? (
        !error && <p className="text-sm text-muted-foreground">Loading plans…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody has a plan or a trial yet.</p>
      ) : (
        <div className="relative overflow-x-auto border rounded-md">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {["Username", "Plan", "Ends", "Note"].map((h) => (
                  <th key={h} scope="col" className="p-3 font-medium">{h}</th>
                ))}
                <th scope="col" className="p-3"><span className="sr-only">Change</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {[...rows].sort(byEnd).map((r) => (
                <tr key={r.userId}>
                  <td className="p-3 font-medium">{r.username}</td>
                  <td className="p-3 whitespace-nowrap">
                    {PLANS[r.plan]?.name ?? r.plan}
                    {r.source === "trial" && " trial"}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    {r.endsAt ? planDate(r.endsAt) : "No end"}
                    {r.endsAt && Date.parse(r.endsAt) <= soon && (
                      <span
                        className={
                          planGroup(r) === 2
                            ? "ml-2 rounded px-1.5 py-0.5 text-xs bg-muted text-muted-foreground"
                            : "ml-2 rounded px-1.5 py-0.5 text-xs bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100"
                        }
                      >
                        {planGroup(r) === 2 ? "Ended" : "Ending soon"}
                      </span>
                    )}
                  </td>
                  <td className="p-3 min-w-40 text-muted-foreground">{r.note}</td>
                  <td className="p-3 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Change the plan of ${r.username}`}
                      onClick={() => {
                        setSuccess(null);
                        setForm({
                          username: r.username,
                          plan: r.plan,
                          endsOn: r.endsAt ? new Date(r.endsAt).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) : "",
                          note: r.note ?? "",
                        });
                      }}
                    >
                      Change
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function AdminPage() {
  return (
    <>
      {/* Simple admin header with just the logo */}
      <header className="sticky top-0 z-50 glass-nav">
        <div className="container mx-auto px-4 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center cursor-pointer" aria-label="NewsPlatform home">
            <img src="/logo-newsplatform.svg" alt="NewsPlatform" className="h-8 w-auto dark:hidden" />
            <img src="/logo-newsplatform-white.svg" alt="NewsPlatform" className="hidden h-8 w-auto dark:block" />
          </Link>
        </div>
      </header>

      <div className="container mx-auto px-4 py-8">
        <h1 className="text-3xl font-bold mb-6">Admin Dashboard</h1>

        <Tabs defaultValue="analytics" className="mt-8">
          <TabsList className="mb-6 h-auto flex-wrap justify-start">
            <TabsTrigger value="analytics">Analytics</TabsTrigger>
            <TabsTrigger value="articles">Manage Articles</TabsTrigger>
            <TabsTrigger value="channels">Manage Channels</TabsTrigger>
            <TabsTrigger value="api">API</TabsTrigger>
            <TabsTrigger value="homepage">Homepage</TabsTrigger>
            <TabsTrigger value="plans">Plans</TabsTrigger>
          </TabsList>

          <TabsContent value="analytics">
            <AdminAnalytics />
          </TabsContent>

          <TabsContent value="articles">
            <section>
              <h2 className="text-2xl font-semibold mb-4">
                Article Management
              </h2>
              <p className="text-muted-foreground mb-4">
                Edit article engagement metrics (views, likes, dislikes)
              </p>
              <AdminArticleTable />
            </section>
          </TabsContent>

          <TabsContent value="channels">
            <section>
              <h2 className="text-2xl font-semibold mb-4">
                Channel Management
              </h2>
              <p className="text-muted-foreground mb-4">
                Edit channel subscriber counts to boost visibility
              </p>
              <AdminChannelTable />
            </section>
          </TabsContent>

          <TabsContent value="api">
            <section className="space-y-10">
              <div>
                <h2 className="text-2xl font-semibold mb-4">
                  Content API
                </h2>
                <p className="text-muted-foreground mb-4">
                  Generate API keys and manage programmatic access to create articles
                </p>
                <ApiKeySection />
              </div>

              <div className="border-t pt-8">
                <h2 className="text-2xl font-semibold mb-4">
                  Manage API Access
                </h2>
                <p className="text-muted-foreground mb-4">
                  Grant or revoke API key generation access for other users
                </p>
                <ApiAccessManager />
              </div>
            </section>
          </TabsContent>

          <TabsContent value="plans">
            <section>
              <h2 className="text-2xl font-semibold mb-4">Plans</h2>
              <p className="text-muted-foreground mb-4">
                Set someone's plan, and see plans and trials, ending soonest first
              </p>
              <PlansSection />
            </section>
          </TabsContent>

          <TabsContent value="homepage">
            <section>
              <h2 className="text-2xl font-semibold mb-4">Homepage Algorithm</h2>
              <p className="text-muted-foreground mb-4">
                Control how the homepage picks the lead story and ranks the
                “Most read” list. Changes apply to everyone.
              </p>
              <HomepageSettingsSection />
            </section>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}
