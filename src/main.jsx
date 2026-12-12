import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Pill from './Pill.jsx';
import './styles.css';

class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('UI crashed:', error?.stack ?? error, info?.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.compact) return null;
    return (
      <div className="crash">
        <h2>Something broke in the UI</h2>
        <pre>{String(this.state.error?.stack ?? this.state.error)}</pre>
        <button className="primary" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}

window.addEventListener('error', (e) => console.error('Uncaught:', e.error?.stack ?? e.message));
window.addEventListener('unhandledrejection', (e) => console.error('Unhandled rejection:', e.reason?.stack ?? e.reason));

const isPill = window.location.hash.startsWith('#/pill');
document.body.classList.toggle('pill-body', isPill);

createRoot(document.getElementById('root')).render(
  <ErrorBoundary compact={isPill}>{isPill ? <Pill /> : <App />}</ErrorBoundary>,
);
