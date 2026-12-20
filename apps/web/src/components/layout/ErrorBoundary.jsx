import { Component } from 'react';
import { Button } from '../ui/Button.jsx';
import { EmptyState } from '../ui/Feedback.jsx';

/** An error while drawing a screen must not leave an empty page. React offers this only as a class. */
export class ErrorBoundary extends Component {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render() {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <EmptyState title="This screen could not be shown" action={<Button onClick={() => window.location.reload()}>Reload the page</Button>}>
        Your data is safe. Reload the page to continue.
      </EmptyState>
    );
  }
}
