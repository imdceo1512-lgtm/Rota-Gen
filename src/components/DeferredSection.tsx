import { Component, Suspense, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  onDismiss?: () => void;
}

function SectionMessage({ failed, onDismiss }: { failed?: boolean; onDismiss?: () => void }) {
  return (
    <div
      className={onDismiss
        ? 'fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4'
        : 'rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700'}
    >
      <div className={onDismiss ? 'rounded-lg bg-white p-4 text-sm text-slate-800 shadow-lg' : undefined}
        role={failed ? 'alert' : 'status'}>
        {failed
          ? 'This section could not be loaded. Save any pending edits before refreshing the page.'
          : 'Loading…'}
        {onDismiss && (
          <button type="button" onClick={onDismiss}
            className="ml-3 rounded border border-slate-300 px-2 py-1 font-semibold">
            Close
          </button>
        )}
      </div>
    </div>
  );
}

class SectionErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed
      ? <SectionMessage failed onDismiss={this.props.onDismiss} />
      : this.props.children;
  }
}

export function DeferredSection({ children, onDismiss }: Props) {
  return (
    <SectionErrorBoundary onDismiss={onDismiss}>
      <Suspense fallback={<SectionMessage onDismiss={onDismiss} />}>
        {children}
      </Suspense>
    </SectionErrorBoundary>
  );
}
