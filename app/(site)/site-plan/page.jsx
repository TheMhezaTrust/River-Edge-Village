import PublicSitePlan from "@/components/site/PublicSitePlan";

export const metadata = {
  title: "Site Plan",
  description: "The River Edge Rural Village site plan, drawn to scale, showing which erven are still available.",
};

export default function SitePlanPage() {
  return (
    <>
      <section className="bg-forest-800 py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-forest-300 mb-2">River Edge Rural Village</p>
          <h1 className="text-4xl md:text-5xl font-extrabold text-white tracking-tight">Site Plan</h1>
          <p className="mt-3 text-forest-100 max-w-2xl text-lg">
            Every erf on Portion 2 of Farm 970, drawn to scale with north at the top. Green erven are still available — click one to enquire.
          </p>
        </div>
      </section>
      <section className="py-10 bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <PublicSitePlan />
        </div>
      </section>
    </>
  );
}
