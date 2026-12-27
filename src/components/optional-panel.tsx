import { Component, Suspense, type ReactNode } from "react";

/** A secondary feature can fail to load without replacing the search form. */
export class OptionalPanel extends Component<
  { name: string; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    const { name, children } = this.props;
    if (this.state.failed)
      return <PanelNotice name={name} retry={() => this.setState({ failed: false })} />;
    return (
      <Suspense
        fallback={
          <p className="bi-panel-notice" role="status">
            Loading {name}…
          </p>
        }
      >
        {children}
      </Suspense>
    );
  }
}

export function PanelNotice({
  name,
  retry,
  stale = false,
}: {
  name: string;
  retry: () => unknown;
  stale?: boolean;
}) {
  return (
    <div role="status" className="bi-panel-notice">
      <span>
        {stale ? "Showing the last available " + name + "." : "Couldn’t load " + name + "."}
      </span>{" "}
      <button type="button" className="bi-textbutton" onClick={() => void retry()}>
        Retry {name}
      </button>
    </div>
  );
}
