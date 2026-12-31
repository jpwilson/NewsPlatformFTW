import { useForm } from "react-hook-form";
import { insertChannelSchema, type InsertChannel } from "@shared/schema";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Link, useLocation } from "wouter";
import { NavigationBar } from "@/components/navigation-bar";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMyChannels, invalidateMyChannels } from "@/hooks/use-my-channels";
import { channelLimit, count, invalidatePlan, limitsAnnounced, planDate, usePlan } from "@/hooks/use-plan";
import { PLANS } from "@shared/plans";
import { useEffect } from "react";

export default function CreateChannel() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { user } = useAuth();

  // The user's existing channels, to check against the limit.
  const { data: userChannels, refetch: refetchUserChannels } = useMyChannels();

  // Force refetch on component mount to ensure fresh data
  useEffect(() => {
    if (user) {
      console.log("Refetching channels for user:", user.id);
      refetchUserChannels();
    }
  }, [user, refetchUserChannels]);

  // null = no limit, undefined = not known yet or not available: then the server decides.
  const { data: plan } = usePlan();
  const limit = channelLimit(plan);
  const owned = userChannels?.length ?? 0;
  const isAtLimit = typeof limit === "number" && owned >= limit;
  const planName = plan ? PLANS[plan.plan].name : "";

  const form = useForm<InsertChannel>({
    defaultValues: {
      name: "",
      description: "",
    },
  });

  const createChannelMutation = useMutation({
    mutationFn: async (data: InsertChannel) => {
      console.log("Making API request with data:", data);
      const response = await apiRequest("POST", "/api/channels", data);
      if (!response.ok) {
        const error = await response.json();
        console.error("API error:", error);
        throw new Error(error.message || "Failed to create channel");
      }
      return await response.json();
    },
    onSuccess: (data) => {
      console.log("Channel created successfully:", data);
      queryClient.invalidateQueries({ queryKey: ["/api/channels"] });
      invalidateMyChannels();
      toast({
        title: "Channel created!",
        description: "Your channel has been created successfully.",
      });
      // Redirect to the newly created channel's profile page
      if (data && data.id) {
        window.location.href = `/channels/${data.id}`;
      } else {
        console.error("No channel ID received, falling back to channels page");
        window.location.href = "/channels";
      }
    },
    onError: (error: Error) => {
      console.error("Creation failed:", error);
      invalidatePlan();
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const onSubmit = async (data: InsertChannel) => {
    try {
      if (!user) {
        toast({
          title: "Error",
          description: "You must be logged in to create a channel",
          variant: "destructive",
        });
        return;
      }

      const channelData = {
        ...data,
        userId: user.id,
      };

      console.log("Submitting channel data:", channelData);
      await createChannelMutation.mutateAsync(channelData);
    } catch (error) {
      console.error("Form submission error:", error);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <NavigationBar />

      <div className="container mx-auto p-4 lg:p-8 max-w-2xl">
        <h1 className="text-4xl font-bold mb-8">Create Channel</h1>

        {typeof limit === "number" && (
          <div className="mb-6 text-muted-foreground">
            {isAtLimit ? (
              <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                {plan?.limitsActive
                  ? `The ${planName} plan includes ${count(limit, "channel")}, and you have ${owned}.`
                  : `An account can have ${count(limit, "channel")}, and you have ${owned}.`}{" "}
                <Link href="/pricing" className="font-medium underline underline-offset-4">
                  See plans and prices
                </Link>
              </p>
            ) : (
              <p>
                You can create {count(limit - owned, "more channel")} (limit: {limit}).
                {plan &&
                  limitsAnnounced(plan) &&
                  PLANS[plan.plan].channels < limit &&
                  ` From ${planDate(plan.limitsStartAt!)}, the ${planName} plan includes ${count(PLANS[plan.plan].channels, "channel")}. Any others you have stay online.`}
              </p>
            )}
          </div>
        )}

        <Form {...form}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              form.handleSubmit(onSubmit)(e);
            }}
            className="space-y-6"
          >
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Channel Name</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea {...field} />
                  </FormControl>
                </FormItem>
              )}
            />

            <Button
              type="submit"
              className="w-full"
              disabled={createChannelMutation.isPending || isAtLimit}
            >
              {createChannelMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                "Create Channel"
              )}
            </Button>
          </form>
        </Form>
      </div>
    </div>
  );
}
