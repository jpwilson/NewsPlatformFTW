import { NavigationBar } from "@/components/navigation-bar";
import { ArticleEditor } from "@/components/article-editor";
import { useAuth } from "@/hooks/use-auth";
import { Redirect, useParams } from "wouter";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMyChannels } from "@/hooks/use-my-channels";
import { useSelectedChannel } from "@/hooks/use-selected-channel";

export default function CreateArticle() {
  const { user } = useAuth();
  const { id: routeChannel } = useParams<{ id?: string }>();
  const { selectedChannelId } = useSelectedChannel();

  // The writer's own channels.
  const { data: myChannels, isError, refetch } = useMyChannels();
  const userChannels = user ? (myChannels ?? []) : [];

  // The channel in the address, else the one last used, else the first. Only the
  // writer's own: the last one used is remembered per browser, so it can belong
  // to another account that signed in here.
  const defaultChannelId = (
    (routeChannel && userChannels.find((c) => String(c.id) === routeChannel || c.slug === routeChannel)) ||
    userChannels.find((c) => c.id === selectedChannelId) ||
    userChannels[0]
  )?.id;

  // The list failed: say so. "No channels" would send a writer who has one to
  // Create Channel.
  if (user && !myChannels && isError) {
    return (
      <div className="min-h-screen bg-background">
        <NavigationBar selectedChannelId={selectedChannelId} />
        <div className="flex flex-col items-center justify-center gap-4 h-[calc(100vh-64px)] px-4 text-center">
          <p className="text-muted-foreground">We couldn't load your channels.</p>
          <Button onClick={() => refetch()}>Try again</Button>
        </div>
      </div>
    );
  }

  // Wait for the list: until it arrives, "no channels" is not known.
  if (user && !myChannels) {
    return (
      <div className="min-h-screen bg-background">
        <NavigationBar selectedChannelId={selectedChannelId} />
        <div className="flex items-center justify-center h-[calc(100vh-64px)]">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </div>
    );
  }

  // Handle authentication
  if (!user) {
    return <Redirect to="/auth" />;
  }

  // Only redirect to channel creation if user has NO channels
  if (userChannels.length === 0) {
    return <Redirect to="/channels/new" />;
  }

  // If we reach here, the user is authenticated and has at least one channel
  return (
    <div className="min-h-screen pb-16">
      <NavigationBar selectedChannelId={selectedChannelId} />

      <div className="container mx-auto p-4 lg:p-8 max-w-4xl">
        <h1 className="text-4xl font-bold mb-8">Create Article</h1>
        <ArticleEditor
          channels={userChannels}
          defaultChannelId={defaultChannelId}
        />
      </div>
    </div>
  );
}
