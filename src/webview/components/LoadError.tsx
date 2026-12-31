import { HostError } from "../bridge";
import { useDictionaryStatus } from "../useDictionaryStatus";
import { DictionaryNotice } from "./DictionaryNotice";
import { ErrorState } from "./ErrorState";

/**
 * A view that could not load, with the recovery its cause needs.
 *
 * While the dictionary is downloading, or has failed to open, every request fails for that one reason. The notice explains it and offers the way out; an error message would ask for a bug report. Every query runs again by itself once the dictionary is ready (see `index.tsx`).
 */
export const LoadError = ({
  error,
  ...rest
}: React.ComponentProps<typeof ErrorState>): React.ReactElement => {
  const { words } = useDictionaryStatus();
  return error instanceof HostError &&
    error.code !== undefined &&
    words.state !== "ready" ? (
    <DictionaryNotice />
  ) : (
    <ErrorState error={error} {...rest} />
  );
};
