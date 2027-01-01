import { useId, useState, type FormEvent } from "react";
import { useParams, useLocation } from "wouter";
import { Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

/** The name a new account starts with (defaultUsername in api/_lib/account-rules.js). */
const isDefaultName = (name: string) => /^user_[0-9a-f]{8}$/.test(name);

/** "Change username" on a person's own profile; nothing on anyone else's. */
export function UsernameForm({ profileId }: { profileId: number }) {
  const { user, refreshUser } = useAuth();
  const { username: routeName } = useParams<{ username?: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  if (!user || user.id !== profileId) return null;
  const isDefault = isDefaultName(user.username);

  const start = () => {
    setName(isDefault ? "" : user.username);
    setError("");
    setOpen(true);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const wanted = name.trim();
    if (saving) return;
    if (wanted === user.username) return setOpen(false);
    setSaving(true);
    setError("");
    try {
      const updated = await (await apiRequest("PATCH", `/api/users/${user.id}`, { username: wanted })).json();
      // Everything on screen that carries the name: this page, its address,
      // channel pages, comments and the signed-in user.
      queryClient.setQueryData(["/api/user"], { ...user, username: updated.username });
      queryClient.setQueryData(["/api/users", user.id], (old: object | undefined) => ({ ...old, ...updated }));
      queryClient.setQueryData([`/api/users/by-username/${updated.username}`], updated);
      queryClient.invalidateQueries({
        predicate: ({ queryKey: [key] }) => key === `/api/users/${user.id}` || /^\/api\/articles\/[^/]+\/comments$/.test(String(key)),
      });
      setOpen(false);
      toast({ title: "Username changed", description: `You are now ${updated.username}.` });
      if (routeName) setLocation(`/users/${encodeURIComponent(updated.username)}`, { replace: true });
      await refreshUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your username could not be changed. Please try again");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-6 max-w-md">
      {isDefault && (
        <p className="mb-3 text-sm">
          Your username was picked for you. Readers see <strong>{user.username}</strong> on your comments, so choose a name you like.
        </p>
      )}
      {!open ? (
        <Button variant={isDefault ? "default" : "outline"} size="sm" onClick={start}>
          <Pencil className="mr-2 h-4 w-4" />
          Change username
        </Button>
      ) : (
        <form onSubmit={save} className="space-y-2" noValidate>
          <Label htmlFor={id}>New username</Label>
          <Input
            id={id}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={30}
            aria-invalid={!!error}
            aria-describedby={`${id}-help`}
          />
          <p id={`${id}-help`} role={error ? "alert" : undefined} className={`text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
            {error || "3 to 30 characters: letters, numbers, dots, underscores and hyphens. Links to your old name will stop working."}
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={saving || !name.trim()}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save username
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
