import React from 'react';
import { isLoadError } from '../lib/onDemand.ts';

interface State { error: Error | null }

/** Catches render errors so one broken screen cannot blank the whole app. */
export default class ErrorBoundary extends React.Component<{ children: React.ReactNode; compact?: boolean }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('UI error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const missing = isLoadError(this.state.error);
    return (
      <div className={`${this.props.compact ? 'p-10' : 'min-h-screen'} flex items-center justify-center bg-slate-50 p-6`}>
        <div className="max-w-md w-full bg-white rounded-2xl border border-rose-100 p-8 text-center shadow-sm">
          <div className="w-11 h-11 bg-rose-50 text-rose-700 rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl">
            <i className={`fas ${missing ? 'fa-plug-circle-xmark' : 'fa-triangle-exclamation'}`} aria-hidden="true"></i>
          </div>
          <h2 className="text-lg font-bold text-slate-800 mb-2">{missing ? 'This page could not be loaded' : 'Something went wrong on this screen'}</h2>
          <p className="text-sm text-slate-500 mb-6 break-words">{missing ? 'Check the connection to the server, then try again.' : this.state.error.message}</p>
          <div className="flex gap-3 justify-center">
            {!missing && <button type="button" onClick={() => this.setState({ error: null })} className="px-5 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200">Try again</button>}
            <button type="button" onClick={() => window.location.reload()} className="px-5 py-2.5 rounded-xl bg-primary-600 text-white text-sm font-bold hover:bg-primary-700">{missing ? 'Try again' : 'Reload'}</button>
          </div>
        </div>
      </div>
    );
  }
}
