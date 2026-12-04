import { createFileRoute } from "@tanstack/react-router";
import { TrainingPage } from "@/components/training/TrainingPage";
import { trainingMaterialsQuery } from "@/lib/training";
import { appHead } from "@/lib/route-guards";

export const Route = createFileRoute("/_authenticated/_shell/training")({
  loader: ({ context }) => context.queryClient.ensureQueryData(trainingMaterialsQuery()),
  head: () =>
    appHead(
      "Training",
      "Training videos, audio lessons, SOP PDFs, spreadsheets, and guides for the team.",
    ),
  component: TrainingRoutePage,
});

function TrainingRoutePage() {
  const { me } = Route.useRouteContext();
  if (!me) return null;
  return <TrainingPage me={me} />;
}
