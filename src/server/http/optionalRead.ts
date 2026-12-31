/** One deadline for the whole read. Skip follow-up work when the caller has already fallen back. */
export async function optionalRead<T>(read: (signal: AbortSignal) => Promise<T>, deadlineMs = 250): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => read(controller.signal)).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, deadlineMs);
      }),
    ]);
  } finally { clearTimeout(timer); }
}
