import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-screen app-gradient text-foreground flex items-center justify-center">
      <div className="text-center max-w-md px-6">
        <div className="text-6xl font-bold text-muted mb-4">404</div>
        <h1 className="text-2xl font-bold mb-3">Page Not Found</h1>
        <p className="text-muted mb-6 text-sm">
          This page doesn&apos;t exist or has been moved.
        </p>
        <Link
          href="/"
          className="bg-brand hover:bg-brand-strong text-brand-contrast px-5 py-2.5 rounded-lg text-sm font-medium transition-colors inline-block"
        >
          Go Home
        </Link>
      </div>
    </div>
  );
}
