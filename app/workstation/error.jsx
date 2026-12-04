"use client";

// Without this, any route under /workstation that throws during server rendering
// shows Next's bare "server-side exception (Digest: …)" page, which tells the
// person staring at it nothing and offers nothing to do.
//
// It sits at /workstation rather than inside (app) on purpose: an error boundary
// does not catch a failure in the layout of its own segment, so placing it here is
// what lets it cover the authenticated shell layout as well as every page below it.
// Because that shell may be the thing that failed, this renders standalone rather
// than assuming the sidebar is still there.
export default function WorkstationError({ error, reset }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
      <div className="card w-full max-w-lg p-6 space-y-3">
        <h1 className="text-lg font-bold text-gray-900">This page could not be loaded</h1>
        <p className="text-sm text-gray-600">
          Something went wrong while rendering this part of the workstation. No record was
          changed — this is a display failure, not a write. Signing out and back in fixes
          most of them.
        </p>
        {error?.digest && (
          <p className="text-xs text-gray-500 font-mono break-words">Reference: {error.digest}</p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className="btn-primary btn-sm cursor-pointer" onClick={() => reset()}>
            Try again
          </button>
          <a className="btn-outline btn-sm cursor-pointer" href="/workstation">
            Back to dashboard
          </a>
        </div>
      </div>
    </div>
  );
}
