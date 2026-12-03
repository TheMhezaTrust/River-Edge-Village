"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { Modal } from "@/components/ui";
import PlotMap from "@/components/PlotMap";
import InterestForm from "@/components/InterestForm";

// The public site plan. It reads only /api/public/site-map, which sends erf
// numbers, shapes and availability — never who holds a plot — so nothing on this
// page can show more than that.
export default function PublicSitePlan() {
  const [map, setMap] = useState(null);
  const [error, setError] = useState(null);
  const [chosen, setChosen] = useState(null);

  useEffect(() => {
    api.get("/api/public/site-map").then(setMap).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="text-sm text-red-700">The site plan could not be loaded. Please try again later.</p>;
  if (!map) return <p className="text-sm text-gray-500">Loading the site plan…</p>;
  if (!map.ready) {
    return (
      <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 p-12 text-center">
        <p className="text-gray-600 font-medium">The site plan is being prepared.</p>
        <p className="mt-1 text-sm text-gray-500">Contact the Trust to ask which erven are available.</p>
      </div>
    );
  }

  return (
    <>
      <PlotMap plots={map.erven} site={{ boundary: map.boundary, features: map.features }} mode="PUBLIC" onSelectPlot={setChosen} height={640} />
      <Modal open={!!chosen} onClose={() => setChosen(null)} title={chosen ? `Erf ${chosen.number}` : ""}>
        {chosen && <InterestForm plot={chosen} compact />}
      </Modal>
    </>
  );
}
