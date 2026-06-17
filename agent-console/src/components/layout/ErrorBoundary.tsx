'use client';

import React from 'react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Optional label shown in the fallback to help identify which region crashed. */
  label?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * Generic React error boundary.
 *
 * Wraps a subtree (typically one panel: chat, timeline, or context) so an
 * uncaught render error in one panel shows a "Something went wrong"
 * fallback instead of taking down the entire app. Class component because
 * error boundaries are not expressible with hooks.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error(`[ErrorBoundary${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="h-full w-full flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-gray-400">
          <span className="text-red-400 font-semibold">Something went wrong</span>
          {this.props.label && <span className="text-xs text-gray-500">in {this.props.label}</span>}
          {this.state.error && (
            <span className="text-xs text-gray-600 font-mono max-w-xs truncate">{this.state.error.message}</span>
          )}
          <button
            type="button"
            onClick={this.handleReset}
            className="mt-2 text-xs px-3 py-1 rounded border border-white/10 text-gray-300 hover:text-white hover:border-white/30"
          >
            Try again
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
