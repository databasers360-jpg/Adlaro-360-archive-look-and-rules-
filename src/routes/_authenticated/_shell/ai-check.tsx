import { createFileRoute } from "@tanstack/react-router";
import { AiCheckPage } from "@/components/matchqa/AiCheckPage";
import { projectsQuery } from "@/lib/matchqa-data";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/ai-check")({
  loader: ({ context }) => context.queryClient.ensureQueryData(projectsQuery()),
  head: () =>
    appHead(
      "AI Check",
      "Run product matching and quality verification across Excel/CSV sheets or product URLs.",
    ),
  component: AiCheckRoutePage,
});

function AiCheckRoutePage() {
  const { me } = Route.useRouteContext();
  if (!me) return null;
  return <AiCheckPage me={me} />;
}
