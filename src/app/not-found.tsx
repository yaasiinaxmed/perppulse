import Link from "next/link";

export default function NotFound() {
  return (
    <div className="grid min-h-[50vh] place-items-center text-center">
      <div>
        <p className="num text-4xl font-semibold text-brand">404</p>
        <p className="mt-2 text-muted">That page got liquidated.</p>
        <Link href="/" className="mt-4 inline-block text-sm text-brand hover:underline">
          Back to the overview
        </Link>
      </div>
    </div>
  );
}
